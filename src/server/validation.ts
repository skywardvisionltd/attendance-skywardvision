import { z } from "zod";
import { WEEK_DAY_KEYS } from "@/lib/week-days";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .or(z.literal(""))
    .transform((value) => (value ? value : null));

/** 24-hour wall clock, e.g. "09:00". Stored as text and interpreted in the company timezone. */
const clockTime = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^([01]?\d|2[0-3]):([0-5]\d)$/, `${label} must look like 09:00`)
    .transform((value) => {
      const [hour, minute] = value.split(":");
      return `${String(Number(hour)).padStart(2, "0")}:${String(Number(minute)).padStart(2, "0")}`;
    });

/**
 * A profile picture is referenced, never uploaded — the app stores no image bytes. Both the
 * stored value and any link we render come out of here: a plain URL with an http(s) origin is all
 * an `<img>` or `<a>` needs, and rejecting anything else keeps `javascript:` or `file:` schemes
 * out of the attribute.
 */
function isWebUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname.includes(".");
  } catch {
    return false;
  }
}

const profileImageUrl = z
  .string()
  .trim()
  .max(500, "Image link is too long")
  .optional()
  .or(z.literal(""))
  .refine((value) => !value || isWebUrl(value), "Enter a direct image link starting with https://")
  .transform((value) => (value ? value : null));

export const employeeSchema = z.object({
  employeeCode: z
    .string()
    .trim()
    .min(1, "Employee code is required")
    .max(32, "Employee code is too long")
    .regex(/^[A-Za-z0-9._-]+$/, "Use letters, numbers, dot, dash or underscore"),
  fullName: z.string().trim().min(1, "Full name is required").max(120, "Full name is too long"),
  // References `departments.id`; the legacy free-text column is left untouched.
  departmentId: z
    .string()
    .trim()
    .uuid("Choose a department")
    .optional()
    .or(z.literal(""))
    .transform((value) => (value ? value : null)),
  designation: optionalText(80),
  email: z
    .string()
    .trim()
    .email("Enter a valid email")
    .max(160)
    .optional()
    .or(z.literal(""))
    .transform((value) => (value ? value.toLowerCase() : null)),
  phone: optionalText(32),
  photoUrl: profileImageUrl,
  // `hire_date` is a date-only column, so the value stays the picked calendar string.
  hireDate: z
    .string()
    .trim()
    .optional()
    .or(z.literal(""))
    .refine((value) => !value || /^\d{4}-\d{2}-\d{2}$/.test(value), "Choose a hire date")
    .transform((value) => (value ? value : null)),
  status: z.enum(["active", "inactive"]),
});

export type EmployeeInput = z.output<typeof employeeSchema>;

export const departmentSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Department name is required")
    .max(80, "Department name is too long"),
});

export const settingsSchema = z.object({
  companyName: z
    .string()
    .trim()
    .min(1, "Company name is required")
    .max(80, "Company name is too long"),
  timezone: z
    .string()
    .trim()
    .min(1, "Timezone is required")
    .refine((value) => {
      try {
        new Intl.DateTimeFormat("en-GB", { timeZone: value });
        return true;
      } catch {
        return false;
      }
    }, "Unknown timezone"),
  standardCheckIn: clockTime("Standard check-in"),
  standardCheckOut: clockTime("Standard check-out"),
  lateGraceMinutes: z.coerce
    .number()
    .int("Use whole minutes")
    .min(0, "Grace cannot be negative")
    .max(240, "Grace cannot exceed 240 minutes"),
  workingDays: z
    .array(z.enum(WEEK_DAY_KEYS))
    .min(1, "Select at least one working day")
    // Deduplicated and reordered so the stored array always reads Monday to Sunday.
    .transform((value) =>
      WEEK_DAY_KEYS.filter((key) => (value as string[]).includes(key))
    ),
});

export type SettingsInput = z.output<typeof settingsSchema>;

const uuid = (label: string) => z.string().trim().uuid(label);

/** The two attendance marks the scanner and the tables can submit. */
export const markSchema = z.object({
  employeeId: uuid("Choose an employee"),
  action: z.enum(["check_in", "check_out"]),
});

export const sessionRefSchema = z.object({ sessionId: uuid("Missing attendance record") });

/** The QR panel's regenerate and revoke forms carry only an employee id. */
export const employeeRefSchema = z.object({ employeeId: uuid("Missing employee") });

/**
 * A correction is only accepted with an explanation: the reason is stored on the two superseding
 * events. The wall-clock texts are resolved against the company timezone.
 */
