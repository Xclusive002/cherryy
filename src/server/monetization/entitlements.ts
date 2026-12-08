import { sql } from 'drizzle-orm'
import { getAuthDatabase } from '../db/auth-runtime'
import { subscriptionIncludesFeature } from './feature-access'

export type PaidPlanCode = 'plus' | 'premium'
export type FeatureKey =
  | 'unlimited_likes'
  | 'see_likes'
  | 'advanced_filters'
  | 'rewind'
  | 'incognito'
  | 'profile_insights'
  | 'profile_boost'
  | 'profile_boost_active'
  | 'profile_spotlight'
  | 'super_like'

export function currentPlanCodeQuery(userId: string) {
  return sql`
    SELECT plan.code AS "planCode"
    FROM public.user_subscriptions subscription
    INNER JOIN public.subscription_plans plan ON plan.id = subscription.plan_id
    WHERE subscription.user_id = ${userId}::uuid
      AND subscription.status IN ('active', 'past_due', 'cancel_at_period_end')
      AND subscription.current_period_end > now()
    ORDER BY subscription.current_period_end DESC
    LIMIT 1
  `
}

export async function getCurrentPlanCode(userId: string): Promise<PaidPlanCode | 'free'> {
  const rows = await getAuthDatabase().execute<{ planCode: string }>(currentPlanCodeQuery(userId))
  const code = rows[0]?.planCode
  return code === 'plus' || code === 'premium' ? code : 'free'
}

export async function getFeatureEntitlement(userId: string, feature: FeatureKey) {
  const [plan] = await getAuthDatabase().execute<{ planCode: string | null }>(sql`
    SELECT plan.code AS "planCode"
    FROM public.user_subscriptions subscription
    INNER JOIN public.subscription_plans plan ON plan.id = subscription.plan_id
    WHERE subscription.user_id = ${userId}::uuid
      AND subscription.status IN ('active', 'past_due', 'cancel_at_period_end')
      AND subscription.current_period_end > now()
    ORDER BY subscription.current_period_end DESC
    LIMIT 1
  `)
  if (plan?.planCode && subscriptionIncludesFeature(plan.planCode, feature)) {
    return { allowed: true, source: 'subscription' as const, remaining: null }
  }

  const entitlements = await getAuthDatabase().execute<{
    quantity: number | null
    expiresAt: string | null
  }>(sql`
    SELECT COALESCE(sum(quantity_remaining), 0)::int AS "quantity",
           min(expires_at)::text AS "expiresAt"
    FROM public.user_entitlements
    WHERE user_id = ${userId}::uuid
      AND feature_key = ${feature}
      AND available_at <= now()
      AND (expires_at IS NULL OR expires_at > now())
      AND (quantity_remaining IS NULL OR quantity_remaining > 0)
  `)
  const remaining = entitlements[0]?.quantity ?? 0
  return {
    allowed: remaining > 0,
    source: remaining > 0 ? ('purchase' as const) : null,
    remaining,
    expiresAt: entitlements[0]?.expiresAt ?? null,
  }
}

export async function getEntitlementSummary(userId: string) {
  const [plan] = await getAuthDatabase().execute<{
    planCode: string | null
    periodEnd: string | null
  }>(sql`
    SELECT plan.code AS "planCode",
           subscription.current_period_end::text AS "periodEnd"
    FROM public.user_subscriptions subscription
    INNER JOIN public.subscription_plans plan ON plan.id = subscription.plan_id
    WHERE subscription.user_id = ${userId}::uuid
      AND subscription.status IN ('active', 'past_due', 'cancel_at_period_end')
      AND subscription.current_period_end > now()
    ORDER BY subscription.current_period_end DESC
    LIMIT 1
  `)
  const purchased = await getAuthDatabase().execute<{
    featureKey: string
    remaining: number | null
    expiresAt: string | null
  }>(sql`
    SELECT feature_key AS "featureKey",
           sum(quantity_remaining)::int AS "remaining",
           min(expires_at)::text AS "expiresAt"
    FROM public.user_entitlements
    WHERE user_id = ${userId}::uuid
      AND source IN ('purchase', 'admin', 'subscription')
      AND available_at <= now()
      AND (expires_at IS NULL OR expires_at > now())
      AND (quantity_remaining IS NULL OR quantity_remaining > 0)
    GROUP BY feature_key
    ORDER BY feature_key
  `)
  return { plan: plan?.planCode ?? 'free', periodEnd: plan?.periodEnd ?? null, purchased }
}
