CREATE TYPE "public"."profile_status" AS ENUM('pending', 'active', 'banned');--> statement-breakpoint
ALTER TABLE "profiles" ALTER COLUMN "display_name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ALTER COLUMN "date_of_birth" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ALTER COLUMN "gender" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ALTER COLUMN "country_code" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "status" "profile_status" DEFAULT 'pending' NOT NULL;--> statement-breakpoint
CREATE INDEX "profiles_status_onboarding_idx" ON "profiles" USING btree ("status","onboarding_done_at");