import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../../server/auth/access'
import {
  getVerifiedChatUser,
  loadActiveMatch,
  lockMatchForMember,
} from '../../../../../server/chat-access'
import { broadcastMatchEvent } from '../../../../../server/chat-realtime'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'
import { reportReasonSchema } from '../../../../../shared/enums'
import { createSafetyReport } from '../../../../../server/trust-safety-actions'
import { enforceRateLimit } from '../../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ id: string }> }
const matchIdSchema = z.string().uuid()
const reportInputSchema = z.object({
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

  const { id } = await context.params
  const matchId = matchIdSchema.safeParse(id)
  if (!matchId.success) {
    return NextResponse.json({ error: 'This conversation is not available.' }, { status: 404 })
  }
  const parsed = reportInputSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Choose a valid report reason.' }, { status: 400 })
  }

  const user = await getVerifiedChatUser()
  if (!user) {
    return NextResponse.json({ error: 'Sign in with a verified email to report.' }, { status: 401 })
  }
  const rateLimitResponse = await enforceRateLimit(
    request,
    'reports',
    [{ name: 'hour', limit: 5, windowSeconds: 3600 }],
    user.id,
  )
  if (rateLimitResponse) return rateLimitResponse

  const report = await getAuthDatabase().transaction(async (tx) => {
    const lockedMatch = await lockMatchForMember(matchId.data, user.id, tx)
    if (!lockedMatch || !(await loadActiveMatch(matchId.data, user.id, tx))) return null
    const targetId = lockedMatch.userA === user.id ? lockedMatch.userB : lockedMatch.userA
    return createSafetyReport(tx, {
      reporterId: user.id,
      targetId,
      matchId: lockedMatch.id,
      reason: parsed.data.reason,
      details: parsed.data.details || null,
    })
  })
  if (!report) {
    return NextResponse.json({ error: 'This conversation is not available.' }, { status: 404 })
  }
  await Promise.all(
    report.affectedMatchIds.map((affectedMatchId) =>
      broadcastMatchEvent(affectedMatchId, 'conversation_closed', { reason: 'safety_review' }),
    ),
  )
  return NextResponse.json({ ok: true, reportId: report.id }, { status: 201 })
}
