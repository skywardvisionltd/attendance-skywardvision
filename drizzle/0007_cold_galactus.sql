-- Guarded so an interrupted first attempt can be resumed without dropping a table. On a fresh
-- database every statement still runs; on one where the table already exists, only the backfill
-- that follows is missing.
CREATE TABLE IF NOT EXISTS "employee_slugs" (
	"slug" text PRIMARY KEY NOT NULL,
	"employee_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "employee_slugs" ADD CONSTRAINT "employee_slugs_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employee_slugs_employee_idx" ON "employee_slugs" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "employee_slugs_one_active_per_employee" ON "employee_slugs" USING btree ("employee_id") WHERE "employee_slugs"."retired_at" is null;--> statement-breakpoint

-- Backfill: every existing employee gets a name-based address. Duplicate names are numbered in
-- creation order, so the result is deterministic and no row is left without a slug.
WITH base AS (
  SELECT id, created_at,
    coalesce(
      nullif(
        trim(both '-' from lower(regexp_replace(full_name, '[^a-zA-Z0-9]+', '-', 'g'))),
        ''
      ),
      'employee'
    ) AS base
  FROM employees
), numbered AS (
  SELECT id, base, row_number() OVER (PARTITION BY base ORDER BY created_at, id) AS rn
  FROM base
)
INSERT INTO employee_slugs (slug, employee_id)
SELECT CASE WHEN rn = 1 THEN base ELSE base || '-' || rn::text END, id
FROM numbered
ON CONFLICT DO NOTHING;--> statement-breakpoint

-- A collision between a numbered name and a real one is vanishingly unlikely, but "no employee
-- without an address" is a guarantee worth keeping rather than assuming.
INSERT INTO employee_slugs (slug, employee_id)
SELECT 'employee-' || left(replace(id::text, '-', ''), 8), id
FROM employees e
WHERE NOT EXISTS (SELECT 1 FROM employee_slugs s WHERE s.employee_id = e.id)
ON CONFLICT DO NOTHING;--> statement-breakpoint

-- The new public fields default to "identifier visible, contact private". Written to the left of
-- the stored map so any choice an admin already made still wins.
UPDATE employee_public_profiles
SET visibility = jsonb_build_object('employeeCode', true, 'email', false, 'phone', false)
  || coalesce(visibility, '{}'::jsonb),
  updated_at = now()
WHERE visibility IS NULL
   OR NOT (visibility ? 'employeeCode' AND visibility ? 'email' AND visibility ? 'phone');--> statement-breakpoint

-- Active people are public by default from here on, and the directory a new employee lands in is
-- open. Inactive people keep whatever state their record already had.
INSERT INTO employee_public_profiles (employee_id, visibility, status, directory_listing, published_at)
SELECT e.id,
  '{"displayName":true,"photograph":true,"designation":true,"department":true,"employeeCode":true,"email":false,"phone":false,"attendance":false}'::jsonb,
  'published', true, now()
FROM employees e
WHERE e.status = 'active'
ON CONFLICT (employee_id) DO UPDATE SET
  status = 'published',
  directory_listing = true,
  published_at = coalesce(employee_public_profiles.published_at, now()),
  unpublished_at = null,
  revoked_at = null,
  updated_at = now();--> statement-breakpoint

INSERT INTO directory_settings (id, enabled, enabled_at)
VALUES (1, true, now())
ON CONFLICT (id) DO UPDATE SET
  enabled = true,
  enabled_at = coalesce(directory_settings.enabled_at, now()),
  disabled_at = null,
  updated_at = now();