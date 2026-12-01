ALTER TABLE "user_signals" ALTER COLUMN "pref_vector" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "user_signals" ALTER COLUMN "pref_vector" SET DATA TYPE jsonb USING to_jsonb("pref_vector");--> statement-breakpoint
ALTER TABLE "user_signals" ALTER COLUMN "pref_vector" SET DEFAULT '[]'::jsonb;--> statement-breakpoint
CREATE INDEX "reports_underage_open_target_idx" ON "reports" USING btree ("target_id") WHERE "reports"."status" = 'open' AND "reports"."reason" = 'underage';--> statement-breakpoint
INSERT INTO "storage"."buckets" ("id", "name", "public", "file_size_limit", "allowed_mime_types")
VALUES ('photos', 'photos', false, 8388608, ARRAY['image/webp'])
ON CONFLICT ("id") DO UPDATE SET
  "name" = EXCLUDED."name",
  "public" = false,
  "file_size_limit" = EXCLUDED."file_size_limit",
  "allowed_mime_types" = EXCLUDED."allowed_mime_types";