// Same format as frontend/src/lib/schedule.ts, e.g. "จ. พ. 09:00 - 10:30 น."
const parse = (dayTime?: string | null) => {
  const time = dayTime?.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  if (!dayTime || !time) return null;
  const days = dayTime.slice(0, time.index).match(/พฤ\.|อา\.|จ\.|อ\.|พ\.|ศ\.|ส\./g);
  if (!days) return null;
  return {
    days: days as string[],
    start: Number(time[1]) * 60 + Number(time[2]),
    end: Number(time[3]) * 60 + Number(time[4]),
  };
};

export const overlaps = (a?: string | null, b?: string | null) => {
  const x = parse(a);
  const y = parse(b);
  return !!x && !!y && x.days.some((d) => y.days.includes(d)) && x.start < y.end && y.start < x.end;
};
