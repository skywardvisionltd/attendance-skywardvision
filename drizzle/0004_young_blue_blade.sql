CREATE TYPE "public"."public_profile_status" AS ENUM('draft', 'published', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."share_kind" AS ENUM('profile', 'directory');--> statement-breakpoint
CREATE TABLE "directory_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"description" text,
	"active_token_id" uuid,
	"password_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"enabled_at" timestamp with time zone,
	"disabled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "employee_public_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"biography" text,
	"skills" text[] DEFAULT '{}' NOT NULL,
	"links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"visibility" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "public_profile_status" DEFAULT 'draft' NOT NULL,
	"directory_listing" boolean DEFAULT false NOT NULL,
	"card_profile_qr" boolean DEFAULT false NOT NULL,
	"active_token_id" uuid,
	"password_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"unpublished_at" timestamp with time zone,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "share_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "share_kind" NOT NULL,
	"token_hash" text NOT NULL,
	"token_ciphertext" text NOT NULL,
	"token_iv" text NOT NULL,
	"token_tag" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "directory_settings" ADD CONSTRAINT "directory_settings_active_token_id_share_tokens_id_fk" FOREIGN KEY ("active_token_id") REFERENCES "public"."share_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_public_profiles" ADD CONSTRAINT "employee_public_profiles_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_public_profiles" ADD CONSTRAINT "employee_public_profiles_active_token_id_share_tokens_id_fk" FOREIGN KEY ("active_token_id") REFERENCES "public"."share_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "directory_settings_singleton" ON "directory_settings" USING btree ("id");--> statement-breakpoint
CREATE UNIQUE INDEX "employee_public_profiles_employee_unique" ON "employee_public_profiles" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "employee_public_profiles_status_idx" ON "employee_public_profiles" USING btree ("status");--> statement-breakpoint
CREATE INDEX "employee_public_profiles_listing_idx" ON "employee_public_profiles" USING btree ("directory_listing");--> statement-breakpoint
CREATE UNIQUE INDEX "share_tokens_token_hash_unique" ON "share_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "share_tokens_kind_idx" ON "share_tokens" USING btree ("kind");