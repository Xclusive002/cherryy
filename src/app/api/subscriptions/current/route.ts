import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { getMonetizationUser } from '../../../../server/monetization/access'

export const runtime = 'nodejs'

export async function GET() {
  const { user, response } = await getMonetizationUser()
  if (response || !user) return response
  const rows = await getAuthDatabase().execute<{
    id: string
    planCode: string
    planName: string
    status: string
    source: string
    interval: string | null
    periodStart: string | null
    periodEnd: string | null
    cancelAtPeriodEnd: boolean
  }>(sql`
    SELECT subscription.id::text AS "id",
           plan.code AS "planCode",
           plan.name AS "planName",
           subscription.status::text AS "status",
           subscription.source,
           subscription.billing_interval AS "interval",
           subscription.current_period_start::text AS "periodStart",
           subscription.current_period_end::text AS "periodEnd",
           subscription.cancel_at_period_end AS "cancelAtPeriodEnd"
    FROM public.user_subscriptions subscription
    LEFT JOIN public.subscription_plans plan ON plan.id = subscription.plan_id
    WHERE subscription.user_id = ${user.id}::uuid
      AND subscription.status IN ('active', 'past_due', 'cancel_at_period_end', 'suspended')
    ORDER BY subscription.created_at DESC
    LIMIT 1
  `)
  const invoices = await getAuthDatabase().execute<{
    reference: string
    amountKobo: number
    status: string
    createdAt: string
  }>(sql`
    SELECT invoice.reference,
           invoice.amount_kobo AS "amountKobo",
           invoice.status::text AS "status",
           invoice.created_at::text AS "createdAt"
    FROM public.subscription_invoices invoice
    INNER JOIN public.user_subscriptions subscription
      ON subscription.id = invoice.subscription_id
    WHERE subscription.user_id = ${user.id}::uuid
    ORDER BY invoice.created_at DESC
    LIMIT 30
  `)
  return NextResponse.json({ subscription: rows[0] ?? null, invoices })
}
