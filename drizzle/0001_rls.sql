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
