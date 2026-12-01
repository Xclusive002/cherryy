import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../../../server/auth/access'
import { getAdminIdentity } from '../../../../../../server/admin-access'
import { broadcastMatchEvent } from '../../../../../../server/chat-realtime'
import { getAuthDatabase } from '../../../../../../server/db/auth-runtime'
import { auditLog } from '../../../../../../server/db/schema'
import { setProfileStatus } from '../../../../../../server/trust-safety-actions'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ id: string }> }
const reportIdSchema = z.string().uuid()
const resolutionSchema = z.object({ status: z.enum(['actioned', 'dismissed']) })

interface LockedReport extends Record<string, unknown> {
  targetId: string
  reason: string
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
  const reportId = reportIdSchema.safeParse(id)
  const input = resolutionSchema.safeParse(await request.json().catch(() => null))
  if (!reportId.success || !input.success) {
    return NextResponse.json({ error: 'Choose a valid report resolution.' }, { status: 400 })
  }

  const result = await getAuthDatabase().transaction(async (tx) => {
    const rows = await tx.execute<LockedReport>(sql`
      SELECT "target_id"::text AS "targetId", "reason"::text AS "reason"
      FROM public.reports
      WHERE "id" = ${reportId.data}::uuid AND "status" = 'open'
      FOR UPDATE
    `)
    const report = rows[0]
    if (!report) return null

    await tx.execute(sql`
      UPDATE public.reports
      SET "status" = ${input.data.status}::public.report_status,
          "resolved_at" = now()
      WHERE "id" = ${reportId.data}::uuid
    `)
    const matchIds =
      input.data.status === 'actioned' && report.reason === 'underage'
        ? await setProfileStatus(tx, report.targetId, 'banned')
        : []
    await tx.insert(auditLog).values({
      actorId: admin.id,
      action: `report.${input.data.status}`,
      targetId: report.targetId,
      details: JSON.stringify({ reportId: reportId.data, reason: report.reason }),
    })
    return { matchIds }
  })

  if (!result) {
    return NextResponse.json({ error: 'This report is no longer open.' }, { status: 404 })
  }
  await Promise.all(
    result.matchIds.map((matchId) =>
      broadcastMatchEvent(matchId, 'conversation_closed', { reason: 'safety_action' }),
    ),
  )
  return NextResponse.json({ ok: true })
}
