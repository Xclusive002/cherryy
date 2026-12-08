import { after, NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../../server/auth/access'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'
import { reelComments, reelNotifications } from '../../../../../server/db/schema'
import { getReelsMember } from '../../../../../server/reel-access'
import { sendReelEmailNotification } from '../../../../../server/reel-notifications'
import { enforceRateLimit } from '../../../../../server/upstash-rate-limit'
import { toEpochSeconds } from '../../../../../server/timestamps'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ id: string }> }
const postIdSchema = z.string().uuid()
const commentSchema = z.object({ body: z.string().trim().min(1).max(500) })

export async function GET(request: Request, context: RouteContext) {
  const access = await getReelsMember(request)
  if (access.response) return access.response

  const { id } = await context.params
  const postId = postIdSchema.safeParse(id)
  if (!postId.success) {
    return NextResponse.json({ error: 'Choose a valid post.' }, { status: 400 })
  }
  const visible = await getAuthDatabase().execute<{ id: string }>(sql`
    SELECT post."id"::text AS "id"
    FROM public.reel_posts post
    INNER JOIN public.profiles creator ON creator."id" = post."creator_id"
    WHERE post."id" = ${postId.data}::uuid
      AND post."moderation_status" = 'approved'
      AND post."removed_at" IS NULL
      AND creator."status" = 'active'
      AND creator."onboarding_done_at" IS NOT NULL
      AND creator."date_of_birth" <= CURRENT_DATE - INTERVAL '18 years'
      AND NOT EXISTS (
        SELECT 1 FROM public.reports hold
        WHERE hold."target_id" = creator."id"
          AND hold."reason" = 'underage' AND hold."status" = 'open'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE (block."blocker_id" = ${access.member.userId}::uuid
               AND block."blocked_id" = creator."id")
           OR (block."blocker_id" = creator."id"
               AND block."blocked_id" = ${access.member.userId}::uuid)
      )
  `)
  if (!visible.length) {
    return NextResponse.json({ error: 'This post is no longer available.' }, { status: 404 })
  }

  const rows = await getAuthDatabase().execute<{
    id: string
    authorPublicId: string
    authorName: string | null
    body: string
    createdAt: Date | string
  }>(sql`
    SELECT comment."id"::text AS "id",
           author."public_id"::text AS "authorPublicId",
           author."display_name" AS "authorName",
           comment."body" AS "body",
           comment."created_at" AS "createdAt"
    FROM public.reel_comments comment
    INNER JOIN public.profiles author ON author."id" = comment."author_id"
    WHERE comment."post_id" = ${postId.data}::uuid
      AND comment."removed_at" IS NULL
      AND author."status" = 'active'
      AND author."onboarding_done_at" IS NOT NULL
      AND author."date_of_birth" <= CURRENT_DATE - INTERVAL '18 years'
      AND NOT EXISTS (
        SELECT 1 FROM public.reports hold
        WHERE hold."target_id" = author."id"
          AND hold."reason" = 'underage' AND hold."status" = 'open'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE (block."blocker_id" = ${access.member.userId}::uuid
               AND block."blocked_id" = author."id")
           OR (block."blocker_id" = author."id"
               AND block."blocked_id" = ${access.member.userId}::uuid)
      )
    ORDER BY comment."created_at" ASC
    LIMIT 100
  `)
  return NextResponse.json({
    comments: rows.map((row) => ({
      id: row.id,
      author: {
        publicId: row.authorPublicId,
        displayName: row.authorName ?? 'Cherryy member',
      },
      body: row.body,
      createdAt: toEpochSeconds(row.createdAt),
    })),
  })
}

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
  const input = commentSchema.safeParse(await request.json().catch(() => null))
  if (!postId.success || !input.success) {
    return NextResponse.json({ error: 'Write a comment of up to 500 characters.' }, { status: 400 })
  }
  const rateLimitResponse = await enforceRateLimit(
    request,
    'reel-engagement',
    [{ name: 'minute', limit: 20, windowSeconds: 60 }],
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
          SELECT 1 FROM public.reports hold
          WHERE hold."target_id" = creator."id"
            AND hold."reason" = 'underage' AND hold."status" = 'open'
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.blocks block
          WHERE (block."blocker_id" = ${access.member.userId}::uuid
                 AND block."blocked_id" = creator."id")
             OR (block."blocker_id" = creator."id"
                 AND block."blocked_id" = ${access.member.userId}::uuid)
        )
      FOR UPDATE OF post
    `)
    const post = accessible[0]
    if (!post) return null

    const [comment] = await tx
      .insert(reelComments)
      .values({
        postId: postId.data,
        authorId: access.member.userId,
        body: input.data.body,
      })
      .returning({ id: reelComments.id })

    if (post.creatorId === access.member.userId) {
      return { commentId: comment.id, notificationId: null }
    }
    const [notification] = await tx
      .insert(reelNotifications)
      .values({
        recipientId: post.creatorId,
        actorId: access.member.userId,
        type: 'comment',
        postId: postId.data,
        commentId: comment.id,
      })
      .returning({ id: reelNotifications.id })
    return { commentId: comment.id, notificationId: notification?.id ?? null }
  })
  if (!result) {
    return NextResponse.json({ error: 'This post is no longer available.' }, { status: 404 })
  }
  if (result.notificationId) {
    after(() => sendReelEmailNotification(result.notificationId!))
  }
  return NextResponse.json({ commentId: result.commentId }, { status: 201 })
}
