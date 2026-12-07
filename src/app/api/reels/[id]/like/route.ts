import { after, NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../../server/auth/access'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'
import { getReelsMember } from '../../../../../server/reel-access'
import { reelLikes, reelNotifications } from '../../../../../server/db/schema'
import { sendReelEmailNotification } from '../../../../../server/reel-notifications'
import { enforceRateLimit } from '../../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ id: string }> }
const postIdSchema = z.string().uuid()

export async function POST(request: Request, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const access = await getReelsMember(request, true)
  if (access.response) return access.response

  const { id } = await context.params
  const postId = postIdSchema.safeParse(id)
  if (!postId.success) {
    return NextResponse.json({ error: 'Choose a valid post.' }, { status: 400 })
  }
  const rateLimitResponse = await enforceRateLimit(
    request,
    'reel-engagement',
    [{ name: 'minute', limit: 30, windowSeconds: 60 }],
    access.member.userId,
  )
  if (rateLimitResponse) return rateLimitResponse

  const result = await getAuthDatabase().transaction(async (tx) => {
    const accessible = await tx.execute<{ creatorId: string }>(sql`
      SELECT post."creator_id"::text AS "creatorId"
      FROM public.reel_posts post
      INNER JOIN public.profiles creator ON creator."id" = post."creator_id"
      WHERE post."id" = ${postId.data}::uuid
        AND post."moderation_status" = 'approved'
        AND post."removed_at" IS NULL
        AND creator."status" = 'active'
        AND creator."onboarding_done_at" IS NOT NULL
        AND creator."date_of_birth" <= CURRENT_DATE - INTERVAL '18 years'
        AND NOT EXISTS (
          SELECT 1 FROM public.blocks block
          WHERE (block."blocker_id" = ${access.member.userId}::uuid
                 AND block."blocked_id" = creator."id")
             OR (block."blocker_id" = creator."id"
                 AND block."blocked_id" = ${access.member.userId}::uuid)
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.reports hold
          WHERE hold."target_id" = creator."id"
            AND hold."reason" = 'underage' AND hold."status" = 'open'
        )
      FOR UPDATE OF post
    `)
    const post = accessible[0]
    if (!post) return null
    if (post.creatorId === access.member.userId) return { liked: false, ownPost: true }

    const [existing] = await tx
      .select({ postId: reelLikes.postId })
      .from(reelLikes)
      .where(
        sql`${reelLikes.postId} = ${postId.data}::uuid AND ${reelLikes.userId} = ${access.member.userId}::uuid`,
      )
      .limit(1)
    if (existing) {
      await tx
        .delete(reelLikes)
        .where(
          sql`${reelLikes.postId} = ${postId.data}::uuid AND ${reelLikes.userId} = ${access.member.userId}::uuid`,
        )
      return { liked: false, ownPost: false }
    }

    await tx.insert(reelLikes).values({ postId: postId.data, userId: access.member.userId })
    const [notification] = await tx
      .insert(reelNotifications)
      .values({
        recipientId: post.creatorId,
        actorId: access.member.userId,
        type: 'like',
        postId: postId.data,
      })
      .returning({ id: reelNotifications.id })
    return { liked: true, ownPost: false, notificationId: notification?.id }
  })

  if (!result) {
    return NextResponse.json({ error: 'This post is no longer available.' }, { status: 404 })
  }
  if (result.ownPost) {
    return NextResponse.json({ error: 'You cannot like your own post.' }, { status: 400 })
  }
  if (result.notificationId) {
    after(() => sendReelEmailNotification(result.notificationId!))
  }
  return NextResponse.json({ liked: result.liked })
}