export const correctionSchema = z.object({
  sessionId: uuid("Missing attendance record"),
  reason: z
    .string()
    .trim()
    .min(8, "Describe why this record is being corrected")
    .max(300, "Keep the reason under 300 characters"),
  checkIn: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Check-in needs a date and time"),
  checkOut: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Check-out needs a date and time")
    .optional()
    .or(z.literal("")),
});

export type CorrectionInput = z.output<typeof correctionSchema>;

/** What the camera hands the server: the raw QR text, nothing else. */
export const scanSchema = z.object({
  payload: z
    .string()
    .trim()
    .min(8, "Nothing was scanned")
    .max(200, "That does not look like a Skyward credential"),
});

/**
 * The confirm step names its action explicitly. There is no fallback: a request without a valid
 * mode is refused rather than being guessed into a check-in.
 */
export const scanActionSchema = scanSchema.extend({
  action: z.enum(["check_in", "check_out"]),
});

export const accountSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, "Username needs at least 3 characters")
    .max(40, "Username is too long")
    .regex(/^[A-Za-z0-9._-]+$/, "Use letters, numbers, dot, dash or underscore"),
  fullName: z.string().trim().min(1, "Full name is required").max(120, "Full name is too long"),
  email: z
    .string()
    .trim()
    .email("Enter a valid email")
    .max(160)
    .transform((value) => value.toLowerCase()),
});

export type AccountInput = z.output<typeof accountSchema>;

export const passwordChangeSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password"),
    newPassword: z.string().min(10, "Use at least 10 characters").max(200, "That password is too long"),
    confirmPassword: z.string().min(1, "Re-type the new password"),
  })
  .refine((value) => value.newPassword === value.confirmPassword, {
    message: "The two passwords do not match",
    path: ["confirmPassword"],
  });

export type PasswordChangeInput = z.output<typeof passwordChangeSchema>;

export const loginSchema = z.object({
  email: z.string().trim().min(1, "Email is required").email("Enter a valid email"),
  password: z.string().min(1, "Password is required"),
});

/**
 * The fields an admin can approve for the public profile, each toggled on its own. `attendance`
 * is the summary-only exception: it publishes aggregate figures, never timestamps, and it is off
 * until the admin turns it on deliberately.
 */
export const PUBLIC_PROFILE_FIELDS = [
  "displayName",
  "photograph",
  "designation",
  "department",
  "employeeCode",
  "email",
  "phone",
  "attendance",
] as const;

export type PublicProfileField = (typeof PUBLIC_PROFILE_FIELDS)[number];

/**
 * Identity and job details are public from the start; contact details are not. An admin has to
 * tick email or phone deliberately, and the attendance summary stays off until asked for.
 */
export const DEFAULT_PROFILE_VISIBILITY: Record<PublicProfileField, boolean> = {
  displayName: true,
  photograph: true,
  designation: true,
  department: true,
  employeeCode: true,
  email: false,
  phone: false,
  attendance: false,
};

export const profileVisibilitySchema = z.object(
  Object.fromEntries(
    PUBLIC_PROFILE_FIELDS.map((field) => [field, z.boolean()]),
  ) as Record<PublicProfileField, z.ZodBoolean>,
);

export type ProfileVisibilityInput = z.output<typeof profileVisibilitySchema>;

export const profileListingSchema = z.object({
  employeeId: z.string().trim().uuid("Missing employee"),
  directoryListing: z.boolean(),
});

export const profileCardQrSchema = z.object({
  employeeId: z.string().trim().uuid("Missing employee"),
  cardProfileQr: z.boolean(),
});

/**
 * Which share a password is being set on. The profile form addresses an employee; the directory is
 * a company-wide singleton, so it needs no target at all.
 */
export const profilePasswordSchema = z.object({
  employeeId: z.string().trim().uuid("Missing employee"),
  password: z
    .string()
    .trim()
    .max(200, "That password is too long")
    .optional()
    .or(z.literal("")),
});

export const directoryPasswordSchema = z.object({
  password: z
    .string()
    .trim()
    .max(200, "That password is too long")
    .optional()
    .or(z.literal("")),
});

/**
 * A shared link password is a gate against casual readers, not an account system, so it is
 * allowed to be shorter than an admin password — but never blank when being set.
 */
export const newSharePasswordSchema = z
  .string()
  .trim()
  .min(8, "Use at least 8 characters")
  .max(200, "That password is too long");

/** The admin form's password box, shaped so a rejected value lands under the field itself. */
export const sharePasswordSchema = z.object({ password: newSharePasswordSchema });

export const directorySettingsSchema = z.object({
  description: optionalText(400),
});

export type DirectorySettingsInput = z.output<typeof directorySettingsSchema>;

