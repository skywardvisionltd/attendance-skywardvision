import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { companySettings } from "@/db/schema";
import { DEFAULT_TIMEZONE } from "@/lib/time";

export { WEEK_DAYS, WEEK_DAY_KEYS, type WeekDayKey } from "@/lib/week-days";

export type Settings = {
  companyName: string;
  timezone: string;
  standardCheckIn: string;
  standardCheckOut: string;
  lateGraceMinutes: number;
  workingDays: string[];
  /** Off until an administrator turns it on; installing a model is not the same as trusting it. */
  faceRecognitionEnabled: boolean;
  faceMatchThreshold: number;
  faceAmbiguityMargin: number;
  faceMaxImageSize: number;
  faceFrameIntervalMs: number;
};

const columns = {
  companyName: companySettings.companyName,
  timezone: companySettings.timezone,
  standardCheckIn: companySettings.standardCheckIn,
  standardCheckOut: companySettings.standardCheckOut,
  lateGraceMinutes: companySettings.lateGraceMinutes,
  workingDays: companySettings.workingDays,
  faceRecognitionEnabled: companySettings.faceRecognitionEnabled,
  faceMatchThreshold: companySettings.faceMatchThreshold,
  faceAmbiguityMargin: companySettings.faceAmbiguityMargin,
  faceMaxImageSize: companySettings.faceMaxImageSize,
  faceFrameIntervalMs: companySettings.faceFrameIntervalMs,
};

/** Sensible defaults until the admin writes the singleton row; never fabricated figures. */
const fallback: Settings = {
  companyName: "Skyward Vision",
  timezone: DEFAULT_TIMEZONE,
  standardCheckIn: "09:00",
  standardCheckOut: "17:00",
  lateGraceMinutes: 10,
  workingDays: ["mon", "tue", "wed", "thu", "fri"],
  faceRecognitionEnabled: false,
  faceMatchThreshold: 0.45,
  faceAmbiguityMargin: 0.06,
  faceMaxImageSize: 640,
  faceFrameIntervalMs: 900,
};

export async function getSettings(): Promise<Settings> {
  const [row] = await getDb()
    .select(columns)
    .from(companySettings)
    .where(eq(companySettings.id, 1))
    .limit(1);

  return row ?? fallback;
}
