import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { EventsGateway } from '../events/events.gateway';
import { QueueProducerService } from '../queue/queue.producer.service';
import { CreateRegistrationDto } from './dto/create-registration.dto';
import { CancelRegistrationDto } from './dto/cancel-registration.dto';
import * as crypto from 'crypto';
import { confirmIfRoom, seatKey } from '../common/seats';

@Injectable()
export class RegistrationsService {
  private readonly logger = new Logger(RegistrationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly eventsGateway: EventsGateway,
    private readonly queueProducer: QueueProducerService,
  ) {}

  async submitRegistration(user: any, dto: CreateRegistrationDto) {
    const section = await this.prisma.section.findUnique({
      where: { id: dto.sectionId },
      include: { course: true },
    });

    if (!section) {
      throw new NotFoundException(`ไม่พบ Section ที่มี ID ${dto.sectionId}`);
    }

    const now = new Date();
    if (now < section.registrationOpenAt || now > section.registrationCloseAt) {
      throw new BadRequestException('ขณะนี้อยู่นอกช่วงเวลาเปิดลงทะเบียนของวิชานี้');
    }

    const requestId = crypto.randomUUID();

    // 1. Push job into BullMQ Admission Queue
    await this.queueProducer.addRegistrationJob({
      requestId,
      studentId: user.id,
      sectionId: dto.sectionId,
      yearLevel: user.yearLevel,
      timestamp: now.toISOString(),
    });

    // 2. Log audit event as queued
    await this.prisma.registrationEvent.create({
      data: {
        studentId: user.id,
        sectionId: dto.sectionId,
        eventType: 'queued',
        detail: {
          requestId,
          courseCode: section.course.courseCode,
          sectionCode: section.sectionCode,
          queuedAt: now.toISOString(),
        },
      },
    });

    return {
      statusCode: 202,
      message: 'คำขอลงทะเบียนเข้าสู่คิวเรียบร้อยแล้ว',
      requestId,
      status: 'queued',
      sectionId: dto.sectionId,
    };
  }

