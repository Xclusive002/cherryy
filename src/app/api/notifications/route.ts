import { NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { getReelsMember } from '../../../server/reel-access'

export const runtime = 'nodejs'

export async function GET(request: Request) {
  const access = await getReelsMember(request)
  if (access.response) return access.response

  const rows = await getAuthDatabase().execute<{
    id: string
    type: 'like' | 'comment'
    postId: string | null
    actorPublicId: string
    actorName: string | null
    createdAt: Date
    readAt: Date | null
  }>(sql`
    SELECT notification."id"::text AS "id",
           notification."type"::text AS "type",
           CASE WHEN EXISTS (
             SELECT 1 FROM public.reel_posts post
             WHERE post."id" = notification."post_id"
               AND post."moderation_status" = 'approved'
               AND post."removed_at" IS NULL
           ) THEN notification."post_id"::text ELSE NULL END AS "postId",
           actor."public_id"::text AS "actorPublicId",
           actor."display_name" AS "actorName",
           notification."created_at" AS "createdAt",
           notification."read_at" AS "readAt"
    FROM public.reel_notifications notification
    INNER JOIN public.profiles actor ON actor."id" = notification."actor_id"
    WHERE notification."recipient_id" = ${access.member.userId}::uuid
      AND actor."status" = 'active'
      AND actor."onboarding_done_at" IS NOT NULL
      AND actor."date_of_birth" <= CURRENT_DATE - INTERVAL '18 years'
      AND NOT EXISTS (
        SELECT 1 FROM public.reports hold
        WHERE hold."target_id" = actor."id"
          AND hold."reason" = 'underage' AND hold."status" = 'open'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE (block."blocker_id" = notification."recipient_id"
               AND block."blocked_id" = actor."id")
           OR (block."blocker_id" = actor."id"
               AND block."blocked_id" = notification."recipient_id")
      )
    ORDER BY notification."created_at" DESC
    LIMIT 100
  `)
  const notifications = rows.map((row) => ({
    id: row.id,
    type: row.type,
    postId: row.postId,
    actor: {
      publicId: row.actorPublicId,
      displayName: row.actorName ?? 'Cherryy member',
    },
    createdAt: Math.floor(row.createdAt.getTime() / 1000),
    read: row.readAt !== null,
  }))
  return NextResponse.json({
    notifications,
    unreadCount: notifications.filter((notification) => !notification.read).length,
  })
}
