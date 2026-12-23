/**
 * Seat safety against a real PostgreSQL and Redis. Skipped unless
 * TEST_DATABASE_URL points at a throwaway database: every table is emptied.
 */
import Redis from 'ioredis';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CoursesService } from '../courses/courses.service';
import { RegistrationsService } from '../registrations/registrations.service';
import { RegistrationProcessor } from './registration.processor';

const url = process.env.TEST_DATABASE_URL;
const run = url && /_test(\?|$)/.test(url) ? describe : describe.skip;

run('seat safety (real database)', () => {
  let prisma: PrismaService;
  let client: Redis;
  let courses: CoursesService;
  let registrations: RegistrationsService;
  let worker: RegistrationProcessor;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    prisma = new PrismaService();
    await prisma.$connect();
    client = new Redis({ db: 15 });
    const redis = Object.assign(new RedisService({} as any), { client });
    const events: any = { sendToStudent: jest.fn(), sendToSection: jest.fn(), broadcast: jest.fn() };
    courses = new CoursesService(prisma, redis, events);
    registrations = new RegistrationsService(prisma, redis, events, {} as any);
    worker = new RegistrationProcessor(prisma, redis, events);
  });

  beforeEach(async () => {
    await client.flushdb();
    await prisma.registrationEvent.deleteMany();
    await prisma.enrollment.deleteMany();
    await prisma.section.deleteMany();
    await prisma.course.deleteMany();
    await prisma.student.deleteMany();
  });

  afterAll(async () => {
    await prisma.$disconnect();
    client.disconnect();
  });

  async function makeSection(capacity: number) {
    const course = await prisma.course.create({
      data: { courseCode: 'T1', courseName: 'Test', credits: 3 },
    });
    const section = await prisma.section.create({
      data: {
        courseId: course.id,
        sectionCode: '01',
        maxCapacity: capacity,
        registrationOpenAt: new Date(Date.now() - 60_000),
        registrationCloseAt: new Date(Date.now() + 60_000),
      },
    });
    await client.set(`seat_count:${section.id}`, capacity);
    return section.id;
  }

  async function makeStudent() {
    const code = randomUUID().slice(0, 12);
    const student = await prisma.student.create({
      data: { studentCode: code, fullName: code, email: `${code}@t.test`, passwordHash: 'x', yearLevel: 1 },
    });
    return student.id;
  }

  const register = (studentId: string, sectionId: string) =>
    worker.process({
      id: 'job',
      data: { requestId: randomUUID(), studentId, sectionId, yearLevel: 1, timestamp: new Date().toISOString() },
    } as any);

  const confirmed = (sectionId: string) =>
    prisma.enrollment.count({ where: { sectionId, status: 'confirmed' } });
  const free = async (sectionId: string) => Number(await client.get(`seat_count:${sectionId}`));

  it('pre-load does not give away seats that are already taken', async () => {
    const id = await makeSection(1);
    await register(await makeStudent(), id);
    await courses.preloadSectionSeats(id);
    expect(await free(id)).toBe(0);
  });

  it('a lost Redis key is rebuilt from the database', async () => {
    const id = await makeSection(2);
    await register(await makeStudent(), id);
    await client.del(`seat_count:${id}`);
    await expect(register(await makeStudent(), id)).resolves.toMatchObject({ status: 'confirmed' });
    expect(await free(id)).toBe(0);
  });

  it('never exceeds capacity even when the Redis counter is wrong', async () => {
    const id = await makeSection(1);
    await client.set(`seat_count:${id}`, 5);
    for (let i = 0; i < 3; i++) await register(await makeStudent(), id);
    expect(await confirmed(id)).toBe(1);
    expect(await free(id)).toBe(0);
  });

  it('returns the seat when saving the enrollment fails', async () => {
    const id = await makeSection(1);
    await expect(register(randomUUID(), id)).rejects.toThrow(); // unknown student
    expect(await free(id)).toBe(1);
  });

  it('frees one seat when the same enrollment is cancelled twice at once', async () => {
    const id = await makeSection(2);
    const student = await makeStudent();
    await register(student, id);
    await Promise.allSettled(
      [1, 2].map(() => registrations.cancelRegistration({ id: student }, { sectionId: id })),
    );
    expect(await free(id)).toBe(2);
  });
});
