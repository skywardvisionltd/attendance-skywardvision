import {
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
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

/** How a session was produced: a scanned credential, or the admin typing a search result. */
export const attendanceSource = pgEnum("attendance_source", ["qr", "manual"]);

/** Which side of a share link a `share_tokens` row opens. */
export const shareKind = pgEnum("share_kind", ["profile", "directory"]);

/**
 * Which part of the portal an audit entry belongs to. Fixed vocabulary rather than a free-text
 * prefix so the history screen can filter on it, and so a new module has to choose a bucket
 * instead of inventing one. `system` is the honest catch-all: rows written before Phase 5 had no
 * category, and anything genuinely unclassifiable lands here.
 */
export const auditCategory = pgEnum("audit_event_category", [
  "authentication",
  "admin_account",
  "employee",
  "department",
  "qr",
  "attendance",
  "public_profile",
  "public_directory",
  "export",
  "settings",
  "security",
  "system",
]);

/**
 * How the action ended. A rejection is a fact worth keeping: `denied` means the actor was not
 * allowed, `failure` means the request was allowed but the database or the rules refused it.
 */
export const auditOutcome = pgEnum("audit_event_outcome", [
  "success",
  "failure",
  "denied",
  "error",
]);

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
 * Who did what to which record. Written by every module that changes a fact the company relies on:
 * credentials, attendance, publications, account and settings changes, exports and security rejects.
 * Append-only by design — no screen edits or deletes a row — and no secret ever lands in `details`.
 */
export const auditEntries = pgTable(
  "audit_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    adminId: uuid("admin_id").references(() => admins.id, { onDelete: "set null" }),
    category: auditCategory("category").notNull().default("system"),
    action: text("action").notNull(),
    outcome: auditOutcome("outcome").notNull().default("success"),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    summary: text("summary").notNull(),
    details: jsonb("details"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("audit_entries_entity_idx").on(table.entityType, table.entityId),
    index("audit_entries_created_idx").on(table.createdAt),
    // The history screen's default shape: one category, newest first inside a window.
    index("audit_entries_category_created_idx").on(table.category, table.createdAt),
    index("audit_entries_admin_created_idx").on(table.adminId, table.createdAt),
    // Only the non-success rows are ever listed on their own, so only they need a partial index.
    index("audit_entries_outcome_created_idx")
      .on(table.outcome, table.createdAt)
      .where(sql`${table.outcome} <> 'success'`),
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
