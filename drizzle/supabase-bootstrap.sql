-- One-time bootstrap for a fresh Cherryy Supabase database.
-- Run only in the Supabase project used by this deployment, and only once.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL
     OR to_regtype('public.distance_unit') IS NOT NULL THEN
    RAISE EXCEPTION 'Cherryy schema objects already exist; do not run this bootstrap script.';
  END IF;
END
$$;

-- Migration 0000_happy_darkhawk
CREATE SCHEMA IF NOT EXISTS "extensions";--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS "postgis" WITH SCHEMA "extensions";--> statement-breakpoint
CREATE TYPE "public"."distance_unit" AS ENUM('km', 'mi');--> statement-breakpoint
CREATE TYPE "public"."intent" AS ENUM('tonight', 'this_week', 'flexible', 'ongoing_casual');--> statement-breakpoint
CREATE TYPE "public"."moderation_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."report_reason" AS ENUM('underage', 'harassment', 'fake_profile', 'scam', 'explicit_content', 'other');--> statement-breakpoint
CREATE TYPE "public"."report_status" AS ENUM('open', 'actioned', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."swipe_action" AS ENUM('like', 'pass', 'super');--> statement-breakpoint
CREATE TYPE "public"."visibility" AS ENUM('everyone', 'liked_only', 'hidden');--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"action" text NOT NULL,
	"target_id" uuid,
	"details" text DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "blocks" (
	"blocker_id" uuid NOT NULL,
	"blocked_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blocks_blocker_id_blocked_id_pk" PRIMARY KEY("blocker_id","blocked_id"),
	CONSTRAINT "blocks_not_self_check" CHECK ("blocks"."blocker_id" <> "blocks"."blocked_id")
);
--> statement-breakpoint
CREATE TABLE "cities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"state_id" uuid,
	"country_id" uuid NOT NULL,
	"name" text NOT NULL,
	"lat" double precision,
	"lng" double precision,
	"geog" extensions.geography(Point,4326),
	"timezone" text,
	"population" integer
);
--> statement-breakpoint
CREATE TABLE "countries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"iso2" varchar(2) NOT NULL,
	"name" text NOT NULL,
	"phone_code" text,
	"default_distance_unit" "distance_unit" DEFAULT 'km' NOT NULL,
	"currency" varchar(3),
	CONSTRAINT "countries_iso2_unique" UNIQUE("iso2")
);
--> statement-breakpoint
CREATE TABLE "feed_queue" (
	"user_id" uuid NOT NULL,
	"candidate_id" uuid NOT NULL,
	"score" double precision NOT NULL,
	"reasons" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feed_queue_user_id_candidate_id_pk" PRIMARY KEY("user_id","candidate_id")
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_a" uuid NOT NULL,
	"user_b" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"unmatched_at" timestamp with time zone,
	CONSTRAINT "matches_user_order_check" CHECK ("matches"."user_a" < "matches"."user_b")
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"sender_id" uuid NOT NULL,
	"body" varchar(2000) NOT NULL,
	"client_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone,
	"read_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"position" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"moderation_status" "moderation_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "preferences" (
	"profile_id" uuid PRIMARY KEY NOT NULL,
	"seeking_genders" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"age_min" integer DEFAULT 18 NOT NULL,
	"age_max" integer DEFAULT 99 NOT NULL,
	"max_distance_km" integer DEFAULT 50 NOT NULL,
	"same_country_only" boolean DEFAULT false NOT NULL,
	"intent" "intent" DEFAULT 'flexible' NOT NULL,
	"intent_note" varchar(240),
	"availability_mask" integer DEFAULT 0 NOT NULL,
	"can_host" boolean,
	"vibe_tags" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"dealbreakers" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"visibility" "visibility" DEFAULT 'everyone' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "profiles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"display_name" varchar(80) NOT NULL,
	"date_of_birth" date NOT NULL,
	"gender" text NOT NULL,
	"bio" varchar(500),
	"language_codes" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"verified_photo_at" timestamp with time zone,
	"country_code" varchar(2) NOT NULL,
	"state_id" uuid,
	"city_id" uuid,
	"geog" extensions.geography(Point,4326),
	"timezone" text,
	"distance_unit" "distance_unit" DEFAULT 'km' NOT NULL,
	"onboarding_step" integer DEFAULT 0 NOT NULL,
	"onboarding_done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reporter_id" uuid NOT NULL,
	"target_id" uuid NOT NULL,
	"match_id" uuid,
	"reason" "report_reason" NOT NULL,
	"details" varchar(2000),
	"status" "report_status" DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "states" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"country_id" uuid NOT NULL,
	"name" text NOT NULL,
	"code" text,
	"lat" double precision,
	"lng" double precision
);
--> statement-breakpoint
CREATE TABLE "swipes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid NOT NULL,
	"target_id" uuid NOT NULL,
	"action" "swipe_action" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "travel_locations" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"city_id" uuid NOT NULL,
	"country_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_signals" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"pref_vector" double precision[] DEFAULT ARRAY[]::float8[] NOT NULL,
	"impressions_today" integer DEFAULT 0 NOT NULL,
	"impressions_day" date NOT NULL,
	"likes_sent_today" integer DEFAULT 0 NOT NULL,
	"response_rate" double precision DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_id_profiles_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_blocker_id_profiles_id_fk" FOREIGN KEY ("blocker_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_blocked_id_profiles_id_fk" FOREIGN KEY ("blocked_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cities" ADD CONSTRAINT "cities_state_id_states_id_fk" FOREIGN KEY ("state_id") REFERENCES "public"."states"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cities" ADD CONSTRAINT "cities_country_id_countries_id_fk" FOREIGN KEY ("country_id") REFERENCES "public"."countries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed_queue" ADD CONSTRAINT "feed_queue_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed_queue" ADD CONSTRAINT "feed_queue_candidate_id_profiles_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_user_a_profiles_id_fk" FOREIGN KEY ("user_a") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_user_b_profiles_id_fk" FOREIGN KEY ("user_b") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_id_profiles_id_fk" FOREIGN KEY ("sender_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preferences" ADD CONSTRAINT "preferences_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_id_users_id_fk" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_country_code_countries_iso2_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("iso2") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_state_id_states_id_fk" FOREIGN KEY ("state_id") REFERENCES "public"."states"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_reporter_id_profiles_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_target_id_profiles_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "states" ADD CONSTRAINT "states_country_id_countries_id_fk" FOREIGN KEY ("country_id") REFERENCES "public"."countries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swipes" ADD CONSTRAINT "swipes_actor_id_profiles_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swipes" ADD CONSTRAINT "swipes_target_id_profiles_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_locations" ADD CONSTRAINT "travel_locations_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_locations" ADD CONSTRAINT "travel_locations_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_locations" ADD CONSTRAINT "travel_locations_country_id_countries_id_fk" FOREIGN KEY ("country_id") REFERENCES "public"."countries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_signals" ADD CONSTRAINT "user_signals_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_actor_created_idx" ON "audit_log" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_log_target_created_idx" ON "audit_log" USING btree ("target_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_log_action_created_idx" ON "audit_log" USING btree ("action","created_at");--> statement-breakpoint
CREATE INDEX "blocks_blocked_id_idx" ON "blocks" USING btree ("blocked_id");--> statement-breakpoint
CREATE INDEX "cities_state_id_idx" ON "cities" USING btree ("state_id");--> statement-breakpoint
CREATE INDEX "cities_country_id_idx" ON "cities" USING btree ("country_id");--> statement-breakpoint
CREATE INDEX "cities_state_name_idx" ON "cities" USING btree ("state_id","name");--> statement-breakpoint
CREATE INDEX "cities_country_name_idx" ON "cities" USING btree ("country_id","name");--> statement-breakpoint
CREATE INDEX "cities_geog_gist_idx" ON "cities" USING gist ("geog");--> statement-breakpoint
CREATE INDEX "countries_name_idx" ON "countries" USING btree ("name");--> statement-breakpoint
CREATE INDEX "feed_queue_candidate_id_idx" ON "feed_queue" USING btree ("candidate_id");--> statement-breakpoint
CREATE INDEX "feed_queue_user_score_idx" ON "feed_queue" USING btree ("user_id","score");--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_user_pair_unique" UNIQUE("user_a","user_b");--> statement-breakpoint
CREATE INDEX "matches_user_a_created_idx" ON "matches" USING btree ("user_a","created_at");--> statement-breakpoint
CREATE INDEX "matches_user_b_created_idx" ON "matches" USING btree ("user_b","created_at");--> statement-breakpoint
CREATE INDEX "messages_match_id_idx" ON "messages" USING btree ("match_id");--> statement-breakpoint
CREATE INDEX "messages_sender_id_idx" ON "messages" USING btree ("sender_id");--> statement-breakpoint
CREATE INDEX "messages_match_created_idx" ON "messages" USING btree ("match_id","created_at");--> statement-breakpoint
CREATE INDEX "messages_match_read_idx" ON "messages" USING btree ("match_id","read_at");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_sender_client_unique" ON "messages" USING btree ("match_id","sender_id","client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "photos_user_position_unique" ON "photos" USING btree ("user_id","position");--> statement-breakpoint
CREATE INDEX "photos_user_id_idx" ON "photos" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "photos_moderation_queue_idx" ON "photos" USING btree ("moderation_status","created_at");--> statement-breakpoint
CREATE INDEX "preferences_visibility_intent_idx" ON "preferences" USING btree ("visibility","intent");--> statement-breakpoint
CREATE INDEX "preferences_age_range_idx" ON "preferences" USING btree ("age_min","age_max");--> statement-breakpoint
CREATE INDEX "preferences_seeking_genders_gin_idx" ON "preferences" USING gin ("seeking_genders");--> statement-breakpoint
CREATE INDEX "preferences_vibe_tags_gin_idx" ON "preferences" USING gin ("vibe_tags");--> statement-breakpoint
CREATE INDEX "preferences_dealbreakers_gin_idx" ON "preferences" USING gin ("dealbreakers");--> statement-breakpoint
CREATE INDEX "profiles_country_code_idx" ON "profiles" USING btree ("country_code");--> statement-breakpoint
CREATE INDEX "profiles_state_id_idx" ON "profiles" USING btree ("state_id");--> statement-breakpoint
CREATE INDEX "profiles_city_id_idx" ON "profiles" USING btree ("city_id");--> statement-breakpoint
CREATE INDEX "profiles_geog_gist_idx" ON "profiles" USING gist ("geog");--> statement-breakpoint
CREATE INDEX "reports_reporter_id_idx" ON "reports" USING btree ("reporter_id");--> statement-breakpoint
CREATE INDEX "reports_target_id_idx" ON "reports" USING btree ("target_id");--> statement-breakpoint
CREATE INDEX "reports_match_id_idx" ON "reports" USING btree ("match_id");--> statement-breakpoint
CREATE INDEX "reports_status_created_idx" ON "reports" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "states_country_id_idx" ON "states" USING btree ("country_id");--> statement-breakpoint
CREATE INDEX "states_country_name_idx" ON "states" USING btree ("country_id","name");--> statement-breakpoint
ALTER TABLE "swipes" ADD CONSTRAINT "swipes_actor_target_unique" UNIQUE("actor_id","target_id");--> statement-breakpoint
CREATE INDEX "swipes_actor_created_idx" ON "swipes" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "swipes_target_created_idx" ON "swipes" USING btree ("target_id","created_at");--> statement-breakpoint
CREATE INDEX "travel_locations_city_id_idx" ON "travel_locations" USING btree ("city_id");--> statement-breakpoint
CREATE INDEX "travel_locations_country_id_idx" ON "travel_locations" USING btree ("country_id");--> statement-breakpoint
CREATE INDEX "travel_locations_expires_at_idx" ON "travel_locations" USING btree ("expires_at");

-- Migration 0001_rls
ALTER TABLE "public"."countries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."states" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."cities" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."preferences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."swipes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."matches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."blocks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."reports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."feed_queue" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."user_signals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."audit_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."travel_locations" ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION "public"."can_read_match_messages"("target_match_id" uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM "public"."matches" AS match
    WHERE match."id" = "target_match_id"
      AND match."unmatched_at" IS NULL
      AND (
        match."user_a" = (SELECT "auth"."uid"())
        OR match."user_b" = (SELECT "auth"."uid"())
      )
      AND NOT EXISTS (
        SELECT 1
        FROM "public"."blocks" AS block
        WHERE (block."blocker_id" = match."user_a" AND block."blocked_id" = match."user_b")
           OR (block."blocker_id" = match."user_b" AND block."blocked_id" = match."user_a")
      )
  );
$function$;
REVOKE ALL ON FUNCTION "public"."can_read_match_messages"(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "public"."can_read_match_messages"(uuid) TO authenticated;

CREATE POLICY "messages_select_match_participants"
ON "public"."messages"
FOR SELECT
TO authenticated
USING ("public"."can_read_match_messages"("match_id"));

-- Migration 0002_even_krista_starr
CREATE TYPE "public"."profile_status" AS ENUM('pending', 'active', 'banned');--> statement-breakpoint
ALTER TABLE "profiles" ALTER COLUMN "display_name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ALTER COLUMN "date_of_birth" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ALTER COLUMN "gender" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ALTER COLUMN "country_code" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "status" "profile_status" DEFAULT 'pending' NOT NULL;--> statement-breakpoint
CREATE INDEX "profiles_status_onboarding_idx" ON "profiles" USING btree ("status","onboarding_done_at");

-- Migration 0003_even_komodo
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

-- Migration 0004_chat_realtime
GRANT SELECT ON TABLE "public"."messages" TO authenticated;

ALTER PUBLICATION "supabase_realtime" ADD TABLE "public"."messages";

CREATE OR REPLACE FUNCTION "public"."can_access_match_realtime_channel"()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  current_topic text := "realtime"."topic"();
  match_id text;
BEGIN
  IF current_topic !~* '^match:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;

  match_id := split_part(current_topic, ':', 2);
  RETURN "public"."can_read_match_messages"(match_id::uuid);
END;
$function$;

REVOKE ALL ON FUNCTION "public"."can_access_match_realtime_channel"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "public"."can_access_match_realtime_channel"() TO authenticated;

CREATE POLICY "match_channel_read_active_participants"
ON "realtime"."messages"
FOR SELECT
TO authenticated
USING (
  "extension" IN ('broadcast', 'presence')
  AND "public"."can_access_match_realtime_channel"()
);

CREATE POLICY "match_channel_send_active_participants"
ON "realtime"."messages"
FOR INSERT
TO authenticated
WITH CHECK (
  "extension" = 'broadcast'
  AND "public"."can_access_match_realtime_channel"()
);

-- Migration 0005_trust_safety_realtime
CREATE OR REPLACE FUNCTION "public"."can_read_match_messages"("target_match_id" uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM "public"."matches" AS match
    WHERE match."id" = "target_match_id"
      AND match."unmatched_at" IS NULL
      AND (
        match."user_a" = (SELECT "auth"."uid"())
        OR match."user_b" = (SELECT "auth"."uid"())
      )
      AND EXISTS (
        SELECT 1
        FROM "public"."profiles" AS actor
        WHERE actor."id" = (SELECT "auth"."uid"())
          AND actor."status" = 'active'
          AND actor."onboarding_done_at" IS NOT NULL
      )
      AND EXISTS (
        SELECT 1
        FROM "public"."profiles" AS other
        WHERE other."id" = CASE
          WHEN match."user_a" = (SELECT "auth"."uid"()) THEN match."user_b"
          ELSE match."user_a"
        END
          AND other."status" = 'active'
          AND other."onboarding_done_at" IS NOT NULL
      )
      AND NOT EXISTS (
        SELECT 1
        FROM "public"."blocks" AS block
        WHERE (block."blocker_id" = match."user_a" AND block."blocked_id" = match."user_b")
           OR (block."blocker_id" = match."user_b" AND block."blocked_id" = match."user_a")
      )
      AND NOT EXISTS (
        SELECT 1
        FROM "public"."reports" AS report
        WHERE report."target_id" IN (match."user_a", match."user_b")
          AND report."reason" = 'underage'
          AND report."status" = 'open'
      )
  );
$function$;

-- Migration 0006_new_the_initiative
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

-- Migration 0007_living_roulette
ALTER TABLE "reports" ADD COLUMN "resolved_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "reports"
SET "resolved_at" = "created_at"
WHERE "status" IN ('actioned', 'dismissed');

-- Migration 0008_email_verification_tokens
CREATE TABLE "email_verification_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_verification_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "email_verification_tokens_user_created_idx" ON "email_verification_tokens" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "email_verification_tokens_expires_idx" ON "email_verification_tokens" USING btree ("expires_at");
--> statement-breakpoint
ALTER TABLE "public"."email_verification_tokens" ENABLE ROW LEVEL SECURITY;

-- Migration 0009_profile_email_verification
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "email_verified_at" timestamp with time zone;
--> statement-breakpoint
UPDATE public.profiles profile
SET "email_verified_at" = auth_user.email_confirmed_at
FROM auth.users auth_user
WHERE auth_user.id = profile.id
  AND auth_user.email_confirmed_at IS NOT NULL;

-- Record the migrations so Drizzle continues from the next migration.
CREATE SCHEMA IF NOT EXISTS drizzle;
CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
  id SERIAL PRIMARY KEY,
  hash text NOT NULL,
  created_at bigint
);
INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES
  ('4857853306d3761d0ef5fbc737f769a932a87b8a23569c7527e940e14a76e95e', 1795989512378),
  ('6ac55ee0f05fcb9aeb91ea7d2f2af4f0f9e7ad3a7aaf78dbcc5e1dcc4f0143ab', 1795989512379),
  ('ad33b2cb60ab9cb4b4ba2f5c20bd28c05b33edbbda0f4d09df75d31bf51cc462', 1796108793470),
  ('2083ebfbc67d774c4ec54593f59f55735746fb3182a136400678ea8ea11413d8', 1796111778826),
  ('e4238461d783b4ebc975f078692cac8e2573a1259f205425761202e33c024a72', 1796124355258),
  ('44c8485a717551d18b8665a61ec391bb6d902f8c14a1ce1e359172267db3cf36', 1796124355259),
  ('90ff37e56aabeae1a8c16bb0818643cc8af26980a50538112c46d61892234146', 1796128727330),
  ('45bdf8e615d9e5a0b3fd55bcfd106ed661a157602ad5f856ba9fbe5e7512f58d', 1796129362776),
  ('1cc4e16d08f6ef38d5bb0f942b99d71d6dd83cae163f091783ba30bbc275f080', 1796215403975),
  ('30b92e321e751e3d2003634c651c2218c173c77e6e9fb6047f121f861beea9fc', 1796217634497);
COMMIT;

SELECT to_regclass('public.profiles') AS profiles_table,
       (SELECT count(*) FROM drizzle.__drizzle_migrations) AS migrations_recorded;