  // Polling Fallback API: Fetch registration status by requestId
  async getRegistrationStatus(user: any, requestId: string) {
    const event = await this.prisma.registrationEvent.findFirst({
      where: {
        studentId: user.id,
        detail: {
          path: ['requestId'],
          equals: requestId,
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!event) {
      throw new NotFoundException(`ไม่พบคำขอที่มี Request ID ${requestId}`);
    }

    return {
      requestId,
      studentId: user.id,
      sectionId: event.sectionId,
      status: event.eventType,
      detail: event.detail,
      updatedAt: event.createdAt,
    };
  }

  // Get active student enrollments with live Redis waitlist position
  async getMyEnrollments(user: any) {
    const enrollments = await this.prisma.enrollment.findMany({
      where: {
        studentId: user.id,
        status: { in: ['confirmed', 'waitlisted'] },
      },
      include: {
        section: {
          include: {
            course: true,
          },
        },
      },
      orderBy: { enrolledAt: 'desc' },
    });

    // Update waitlist position dynamically from Redis Sorted Set for waitlisted items
    const enriched = await Promise.all(
      enrollments.map(async (e) => {
        if (e.status === 'waitlisted') {
          const rank = await this.redisService
            .getClient()
            .zrank(`waitlist:${e.sectionId}`, user.id);
          const currentPosition = rank !== null && rank !== undefined ? rank + 1 : e.waitlistPosition || 1;
          return { ...e, waitlistPosition: currentPosition };
        }
        return e;
      }),
    );

    return enriched;
  }

  // Get active queue & processing items for the student (active enrollments + pending queue items)
  async getActiveQueue(user: any) {
    const enrollments = await this.prisma.enrollment.findMany({
      where: {
        studentId: user.id,
        status: { in: ['confirmed', 'waitlisted'] },
      },
      include: {
        section: {
          include: {
            course: true,
          },
        },
      },
      orderBy: { enrolledAt: 'desc' },
    });

    // Fetch all recent registration events for this student
    const allEvents = await this.prisma.registrationEvent.findMany({
      where: {
        studentId: user.id,
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });

    // Find requestIds and section timestamps that have terminal outcomes (confirmed, waitlisted, rejected)
    const finishedRequestIds = new Set<string>();
    const finishedSectionTimestamps = new Map<string, Date>();

    allEvents.forEach((ev) => {
      if (['confirmed', 'waitlisted', 'rejected'].includes(ev.eventType)) {
        const reqId = (ev.detail as any)?.requestId;
        if (reqId) finishedRequestIds.add(reqId);

        const existingTime = finishedSectionTimestamps.get(ev.sectionId);
        if (!existingTime || ev.createdAt > existingTime) {
          finishedSectionTimestamps.set(ev.sectionId, ev.createdAt);
        }
      }
    });

    // Filter queued events: only keep those that do NOT have a finished outcome
    const recentQueuedEvents = allEvents.filter((ev) => ev.eventType === 'queued');

    const pendingQueuedEvents = recentQueuedEvents.filter((ev) => {
      const reqId = (ev.detail as any)?.requestId;
      if (reqId && finishedRequestIds.has(reqId)) {
        return false; // Already processed
      }
      const finishedTime = finishedSectionTimestamps.get(ev.sectionId);
      if (finishedTime && finishedTime >= ev.createdAt) {
        return false; // Already finished by subsequent event
      }
      return true;
    });

    const sectionIds = Array.from(new Set(pendingQueuedEvents.map((ev) => ev.sectionId)));
    const pendingSections = await this.prisma.section.findMany({
      where: { id: { in: sectionIds } },
      include: { course: true },
    });
    const sectionMap = new Map(pendingSections.map((s) => [s.id, s]));

    const mappedEnrollments = enrollments.map((e) => ({
      id: e.id,
      eventType: e.status,
      createdAt: e.enrolledAt,
      section: e.section,
    }));

    const mappedPending = pendingQueuedEvents.map((ev) => ({
      id: ev.id.toString(),
      eventType: 'queued',
      createdAt: ev.createdAt,
      section: sectionMap.get(ev.sectionId),
    }));

    return [...mappedPending, ...mappedEnrollments];
  }

  // Cancel Registration and Trigger Auto Re-allocation
  async cancelRegistration(user: any, dto: CancelRegistrationDto) {
    const enrollment = await this.prisma.enrollment.findUnique({
      where: {
        studentId_sectionId: {
          studentId: user.id,
          sectionId: dto.sectionId,
        },
      },
    });

    if (!enrollment || enrollment.status === 'cancelled') {
      throw new NotFoundException('ไม่พบข้อมูลการลงทะเบียนวิชานี้ หรือถูกยกเลิกไปแล้ว');
    }

    const wasConfirmed = enrollment.status === 'confirmed';

    // 1. Update status to cancelled in PostgreSQL. Matching on the old status
    // means only one of two simultaneous requests can free the seat.
    const { count } = await this.prisma.enrollment.updateMany({
      where: { id: enrollment.id, status: enrollment.status },
      data: { status: 'cancelled', waitlistPosition: null },
    });
    if (count === 0) {
      throw new NotFoundException('ไม่พบข้อมูลการลงทะเบียนวิชานี้ หรือถูกยกเลิกไปแล้ว');
    }

    // 2. Log audit event as cancelled
    await this.prisma.registrationEvent.create({
      data: {
        studentId: user.id,
        sectionId: dto.sectionId,
        eventType: 'cancelled',
        detail: {
          enrollmentId: enrollment.id,
          previousStatus: enrollment.status,
          cancelledAt: new Date().toISOString(),
        },
      },
    });

    this.logger.log(
      `🗑️ Registration Cancelled | StudentId: ${user.id} | SectionId: ${dto.sectionId}`,
    );

    // 3. Trigger Auto Re-allocation if previously confirmed seat was cancelled
    if (wasConfirmed) {
      return this.processWaitlistPromotion(dto.sectionId);
    }

    // Leave the Redis waitlist too, or a later free seat would be given to them.
    await this.redisService.getClient().zrem(`waitlist:${dto.sectionId}`, user.id);

    return {
      statusCode: 200,
      message: 'ยกเลิกการลงทะเบียนวิชานี้เรียบร้อยแล้ว',
      sectionId: dto.sectionId,
    };
  }

  // Auto Re-allocation Helper: Promote first waitlisted student or restore seat count in Redis
  private async processWaitlistPromotion(sectionId: string) {
    // Take students off the waitlist in order, skipping entries that are stale
    // (no longer waitlisted in PostgreSQL).
    while ((await this.redisService.zcard(`waitlist:${sectionId}`)) > 0) {
      const popped = await this.redisService.getClient().zpopmin(`waitlist:${sectionId}`, 1);

      if (popped && popped.length >= 2) {
        const promotedStudentId = popped[0];

        const enrollment = await confirmIfRoom(this.prisma, promotedStudentId, sectionId, true);
        if (enrollment === 'not-waiting') continue; // stale entry
        if (enrollment === 'full') {
          // No room after all: keep their place in line
          await this.redisService.zadd(`waitlist:${sectionId}`, Number(popped[1]), promotedStudentId);
          return {
            statusCode: 200,
            message: 'ยกเลิกการลงทะเบียนวิชานี้เรียบร้อยแล้ว',
            sectionId,
          };
        }

        // Log audit event as promoted_from_waitlist
        await this.prisma.registrationEvent.create({
          data: {
            studentId: promotedStudentId,
            sectionId,
            eventType: 'promoted_from_waitlist',
            detail: {
              enrollmentId: enrollment.id,
              promotedAt: new Date().toISOString(),
            },
          },
        });

        this.logger.log(
          `🎉 Student [${promotedStudentId}] promoted from Waitlist to Confirmed for Section [${sectionId}]`,
        );

        // Emit WebSocket Event to Promoted Student (Personal Notification)
        this.eventsGateway.sendToStudent(promotedStudentId, 'registration_result', {
          status: 'confirmed',
          promotedFromWaitlist: true,
          sectionId,
          enrollmentId: enrollment.id,
          confirmedAt: new Date().toISOString(),
        });

        return {
          statusCode: 200,
          message: 'ยกเลิกสำเร็จ และระบบได้ดึงนักศึกษาในคิวสำรองอันดับ 1 ขึ้นมาได้ที่นั่งแทนที่เรียบร้อยแล้ว',
          sectionId,
          promotedStudentId,
        };
      }
    }

    // If no waitlisted student, restore seat count in Redis
    const newRemainingSeats = await this.redisService.incr(seatKey(sectionId));

    // Emit WebSocket Event to Section Room (Live Seat Count Update)
    this.eventsGateway.sendToSection(sectionId, 'seat_count_updated', {
      sectionId,
      remainingSeats: newRemainingSeats,
    });

    return {
      statusCode: 200,
      message: 'ยกเลิกสำเร็จ คืนที่นั่งเข้าพูลเรียบร้อยแล้ว',
      sectionId,
      remainingSeats: newRemainingSeats,
    };
  }
}
