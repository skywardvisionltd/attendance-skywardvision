import "server-only";
import { connection } from "next/server";

export const DEFAULT_TIMEZONE = "Asia/Karachi";

/** Request-time clock. Awaits `connection()` so prerendering never reads an unstable value. */
export async function requestTime(): Promise<Date> {
  await connection();
  return new Date();
}

// Curated so the settings dropdown stays usable; any IANA zone still works if stored.
export const TIMEZONE_CHOICES = [
  "Asia/Karachi",
  "Asia/Dubai",
  "Asia/Riyadh",
  "Asia/Kolkata",
  "Asia/Dhaka",
  "Asia/Bangkok",
  "Asia/Singapore",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Istanbul",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "UTC",
] as const;

type WallClock = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

export function wallClock(timeZone: string, instant: Date): WallClock {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(instant);

  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");

  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
  };
}

function instantForWallClock(
  timeZone: string,
  target: { year: number; month: number; day: number; hour: number; minute: number },
): Date {
  const wanted = Date.UTC(target.year, target.month - 1, target.day, target.hour, target.minute);
  let guess = wanted;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const clock = wallClock(timeZone, new Date(guess));
    const observed = Date.UTC(clock.year, clock.month - 1, clock.day, clock.hour, clock.minute);
    if (observed === wanted) break;
    guess += wanted - observed;
  }

  return new Date(guess);
}

/**
 * Reads a `datetime-local` style value ("2026-11-07T09:15") as company-wall-clock time and returns
 * the UTC instant it names. Corrections are entered in the company timezone, never the browser's.
 */
export function instantFromClockText(timeZone: string, value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(value.trim());
  if (!match) return null;

  const target = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
  };
  if (target.month < 1 || target.month > 12 || target.day < 1 || target.day > 31) return null;
  if (target.hour > 23 || target.minute > 59) return null;

  const instant = instantForWallClock(timeZone, target);
  // Reject a value that names a moment which does not exist in that zone (a DST gap).
  const clock = wallClock(timeZone, instant);
  return clock.day === target.day && clock.hour === target.hour && clock.minute === target.minute
    ? instant
    : null;
}

/** The inverse: a stored instant as the text a `datetime-local` input expects. */
export function clockInputValue(instant: Date | null, timeZone: string): string {
  if (!instant) return "";
  const clock = wallClock(timeZone, instant);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${clock.year}-${pad(clock.month)}-${pad(clock.day)}T${pad(clock.hour)}:${pad(clock.minute)}`;
}

/** UTC instants that bracket the company-timezone calendar day holding `instant`. */
export function dayBounds(timeZone: string, instant: Date): { start: Date; end: Date } {
  const clock = wallClock(timeZone, instant);
  const nextDay = new Date(Date.UTC(clock.year, clock.month - 1, clock.day + 1));

  return {
    start: instantForWallClock(timeZone, { ...clock, hour: 0, minute: 0 }),
    end: instantForWallClock(timeZone, {
      year: nextDay.getUTCFullYear(),
      month: nextDay.getUTCMonth() + 1,
      day: nextDay.getUTCDate(),
      hour: 0,
      minute: 0,
    }),
  };
}

const formatters = new Map<string, Intl.DateTimeFormat>();

export function formatInstant(instant: Date, timeZone: string): string {
  const key = `${timeZone}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hourCycle: "h23",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    formatters.set(key, formatter);
  }
  return formatter.format(instant);
}

export function formatDay(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(instant);
}

export function formatClock(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).format(instant);
}

/**
 * The company-local calendar date holding an instant, as `YYYY-MM-DD`. Matches the
 * `to_char(... at time zone ...)` bucket used by the attendance session queries.
 */
export function companyDayOf(timeZone: string, instant: Date): string {
  const clock = wallClock(timeZone, instant);
  return `${clock.year}-${String(clock.month).padStart(2, "0")}-${String(clock.day).padStart(2, "0")}`;
}

/** Minutes elapsed in the company-local day — used to compare against shift start. */
export function minutesIntoDay(instant: Date, timeZone: string): number {
  const clock = wallClock(timeZone, instant);
  return clock.hour * 60 + clock.minute;
}

/** "09:15" -> 555. Returns null for anything that is not a wall-clock time. */
export function parseClockMinutes(value: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * `hire_date` is stored as a naive timestamp, so Drizzle hands back "2026-08-11T00:00:00".
 * Reading the calendar part directly keeps a hire date from drifting a day when the
 * runtime or company timezone changes.
 */
export function calendarDateOf(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const raw = typeof value === "string" ? value : value.toISOString();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

export function formatCalendarDate(
  value: string | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = { day: "2-digit", month: "short", year: "numeric" },
): string {
  const calendar = calendarDateOf(value);
  if (!calendar) return "Not set";
  const [year, month, day] = calendar.split("-").map(Number);
  // Built from parts in UTC so the label never shifts, then formatted without a zone.
  const instant = new Date(Date.UTC(year!, (month ?? 1) - 1, day ?? 1));
  return new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(instant);
}

const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

export function weekdayKey(instant: Date, timeZone: string): string {
  const abbreviation = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short" })
    .format(instant)
    .slice(0, 3)
    .toLowerCase();

  return (WEEKDAY_KEYS as readonly string[]).includes(abbreviation) ? abbreviation : "";
}

export function formatDuration(totalMinutes: number | null): string {
  if (totalMinutes == null || !Number.isFinite(totalMinutes) || totalMinutes <= 0) return "—";
  const minutes = Math.round(totalMinutes);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  return `${hours}h ${String(rest).padStart(2, "0")}m`;
}

/** UTC instants bracketing an inclusive company-local date range, e.g. 2026-11-01 → 2026-11-06. */
export function rangeBounds(
  timeZone: string,
  fromCalendar: string,
  toCalendar: string,
): { start: Date; end: Date } {
  const parse = (value: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return null;
    return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  };

  const from = parse(fromCalendar) ?? parse(toCalendar);
  const to = parse(toCalendar) ?? parse(fromCalendar);
  if (!from || !to) {
    const bounds = dayBounds(timeZone, new Date());
    return bounds;
  }

  const start = instantForWallClock(timeZone, { ...from, hour: 0, minute: 0 });
  const endDay = new Date(Date.UTC(to.year, to.month - 1, to.day + 1, 12));
  const end = instantForWallClock(timeZone, {
    year: endDay.getUTCFullYear(),
    month: endDay.getUTCMonth() + 1,
    day: endDay.getUTCDate(),
    hour: 0,
    minute: 0,
  });

  return { start, end };
}

