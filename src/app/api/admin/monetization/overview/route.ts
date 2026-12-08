import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getMonetizationAdmin } from '../../../../../server/admin-access'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'

export const runtime = 'nodejs'

export async function GET(request: Request) {
  const { response } = await getMonetizationAdmin()
  if (response) return response
  const url = new URL(request.url)
  const range = url.searchParams.get('range')
  const days = range === '7d' ? 7 : range === '90d' ? 90 : range === '365d' ? 365 : 30
  const rows = await getAuthDatabase().execute<{
    grossKobo: number
    gatewayFeesKobo: number
    refundsKobo: number
    successfulPayments: number
    failedPayments: number
    pendingPayments: number
    activeSubscriptions: number
    freeUsers: number
    plusSubscribers: number
    premiumSubscribers: number
    coinTopups: number
    storePurchases: number
    cancellations: number
  }>(sql`
    WITH selected_payments AS (
      SELECT * FROM public.payment_transactions
      WHERE created_at >= now() - (${days} * interval '1 day')
    ), active_plans AS (
      SELECT plan.code, subscription.user_id
      FROM public.user_subscriptions subscription
      INNER JOIN public.subscription_plans plan ON plan.id = subscription.plan_id
      WHERE subscription.status IN ('active', 'past_due', 'cancel_at_period_end')
        AND subscription.current_period_end > now()
    )
    SELECT COALESCE(sum(amount_kobo) FILTER (WHERE status = 'success'), 0)::int AS "grossKobo",
           COALESCE(sum(gateway_fee_kobo) FILTER (WHERE status = 'success'), 0)::int AS "gatewayFeesKobo",
           (SELECT COALESCE(sum(refund.amount_kobo), 0)::int
            FROM public.refund_records refund
            WHERE refund.status = 'processed'
              AND refund.created_at >= now() - (${days} * interval '1 day')) AS "refundsKobo",
           count(*) FILTER (WHERE status = 'success')::int AS "successfulPayments",
           count(*) FILTER (WHERE status = 'failed')::int AS "failedPayments",
           count(*) FILTER (WHERE status IN ('pending', 'processing'))::int AS "pendingPayments",
           (SELECT count(*)::int FROM active_plans) AS "activeSubscriptions",
           (SELECT count(*)::int FROM public.profiles profile
            WHERE profile.status = 'active' AND NOT EXISTS (
              SELECT 1 FROM active_plans WHERE active_plans.user_id = profile.id
            )) AS "freeUsers",
           (SELECT count(*)::int FROM active_plans WHERE code = 'plus') AS "plusSubscribers",
           (SELECT count(*)::int FROM active_plans WHERE code = 'premium') AS "premiumSubscribers",
           count(*) FILTER (WHERE type = 'coin_topup' AND status = 'success')::int AS "coinTopups",
           (SELECT count(*)::int FROM public.store_purchases
            WHERE created_at >= now() - (${days} * interval '1 day')
              AND status = 'completed') AS "storePurchases",
           (SELECT count(*)::int FROM public.user_subscriptions
            WHERE status IN ('cancel_at_period_end', 'cancelled')
              AND updated_at >= now() - (${days} * interval '1 day')) AS "cancellations"
    FROM selected_payments
  `)
  const byDay = await getAuthDatabase().execute<{
    day: string
    grossKobo: number
    count: number
  }>(sql`
    SELECT date_trunc('day', created_at)::date::text AS "day",
           sum(amount_kobo)::int AS "grossKobo",
           count(*)::int AS "count"
    FROM public.payment_transactions
    WHERE status = 'success'
      AND created_at >= now() - (${days} * interval '1 day')
    GROUP BY 1
    ORDER BY 1
  `)
  const byProduct = await getAuthDatabase().execute<{
    product: string
    coins: number
    purchases: number
  }>(sql`
    SELECT product_name AS "product",
           sum(price_coins)::int AS "coins",
           count(*)::int AS "purchases"
    FROM public.store_purchases
    WHERE status = 'completed'
      AND created_at >= now() - (${days} * interval '1 day')
    GROUP BY product_name
    ORDER BY count(*) DESC
  `)
  const summary = rows[0]
  return NextResponse.json({
    range: `${days}d`,
    overview: {
      ...summary,
      netEstimateKobo: Math.max(
        0,
        (summary?.grossKobo ?? 0) - (summary?.gatewayFeesKobo ?? 0) - (summary?.refundsKobo ?? 0),
      ),
    },
    revenueByDay: byDay,
    revenueByProduct: byProduct,
    revenueNote: 'Net is an estimate: gateway fees and processed refunds only.',
  })
}
