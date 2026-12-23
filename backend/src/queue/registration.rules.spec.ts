import { RegistrationProcessor } from './registration.processor';
import { RegistrationsService } from '../registrations/registrations.service';

const job: any = {
  id: 'r1',
  data: { requestId: 'r1', studentId: 'me', sectionId: 's-new', yearLevel: 2, timestamp: new Date().toISOString() },
};
const target = { id: 's-new', courseId: 'c-new', course: { courseCode: 'CS999', credits: 3 } };
const enrolled = (courseId: string, credits: number) => ({ section: { courseId, course: { credits } } });

function worker(active: unknown[]) {
  const prisma: any = {
    enrollment: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue(active),
      upsert: jest.fn().mockResolvedValue({ id: 'e1' }),
      count: jest.fn().mockResolvedValue(0),
    },
    $queryRaw: jest.fn().mockResolvedValue([{ max_capacity: 5 }]),
    $transaction: jest.fn((work) => work(prisma)),
    section: { findUnique: jest.fn().mockResolvedValue(target) },
    registrationEvent: { create: jest.fn() },
  };
  const redis: any = { decr: jest.fn().mockResolvedValue(1), get: jest.fn().mockResolvedValue('2') };
  const events: any = { sendToStudent: jest.fn(), sendToSection: jest.fn() };
  return { processor: new RegistrationProcessor(prisma, redis, events), redis };
}

describe('registration rules', () => {
  it('rejects a second section of the same course without taking a seat', async () => {
    const { processor, redis } = worker([enrolled('c-new', 3)]);
    await expect(processor.process(job)).resolves.toMatchObject({ status: 'rejected' });
    expect(redis.decr).not.toHaveBeenCalled();
  });

  it('rejects going over 12 credits', async () => {
    const { processor, redis } = worker([enrolled('a', 10)]);
    await expect(processor.process(job)).resolves.toMatchObject({ status: 'rejected' });
    expect(redis.decr).not.toHaveBeenCalled();
  });

  it('accepts exactly 12 credits', async () => {
    const { processor } = worker([enrolled('a', 9)]);
    await expect(processor.process(job)).resolves.toMatchObject({ status: 'confirmed' });
  });
});

describe('waitlist cancellation', () => {
  function service(statuses: Record<string, string>, queue: string[]) {
    const client = {
      zrem: jest.fn(),
      zpopmin: jest.fn().mockImplementation(async () => [queue.shift(), '1']),
    };
    const redis: any = {
      getClient: () => client,
      zcard: jest.fn().mockImplementation(async () => queue.length),
      incr: jest.fn().mockResolvedValue(1),
    };
    const prisma: any = {
      enrollment: {
        findUnique: jest.fn().mockImplementation(async ({ where }) => {
          const id = where.studentId_sectionId.studentId;
          return statuses[id] ? { id: `e-${id}`, status: statuses[id] } : null;
        }),
        updateMany: jest.fn().mockImplementation(async ({ where }) => ({
          count: where.id || statuses[where.studentId] === 'waitlisted' ? 1 : 0,
        })),
        count: jest.fn().mockResolvedValue(0),
      },
      registrationEvent: { create: jest.fn() },
      $queryRaw: jest.fn().mockResolvedValue([{ max_capacity: 5 }]),
      $transaction: jest.fn((work) => work(prisma)),
    };
    const events: any = { sendToStudent: jest.fn(), sendToSection: jest.fn() };
    return { service: new RegistrationsService(prisma, redis, events, {} as any), client, redis };
  }

  it('removes a waitlisted student from the Redis queue', async () => {
    const { service: s, client } = service({ me: 'waitlisted' }, []);
    await s.cancelRegistration({ id: 'me' }, { sectionId: 's1' });
    expect(client.zrem).toHaveBeenCalledWith('waitlist:s1', 'me');
  });

  it('never promotes someone who already cancelled', async () => {
    const { service: s } = service({ me: 'confirmed', gone: 'cancelled', next: 'waitlisted' }, ['gone', 'next']);
    await expect(s.cancelRegistration({ id: 'me' }, { sectionId: 's1' })).resolves.toMatchObject({
      promotedStudentId: 'next',
    });
  });

  it('frees the seat when only stale entries remain', async () => {
    const { service: s, redis } = service({ me: 'confirmed', gone: 'cancelled' }, ['gone']);
    await s.cancelRegistration({ id: 'me' }, { sectionId: 's1' });
    expect(redis.incr).toHaveBeenCalledWith('seat_count:s1');
  });
});
