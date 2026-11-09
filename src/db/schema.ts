import {
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  smallint,
  text,
  timestamp,
  boolean,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const employeeStatus = pgEnum("employee_status", ["active", "inactive"]);

export const attendanceEventType = pgEnum("attendance_event_type", [
  "check_in",
  "check_out",
]);

/** A session is the one check-in / check-out pair an employee accumulates in a company day. */
export const attendanceSessionStatus = pgEnum("attendance_session_status", [
  "open",
  "complete",
]);

/**
 * How a session was produced: a scanned credential, the admin typing a search result, or an
 * approved face match. All three write the same `attendance_sessions` row; the value only records
 * which door the person came through.
 */
export const attendanceSource = pgEnum("attendance_source", ["qr", "manual", "face"]);

/**
 * State of one employee's face registration. A person with no row at all is simply "not
 * registered" — that is the absence of a record, so it is never stored as a status. `pending` and
 * `failed` are enrollment attempts that did not produce a usable template; `disabled` keeps the
 * template on file but stops it being matched.
 */
export const faceProfileStatus = pgEnum("face_profile_status", [
  "registered",
  "pending",
  "failed",
  "disabled",
]);

/**
 * Outcome of one recognition attempt, including the ones that produced no attendance. `employee_id`
 * is null for every result except `matched`, so a failed attempt can never be read as an identity.
 */
export const faceRecognitionResult = pgEnum("face_recognition_result", [
  "matched",
  "unknown",
  "ambiguous",
  "low_confidence",
  "multiple_faces",
  "quality_rejected",
]);

/** Which side of a share link a `share_tokens` row opens. */
export const shareKind = pgEnum("share_kind", ["profile", "directory"]);

/**
 * Publication state of an employee's public profile. `draft` covers both "never published" and
 * "deliberately unpublished again": the link stops resolving, and `unpublished_at` records when.
 */
export const publicProfileStatus = pgEnum("public_profile_status", [
  "draft",
  "published",
  "revoked",
]);

export const admins = pgTable(
  "admins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    username: text("username").notNull(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    fullName: text("full_name").notNull(),
    // Bumped whenever credentials change so previously issued cookies stop matching.
    sessionVersion: integer("session_version").notNull().default(0),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("admins_username_unique").on(table.username),
    uniqueIndex("admins_email_unique").on(table.email),
  ],
);

export const companySettings = pgTable(
  "company_settings",
  {
    id: smallint("id").primaryKey().default(1).notNull(),
    companyName: text("company_name").notNull(),
    // All attendance timestamps are stored in UTC and rendered in this zone.
    timezone: text("timezone").notNull().default("Asia/Karachi"),
    // Wall-clock attendance preferences, interpreted in `timezone`.
    standardCheckIn: text("standard_check_in").notNull().default("09:00"),
    standardCheckOut: text("standard_check_out").notNull().default("17:00"),
    lateGraceMinutes: integer("late_grace_minutes").notNull().default(10),
    workingDays: text("working_days")
      .array()
      .notNull()
      .default(["mon", "tue", "wed", "thu", "fri"]),
    // Face recognition ships switched off. Nothing about installing a model turns it on by itself.
    faceRecognitionEnabled: boolean("face_recognition_enabled").notNull().default(false),
    // Lowest cosine similarity an approval dialog may open on. A starting value, not a calibrated
    // one — see docs/face-recognition.md before treating a match above it as an identity.
    faceMatchThreshold: real("face_match_threshold").notNull().default(0.45),
    // How far the best candidate must stand clear of the runner-up, or the attempt is ambiguous.
    faceAmbiguityMargin: real("face_ambiguity_margin").notNull().default(0.06),
    // Frames are downscaled to this square before anything is encoded, both ways.
    faceMaxImageSize: integer("face_max_image_size").notNull().default(640),
    // Shortest gap between two recognition requests from one scanner.
    faceFrameIntervalMs: integer("face_frame_interval_ms").notNull().default(900),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("company_settings_singleton").on(table.id)],
);

export const departments = pgTable(
  "departments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("departments_name_unique").on(table.name)],
);

export const employees = pgTable(
  "employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeCode: text("employee_code").notNull(),
    fullName: text("full_name").notNull(),
    // Legacy free-text department kept for record preservation; `departmentId` is the source of truth.
    department: text("department"),
    departmentId: uuid("department_id").references(() => departments.id, {
      onDelete: "set null",
    }),
    designation: text("designation"),
    email: text("email"),
    phone: text("phone"),
    photoUrl: text("photo_url"),
    // Date-only value; `mode: "string"` keeps it a calendar date instead of shifting it
    // through the server's local timezone the way a parsed Date would.
    hireDate: timestamp("hire_date", { withTimezone: false, mode: "string" }),
    status: employeeStatus("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("employees_code_unique").on(table.employeeCode),
    index("employees_status_idx").on(table.status),
    index("employees_department_id_idx").on(table.departmentId),
  ],
);

