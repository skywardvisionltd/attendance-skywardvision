CREATE TABLE "departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "standard_check_in" text DEFAULT '09:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "standard_check_out" text DEFAULT '17:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "late_grace_minutes" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "company_settings" ADD COLUMN "working_days" text[] DEFAULT '{"mon","tue","wed","thu","fri"}' NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "department_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "departments_name_unique" ON "departments" USING btree ("name");--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "employees_department_id_idx" ON "employees" USING btree ("department_id");
--> statement-breakpoint
INSERT INTO "departments" ("name")
SELECT DISTINCT btrim("department") FROM "employees"
WHERE "department" IS NOT NULL AND btrim("department") <> ''
ON CONFLICT ("name") DO NOTHING;
--> statement-breakpoint
UPDATE "employees" SET "department_id" = "departments"."id"
FROM "departments"
WHERE "employees"."department_id" IS NULL
  AND btrim("employees"."department") = "departments"."name";
