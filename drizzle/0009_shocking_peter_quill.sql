-- Face recognition, first cut: the storage an enrolled identity needs, nothing else.
--
-- Additive only. No existing table is dropped, no existing column is touched, and no existing row
-- is rewritten — `attendance_source` gains a label rather than changing meaning, so every session
-- recorded as `qr` or `manual` still reads exactly as it did. `company_settings` gains the five
-- face knobs with their safest values, which means recognition is switched off on every existing
-- database until an admin turns it on deliberately.
--
-- Postgres 12+ allows a new enum label inside a transaction as long as nothing in that same
-- transaction uses it; nothing here does. The first `face` session is written by a later one.
CREATE TYPE "public"."face_profile_status" AS ENUM('registered', 'pending', 'failed', 'disabled');--> statement-breakpoint
CREATE TYPE "public"."face_recognition_result" AS ENUM('matched', 'unknown', 'ambiguous', 'low_confidence', 'multiple_faces', 'quality_rejected');--> statement-breakpoint
ALTER TYPE "public"."attendance_source" ADD VALUE 'face';--> statement-breakpoint
CREATE TABLE "employee_face_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"template_ciphertext" text,
	"template_iv" text,
	"template_tag" text,
	"embedding_dim" integer,
	"model_id" text,
	"model_version" text,
	"status" "face_profile_status" DEFAULT 'pending' NOT NULL,
	"sample_count" integer DEFAULT 0 NOT NULL,
	"quality" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"consent_confirmed_at" timestamp with time zone,
	"enrolled_by_admin_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"registered_at" timestamp with time zone,
	"disabled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "face_recognition_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid,
	"result" "face_recognition_result" NOT NULL,
	"confidence" real,
	"margin" real,
	"model_version" text,
	"scanner_id" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "face_recognition_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "face_match_threshold" real DEFAULT 0.45 NOT NULL;--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "face_ambiguity_margin" real DEFAULT 0.06 NOT NULL;--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "face_max_image_size" integer DEFAULT 640 NOT NULL;--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "face_frame_interval_ms" integer DEFAULT 900 NOT NULL;--> statement-breakpoint
ALTER TABLE "employee_face_profiles" ADD CONSTRAINT "employee_face_profiles_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_face_profiles" ADD CONSTRAINT "employee_face_profiles_enrolled_by_admin_id_admins_id_fk" FOREIGN KEY ("enrolled_by_admin_id") REFERENCES "public"."admins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "face_recognition_logs" ADD CONSTRAINT "face_recognition_logs_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "employee_face_profiles_employee_unique" ON "employee_face_profiles" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "employee_face_profiles_status_idx" ON "employee_face_profiles" USING btree ("status");--> statement-breakpoint
CREATE INDEX "face_recognition_logs_occurred_idx" ON "face_recognition_logs" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "face_recognition_logs_employee_occurred_idx" ON "face_recognition_logs" USING btree ("employee_id","occurred_at");--> statement-breakpoint
CREATE INDEX "face_recognition_logs_result_occurred_idx" ON "face_recognition_logs" USING btree ("result","occurred_at") WHERE "face_recognition_logs"."result" <> 'matched';