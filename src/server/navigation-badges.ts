import { sql } from 'drizzle-orm'
import type { ChatExecutor } from './chat-access'
import { getAuthDatabase } from './db/auth-runtime'
import { pendingIncomingLikesCountQuery } from './pending-incoming-likes'

export interface AppNavigationBadgeCounts {
  unreadChats: number
  incomingLikes: number
}

interface NavigationBadgeRow extends Record<string, unknown> {
  unreadChats: number
  incomingLikes: number
}

export async function getAppNavigationBadgeCounts(
  userId: string,
  executor: ChatExecutor = getAuthDatabase(),
): Promise<AppNavigationBadgeCounts> {
  const [row] = await executor.execute<NavigationBadgeRow>(sql`
    SELECT (
      SELECT count(DISTINCT match_row."id")::int
      FROM public.matches match_row
      INNER JOIN public.messages unread
        ON unread."match_id" = match_row."id"
       AND unread."sender_id" <> ${userId}::uuid
       AND unread."read_at" IS NULL
      WHERE match_row."unmatched_at" IS NULL
        AND (match_row."user_a" = ${userId}::uuid OR match_row."user_b" = ${userId}::uuid)
        AND EXISTS (
          SELECT 1 FROM public.profiles own
          WHERE own."id" = ${userId}::uuid
            AND own."status" = 'active'
            AND own."onboarding_done_at" IS NOT NULL
        )
        AND EXISTS (
          SELECT 1 FROM public.profiles other
          WHERE other."id" = CASE
            WHEN match_row."user_a" = ${userId}::uuid THEN match_row."user_b"
            ELSE match_row."user_a"
          END
            AND other."status" = 'active'
            AND other."onboarding_done_at" IS NOT NULL
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.blocks block
          WHERE (block."blocker_id" = match_row."user_a" AND block."blocked_id" = match_row."user_b")
             OR (block."blocker_id" = match_row."user_b" AND block."blocked_id" = match_row."user_a")
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.reports safety_report
          WHERE safety_report."target_id" IN (match_row."user_a", match_row."user_b")
            AND safety_report."reason" = 'underage'
            AND safety_report."status" = 'open'
        )
    ) AS "unreadChats",
    (${pendingIncomingLikesCountQuery(userId)}) AS "incomingLikes"
  `)

  if (!row) throw new Error('Navigation badge counts could not be loaded.')

  return {
    unreadChats: row.unreadChats,
    incomingLikes: row.incomingLikes,
  }
}
