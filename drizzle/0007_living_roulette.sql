ALTER TABLE "reports" ADD COLUMN "resolved_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "reports"
SET "resolved_at" = "created_at"
WHERE "status" IN ('actioned', 'dismissed');