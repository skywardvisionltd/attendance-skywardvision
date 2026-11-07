export const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Widest window a page will aggregate in one request; anything longer is pulled forward. */
export const MAX_RANGE_DAYS = 92;

/** `YYYY-MM-DD` from a query string, or `null` when it is not a real calendar date. */
export function readCalendarDate(value: string | null | undefined): string | null {
  if (!value || !CALENDAR_DATE.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const instant = new Date(Date.UTC(year!, (month ?? 1) - 1, day ?? 1));
  return instant.getUTCFullYear() === year &&
    instant.getUTCMonth() === (month ?? 1) - 1 &&
    instant.getUTCDate() === day
    ? value
    : null;
}

/** Moves a calendar date by whole days without ever involving a timezone. */
export function shiftCalendarDate(calendar: string, days: number): string {
  const [year, month, day] = calendar.split("-").map(Number);
  const shifted = new Date(Date.UTC(year!, (month ?? 1) - 1, (day ?? 1) + days));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(
    shifted.getUTCDate(),
  ).padStart(2, "0")}`;
}

export function calendarDaysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000) + 1;
}

export function firstOfMonth(calendar: string): string {
  return `${calendar.slice(0, 4)}-${calendar.slice(5, 7)}-01`;
}

/** Day 0 of the next month minus one, so month lengths and leap years come from `Date`. */
export function lastOfMonth(calendar: string): string {
  const [year, month] = calendar.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year!, month ?? 1, 0)).getUTCDate();
  return `${calendar.slice(0, 7)}-${String(lastDay).padStart(2, "0")}`;
}

/** The whole calendar month holding a date — the default window on a day-centred sheet. */
export function monthWindow(calendar: string): { from: string; to: string } {
  return { from: firstOfMonth(calendar), to: lastOfMonth(calendar) };
}

/** How many whole days `value` sits before `reference`; negative means later. */
export function daysBetween(value: string, reference: string): number {
  return calendarDaysBetween(value, reference) - 1;
}

/** Plain-language position of a day against today, used by the date navigation bar. */
export function relativeDayLabel(value: string, today: string): string {
  const delta = daysBetween(value, today);
  if (delta === 0) return "Today";
  if (delta === 1) return "Yesterday";
  if (delta === -1) return "Tomorrow";
  if (delta > 1) return `${delta} days ago`;
  return `in ${Math.abs(delta)} days`;
}

/**
 * Turns raw `from` / `to` params into a range the page can both query and display, so
 * the controls always show the dates that produced the numbers. A future endpoint is pulled
 * back to today: no company day that has not arrived can hold attendance.
 */
export function resolveRange(params: {
  today: string;
  from?: string | null;
  to?: string | null;
}): { from: string; to: string; days: number } {
  const fallbackFrom = readCalendarDate(params.from) ?? params.today;
  const fallbackTo = readCalendarDate(params.to) ?? params.today;

  let from = fallbackFrom;
  let to = fallbackTo;
  if (from > to) [from, to] = [to, from];

  if (to > params.today) to = params.today;
  if (from > to) from = to;

  if (calendarDaysBetween(from, to) > MAX_RANGE_DAYS) from = shiftCalendarDate(to, -(MAX_RANGE_DAYS - 1));

  return { from, to, days: calendarDaysBetween(from, to) };
}

/** Presets shared by the attendance and reports screens, computed in the company timezone. */
export function rangePresets(today: string) {
  return [
    { label: "Today", from: today, to: today },
    { label: "Last 7 days", from: shiftCalendarDate(today, -6), to: today },
    { label: "Last 30 days", from: shiftCalendarDate(today, -29), to: today },
    { label: "This month", from: firstOfMonth(today), to: today },
  ];
}
