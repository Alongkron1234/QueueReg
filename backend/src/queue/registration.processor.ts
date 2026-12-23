import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { EventsGateway } from '../events/events.gateway';
import { RegistrationJobData } from './queue.producer.service';
import { confirmIfRoom, ensureSeatKey, seatKey } from '../common/seats';

export const MAX_CREDITS = 12;

@Processor('registration_queue')
export class RegistrationProcessor extends WorkerHost {
  private readonly logger = new Logger(RegistrationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly eventsGateway: EventsGateway,
  ) {
    super();
  }

  async process(job: Job<RegistrationJobData>): Promise<any> {
    const { requestId, studentId, sectionId, timestamp } = job.data;

    this.logger.log(
      `⚙️ Processing Job [${job.id}] | StudentId: ${studentId} | SectionId: ${sectionId}`,
    );

    // 1. Check duplicate registration (only block if already active confirmed or waitlisted)
    const existingEnrollment = await this.prisma.enrollment.findUnique({
      where: {
        studentId_sectionId: {
          studentId,
          sectionId,
        },
      },
    });

    if (existingEnrollment && existingEnrollment.status !== 'cancelled') {
      return this.reject(job.data, 'นักศึกษาเคยยื่นลงทะเบียนวิชานี้ไปแล้ว');
    }

    // Registration rules. This queue is processed one job at a time, so two
    // requests from the same student cannot both pass these checks.
    const ruleViolation = await this.checkRegistrationRules(studentId, sectionId);
    if (ruleViolation) {
      return this.reject(job.data, ruleViolation);
    }

    // 2. Atomic Decrement in Redis (the fast gate)
    await ensureSeatKey(this.prisma, this.redisService, sectionId);
    const remainingSeats = await this.redisService.decr(seatKey(sectionId));

    // 3. Case A: the gate let us in, so confirm in PostgreSQL if there is really room
    let enrollmentInDb: { id: string } | null = null;
    if (remainingSeats >= 0) {
      try {
        const result = await confirmIfRoom(this.prisma, studentId, sectionId);
        if (typeof result === 'object') enrollmentInDb = result;
      } catch (err) {
        await this.redisService.incr(seatKey(sectionId)); // give the seat back
        throw err;
      }
      // The counter was higher than reality: close the gate
      if (!enrollmentInDb) await this.redisService.set(seatKey(sectionId), 0);
    } else {
      // Full: restore the counter
      await this.redisService.incr(seatKey(sectionId));
    }

    if (enrollmentInDb) {
      const enrollment = enrollmentInDb;

      // Log audit event as confirmed
      await this.prisma.registrationEvent.create({
        data: {
          studentId,
          sectionId,
          eventType: 'confirmed',
          detail: {
            requestId,
            enrollmentId: enrollment.id,
            remainingSeatsInRedis: remainingSeats,
            confirmedAt: new Date().toISOString(),
          },
        },
      });

      this.logger.log(
        `✅ Registration Confirmed | StudentId: ${studentId} | SectionId: ${sectionId} | RemainingSeats: ${remainingSeats}`,
      );

      // Emit WebSocket Event to Student Room (Personal Result)
      this.eventsGateway.sendToStudent(studentId, 'registration_result', {
        status: 'confirmed',
        requestId,
        sectionId,
        enrollmentId: enrollment.id,
        confirmedAt: new Date().toISOString(),
      });

      // Emit WebSocket Event to Section Room (Live Seat Count Update)
      this.eventsGateway.sendToSection(sectionId, 'seat_count_updated', {
        sectionId,
        remainingSeats,
      });

      return {
        status: 'confirmed',
        requestId,
        studentId,
        sectionId,
        enrollmentId: enrollment.id,
      };
    }

    // 4. Case B: Section full

    // Add student to Redis Sorted Set Waitlist
    const score = new Date(timestamp).getTime();
    await this.redisService.zadd(`waitlist:${sectionId}`, score, studentId);

    // Get current waitlist position
    const waitlistPosition = await this.redisService.zcard(`waitlist:${sectionId}`);

    // Upsert waitlisted enrollment in PostgreSQL
    const enrollment = await this.prisma.enrollment.upsert({
      where: {
        studentId_sectionId: { studentId, sectionId },
      },
      create: {
        studentId,
        sectionId,
        status: 'waitlisted',
        waitlistPosition,
      },
      update: {
        status: 'waitlisted',
        waitlistPosition,
      },
    });

    // Log audit event as waitlisted
    await this.prisma.registrationEvent.create({
      data: {
        studentId,
        sectionId,
        eventType: 'waitlisted',
        detail: {
          requestId,
          enrollmentId: enrollment.id,
          waitlistPosition,
          waitlistedAt: new Date().toISOString(),
        },
      },
    });

    this.logger.log(
      `⏳ Student Waitlisted | StudentId: ${studentId} | SectionId: ${sectionId} | WaitlistPosition: ${waitlistPosition}`,
    );

    // Emit WebSocket Event to Student Room (Personal Waitlist Result)
    this.eventsGateway.sendToStudent(studentId, 'registration_result', {
      status: 'waitlisted',
      requestId,
      sectionId,
      enrollmentId: enrollment.id,
      waitlistPosition,
      waitlistedAt: new Date().toISOString(),
    });

    return {
      status: 'waitlisted',
      requestId,
      studentId,
      sectionId,
      waitlistPosition,
    };
  }

  // Waitlisted courses count too, so a later promotion can never break a rule.
  private async checkRegistrationRules(studentId: string, sectionId: string): Promise<string | null> {
    const section = await this.prisma.section.findUnique({
      where: { id: sectionId },
      include: { course: true },
    });
    if (!section) return 'ไม่พบกลุ่มเรียนนี้';

    const active = await this.prisma.enrollment.findMany({
      where: { studentId, status: { in: ['confirmed', 'waitlisted'] } },
      include: { section: { include: { course: true } } },
    });

    if (active.some((e) => e.section.courseId === section.courseId)) {
      return `คุณลงวิชา ${section.course.courseCode} ไว้แล้วในอีกกลุ่มเรียน ต้องถอนก่อนจึงจะเปลี่ยนกลุ่มได้`;
    }

    const credits = active.reduce((sum, e) => sum + e.section.course.credits, 0);
    if (credits + section.course.credits > MAX_CREDITS) {
      return `หน่วยกิตเกิน ${MAX_CREDITS} (ตอนนี้มี ${credits} รวมคิวสำรอง)`;
    }

    return null;
  }

  private async reject({ requestId, studentId, sectionId }: RegistrationJobData, reason: string) {
    this.logger.warn(`⚠️ Registration rejected | StudentId: ${studentId} | SectionId: ${sectionId} | ${reason}`);

    await this.prisma.registrationEvent.create({
      data: {
        studentId,
        sectionId,
        eventType: 'rejected',
        detail: { requestId, reason, rejectedAt: new Date().toISOString() },
      },
    });

    this.eventsGateway.sendToStudent(studentId, 'registration_result', {
      status: 'rejected',
      requestId,
      sectionId,
      reason,
    });

    return { status: 'rejected', reason };
  }
}