/**
 * Every public address a person has ever had, keyed by the slug itself. A row retires — it is never
 * deleted — so an old shared `/employee/...` address can still find the person it belonged to and
 * be forwarded to their current one. One slug is active (`retired_at` null) per employee at a time.
 */
export const employeeSlugs = pgTable(
  "employee_slugs",
  {
    slug: text("slug").primaryKey(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    retiredAt: timestamp("retired_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    index("employee_slugs_employee_idx").on(table.employeeId),
    uniqueIndex("employee_slugs_one_active_per_employee")
      .on(table.employeeId)
      .where(sql`${table.retiredAt} is null`),
  ],
);

/**
 * Rotable credential backing each employee's QR code; a row is live while `revokedAt` is null.
 * The scanned secret is never stored in the clear: `tokenHash` is the lookup verifier and the
 * token itself is only kept sealed under `QR_CREDENTIAL_KEY`, so the same QR can be redrawn.
 */
export const qrCredentials = pgTable(
  "qr_credentials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    tokenCiphertext: text("token_ciphertext").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    issuedAt: timestamp("issued_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("qr_credentials_token_hash_unique").on(table.tokenHash),
    index("qr_credentials_employee_idx").on(table.employeeId),
    uniqueIndex("qr_credentials_one_live_per_employee")
      .on(table.employeeId)
      .where(sql`${table.revokedAt} is null`),
  ],
);

/**
 * One employee's face registration. The template *is* the biometric, so it is stored only sealed
 * under `FACE_TEMPLATE_KEY`: the clear text never reaches this table, a client payload or a log
 * line. One row per employee, holding every sample that produced the registration — that is what
 * lets a re-registration replace the whole identity at once instead of leaving a second one
 * beside it. Deleting destroys the row rather than marking it; a biometric that is still readable
 * has not been revoked.
 */
export const employeeFaceProfiles = pgTable(
  "employee_face_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** Sealed JSON array of normalized embeddings. Null while an attempt is pending or failed. */
    templateCiphertext: text("template_ciphertext"),
    templateIv: text("template_iv"),
    templateTag: text("template_tag"),
    // Length of one embedding, so a model change shows up as a mismatch instead of a wrong match.
    embeddingDim: integer("embedding_dim"),
    modelId: text("model_id"),
    modelVersion: text("model_version"),
    status: faceProfileStatus("status").notNull().default("pending"),
    sampleCount: integer("sample_count").notNull().default(0),
    // Detection scores and capture conditions only — never an image, never an embedding.
    quality: jsonb("quality").notNull().default({}),
    /** When the admin confirmed the employee was informed, written before any template exists. */
    consentConfirmedAt: timestamp("consent_confirmed_at", {
      withTimezone: true,
      mode: "date",
    }),
    enrolledByAdminId: uuid("enrolled_by_admin_id").references(() => admins.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    registeredAt: timestamp("registered_at", { withTimezone: true, mode: "date" }),
    disabledAt: timestamp("disabled_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("employee_face_profiles_employee_unique").on(table.employeeId),
    index("employee_face_profiles_status_idx").on(table.status),
  ],
);

/**
 * The check-in / check-out pair for one employee in one company-local work date. This is the
 * current-state projection; `attendance_events` stays the append-only history behind it.
 */
export const attendanceSessions = pgTable(
  "attendance_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    // Calendar date in the company timezone at the moment of check-in. Never re-derived.
    workDate: date("work_date").notNull(),
    status: attendanceSessionStatus("status").notNull().default("open"),
    // Captured at check-in against then-current settings, so a later grace change is honest.
    late: boolean("late").notNull().default(false),
    source: attendanceSource("source").notNull().default("manual"),
    checkInAt: timestamp("check_in_at", { withTimezone: true, mode: "date" }).notNull(),
    checkOutAt: timestamp("check_out_at", { withTimezone: true, mode: "date" }),
    durationSeconds: integer("duration_seconds"),
    checkInCredentialId: uuid("check_in_credential_id").references(() => qrCredentials.id, {
      onDelete: "set null",
    }),
    checkInAdminId: uuid("check_in_admin_id").references(() => admins.id, {
      onDelete: "set null",
    }),
    checkOutAdminId: uuid("check_out_admin_id").references(() => admins.id, {
      onDelete: "set null",
    }),
    correctedAt: timestamp("corrected_at", { withTimezone: true, mode: "date" }),
    correctedByAdminId: uuid("corrected_by_admin_id").references(() => admins.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // One session per employee per work date: the database, not the UI, rejects the second scan.
    uniqueIndex("attendance_sessions_employee_day_unique").on(
      table.employeeId,
      table.workDate,
    ),
    index("attendance_sessions_day_idx").on(table.workDate),
    index("attendance_sessions_employee_check_in_idx").on(table.employeeId, table.checkInAt),
    index("attendance_sessions_status_idx").on(table.status),
  ],
);

export const attendanceEvents = pgTable(
  "attendance_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").references(() => attendanceSessions.id, {
      onDelete: "set null",
    }),
    qrCredentialId: uuid("qr_credential_id").references(() => qrCredentials.id, {
      onDelete: "set null",
    }),
    adminId: uuid("admin_id").references(() => admins.id, { onDelete: "set null" }),
    type: attendanceEventType("type").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    // Set on a superseding event written by a correction; the event it replaces stays live.
    correctsEventId: uuid("corrects_event_id").references(
      (): AnyPgColumn => attendanceEvents.id,
      { onDelete: "set null" },
    ),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("attendance_events_employee_occurred_idx").on(
      table.employeeId,
      table.occurredAt,
    ),
    index("attendance_events_occurred_idx").on(table.occurredAt),
    index("attendance_events_session_idx").on(table.sessionId),
  ],
);

