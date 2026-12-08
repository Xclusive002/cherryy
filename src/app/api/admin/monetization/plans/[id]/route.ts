import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getMonetizationAdmin } from '../../../../../../server/admin-access'
import { isSameOriginRequest } from '../../../../../../server/auth/access'
import { getAuthDatabase } from '../../../../../../server/db/auth-runtime'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ id: string }> }
const updateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500),
  monthlyPriceKobo: z.number().int().min(0).max(1_000_000_000),
  quarterlyPriceKobo: z.number().int().min(0).max(1_000_000_000),
  features: z.array(z.string().trim().min(1).max(120)).max(40),
  monthlyPlanCode: z.string().trim().max(120).nullable(),
  quarterlyPlanCode: z.string().trim().max(120).nullable(),
  enabled: z.boolean(),
  reason: z.string().trim().min(5).max(500),
})

export async function PATCH(request: Request, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const { identity, response } = await getMonetizationAdmin(true)
  if (response) return response
  if (!identity)
    return NextResponse.json(
      { error: 'You do not have permission for this action.' },
      { status: 403 },
    )
  const { id } = await context.params
  const validId = z.string().uuid().safeParse(id)
  const parsed = updateSchema.safeParse(await request.json().catch(() => null))
  if (!validId.success || !parsed.success) {
    return NextResponse.json(
      { error: 'Provide a valid plan and complete changes.' },
      { status: 400 },
    )
  }
  const updated = await getAuthDatabase().transaction(async (tx) => {
    const rows = await tx.execute<{
      code: string
      name: string
      description: string
      monthlyPriceKobo: number
      quarterlyPriceKobo: number
      features: unknown
      enabled: boolean
    }>(sql`
      SELECT code, name, description,
             monthly_price_kobo AS "monthlyPriceKobo",
             quarterly_price_kobo AS "quarterlyPriceKobo",
             features, enabled
      FROM public.subscription_plans
      WHERE id = ${id}::uuid
      FOR UPDATE
    `)
    const previous = rows[0]
    if (!previous) return false
    const next = parsed.data
    await tx.execute(sql`
      UPDATE public.subscription_plans
      SET name = ${next.name},
          description = ${next.description},
          monthly_price_kobo = ${next.monthlyPriceKobo},
          quarterly_price_kobo = ${next.quarterlyPriceKobo},
          features = ${JSON.stringify(next.features)}::jsonb,
          paystack_monthly_plan_code = ${next.monthlyPlanCode},
          paystack_quarterly_plan_code = ${next.quarterlyPlanCode},
          enabled = ${next.enabled},
          updated_at = now()
      WHERE id = ${id}::uuid
    `)
    await tx.execute(sql`
      INSERT INTO public.monetization_admin_audit_log
        (actor_id, action, reason, previous_value, new_value)
      VALUES (
        ${identity.id}::uuid,
        'subscription_plan.update',
        ${next.reason},
        ${JSON.stringify(previous)}::jsonb,
        ${JSON.stringify({
          name: next.name,
          description: next.description,
          monthlyPriceKobo: next.monthlyPriceKobo,
          quarterlyPriceKobo: next.quarterlyPriceKobo,
          features: next.features,
          monthlyPlanCode: next.monthlyPlanCode,
          quarterlyPlanCode: next.quarterlyPlanCode,
          enabled: next.enabled,
        })}::jsonb
      )
    `)
    return true
  })
  if (!updated) return NextResponse.json({ error: 'Plan was not found.' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
