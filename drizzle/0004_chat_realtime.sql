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