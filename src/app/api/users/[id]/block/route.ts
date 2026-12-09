import { and, eq, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../../server/auth/access'
import { getAuthenticatedUser } from '../../../../../server/chat-access'
import { broadcastMatchEvent } from '../../../../../server/chat-realtime'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'
import { blocks } from '../../../../../server/db/schema'
import { blockProfile } from '../../../../../server/trust-safety-actions'
import { enforceRateLimit } from '../../../../../server/upstash-rate-limit'
import { resolveProfileToken } from '../../../../../server/discovery-tokens'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ id: string }> }
const userIdSchema = z.string().uuid()

export async function POST(request: Request, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const { id } = await context.params
  const parsedId = userIdSchema.safeParse(id)
  const targetId = parsedId.success ? parsedId.data : resolveProfileToken(id)
  if (!targetId) {
    return NextResponse.json({ error: 'This profile is not available to block.' }, { status: 404 })
  }

  const user = await getAuthenticatedUser()
  if (!user) {
    return NextResponse.json({ error: 'Sign in to block.' }, { status: 401 })
  }
  if (targetId === user.id) {
    return NextResponse.json({ error: 'You cannot block yourself.' }, { status: 400 })
  }

  const rateLimitResponse = await enforceRateLimit(
    request,
    'blocks',
    [{ name: 'hour', limit: 10, windowSeconds: 3600 }],
    user.id,
  )
  if (rateLimitResponse) return rateLimitResponse

  const result = await getAuthDatabase().transaction(async (tx) => {
    const lockedProfiles = await tx.execute<{ id: string }>(sql`
      SELECT "id"::text AS "id"
      FROM public.profiles
      WHERE "id" IN (${user.id}::uuid, ${targetId}::uuid)
      ORDER BY "id"
      FOR UPDATE
    `)
    if (lockedProfiles.length !== 2) return null

    const [existingBlock] = await tx
      .select({ blockerId: blocks.blockerId })
      .from(blocks)
      .where(and(eq(blocks.blockerId, user.id), eq(blocks.blockedId, targetId)))
      .limit(1)
    if (existingBlock) return { matchIds: [] }

    const accessible = await tx.execute<{ id: string }>(sql`
      SELECT target."id"::text AS "id"
      FROM public.profiles actor
      INNER JOIN public.profiles target ON target."id" = ${targetId}::uuid
      WHERE actor."id" = ${user.id}::uuid
        AND actor."status" = 'active'
        AND actor."onboarding_done_at" IS NOT NULL
        AND target."status" = 'active'
        AND target."onboarding_done_at" IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.reports actor_hold
          WHERE actor_hold."target_id" = actor."id"
            AND actor_hold."reason" = 'underage'
            AND actor_hold."status" = 'open'
        )
        AND (
          EXISTS (
            SELECT 1 FROM public.feed_queue queue
            WHERE queue."user_id" = actor."id" AND queue."candidate_id" = target."id"
          )
          OR EXISTS (
            SELECT 1 FROM public.matches match
            WHERE match."unmatched_at" IS NULL
              AND ((match."user_a" = actor."id" AND match."user_b" = target."id")
                OR (match."user_b" = actor."id" AND match."user_a" = target."id"))
          )
          OR EXISTS (
            SELECT 1 FROM public.swipes incoming
            WHERE incoming."actor_id" = target."id"
              AND incoming."target_id" = actor."id"
              AND incoming."action" IN ('like', 'super')
              AND NOT EXISTS (
                SELECT 1 FROM public.swipes response
                WHERE response."actor_id" = actor."id"
                  AND response."target_id" = target."id"
              )
          )
        )
    `)
    if (!accessible.length) return null

    const matchIds = await blockProfile(tx, user.id, targetId)
    return { matchIds }
  })

  if (!result) {
    return NextResponse.json({ error: 'This profile is not available to block.' }, { status: 404 })
  }
  await Promise.all(
    result.matchIds.map((matchId) =>
      broadcastMatchEvent(matchId, 'conversation_closed', { reason: 'blocked' }),
    ),
  )
  return NextResponse.json({ ok: true })
}
