export interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

export const OLDEST_AGE = 120;

const DAY_FIRST = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/;
const YEAR_FIRST = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A day that exists, is not in the future and at most 120 years ago. Day first, as printed in India. */
export function parseBirthDate(text: string, today: Date): CalendarDate | null {
  const dayFirst = DAY_FIRST.exec(text.trim());
  const yearFirst = YEAR_FIRST.exec(text.trim());
  const [day, month, year] = dayFirst
    ? [dayFirst[1], dayFirst[2], dayFirst[3]].map(Number)
    : yearFirst
      ? [yearFirst[3], yearFirst[2], yearFirst[1]].map(Number)
      : [];
  if (day === undefined || month === undefined || year === undefined) return null;
  const date = { year, month, day };
  const age = exists(date) ? ageOn(date, today) : -1;
  return age >= 0 && age <= OLDEST_AGE ? date : null;
}

/** Full years on `today`, by the device's calendar. Born on 29 February: a year older on 1 March. */
export function ageOn({ year, month, day }: CalendarDate, today: Date): number {
  const monthNow = today.getMonth() + 1;
  const hadBirthday = monthNow > month || (monthNow === month && today.getDate() >= day);
  return today.getFullYear() - year - (hadBirthday ? 0 : 1);
}

/** DD/MM/YYYY, the one spelling in which birth dates are kept. */
export function formatDate({ year, month, day }: CalendarDate): string {
  return [pad(day, 2), pad(month, 2), pad(year, 4)].join('/');
}

function exists({ year, month, day }: CalendarDate): boolean {
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}
