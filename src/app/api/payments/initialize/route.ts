import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../server/auth/access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { createSupabaseServerClient } from '../../../../server/supabase/server'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'
import {
  initializePaystackTransaction,
  PaystackError,
} from '../../../../server/monetization/paystack'

export const runtime = 'nodejs'

const checkoutSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('coin_topup'), packageId: z.string().uuid() }),
  z.object({
    type: z.literal('subscription'),
    planId: z.string().uuid(),
    interval: z.enum(['monthly', 'quarterly']),
  }),
])

interface CheckoutRow extends Record<string, unknown> {
  id: string
  reference: string
  userId: string
  type: 'coin_topup' | 'subscription'
  amountKobo: number
  status: string
  metadata: Record<string, unknown>
  planCode: string | null
  planCodeMonthly: string | null
  planCodeQuarterly: string | null
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const parsed = checkoutSchema.safeParse(await request.json().catch(() => null))
  const idempotencyKey = z.string().uuid().safeParse(request.headers.get('idempotency-key'))
  if (!parsed.success || !idempotencyKey.success) {
    return NextResponse.json({ error: 'Choose a valid purchase and try again.' }, { status: 400 })
  }

  const supabase = await createSupabaseServerClient({ writable: true })
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user?.email) {
    return NextResponse.json(
      { error: 'Sign in with a verified email to make a purchase.' },
      { status: 401 },
    )
  }
  const limit = await enforceRateLimit(
    request,
    'payment-initialize',
    [{ name: 'user', limit: 5, windowSeconds: 300 }],
    data.user.id,
  )
  if (limit) return limit

  const db = getAuthDatabase()
  const profilesForCheckout = await db.execute<{ eligible: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = ${data.user.id}::uuid
        AND status = 'active'
        AND onboarding_done_at IS NOT NULL
        AND date_of_birth <= CURRENT_DATE - INTERVAL '18 years'
    ) AS "eligible"
  `)
  if (!profilesForCheckout[0]?.eligible) {
    return NextResponse.json(
      { error: 'Complete verified 18+ onboarding before checkout.' },
      { status: 403 },
    )
  }

  const existingRows = await db.execute<CheckoutRow>(sql`
    SELECT id::text AS "id",
           reference,
           user_id::text AS "userId",
           type::text AS "type",
           amount_kobo AS "amountKobo",
           status::text AS "status",
           metadata,
           NULL::text AS "planCode",
           NULL::text AS "planCodeMonthly",
           NULL::text AS "planCodeQuarterly"
    FROM public.payment_transactions
    WHERE idempotency_key = ${idempotencyKey.data}
      AND user_id = ${data.user.id}::uuid
    LIMIT 1
  `)
  const previous = existingRows[0]
  if (previous) {
    const checkoutUrl = previous.metadata?.checkoutUrl
    if (previous.status === 'pending' && typeof checkoutUrl === 'string') {
      return NextResponse.json({
        reference: previous.reference,
        authorizationUrl: checkoutUrl,
        amountKobo: previous.amountKobo,
      })
    }
    return NextResponse.json(
      { error: 'This checkout request was already used. Start a new checkout.' },
      { status: 409 },
    )
  }

  const reference = `ch_${randomUUID().replaceAll('-', '')}`
  let subscriptionId: string | null = null
  let createdSubscription = false
  let amountKobo: number
  let type: CheckoutRow['type']
  let metadata: Record<string, unknown>
  let planCodeMonthly: string | null = null
  let planCodeQuarterly: string | null = null
  let planId: string | null = null
  let packageId: string | null = null
  let interval: 'monthly' | 'quarterly' | null = null

  try {
    if (parsed.data.type === 'coin_topup') {
      const packages = await db.execute<{ id: string; coins: number; priceKobo: number }>(sql`
        SELECT id::text AS "id", coins, price_kobo AS "priceKobo"
        FROM public.coin_packages
        WHERE id = ${parsed.data.packageId}::uuid AND enabled
        LIMIT 1
      `)
      const coinPackage = packages[0]
      if (!coinPackage) {
        return NextResponse.json(
          { error: 'That coin package is no longer available.' },
          { status: 404 },
        )
      }
      amountKobo = coinPackage.priceKobo
      type = 'coin_topup'
      packageId = coinPackage.id
      metadata = { coins: coinPackage.coins }
    } else {
      const plans = await db.execute<{
        id: string
        code: string
        monthlyPriceKobo: number
        quarterlyPriceKobo: number
        monthlyCode: string | null
        quarterlyCode: string | null
      }>(sql`
        SELECT id::text AS "id",
               code,
               monthly_price_kobo AS "monthlyPriceKobo",
               quarterly_price_kobo AS "quarterlyPriceKobo",
               paystack_monthly_plan_code AS "monthlyCode",
               paystack_quarterly_plan_code AS "quarterlyCode"
        FROM public.subscription_plans
        WHERE id = ${parsed.data.planId}::uuid AND enabled AND code <> 'free'
        LIMIT 1
      `)
      const plan = plans[0]
      if (!plan) {
        return NextResponse.json(
          { error: 'That subscription plan is no longer available.' },
          { status: 404 },
        )
      }
      amountKobo =
        parsed.data.interval === 'monthly' ? plan.monthlyPriceKobo : plan.quarterlyPriceKobo
      if (amountKobo < 1) {
        return NextResponse.json(
          { error: 'This subscription plan cannot be purchased.' },
          { status: 400 },
        )
      }
      type = 'subscription'
      const billingInterval = parsed.data.interval
      interval = billingInterval
      planId = plan.id
      planCodeMonthly = plan.monthlyCode
      planCodeQuarterly = plan.quarterlyCode
      const inserted = await db.transaction(async (tx) => {
        const current = await tx.execute<{ id: string; status: string }>(sql`
          SELECT id::text AS "id", status::text AS "status"
          FROM public.user_subscriptions
          WHERE user_id = ${data.user.id}::uuid
            AND status IN ('pending', 'active', 'past_due', 'cancel_at_period_end', 'suspended')
          ORDER BY created_at DESC
          LIMIT 1
          FOR UPDATE
        `)
        const currentSubscription = current[0]
        if (currentSubscription?.status === 'pending') {
          throw new Error('You already have a pending subscription checkout.')
        }
        if (currentSubscription) {
          subscriptionId = currentSubscription.id
        } else {
          const created = await tx.execute<{ id: string }>(sql`
            INSERT INTO public.user_subscriptions
              (user_id, plan_id, status, source, billing_interval)
            VALUES (
              ${data.user.id}::uuid,
              ${plan.id}::uuid,
              'pending',
              'paystack',
              ${billingInterval}
            )
            RETURNING id::text AS "id"
          `)
          subscriptionId = created[0]?.id ?? null
          createdSubscription = true
        }
        return subscriptionId
      })
      subscriptionId = inserted
      if (!subscriptionId) throw new Error('A subscription checkout could not be created.')
      metadata = { subscriptionId, planCode: plan.code }
    }

    await db.execute(sql`
      INSERT INTO public.payment_transactions
        (user_id, type, status, reference, idempotency_key, amount_kobo,
         coin_package_id, subscription_plan_id, billing_interval, metadata)
      VALUES (
        ${data.user.id}::uuid,
        ${type}::public.payment_transaction_type,
        'pending',
        ${reference},
        ${idempotencyKey.data},
        ${amountKobo},
        ${packageId}::uuid,
        ${planId}::uuid,
        ${interval},
        ${JSON.stringify(metadata)}::jsonb
      )
    `)
  } catch (reason) {
    if (
      reason instanceof Error &&
      reason.message === 'You already have a pending subscription checkout.'
    ) {
      return NextResponse.json({ error: reason.message }, { status: 409 })
    }
    throw reason
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL
  if (!appUrl) throw new Error('NEXT_PUBLIC_APP_URL is not configured.')
  const returnPath = type === 'subscription' ? '/subscriptions' : '/wallet'
  try {
    const checkout = await initializePaystackTransaction({
      email: data.user.email,
      amountKobo,
      reference,
      callbackUrl: new URL(
        `${returnPath}?payment=${encodeURIComponent(reference)}`,
        appUrl,
      ).toString(),
      metadata: {
        payment_reference: reference,
        user_id: data.user.id,
        type,
      },
      planCode:
        interval === null ? null : interval === 'monthly' ? planCodeMonthly : planCodeQuarterly,
    })
    await db.execute(sql`
      UPDATE public.payment_transactions
      SET metadata = metadata || ${JSON.stringify({ ...metadata, checkoutUrl: checkout.authorizationUrl })}::jsonb,
          updated_at = now()
      WHERE reference = ${reference}
    `)
    return NextResponse.json({
      reference,
      authorizationUrl: checkout.authorizationUrl,
      amountKobo,
    })
  } catch (reason) {
    await db.execute(sql`
      UPDATE public.payment_transactions
      SET status = 'failed', failure_reason = 'initialization_failed', updated_at = now()
      WHERE reference = ${reference} AND status = 'pending'
    `)
    if (createdSubscription && subscriptionId) {
      await db.execute(sql`
        UPDATE public.user_subscriptions
        SET status = 'cancelled', updated_at = now()
        WHERE id = ${subscriptionId}::uuid AND status = 'pending'
      `)
    }
    if (reason instanceof PaystackError) {
      return NextResponse.json({ error: reason.message }, { status: reason.status })
    }
    if (reason instanceof Error && reason.name === 'TimeoutError') {
      return NextResponse.json(
        { error: 'Paystack did not respond in time. Check your payment history before retrying.' },
        { status: 504 },
      )
    }
    return NextResponse.json({ error: 'Paystack could not start checkout.' }, { status: 502 })
  }
}
