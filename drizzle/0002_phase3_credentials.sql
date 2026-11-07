CREATE TYPE "public"."attendance_session_status" AS ENUM('open', 'complete');--> statement-breakpoint
CREATE TYPE "public"."attendance_source" AS ENUM('qr', 'manual');--> statement-breakpoint
CREATE TABLE "attendance_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"work_date" date NOT NULL,
	"status" "attendance_session_status" DEFAULT 'open' NOT NULL,
	"late" boolean DEFAULT false NOT NULL,
	"source" "attendance_source" DEFAULT 'manual' NOT NULL,
	"check_in_at" timestamp with time zone NOT NULL,
	"check_out_at" timestamp with time zone,
	"duration_seconds" integer,
	"check_in_credential_id" uuid,
	"check_in_admin_id" uuid,
	"check_out_admin_id" uuid,
	"corrected_at" timestamp with time zone,
	"corrected_by_admin_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"summary" text NOT NULL,
	"details" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "qr_credentials_token_unique";--> statement-breakpoint
ALTER TABLE "admins" ADD COLUMN "username" text;--> statement-breakpoint
ALTER TABLE "admins" ADD COLUMN "session_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD COLUMN "session_id" uuid;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD COLUMN "admin_id" uuid;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD COLUMN "corrects_event_id" uuid;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_check_in_credential_id_qr_credentials_id_fk" FOREIGN KEY ("check_in_credential_id") REFERENCES "public"."qr_credentials"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_check_in_admin_id_admins_id_fk" FOREIGN KEY ("check_in_admin_id") REFERENCES "public"."admins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_check_out_admin_id_admins_id_fk" FOREIGN KEY ("check_out_admin_id") REFERENCES "public"."admins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_corrected_by_admin_id_admins_id_fk" FOREIGN KEY ("corrected_by_admin_id") REFERENCES "public"."admins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_entries" ADD CONSTRAINT "audit_entries_admin_id_admins_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_sessions_employee_day_unique" ON "attendance_sessions" USING btree ("employee_id","work_date");--> statement-breakpoint
CREATE INDEX "attendance_sessions_day_idx" ON "attendance_sessions" USING btree ("work_date");--> statement-breakpoint
CREATE INDEX "attendance_sessions_employee_check_in_idx" ON "attendance_sessions" USING btree ("employee_id","check_in_at");--> statement-breakpoint
CREATE INDEX "attendance_sessions_status_idx" ON "attendance_sessions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "audit_entries_entity_idx" ON "audit_entries" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_entries_created_idx" ON "audit_entries" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_session_id_attendance_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."attendance_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_admin_id_admins_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_corrects_event_id_attendance_events_id_fk" FOREIGN KEY ("corrects_event_id") REFERENCES "public"."attendance_events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attendance_events_session_idx" ON "attendance_events" USING btree ("session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "qr_credentials_one_live_per_employee" ON "qr_credentials" USING btree ("employee_id") WHERE "qr_credentials"."revoked_at" is null;--> statement-breakpoint
ALTER TABLE "qr_credentials" DROP COLUMN "token";--> statement-breakpoint
-- One username per existing admin, derived from the login address and made collision-proof.
WITH "ranked" AS (
	SELECT "id",
		COALESCE(NULLIF(BTRIM(SPLIT_PART("email", '@', 1)), ''), 'admin') AS "base",
		ROW_NUMBER() OVER (
			PARTITION BY COALESCE(NULLIF(BTRIM(SPLIT_PART("email", '@', 1)), ''), 'admin')
			ORDER BY "created_at", "id"
		) AS "rn"
	FROM "admins"
)
UPDATE "admins" AS "a"
SET "username" = CASE
		WHEN "r"."rn" = 1 THEN "r"."base"
		ELSE "r"."base" || '-' || LEFT("a"."id"::text, 8)
	END
FROM "ranked" AS "r"
WHERE "a"."id" = "r"."id";--> statement-breakpoint
ALTER TABLE "admins" ALTER COLUMN "username" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "admins_username_unique" ON "admins" USING btree ("username");--> statement-breakpoint
CREATE UNIQUE INDEX "admins_email_unique" ON "admins" USING btree ("email");--> statement-breakpoint
-- Sessions become the source of truth for attendance, so the events already recorded are
-- folded into one session per employee per company-local day. A day holding only a check-out
-- stays event-only: it has no check-in to anchor a session to.
WITH "cfg" AS (
	SELECT "timezone", "standard_check_in", "late_grace_minutes" FROM "company_settings" WHERE "id" = 1
), "g" AS (
	SELECT
		"e"."employee_id",
		("e"."occurred_at" AT TIME ZONE "cfg"."timezone")::date AS "work_date",
		MIN("e"."occurred_at") FILTER (WHERE "e"."type" = 'check_in') AS "check_in_at",
		MAX("e"."occurred_at") FILTER (WHERE "e"."type" = 'check_out') AS "last_check_out"
	FROM "attendance_events" AS "e"
	CROSS JOIN "cfg"
	GROUP BY "e"."employee_id", ("e"."occurred_at" AT TIME ZONE "cfg"."timezone")::date
)
INSERT INTO "attendance_sessions" (
	"employee_id", "work_date", "status", "late", "source",
	"check_in_at", "check_out_at", "duration_seconds"
)
SELECT
	"g"."employee_id",
	"g"."work_date",
	CASE WHEN "g"."last_check_out" > "g"."check_in_at" THEN 'complete'::"attendance_session_status" ELSE 'open'::"attendance_session_status" END,
	CASE WHEN (EXTRACT(HOUR FROM ("g"."check_in_at" AT TIME ZONE "cfg"."timezone"))::int * 60
		+      EXTRACT(MINUTE FROM ("g"."check_in_at" AT TIME ZONE "cfg"."timezone"))::int)
		> (     SUBSTRING("cfg"."standard_check_in" FROM 1 FOR 2)::int * 60
		+       SUBSTRING("cfg"."standard_check_in" FROM 4 FOR 2)::int
		+       "cfg"."late_grace_minutes")
		THEN true ELSE false END,
	'manual'::"attendance_source",
	"g"."check_in_at",
	CASE WHEN "g"."last_check_out" > "g"."check_in_at" THEN "g"."last_check_out" ELSE NULL END,
	CASE WHEN "g"."last_check_out" > "g"."check_in_at"
		THEN GREATEST(0, FLOOR(EXTRACT(EPOCH FROM ("g"."last_check_out" - "g"."check_in_at")))::int)
		ELSE NULL END
FROM "g"
CROSS JOIN "cfg"
WHERE "g"."check_in_at" IS NOT NULL;--> statement-breakpoint
UPDATE "attendance_events" AS "e"
SET "session_id" = "s"."id"
FROM "attendance_sessions" AS "s"
CROSS JOIN (SELECT "timezone" FROM "company_settings" WHERE "id" = 1) AS "cfg"
WHERE "e"."employee_id" = "s"."employee_id"
	AND ("e"."occurred_at" AT TIME ZONE "cfg"."timezone")::date = "s"."work_date";
