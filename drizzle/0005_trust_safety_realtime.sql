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
