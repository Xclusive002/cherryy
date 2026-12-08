import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getMonetizationAdmin } from '../../../../../server/admin-access'
import { isSameOriginRequest } from '../../../../../server/auth/access'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'

export const runtime = 'nodejs'

const planSchema = z.object({
  code: z.string().regex(/^[a-z0-9-]{2,40}$/),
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

export async function GET() {
  const { response } = await getMonetizationAdmin()
  if (response) return response
  const plans = await getAuthDatabase().execute(sql`
    SELECT id::text AS "id",
           code,
           name,
           description,
           monthly_price_kobo AS "monthlyPriceKobo",
           quarterly_price_kobo AS "quarterlyPriceKobo",
           features,
           paystack_monthly_plan_code AS "monthlyPlanCode",
           paystack_quarterly_plan_code AS "quarterlyPlanCode",
           enabled,
           updated_at::text AS "updatedAt"
    FROM public.subscription_plans
    ORDER BY monthly_price_kobo, code
  `)
  return NextResponse.json({ plans })
}

export async function POST(request: Request) {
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
  const parsed = planSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Provide complete and valid plan details.' }, { status: 400 })
  }
  const plan = parsed.data
  const rows = await getAuthDatabase().transaction(async (tx) => {
    const inserted = await tx.execute<{ id: string }>(sql`
      INSERT INTO public.subscription_plans
        (code, name, description, monthly_price_kobo, quarterly_price_kobo,
         features, paystack_monthly_plan_code, paystack_quarterly_plan_code, enabled)
      VALUES (
        ${plan.code},
        ${plan.name},
        ${plan.description},
        ${plan.monthlyPriceKobo},
        ${plan.quarterlyPriceKobo},
        ${JSON.stringify(plan.features)}::jsonb,
        ${plan.monthlyPlanCode},
        ${plan.quarterlyPlanCode},
        ${plan.enabled}
      )
      RETURNING id::text AS "id"
    `)
    await tx.execute(sql`
      INSERT INTO public.monetization_admin_audit_log
        (actor_id, action, reason, new_value)
      VALUES (
        ${identity.id}::uuid,
        'subscription_plan.create',
        ${plan.reason},
        ${JSON.stringify(plan)}::jsonb
      )
    `)
    return inserted
  })
  return NextResponse.json({ planId: rows[0]?.id }, { status: 201 })
}
