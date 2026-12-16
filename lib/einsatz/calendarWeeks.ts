// Calendar weeks for the admin Einsatzplan (KW filter, Auslastung).
// ISO 8601 weeks as used in Austria: weeks start on Monday, KW 1 is the week
// that contains 4 January. Labels carry the year ("KW 1/2027 (04.01.-10.01.)")
// so a week is unambiguous across the turn of the year.
// All arithmetic runs on UTC dates built from calendar days, so the browser's
// time zone and daylight saving time cannot shift a day.

export type PlanningWeek = {
  label: string;
  week: number;
  year: number;
  start: string; // YYYY-MM-DD, Monday
  end: string; // YYYY-MM-DD, Sunday
};

const DAY = 24 * 60 * 60 * 1000;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const utcDay = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day));
const pad = (n: number) => String(n).padStart(2, '0');

/** Calendar day of a local Date (what the user sees on the wall calendar). */
export function localDay(date: Date): Date {
  return utcDay(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/** ISO week number and week-year of a calendar day (UTC date). */
export function isoWeekOf(day: Date): { week: number; year: number } {
  const thursday = new Date(day.getTime() + (3 - ((day.getUTCDay() + 6) % 7)) * DAY);
  const year = thursday.getUTCFullYear();
  const week = 1 + Math.floor((thursday.getTime() - utcDay(year, 1, 1).getTime()) / (7 * DAY));
  return { week, year };
}

/** Monday of ISO week `week` in week-year `year`. */
export function isoWeekMonday(year: number, week: number): Date {
  const jan4 = utcDay(year, 1, 4);
  const mondayWeek1 = new Date(jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * DAY);
  return new Date(mondayWeek1.getTime() + (week - 1) * 7 * DAY);
}

function weekAt(monday: Date): PlanningWeek {
  const sunday = new Date(monday.getTime() + 6 * DAY);
  const { week, year } = isoWeekOf(monday);
  const short = (d: Date) => `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.`;
  return {
    label: `KW ${week}/${year} (${short(monday)}-${short(sunday)})`,
    week,
    year,
    start: isoDay(monday),
    end: isoDay(sunday),
  };
}

/**
 * Weeks offered for planning: from the current week up to the end of the
 * following year, and further if Einsätze are already planned beyond that.
 * Past weeks are not offered (past days stay reachable via the date range).
 */
export function planningWeeks(today: Date = new Date(), lastPlannedDay?: string | null): PlanningWeek[] {
  const day = localDay(today);
  const start = isoWeekMonday(isoWeekOf(day).year, isoWeekOf(day).week);
  let last = utcDay(day.getUTCFullYear() + 1, 12, 31);
  if (lastPlannedDay && /^\d{4}-\d{2}-\d{2}$/.test(lastPlannedDay)) {
    const planned = new Date(`${lastPlannedDay}T00:00:00Z`);
    if (planned > last) last = planned;
  }
  const weeks: PlanningWeek[] = [];
  for (let monday = start; monday <= last; monday = new Date(monday.getTime() + 7 * DAY)) {
    weeks.push(weekAt(monday));
  }
  return weeks;
}

/** Short form for pills and buttons: "KW 1/2027". */
export function weekShortLabel(label: string): string {
  return label.split(' (')[0];
}

/**
 * Date range of a week label. Understands the current format
 * ("KW 1/2027 (04.01.-10.01.)") and the previous one without a year
 * ("KW 41 (13.10-19.10)"), which meant the current calendar year.
 */
export function weekRangeFromLabel(label: string, today: Date = new Date()): { start: string; end: string } | null {
  const current = label.match(/KW\s*(\d{1,2})\/(\d{4})/);
  if (current) {
    const week = Number(current[1]);
    const year = Number(current[2]);
    if (week < 1 || week > 53) return null;
    const monday = isoWeekMonday(year, week);
    if (isoWeekOf(monday).year !== year) return null; // e.g. KW 53 in a 52-week year
    return { start: isoDay(monday), end: isoDay(new Date(monday.getTime() + 6 * DAY)) };
  }
  const legacy = label.match(/\((\d{2})\.(\d{2})\.?-(\d{2})\.(\d{2})\.?\)/);
  if (legacy) {
    const [, startDay, startMonth, endDay, endMonth] = legacy;
    const year = today.getFullYear();
    const endYear = Number(endMonth) < Number(startMonth) ? year + 1 : year;
    return { start: `${year}-${startMonth}-${startDay}`, end: `${endYear}-${endMonth}-${endDay}` };
  }
  return null;
}
