import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getMonetizationAdmin } from '../../../../../server/admin-access'
import { isSameOriginRequest } from '../../../../../server/auth/access'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'
import { addMonthsClamped } from '../../../../../server/monetization/fulfillment'

export const runtime = 'nodejs'

export async function GET(request: Request) {
  const { response } = await getMonetizationAdmin()
  if (response) return response
  const url = new URL(request.url)
  const query = url.searchParams.get('q')?.trim().slice(0, 100) ?? ''
  const status = url.searchParams.get('status')?.slice(0, 32) ?? ''
  const plan = url.searchParams.get('plan')?.slice(0, 40) ?? ''
  const subscriptions = await getAuthDatabase().execute<{
    id: string
    userId: string | null
    email: string | null
    displayName: string | null
    planCode: string | null
    planName: string | null
    status: string
    source: string
    interval: string | null
    periodStart: string | null
    periodEnd: string | null
    createdAt: string
  }>(sql`
    SELECT subscription.id::text AS "id",
           subscription.user_id::text AS "userId",
           auth_user.email,
           profile.display_name AS "displayName",
           plan.code AS "planCode",
           plan.name AS "planName",
           subscription.status::text AS "status",
           subscription.source,
           subscription.billing_interval AS "interval",
           subscription.current_period_start::text AS "periodStart",
           subscription.current_period_end::text AS "periodEnd",
           subscription.created_at::text AS "createdAt"
    FROM public.user_subscriptions subscription
    LEFT JOIN public.profiles profile ON profile.id = subscription.user_id
    LEFT JOIN auth.users auth_user ON auth_user.id = subscription.user_id
    LEFT JOIN public.subscription_plans plan ON plan.id = subscription.plan_id
    WHERE (${status ? sql`subscription.status::text = ${status}` : sql`true`})
      AND (${plan ? sql`plan.code = ${plan}` : sql`true`})
      AND (${query ? sql`(auth_user.email ILIKE ${`%${query}%`} OR profile.display_name ILIKE ${`%${query}%`} OR subscription.user_id::text = ${query})` : sql`true`})
    ORDER BY subscription.created_at DESC
    LIMIT 100
  `)
  const plans = await getAuthDatabase().execute(sql`
    SELECT id::text AS "id",
           code,
           name
    FROM public.subscription_plans
    WHERE enabled AND code <> 'free'
    ORDER BY monthly_price_kobo, code
  `)
  return NextResponse.json({ subscriptions, plans })
}

const grantSchema = z.object({
  userId: z.string().uuid(),
  planId: z.string().uuid(),
  months: z.number().int().min(1).max(12),
  reason: z.string().trim().min(5).max(500),
})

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
  const parsed = grantSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Provide a valid account, plan, duration and reason.' },
      { status: 400 },
    )
  }
  const result = await getAuthDatabase().transaction(async (tx) => {
    const users = await tx.execute<{ id: string }>(sql`
      SELECT id::text AS "id"
      FROM public.profiles
      WHERE id = ${parsed.data.userId}::uuid
      FOR UPDATE
    `)
    if (!users[0]) return { error: 'User was not found.', status: 404 }
    const plans = await tx.execute<{ id: string; code: string }>(sql`
      SELECT id::text AS "id", code
      FROM public.subscription_plans
      WHERE id = ${parsed.data.planId}::uuid
        AND enabled AND code <> 'free'
    `)
    if (!plans[0]) return { error: 'Choose an enabled paid plan.', status: 404 }
    const current = await tx.execute<{ id: string }>(sql`
      SELECT id::text AS "id"
      FROM public.user_subscriptions
      WHERE user_id = ${parsed.data.userId}::uuid
        AND status IN ('pending', 'active', 'past_due', 'cancel_at_period_end', 'suspended')
      LIMIT 1
      FOR UPDATE
    `)
    if (current.length)
      return { error: 'This user already has a current subscription.', status: 409 }
    const created = await tx.execute<{ id: string }>(sql`
      INSERT INTO public.user_subscriptions
        (user_id, plan_id, status, source, billing_interval,
         current_period_start, current_period_end)
      VALUES (
        ${parsed.data.userId}::uuid,
        ${parsed.data.planId}::uuid,
        'active',
        'admin',
        'monthly',
        now(),
        now() + (${parsed.data.months} * interval '1 month')
      )
      RETURNING id::text AS "id"
    `)
    const subscriptionId = created[0]?.id
    if (!subscriptionId) throw new Error('The complimentary membership could not be created.')
    const startsAt = new Date()
    const boostCount = plans[0].code === 'premium' ? 3 : 1
    for (let month = 0; month < parsed.data.months; month += 1) {
      await tx.execute(sql`
        INSERT INTO public.user_entitlements
          (user_id, feature_key, source, source_id, quantity_remaining,
           available_at, expires_at)
        VALUES (
          ${parsed.data.userId}::uuid,
          'profile_boost',
          'admin',
          ${subscriptionId}::uuid,
          ${boostCount},
          ${addMonthsClamped(startsAt, month)},
          ${addMonthsClamped(startsAt, month + 1)}
        )
      `)
    }
    await tx.execute(sql`
      INSERT INTO public.monetization_admin_audit_log
        (actor_id, target_user_id, action, reason, new_value)
      VALUES (
        ${identity.id}::uuid,
        ${parsed.data.userId}::uuid,
        'subscription.grant',
        ${parsed.data.reason},
        ${JSON.stringify({ planCode: plans[0].code, months: parsed.data.months, source: 'admin' })}::jsonb
      )
    `)
    return { id: subscriptionId, subscriptionStatus: 'active' }
  })
  if ('error' in result) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }
  return NextResponse.json(result, { status: 201 })
}
