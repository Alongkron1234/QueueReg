/**
 * Redis is the fast gate in front of the seats; PostgreSQL has the final say.
 * Every path that rebuilds a counter or confirms a student goes through here.
 */
import type { PrismaService } from '../prisma/prisma.service';
import type { RedisService } from '../redis/redis.service';

export const seatKey = (sectionId: string) => `seat_count:${sectionId}`;

/** Capacity minus confirmed enrollments, or null if the section is gone. */
export async function freeSeats(prisma: PrismaService, sectionId: string): Promise<number | null> {
  const section = await prisma.section.findUnique({ where: { id: sectionId } });
  if (!section) return null;
  const taken = await prisma.enrollment.count({ where: { sectionId, status: 'confirmed' } });
  return Math.max(0, section.maxCapacity - taken);
}

/** Rebuild a missing counter. NX: never overwrite one that is already in use. */
export async function ensureSeatKey(prisma: PrismaService, redis: RedisService, sectionId: string) {
  if ((await redis.get(seatKey(sectionId))) !== null) return;
  const free = await freeSeats(prisma, sectionId);
  if (free !== null) await redis.getClient().set(seatKey(sectionId), free, 'NX');
}

/**
 * Confirm a student only while the section has room. The section row is locked
 * so two confirmations cannot both take the last seat.
 * With fromWaitlist, only a student who is still waiting is confirmed.
 */
export async function confirmIfRoom(
  prisma: PrismaService,
  studentId: string,
  sectionId: string,
  fromWaitlist = false,
): Promise<{ id: string } | 'full' | 'not-waiting'> {
  return prisma.$transaction(async (tx) => {
    const [section] = await tx.$queryRaw<{ max_capacity: number }[]>`
      SELECT max_capacity FROM sections WHERE id = ${sectionId}::uuid FOR UPDATE`;
    const taken = await tx.enrollment.count({ where: { sectionId, status: 'confirmed' } });
    if (!section || taken >= section.max_capacity) return 'full' as const;

    const key = { studentId_sectionId: { studentId, sectionId } };
    const confirmed = { status: 'confirmed', waitlistPosition: null };
    if (fromWaitlist) {
      const { count } = await tx.enrollment.updateMany({
        where: { studentId, sectionId, status: 'waitlisted' },
        data: confirmed,
      });
      if (count === 0) return 'not-waiting' as const;
      return (await tx.enrollment.findUnique({ where: key }))!;
    }
    return tx.enrollment.upsert({
      where: key,
      create: { studentId, sectionId, status: 'confirmed' },
      update: confirmed,
    });
  });
}
