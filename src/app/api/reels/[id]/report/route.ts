import { NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../../server/auth/access'
import { broadcastMatchEvent } from '../../../../../server/chat-realtime'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'
import { getReelsMember } from '../../../../../server/reel-access'
import { createSafetyReport } from '../../../../../server/trust-safety-actions'
import { enforceRateLimit } from '../../../../../server/upstash-rate-limit'
import { reportReasonSchema } from '../../../../../shared/enums'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ id: string }> }
const inputSchema = z.object({
  reason: reportReasonSchema,
  details: z.string().trim().max(2000).optional(),
})

export async function POST(request: Request, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const access = await getReelsMember(request)
  if (access.response) return access.response

  const { id } = await context.params
  const postId = z.string().uuid().safeParse(id)
  const input = inputSchema.safeParse(await request.json().catch(() => null))
  if (!postId.success || !input.success) {
    return NextResponse.json(
      { error: 'Choose a valid reason for reporting this post.' },
      { status: 400 },
    )
  }
  const rateLimitResponse = await enforceRateLimit(
    request,
    'reports',
    [{ name: 'hour', limit: 5, windowSeconds: 3600 }],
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
        AND creator."id" <> ${access.member.userId}::uuid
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

    return createSafetyReport(tx, {
      reporterId: access.member.userId,
      targetId: post.creatorId,
      matchId: null,
      reason: input.data.reason,
      details: input.data.details || null,
      reelPostId: postId.data,
    })
  })
  if (!result) {
    return NextResponse.json(
      { error: 'This post is no longer available to report.' },
      { status: 404 },
    )
  }
  await Promise.all(
    result.affectedMatchIds.map((matchId) =>
      broadcastMatchEvent(matchId, 'conversation_closed', { reason: 'safety_review' }),
    ),
  )
  return NextResponse.json({ reportId: result.id }, { status: 201 })
}
