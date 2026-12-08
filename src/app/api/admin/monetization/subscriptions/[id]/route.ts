import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getMonetizationAdmin } from '../../../../../../server/admin-access'
import { isSameOriginRequest } from '../../../../../../server/auth/access'
import { getAuthDatabase } from '../../../../../../server/db/auth-runtime'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ id: string }> }
const actionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('extend'),
    months: z.number().int().min(1).max(12),
    reason: z.string().trim().min(5).max(500),
  }),
  z.object({
    action: z.enum(['revoke', 'suspend', 'restore']),
    reason: z.string().trim().min(5).max(500),
  }),
  z.object({
    action: z.literal('change_plan'),
    planId: z.string().uuid(),
    reason: z.string().trim().min(5).max(500),
  }),
])

export async function POST(request: Request, context: RouteContext) {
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
  const parsed = actionSchema.safeParse(await request.json().catch(() => null))
  if (!validId.success || !parsed.success) {
    return NextResponse.json(
      { error: 'Provide a valid subscription action and reason.' },
      { status: 400 },
    )
  }

  const result = await getAuthDatabase().transaction(async (tx) => {
    const subscriptions = await tx.execute<{
      id: string
      userId: string | null
      planId: string | null
      status: string
      source: string
      periodEnd: string | null
    }>(sql`
      SELECT id::text AS "id",
             user_id::text AS "userId",
             plan_id::text AS "planId",
             status::text AS "status",
             source,
             current_period_end::text AS "periodEnd"
      FROM public.user_subscriptions
      WHERE id = ${id}::uuid
      FOR UPDATE
    `)
    const previous = subscriptions[0]
    const input = parsed.data
    if (!previous) return { error: 'Subscription was not found.', status: 404 }
    if (input.action === 'revoke' && previous.source !== 'admin') {
      return {
        error: 'Paid subscription periods cannot be revoked through admin controls.',
        status: 409,
      }
    }
    if (input.action === 'change_plan') {
      const validPlan = await tx.execute<{ code: string }>(sql`
        SELECT code FROM public.subscription_plans WHERE id = ${input.planId}::uuid AND enabled
      `)
      if (!validPlan[0]) return { error: 'Choose an available plan.', status: 404 }
      await tx.execute(sql`
        UPDATE public.user_subscriptions
        SET plan_id = ${input.planId}::uuid, updated_at = now()
        WHERE id = ${id}::uuid
      `)
    } else if (input.action === 'extend') {
      await tx.execute(sql`
        UPDATE public.user_subscriptions
        SET current_period_end = GREATEST(COALESCE(current_period_end, now()), now())
              + (${input.months} * interval '1 month'),
            status = 'active',
            cancel_at_period_end = false,
            updated_at = now()
        WHERE id = ${id}::uuid
      `)
    } else if (input.action === 'suspend') {
      await tx.execute(sql`
        UPDATE public.user_subscriptions
        SET status = 'suspended', updated_at = now()
        WHERE id = ${id}::uuid
      `)
    } else if (input.action === 'restore') {
      await tx.execute(sql`
        UPDATE public.user_subscriptions
        SET status = CASE
              WHEN current_period_end > now() THEN 'active'::public.subscription_status
              ELSE 'expired'::public.subscription_status
            END,
            updated_at = now()
        WHERE id = ${id}::uuid
      `)
    } else if (input.action === 'revoke') {
      await tx.execute(sql`
        UPDATE public.user_subscriptions
        SET status = 'cancelled', cancel_at_period_end = false, updated_at = now()
        WHERE id = ${id}::uuid
      `)
    }
    const nextRows = await tx.execute(sql`
      SELECT status::text AS "status",
             current_period_end::text AS "periodEnd",
             plan_id::text AS "planId"
      FROM public.user_subscriptions
      WHERE id = ${id}::uuid
    `)
    await tx.execute(sql`
      INSERT INTO public.monetization_admin_audit_log
        (actor_id, target_user_id, action, reason, previous_value, new_value)
      VALUES (
        ${identity.id}::uuid,
        ${previous.userId}::uuid,
        ${`subscription.${input.action}`},
        ${input.reason},
        ${JSON.stringify(previous)}::jsonb,
        ${JSON.stringify(nextRows[0] ?? {})}::jsonb
      )
    `)
    return { id, ...nextRows[0] }
  })
  if ('error' in result) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }
  return NextResponse.json(result)
}
