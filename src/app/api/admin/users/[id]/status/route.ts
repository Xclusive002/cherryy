import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../../../server/auth/access'
import { isAdultOnDate } from '../../../../../../server/auth-helpers'
import { getAdminIdentity } from '../../../../../../server/admin-access'
import { broadcastMatchEvent } from '../../../../../../server/chat-realtime'
import { getAuthDatabase } from '../../../../../../server/db/auth-runtime'
import { auditLog } from '../../../../../../server/db/schema'
import { setProfileStatus } from '../../../../../../server/trust-safety-actions'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ id: string }> }
const userIdSchema = z.string().uuid()
const statusSchema = z.object({ status: z.enum(['active', 'banned']) })

interface LockedProfile extends Record<string, unknown> {
  status: string
  dateOfBirth: string | null
  onboardingComplete: boolean
}

export async function POST(request: Request, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const admin = await getAdminIdentity()
  if (!admin) {
    return NextResponse.json({ error: 'Administrator access is required.' }, { status: 403 })
  }
  const { id } = await context.params
  const userId = userIdSchema.safeParse(id)
  const input = statusSchema.safeParse(await request.json().catch(() => null))
  if (!userId.success || !input.success) {
    return NextResponse.json({ error: 'Choose a valid account status.' }, { status: 400 })
  }
  if (userId.data === admin.id) {
    return NextResponse.json(
      { error: 'You cannot change your own account status.' },
      {
        status: 400,
      },
    )
  }

  const result = await getAuthDatabase().transaction(async (tx) => {
    const rows = await tx.execute<LockedProfile>(sql`
      SELECT "status"::text AS "status",
             "date_of_birth"::text AS "dateOfBirth",
             ("onboarding_done_at" IS NOT NULL) AS "onboardingComplete"
      FROM public.profiles
      WHERE "id" = ${userId.data}::uuid
      FOR UPDATE
    `)
    const profile = rows[0]
    if (!profile) return { kind: 'missing' as const }
    if (profile.status === input.data.status) return { kind: 'unchanged' as const }
    if (
      input.data.status === 'active' &&
      (!profile.dateOfBirth || !isAdultOnDate(profile.dateOfBirth) || !profile.onboardingComplete)
    ) {
      return { kind: 'incomplete' as const }
    }

    const matchIds = await setProfileStatus(tx, userId.data, input.data.status)
    await tx.insert(auditLog).values({
      actorId: admin.id,
      action: `user.${input.data.status}`,
      targetId: userId.data,
      details: JSON.stringify({ previousStatus: profile.status }),
    })
    return { kind: 'updated' as const, matchIds }
  })

  if (result.kind === 'missing') {
    return NextResponse.json({ error: 'This account could not be found.' }, { status: 404 })
  }
  if (result.kind === 'unchanged') {
    return NextResponse.json({ error: 'This account already has that status.' }, { status: 409 })
  }
  if (result.kind === 'incomplete') {
    return NextResponse.json(
      { error: 'Only adults with completed onboarding can be made active.' },
      { status: 409 },
    )
  }
  await Promise.all(
    result.matchIds.map((matchId) =>
      broadcastMatchEvent(matchId, 'conversation_closed', { reason: 'safety_action' }),
    ),
  )
  return NextResponse.json({ ok: true })
}
