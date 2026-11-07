/** Monday first: the order the settings form lists, stores and re-sorts by. */
export const WEEK_DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

export type WeekDayKey = (typeof WEEK_DAY_KEYS)[number];

export type WeekDay = { key: WeekDayKey; label: string; short: string };

/** Shared by the settings form (client) and the queries that interpret a working day (server). */
export const WEEK_DAYS: WeekDay[] = [
  { key: "mon", label: "Monday", short: "Mon" },
  { key: "tue", label: "Tuesday", short: "Tue" },
  { key: "wed", label: "Wednesday", short: "Wed" },
  { key: "thu", label: "Thursday", short: "Thu" },
  { key: "fri", label: "Friday", short: "Fri" },
  { key: "sat", label: "Saturday", short: "Sat" },
  { key: "sun", label: "Sunday", short: "Sun" },
];
