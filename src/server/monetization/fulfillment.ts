import { sql } from 'drizzle-orm'
import { getAuthDatabase } from '../db/auth-runtime'
import type { VerifiedPaystackTransaction } from './paystack'

interface PaymentRow extends Record<string, unknown> {
  id: string
  userId: string
  type: 'coin_topup' | 'subscription'
  status: string
  reference: string
  amountKobo: number
  currency: string
  packageId: string | null
  planId: string | null
  billingInterval: 'monthly' | 'quarterly' | null
  metadata: { coins?: number; subscriptionId?: string }
}

export class PaymentVerificationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PaymentVerificationError'
  }
}

export function addMonthsClamped(date: Date, months: number): Date {
  const result = new Date(date)
  const day = result.getUTCDate()
  result.setUTCDate(1)
  result.setUTCMonth(result.getUTCMonth() + months)
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate()
  result.setUTCDate(Math.min(day, lastDay))
  return result
}

export async function fulfillVerifiedPayment(
  verified: VerifiedPaystackTransaction,
): Promise<{ fulfilled: boolean; alreadyFulfilled: boolean }> {
  if (verified.status !== 'success') {
    throw new PaymentVerificationError('The payment has not succeeded.')
  }
  const db = getAuthDatabase()
  return db.transaction(async (tx) => {
    const rows = await tx.execute<PaymentRow>(sql`
      SELECT id::text AS "id",
             user_id::text AS "userId",
             type::text AS "type",
             status::text AS "status",
             reference,
             amount_kobo AS "amountKobo",
             currency,
             coin_package_id::text AS "packageId",
             subscription_plan_id::text AS "planId",
             billing_interval AS "billingInterval",
             metadata
      FROM public.payment_transactions
      WHERE reference = ${verified.reference}
      FOR UPDATE
    `)
    let payment = rows[0]
    if (!payment && verified.customerCode) {
      const currentSubscriptions = await tx.execute<{
        id: string
        userId: string
        planId: string
        interval: 'monthly' | 'quarterly'
        amountKobo: number
      }>(sql`
        SELECT subscription.id::text AS "id",
               subscription.user_id::text AS "userId",
               subscription.plan_id::text AS "planId",
               subscription.billing_interval AS "interval",
               CASE subscription.billing_interval
                 WHEN 'monthly' THEN plan.monthly_price_kobo
                 ELSE plan.quarterly_price_kobo
               END AS "amountKobo"
        FROM public.user_subscriptions subscription
        INNER JOIN public.subscription_plans plan ON plan.id = subscription.plan_id
        WHERE subscription.paystack_customer_code = ${verified.customerCode}
          AND (
            subscription.status IN ('active', 'past_due')
            OR (subscription.status = 'expired' AND NOT subscription.cancel_at_period_end)
          )
        ORDER BY subscription.current_period_end DESC
        LIMIT 1
        FOR UPDATE OF subscription
      `)
      const subscription = currentSubscriptions[0]
      if (subscription) {
        if (verified.amount !== subscription.amountKobo || verified.currency !== 'NGN') {
          throw new PaymentVerificationError('The renewal amount or currency does not match.')
        }
        await tx.execute(sql`
          INSERT INTO public.payment_transactions
            (user_id, type, status, reference, amount_kobo, currency,
             subscription_plan_id, billing_interval, metadata)
          SELECT
            ${subscription.userId}::uuid,
            'subscription',
            'pending',
            ${verified.reference},
            ${verified.amount},
            'NGN',
            ${subscription.planId}::uuid,
            ${subscription.interval},
            ${JSON.stringify({ subscriptionId: subscription.id, recurring: true })}::jsonb
          WHERE NOT EXISTS (
            SELECT 1 FROM public.payment_transactions
            WHERE reference = ${verified.reference}
          )
        `)
        const recurringRows = await tx.execute<PaymentRow>(sql`
          SELECT id::text AS "id",
                 user_id::text AS "userId",
                 type::text AS "type",
                 status::text AS "status",
                 reference,
                 amount_kobo AS "amountKobo",
                 currency,
                 coin_package_id::text AS "packageId",
                 subscription_plan_id::text AS "planId",
                 billing_interval AS "billingInterval",
                 metadata
          FROM public.payment_transactions
          WHERE reference = ${verified.reference}
          FOR UPDATE
        `)
        payment = recurringRows[0]
      }
    }
    if (!payment || !payment.userId) {
      throw new PaymentVerificationError('No matching payment was found.')
    }
    if (verified.reference !== payment.reference) {
      throw new PaymentVerificationError('The payment reference does not match.')
    }
    if (verified.amount !== payment.amountKobo || verified.currency !== payment.currency) {
      throw new PaymentVerificationError('The verified payment amount or currency does not match.')
    }
    if (payment.status === 'success') return { fulfilled: false, alreadyFulfilled: true }

    if (payment.type === 'coin_topup') {
      const coins = payment.metadata?.coins
      if (!Number.isSafeInteger(coins) || !coins || coins < 1) {
        throw new PaymentVerificationError('The coin package details are invalid.')
      }
      await tx.execute(sql`
        INSERT INTO public.wallets (user_id)
        VALUES (${payment.userId}::uuid)
        ON CONFLICT (user_id) DO NOTHING
      `)
      const walletRows = await tx.execute<{ balance: number }>(sql`
        SELECT balance_coins AS "balance"
        FROM public.wallets
        WHERE user_id = ${payment.userId}::uuid
        FOR UPDATE
      `)
      const currentBalance = walletRows[0]?.balance
      if (!Number.isSafeInteger(currentBalance) || currentBalance === undefined) {
        throw new Error('The wallet could not be locked for payment fulfillment.')
      }
      const newBalance = currentBalance + coins
      if (!Number.isSafeInteger(newBalance))
        throw new Error('The wallet balance is outside its limit.')
      await tx.execute(sql`
        UPDATE public.wallets
        SET balance_coins = ${newBalance}, updated_at = now()
        WHERE user_id = ${payment.userId}::uuid
      `)
      await tx.execute(sql`
        INSERT INTO public.wallet_transactions
          (user_id, type, amount_coins, balance_after, reference,
           payment_transaction_id, description)
        VALUES (
          ${payment.userId}::uuid, 'topup', ${coins}, ${newBalance},
          ${`paystack:${payment.reference}`}, ${payment.id}::uuid,
          'Cherryy Coins top-up'
        )
      `)
    } else {
      const subscriptionId = payment.metadata?.subscriptionId
      if (!subscriptionId || !payment.planId || !payment.billingInterval) {
        throw new PaymentVerificationError('The subscription details are invalid.')
      }
      const subscriptionRows = await tx.execute<{
        id: string
        userId: string
        planCode: string
        currentPeriodEnd: Date | null
      }>(sql`
        SELECT subscription.id::text AS "id",
               subscription.user_id::text AS "userId",
               purchase_plan.code AS "planCode",
               subscription.current_period_end AS "currentPeriodEnd"
        FROM public.user_subscriptions subscription
        INNER JOIN public.subscription_plans purchase_plan
          ON purchase_plan.id = ${payment.planId}::uuid
        WHERE subscription.id = ${subscriptionId}::uuid
          AND subscription.user_id = ${payment.userId}::uuid
        FOR UPDATE OF subscription
      `)
      const subscription = subscriptionRows[0]
      if (!subscription) {
        throw new PaymentVerificationError('No matching subscription was found.')
      }
      const paidAt = new Date()
      const currentEnd = subscription.currentPeriodEnd
      const periodStart = currentEnd && currentEnd > paidAt ? currentEnd : paidAt
      const periodEnd = addMonthsClamped(
        periodStart,
        payment.billingInterval === 'quarterly' ? 3 : 1,
      )
      await tx.execute(sql`
        UPDATE public.user_subscriptions
        SET plan_id = ${payment.planId}::uuid,
            status = 'active',
            source = 'paystack',
            billing_interval = ${payment.billingInterval},
            current_period_start = ${periodStart},
            current_period_end = ${periodEnd},
            cancel_at_period_end = false,
            paystack_customer_code = ${verified.customerCode ?? null},
            paystack_authorization_code = ${verified.authorizationCode ?? null},
            updated_at = now()
        WHERE id = ${subscription.id}::uuid
      `)
      const months = payment.billingInterval === 'quarterly' ? 3 : 1
      const boostCount = subscription.planCode === 'premium' ? 3 : 1
      for (let month = 0; month < months; month += 1) {
        const availableAt = addMonthsClamped(periodStart, month)
        const expiresAt = addMonthsClamped(periodStart, month + 1)
        await tx.execute(sql`
          INSERT INTO public.user_entitlements
            (user_id, feature_key, source, source_id, quantity_remaining,
             available_at, expires_at)
          VALUES (
            ${payment.userId}::uuid,
            'profile_boost',
            'subscription',
            ${subscription.id}::uuid,
            ${boostCount},
            ${availableAt},
            ${expiresAt}
          )
        `)
      }
      await tx.execute(sql`
        INSERT INTO public.subscription_invoices
          (subscription_id, payment_transaction_id, reference, amount_kobo,
           currency, status, period_start, period_end)
        VALUES (
          ${subscription.id}::uuid,
          ${payment.id}::uuid,
          ${payment.reference},
          ${payment.amountKobo},
          ${payment.currency},
          'success',
          ${periodStart},
          ${periodEnd}
        )
        ON CONFLICT (payment_transaction_id) DO NOTHING
      `)
    }

    await tx.execute(sql`
      UPDATE public.payment_transactions
      SET status = 'success',
          paid_at = now(),
          payment_method = ${verified.channel ?? null},
          gateway_fee_kobo = ${verified.fees ?? null},
          paystack_customer_code = ${verified.customerCode ?? null},
          paystack_authorization_code = ${verified.authorizationCode ?? null},
          updated_at = now()
      WHERE id = ${payment.id}::uuid
    `)
    await tx.execute(sql`
      INSERT INTO public.payment_customers (user_id, paystack_customer_code)
      VALUES (${payment.userId}::uuid, ${verified.customerCode ?? null})
      ON CONFLICT (user_id) DO UPDATE SET
        paystack_customer_code = COALESCE(EXCLUDED.paystack_customer_code,
          public.payment_customers.paystack_customer_code),
        updated_at = now()
    `)
    return { fulfilled: true, alreadyFulfilled: false }
  })
}