/**
 * Every recognition attempt the scanner made, including the ones that produced no attendance. The
 * sessions table already records a successful face check-in; this records the attempts that never
 * became one — an unknown face, a match inside the ambiguity margin, two people in frame. No
 * template, embedding or frame is kept here, and a row that did not match names nobody.
 */
export const faceRecognitionLogs = pgTable(
  "face_recognition_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id").references(() => employees.id, {
      onDelete: "set null",
    }),
    result: faceRecognitionResult("result").notNull(),
    /** Cosine similarity of the best candidate, not a probability and not a certainty. */
    confidence: real("confidence"),
    /** How far the best candidate stood clear of the runner-up when two were in range. */
    margin: real("margin"),
    modelVersion: text("model_version"),
    /** Opaque id one browser scanner run stamps on its own requests, so attempts group together. */
    scannerId: text("scanner_id"),
    occurredAt: timestamp("occurred_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("face_recognition_logs_occurred_idx").on(table.occurredAt),
    index("face_recognition_logs_employee_occurred_idx").on(
      table.employeeId,
      table.occurredAt,
    ),
    // The rows an operator wants to look at are the ones that did not end in a match.
    index("face_recognition_logs_result_occurred_idx")
      .on(table.result, table.occurredAt)
      .where(sql`${table.result} <> 'matched'`),
  ],
);

/**
 * One issued share link — for an employee's public profile or for the directory. The visitor's
 * token is never stored in the clear: `tokenHash` is what a public request is matched against,
 * and the token itself is only kept sealed under `SHARE_TOKEN_KEY` so an admin can copy the
 * existing link again without regenerating it. A row is live while `revokedAt` is null.
 */
export const shareTokens = pgTable(
  "share_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: shareKind("kind").notNull(),
    tokenHash: text("token_hash").notNull(),
    tokenCiphertext: text("token_ciphertext").notNull(),
    tokenIv: text("token_iv").notNull(),
    tokenTag: text("token_tag").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("share_tokens_token_hash_unique").on(table.tokenHash),
    index("share_tokens_kind_idx").on(table.kind),
  ],
);

/**
 * What an employee's public profile is allowed to say, kept apart from the employee row so no
 * private field can reach a public page by accident. `visibility` is the per-field approval map
 * the admin sets, and only the profile's own `activeTokenId` decides whether a link resolves —
 * the attendance QR credential is a different table and is never consulted here.
 */
export const employeePublicProfiles = pgTable(
  "employee_public_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    biography: text("biography"),
    skills: text("skills")
      .array()
      .notNull()
      .default([]),
    links: jsonb("links").notNull().default([]),
    visibility: jsonb("visibility").notNull().default({}),
    status: publicProfileStatus("status").notNull().default("draft"),
    directoryListing: boolean("directory_listing").notNull().default(false),
    cardProfileQr: boolean("card_profile_qr").notNull().default(false),
    activeTokenId: uuid("active_token_id").references(() => shareTokens.id, {
      onDelete: "set null",
    }),
    passwordHash: text("password_hash"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    publishedAt: timestamp("published_at", { withTimezone: true, mode: "date" }),
    unpublishedAt: timestamp("unpublished_at", { withTimezone: true, mode: "date" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("employee_public_profiles_employee_unique").on(table.employeeId),
    index("employee_public_profiles_status_idx").on(table.status),
    index("employee_public_profiles_listing_idx").on(table.directoryListing),
  ],
);

/**
 * The public directory as a whole: one row, off until the admin turns it on. Disabling stops
 * every visitor immediately even while the share token is still valid, which is why `enabled`
 * and `activeTokenId` are checked independently on every request.
 */
export const directorySettings = pgTable(
  "directory_settings",
  {
    id: smallint("id").primaryKey().default(1).notNull(),
    enabled: boolean("enabled").notNull().default(false),
    description: text("description"),
    activeTokenId: uuid("active_token_id").references(() => shareTokens.id, {
      onDelete: "set null",
    }),
    passwordHash: text("password_hash"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    enabledAt: timestamp("enabled_at", { withTimezone: true, mode: "date" }),
    disabledAt: timestamp("disabled_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [uniqueIndex("directory_settings_singleton").on(table.id)],
);
