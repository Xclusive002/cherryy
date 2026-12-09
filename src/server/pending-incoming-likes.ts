import { sql } from 'drizzle-orm'

export function pendingIncomingLikesQuery(userId: string) {
  return sql`
    SELECT incoming."actor_id"::text AS "actorId",
           incoming."created_at" AS "createdAt"
    FROM public.swipes incoming
    INNER JOIN public.profiles own
      ON own."id" = ${userId}::uuid
     AND own."status" = 'active'
     AND own."onboarding_done_at" IS NOT NULL
     AND own."date_of_birth" <= current_date - interval '18 years'
    INNER JOIN public.profiles requester
      ON requester."id" = incoming."actor_id"
     AND requester."status" = 'active'
     AND requester."onboarding_done_at" IS NOT NULL
     AND requester."date_of_birth" <= current_date - interval '18 years'
    INNER JOIN public.preferences requester_preferences
      ON requester_preferences."profile_id" = requester."id"
     AND requester_preferences."visibility" <> 'hidden'
    WHERE incoming."target_id" = ${userId}::uuid
      AND incoming."action" IN ('like', 'super')
      AND NOT EXISTS (
        SELECT 1 FROM public.swipes response
        WHERE response."actor_id" = ${userId}::uuid
          AND response."target_id" = incoming."actor_id"
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.matches matched
        WHERE matched."unmatched_at" IS NULL
          AND (
            (matched."user_a" = ${userId}::uuid AND matched."user_b" = incoming."actor_id")
            OR (matched."user_b" = ${userId}::uuid AND matched."user_a" = incoming."actor_id")
          )
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE (block."blocker_id" = ${userId}::uuid AND block."blocked_id" = incoming."actor_id")
           OR (block."blocker_id" = incoming."actor_id" AND block."blocked_id" = ${userId}::uuid)
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.reports safety_report
        WHERE safety_report."target_id" IN (${userId}::uuid, incoming."actor_id")
          AND safety_report."reason" = 'underage'
          AND safety_report."status" = 'open'
      )
    ORDER BY incoming."created_at" DESC, incoming."actor_id"
  `
}

export function pendingIncomingLikesCountQuery(userId: string) {
  return sql`
    SELECT count(*)::int AS "count"
    FROM (${pendingIncomingLikesQuery(userId)}) pending
  `
}
