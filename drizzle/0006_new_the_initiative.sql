CREATE TYPE "public"."account_deletion_status" AS ENUM('queued', 'processing', 'failed', 'completed');--> statement-breakpoint
ALTER TYPE "public"."profile_status" ADD VALUE 'inactive' BEFORE 'banned';--> statement-breakpoint
CREATE TABLE "account_deletion_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"status" "account_deletion_status" DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "cron_job_state" (
	"job_name" varchar(80) PRIMARY KEY NOT NULL,
	"cursor_user_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user_signals" ADD COLUMN "decayed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cron_job_state" ADD CONSTRAINT "cron_job_state_cursor_user_id_profiles_id_fk" FOREIGN KEY ("cursor_user_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_deletion_status_requested_idx" ON "account_deletion_requests" USING btree ("status","requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "account_deletion_active_user_idx" ON "account_deletion_requests" USING btree ("user_id") WHERE "account_deletion_requests"."status" IN ('queued', 'processing', 'failed');
--> statement-breakpoint
ALTER TABLE "public"."account_deletion_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."cron_job_state" ENABLE ROW LEVEL SECURITY;