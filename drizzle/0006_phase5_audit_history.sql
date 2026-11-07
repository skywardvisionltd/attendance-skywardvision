-- Phase 5: the audit history becomes filterable, and every module starts writing to it.
--
-- Additive only. `audit_entries` keeps every row it already holds; the two new columns are
-- backfilled from the `action` prefix each module already used, then tightened to NOT NULL so no
-- future entry can arrive uncategorised. Nothing is dropped and nothing is rewritten.

CREATE TYPE "public"."audit_event_category" AS ENUM('authentication', 'admin_account', 'employee', 'department', 'qr', 'attendance', 'public_profile', 'public_directory', 'export', 'settings', 'security', 'system');--> statement-breakpoint
CREATE TYPE "public"."audit_event_outcome" AS ENUM('success', 'failure', 'denied', 'error');--> statement-breakpoint

ALTER TABLE "audit_entries" ADD COLUMN "category" "public"."audit_event_category";--> statement-breakpoint
ALTER TABLE "audit_entries" ADD COLUMN "outcome" "public"."audit_event_outcome";--> statement-breakpoint

-- Nothing recorded before this migration was recorded unless the change actually happened, so
-- `success` is the honest backfill rather than a guess.
UPDATE "audit_entries" SET "outcome" = 'success' WHERE "outcome" IS NULL;--> statement-breakpoint

UPDATE "audit_entries" SET "category" = CASE
  WHEN "action" LIKE 'attendance.%' THEN 'attendance'::"public"."audit_event_category"
  WHEN "action" LIKE 'qr.%' THEN 'qr'::"public"."audit_event_category"
  WHEN "action" LIKE 'profile.%' THEN 'public_profile'::"public"."audit_event_category"
  WHEN "action" LIKE 'directory.%' THEN 'public_directory'::"public"."audit_event_category"
  WHEN "action" LIKE 'account.%' THEN 'admin_account'::"public"."audit_event_category"
  ELSE 'system'::"public"."audit_event_category"
END WHERE "category" IS NULL;--> statement-breakpoint

ALTER TABLE "audit_entries" ALTER COLUMN "category" SET DEFAULT 'system'::"public"."audit_event_category";--> statement-breakpoint
ALTER TABLE "audit_entries" ALTER COLUMN "category" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_entries" ALTER COLUMN "outcome" SET DEFAULT 'success'::"public"."audit_event_outcome";--> statement-breakpoint
ALTER TABLE "audit_entries" ALTER COLUMN "outcome" SET NOT NULL;--> statement-breakpoint

-- The history screen reads one category newest-first, one administrator newest-first, and the
-- non-success rows on their own. The two indexes that exist cover none of those shapes.
CREATE INDEX "audit_entries_category_created_idx" ON "audit_entries" USING btree ("category","created_at");--> statement-breakpoint
CREATE INDEX "audit_entries_admin_created_idx" ON "audit_entries" USING btree ("admin_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_entries_outcome_created_idx" ON "audit_entries" USING btree ("outcome","created_at") WHERE "outcome" <> 'success';--> statement-breakpoint
