// Mirrors MAX_CREDITS in backend/src/queue/registration.processor.ts.
export const MAX_CREDITS = 12;

export const DAYS = [
  { key: 'จ.', label: 'จันทร์' },
  { key: 'อ.', label: 'อังคาร' },
  { key: 'พ.', label: 'พุธ' },
  { key: 'พฤ.', label: 'พฤหัสบดี' },
  { key: 'ศ.', label: 'ศุกร์' },
  { key: 'ส.', label: 'เสาร์' },
  { key: 'อา.', label: 'อาทิตย์' },
];

export interface Slot {
  days: string[];
  start: number; // minutes after midnight
  end: number;
}

// Parses strings such as "จ. พ. 09:00 - 10:30 น.".
export const parseDayTime = (dayTime?: string): Slot | null => {
  const time = dayTime?.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  if (!dayTime || !time) return null;
  const tokens = dayTime.slice(0, time.index).match(/พฤ\.|อา\.|จ\.|อ\.|พ\.|ศ\.|ส\./g);
  if (!tokens) return null;
  return {
    days: tokens,
    start: Number(time[1]) * 60 + Number(time[2]),
    end: Number(time[3]) * 60 + Number(time[4]),
  };
};

export const overlaps = (a?: string, b?: string) => {
  const x = parseDayTime(a);
  const y = parseDayTime(b);
  return !!x && !!y && x.days.some((d) => y.days.includes(d)) && x.start < y.end && y.start < x.end;
};

export interface MyEnrollment {
  id: string;
  sectionId: string;
  status: 'confirmed' | 'waitlisted';
  waitlistPosition?: number;
  section: {
    id: string;
    sectionCode: string;
    courseId: string;
    instructorName?: string;
    dayTime?: string;
    course: { courseCode: string; courseName: string; credits: number };
  };
}

export const creditsOf = (items: MyEnrollment[]) =>
  items.reduce((sum, e) => sum + e.section.course.credits, 0);
