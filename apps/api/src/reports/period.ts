/** Jakarta calendar days as "YYYY-MM-DD", both ends included. */
export interface Period { from: string; to: string }

const jakartaDay = (at: Date) => new Date(at.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
const monthEnd = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

export const daysIn = (p: Period) => Math.max(0, (Date.parse(p.to) - Date.parse(p.from)) / 86_400_000 + 1);

/**
 * The days a report covers, and the days it is fairly compared with: the same number of days just before, or for a
 * month the month before it. A month still running is compared with the same dates, not with a whole month.
 */
export function reportPeriod(q: { days: number; month?: string }, now = new Date()): { period: Period; previous: Period } {
  const today = jakartaDay(now);
  if (!q.month) {
    const from = addDays(today, 1 - q.days);
    return { period: { from, to: today }, previous: { from: addDays(from, -q.days), to: addDays(from, -1) } };
  }
  const from = `${q.month}-01`;
  const end = monthEnd(q.month);
  const to = end < today ? end : today;
  const before = addDays(from, -1);
  const sameDate = `${before.slice(0, 7)}-${to.slice(8)}`;
  return { period: { from, to }, previous: { from: `${before.slice(0, 7)}-01`, to: to === end || sameDate > before ? before : sameDate } };
}
