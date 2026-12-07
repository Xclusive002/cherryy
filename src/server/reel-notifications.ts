import { sql } from 'drizzle-orm'
import { ResendEmailProvider } from './email-notifications'
import { getAuthDatabase } from './db/auth-runtime'
import { createSupabaseAdminClient } from './supabase/admin'

interface NotificationEmailRow extends Record<string, unknown> {
  id: string
  recipientId: string
  type: 'like' | 'comment'
  recipientEmailVerified: boolean
  postId: string | null
}

export async function sendReelEmailNotification(notificationId: string): Promise<void> {
  const rows = await getAuthDatabase().execute<NotificationEmailRow>(sql`
    SELECT notification."id"::text AS "id",
           notification."recipient_id"::text AS "recipientId",
           notification."type"::text AS "type",
           (recipient."email_verified_at" IS NOT NULL) AS "recipientEmailVerified",
           notification."post_id"::text AS "postId"
    FROM public.reel_notifications notification
    INNER JOIN public.profiles recipient ON recipient."id" = notification."recipient_id"
    INNER JOIN public.profiles actor ON actor."id" = notification."actor_id"
    WHERE notification."id" = ${notificationId}::uuid
      AND recipient."status" = 'active'
      AND recipient."onboarding_done_at" IS NOT NULL
      AND recipient."date_of_birth" <= CURRENT_DATE - INTERVAL '18 years'
      AND actor."status" = 'active'
      AND actor."onboarding_done_at" IS NOT NULL
      AND actor."date_of_birth" <= CURRENT_DATE - INTERVAL '18 years'
      AND NOT EXISTS (
        SELECT 1 FROM public.reports hold
        WHERE hold."target_id" = recipient."id"
          AND hold."reason" = 'underage' AND hold."status" = 'open'
      )
      AND notification."actor_id" <> notification."recipient_id"
      AND notification."post_id" IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.reel_posts post
        WHERE post."id" = notification."post_id"
          AND post."moderation_status" = 'approved'
          AND post."removed_at" IS NULL
      )
      AND (
        (
          notification."type" = 'like'
          AND EXISTS (
            SELECT 1 FROM public.reel_likes like_row
            WHERE like_row."post_id" = notification."post_id"
              AND like_row."user_id" = notification."actor_id"
          )
        )
        OR (
          notification."type" = 'comment'
          AND EXISTS (
          SELECT 1 FROM public.reel_comments comment
          WHERE comment."id" = notification."comment_id"
            AND comment."removed_at" IS NULL
          )
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE (block."blocker_id" = notification."actor_id"
               AND block."blocked_id" = notification."recipient_id")
           OR (block."blocker_id" = notification."recipient_id"
               AND block."blocked_id" = notification."actor_id")
      )
    LIMIT 1
  `)
  const notification = rows[0]
  if (!notification?.recipientEmailVerified) return

  const apiKey = process.env.RESEND_API_KEY
  const from = process.env.EMAIL_FROM
  if (!apiKey || !from) return

  const admin = createSupabaseAdminClient()
  const { data, error } = await admin.auth.admin.getUserById(notification.recipientId)
  if (error)
    throw new Error('The Reel notification recipient could not be verified.', { cause: error })
  if (!data.user?.email) return

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'
  const href = notification.postId
    ? `${appUrl}/reels?post=${encodeURIComponent(notification.postId)}`
    : `${appUrl}/notifications`
  const verb = notification.type === 'like' ? 'liked' : 'commented on'
  await new ResendEmailProvider(apiKey, from).send({
    to: data.user.email,
    subject: `Someone ${verb} your Cherryy post`,
    text: `Someone ${verb} your photo or video on Cherryy. Sign in to view the activity: ${href}`,
  })
}
