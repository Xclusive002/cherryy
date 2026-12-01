import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../server/auth/access'
import { broadcastMatchEvent } from '../../../server/chat-realtime'
import { getVerifiedChatUser } from '../../../server/chat-access'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { createSafetyReport } from '../../../server/trust-safety-actions'
import { enforceRateLimit } from '../../../server/upstash-rate-limit'
import { reportReasonSchema } from '../../../shared/enums'

export const runtime = 'nodejs'

const reportInputSchema = z.object({
  targetId: z.string().uuid(),
  reason: reportReasonSchema,
  details: z.string().trim().max(2000).optional(),
})

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }

  const parsed = reportInputSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Choose a valid reason and profile to report.' },
      {
        status: 400,
      },
    )
  }

  const user = await getVerifiedChatUser()
  if (!user) {
    return NextResponse.json({ error: 'Sign in with a verified email to report.' }, { status: 401 })
  }
  if (parsed.data.targetId === user.id) {
    return NextResponse.json({ error: 'You cannot report yourself.' }, { status: 400 })
  }

  const rateLimitResponse = await enforceRateLimit(
    request,
    'reports',
    [{ name: 'hour', limit: 5, windowSeconds: 3600 }],
    user.id,
  )
  if (rateLimitResponse) return rateLimitResponse

  const result = await getAuthDatabase().transaction(async (tx) => {
    const lockedProfiles = await tx.execute<{ id: string }>(sql`
      SELECT "id"::text AS "id"
      FROM public.profiles
      WHERE "id" IN (${user.id}::uuid, ${parsed.data.targetId}::uuid)
      ORDER BY "id"
      FOR UPDATE
    `)
    if (lockedProfiles.length !== 2) return null

    const accessible = await tx.execute<{ id: string }>(sql`
      SELECT target."id"::text AS "id"
      FROM public.profiles actor
      INNER JOIN public.profiles target ON target."id" = ${parsed.data.targetId}::uuid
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
        AND NOT EXISTS (
          SELECT 1 FROM public.blocks block
          WHERE (block."blocker_id" = actor."id" AND block."blocked_id" = target."id")
             OR (block."blocker_id" = target."id" AND block."blocked_id" = actor."id")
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
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.reports open_report
          WHERE open_report."target_id" = target."id"
            AND open_report."reason" = 'underage'
            AND open_report."status" = 'open'
        )
      LIMIT 1
    `)
    if (!accessible.length) return null

    return createSafetyReport(tx, {
      reporterId: user.id,
      targetId: parsed.data.targetId,
      matchId: null,
      reason: parsed.data.reason,
      details: parsed.data.details || null,
    })
  })

  if (!result) {
    return NextResponse.json({ error: 'This profile is not available to report.' }, { status: 404 })
  }

  await Promise.all(
    result.affectedMatchIds.map((matchId) =>
      broadcastMatchEvent(matchId, 'conversation_closed', { reason: 'safety_review' }),
    ),
  )
  return NextResponse.json({ ok: true }, { status: 201 })
}
