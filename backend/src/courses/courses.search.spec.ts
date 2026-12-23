import { CoursesService } from './courses.service';

const section = (id: string, dayTime: string, maxCapacity = 5) => ({ id, dayTime, maxCapacity });
const courses = [
  { id: 'a', sections: [section('a1', 'จ. 09:00 - 10:30 น.')] },
  { id: 'b', sections: [section('b1', 'จ. 10:00 - 11:00 น.')] },
  { id: 'c', sections: [section('c1', 'อ. 09:00 - 10:30 น.')] },
];

function service(counts: (string | null)[]) {
  const prisma: any = {
    course: { findMany: jest.fn().mockResolvedValue(courses) },
    section: { findUnique: jest.fn().mockResolvedValue({ maxCapacity: 5 }) },
    enrollment: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([{ section: { courseId: 'a', dayTime: 'จ. 09:00 - 10:30 น.' } }]),
    },
  };
  const redis: any = { getClient: () => ({ mget: jest.fn().mockResolvedValue(counts) }) };
  return new CoursesService(prisma, redis, {} as any);
}

const query = { q: '', filter: 'all' as const, page: 1, limit: 2 };

describe('course search', () => {
  it('paginates and reports the full total', async () => {
    const result = await service(['1', '1', '1']).searchCourses('me', { ...query, page: 2 });
    expect(result.total).toBe(3);
    expect(result.items.map((c) => c.id)).toEqual(['c']);
  });

  it('keeps only courses with a free seat, using capacity when Redis has no count', async () => {
    const result = await service(['0', '-2', null]).searchCourses('me', { ...query, filter: 'available' });
    expect(result.items.map((c) => c.id)).toEqual(['c']);
    expect(result.items[0].sections[0].remainingSeats).toBe(5);
  });

  it('hides my courses and courses that clash with them', async () => {
    const result = await service(['1', '1', '1']).searchCourses('me', { ...query, filter: 'noclash' });
    expect(result.items.map((c) => c.id)).toEqual(['c']);
  });
});