/**
 * The gate on a password-protected share: which share (`kind:<token row id>`, echoed by the page
 * that rendered the form) plus the typed password. Never the visitor's URL secret, so a password
 * attempt leaves no trace of a working link. The optional `readable` tail is the surface stamp for
 * the open address (`/employee/<slug>` and the site root); a private link sends the bare reference,
 * exactly as it always did. Anything else is refused before it reaches the gate.
 */
export const shareReferenceSchema = z
  .string()
  .trim()
  .regex(
    /^(profile|directory):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:readable)?$/i,
    "Unrecognised share link",
  );

export const shareUnlockSchema = z.object({
  reference: shareReferenceSchema,
  password: z.string().min(1, "Enter the password").max(200, "That password is too long"),
});

export const publicPeriodSchema = z.enum(["month", "quarter", "year", "all"]);

export type PublicPeriod = z.output<typeof publicPeriodSchema>;

export const PUBLIC_PERIODS: Record<PublicPeriod, string> = {
  month: "This month",
  quarter: "Last 90 days",
  year: "Last 12 months",
  all: "Everything recorded",
};

/** Falls back to the current month rather than the widest window: least disclosure by default. */
export function readPublicPeriod(value: string | null | undefined): PublicPeriod {
  return value && PUBLIC_PERIOD_KEYS.includes(value) ? (value as PublicPeriod) : "month";
}

const PUBLIC_PERIOD_KEYS = Object.keys(PUBLIC_PERIODS) as string[];

/** A visitor's search box. Bounded so a directory request cannot ask for an unbounded scan. */
export const publicSearchSchema = z
  .string()
  .trim()
  .max(80, "Search is too long")
  .optional()
  .or(z.literal(""));

/** The directory's GET form: free text plus one department, uuid or the `none` bucket. */
export const publicDirectoryFilterSchema = z.object({
  q: publicSearchSchema,
  department: z.string().trim().max(64).optional().or(z.literal("none")),
});

export type PublicDirectoryFilterInput = z.output<typeof publicDirectoryFilterSchema>;

// ---------------------------------------------------------------------------
// Face recognition
// ---------------------------------------------------------------------------

/**
 * The scanner's approval step carries a sealed ticket instead of an employee id. Deliberately: the
 * identity a check-in is written against has to come from something the server signed, not from a
 * field a browser could edit.
 */
export const faceApprovalSchema = z.object({
  ticket: z.string().trim().min(20, "That recognition result is no longer usable."),
  action: z.enum(["check_in", "check_out"]),
});

export const faceProfileRefSchema = z.object({
  profileId: uuid("Missing face registration"),
});

/** One capture session's worth of samples, straight from the encoder. Shape matters more than size. */
export const faceEmbeddingsSchema = z
  .array(z.array(z.number().finite()).min(8, "A captured face is too small to store"))
  .min(1, "No face samples were captured")
  .max(12, "Too many samples in one registration");

/** Cap on the serialized samples, so a request body cannot be arbitrarily large. */
export const FACE_SAMPLES_BYTE_LIMIT = 400_000;

export const faceEnrollmentSchema = z.object({
  employeeId: uuid("Choose an employee"),
  // The consent box is not decoration: enrollment refuses to write a template without it ticked.
  consentConfirmed: z.enum(["true", "on"]),
  modelId: z.string().trim().min(1, "The recognition model did not identify itself").max(80),
  modelVersion: z
    .string()
    .trim()
    .min(1, "The recognition model did not report a version")
    .max(80),
  embeddingDim: z.coerce.number().int().min(8).max(4096),
  samplesJson: z
    .string()
    .trim()
    .max(FACE_SAMPLES_BYTE_LIMIT, "The captured samples are too large to accept"),
});

/** Kept apart from `settingsSchema` so the company form never has to carry these fields. */
export const faceSettingsSchema = z.object({
  faceRecognitionEnabled: z.enum(["true", "false"]),
  faceMatchThreshold: z.coerce
    .number()
    .min(0.1, "A threshold below 0.10 would match almost anything")
    .max(0.95, "Nothing this strict will ever pass in a normal office"),
  faceAmbiguityMargin: z.coerce
    .number()
    .min(0, "Ambiguity margin cannot be negative")
    .max(0.5, "An ambiguity margin above 0.5 rejects every match"),
  faceMaxImageSize: z.coerce.number().int().min(160).max(1920),
  faceFrameIntervalMs: z.coerce.number().int().min(250).max(10_000),
});

export type FaceSettingsInput = z.output<typeof faceSettingsSchema>;

export type FieldErrors = Record<string, string[]>;

export function fieldErrors(issues: z.ZodIssue[]): FieldErrors {
  const result: FieldErrors = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? "form");
    (result[key] ??= []).push(issue.message);
  }
  return result;
}
