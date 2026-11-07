DROP INDEX "company_settings_directory_token";--> statement-breakpoint
DROP INDEX "employees_public_profile_token_unique";--> statement-breakpoint
ALTER TABLE "company_settings" DROP COLUMN "public_directory_enabled";--> statement-breakpoint
ALTER TABLE "company_settings" DROP COLUMN "public_directory_token";--> statement-breakpoint
ALTER TABLE "employees" DROP COLUMN "public_profile_token";--> statement-breakpoint
ALTER TABLE "employees" DROP COLUMN "public_profile_enabled";