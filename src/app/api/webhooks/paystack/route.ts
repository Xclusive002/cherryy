import { createHash } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { fulfillVerifiedPayment } from '../../../../server/monetization/fulfillment'
import {
  isValidPaystackSignature,
  verifyPaystackTransaction,
} from '../../../../server/monetization/paystack'
import { releaseRefundWalletHold } from '../../../../server/monetization/refunds'
import {
  getPaystackSubscriptionCode,
  getPaystackWebhookReference,
  paystackWebhookSchema,
} from '../../../../server/monetization/webhook-events'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  const rawBody = await request.text()
  const signingSecret = process.env.PAYSTACK_WEBHOOK_SECRET ?? process.env.PAYSTACK_SECRET_KEY
  if (
    !isValidPaystackSignature(rawBody, request.headers.get('x-paystack-signature'), signingSecret)
  ) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 })
  }
  let payload: unknown
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid webhook payload.' }, { status: 400 })
  }
  const parsed = paystackWebhookSchema.safeParse(payload)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid webhook payload.' }, { status: 400 })
  }

  const { event, data } = parsed.data
  const reference = getPaystackWebhookReference(data)
  const subscriptionCode = getPaystackSubscriptionCode(data)
  const fingerprint = createHash('sha256').update(rawBody).digest('hex')
  const db = getAuthDatabase()
  const inserted = await db.execute<{ id: string }>(sql`
    INSERT INTO public.payment_webhook_events
      (event_fingerprint, event_type, reference, status, attempts)
    VALUES (${fingerprint}, ${event}, ${reference}, 'processing', 1)
    ON CONFLICT (event_fingerprint) DO NOTHING
    RETURNING id::text AS "id"
  `)
  let eventId = inserted[0]?.id
  if (!eventId) {
    const duplicates = await db.execute<{ id: string; status: string }>(sql`
      SELECT id::text AS "id", status
      FROM public.payment_webhook_events
      WHERE event_fingerprint = ${fingerprint}
      ORDER BY received_at DESC
      LIMIT 1
      FOR UPDATE
    `)
    const duplicate = duplicates[0]
    if (!duplicate) {
      return NextResponse.json({ error: 'Webhook event could not be recorded.' }, { status: 503 })
    }
    if (duplicate.status === 'processed' || duplicate.status === 'ignored') {
      return NextResponse.json({ received: true, duplicate: true })
    }
    eventId = duplicate.id
    await db.execute(sql`
      UPDATE public.payment_webhook_events
      SET status = 'processing', attempts = attempts + 1, error_code = NULL
      WHERE id = ${eventId}::uuid
    `)
  }

  try {
    if (event === 'charge.success') {
      if (!reference) throw new Error('Webhook reference is missing.')
      const verified = await verifyPaystackTransaction(reference)
      await fulfillVerifiedPayment(verified)
      await db.execute(sql`
        UPDATE public.payment_webhook_events
        SET status = 'processed', processed_at = now()
        WHERE id = ${eventId}::uuid
      `)
      return NextResponse.json({ received: true })
    }

    if (event === 'subscription.create') {
      const customerCode = data.customer?.customer_code
      if (!subscriptionCode || !data.email_token || !customerCode) {
        throw new Error('Recurring subscription details are incomplete.')
      }
      const updated = await db.execute<{ id: string }>(sql`
        UPDATE public.user_subscriptions subscription
        SET paystack_subscription_code = ${subscriptionCode},
            paystack_email_token = ${data.email_token},
            paystack_customer_code = ${customerCode},
            updated_at = now()
        FROM public.payment_customers customer
        WHERE customer.user_id = subscription.user_id
          AND customer.paystack_customer_code = ${customerCode}
          AND subscription.status IN ('active', 'past_due')
        RETURNING subscription.id::text AS "id"
      `)
      if (!updated.length) throw new Error('The recurring subscription owner could not be matched.')
    } else if (event === 'subscription.disable' && subscriptionCode) {
      await db.execute(sql`
        UPDATE public.user_subscriptions
        SET status = CASE
              WHEN current_period_end > now() THEN 'cancel_at_period_end'::public.subscription_status
              ELSE 'expired'::public.subscription_status
            END,
            cancel_at_period_end = true,
            updated_at = now()
        WHERE paystack_subscription_code = ${subscriptionCode}
          AND status IN ('active', 'past_due', 'cancel_at_period_end')
      `)
    } else if (event === 'invoice.payment_failed' && subscriptionCode) {
      await db.execute(sql`
        UPDATE public.user_subscriptions
        SET status = 'past_due', updated_at = now()
        WHERE paystack_subscription_code = ${subscriptionCode}
          AND status = 'active'
      `)
    } else if (event === 'charge.failed' && reference) {
      await db.execute(sql`
        UPDATE public.payment_transactions
        SET status = 'failed', failure_reason = 'charge_failed', updated_at = now()
        WHERE reference = ${reference} AND status IN ('pending', 'processing')
      `)
      await db.execute(sql`
        UPDATE public.user_subscriptions
        SET status = 'cancelled', updated_at = now()
        WHERE id = (
          SELECT (metadata->>'subscriptionId')::uuid
          FROM public.payment_transactions
          WHERE reference = ${reference} AND type = 'subscription'
          LIMIT 1
        )
          AND status = 'pending'
      `)
    } else if (event === 'refund.processed' && reference) {
      const refundRows = await db.execute<{ id: string; paymentId: string }>(sql`
        UPDATE public.refund_records refund
        SET status = 'processed', updated_at = now()
        FROM public.payment_transactions payment
        WHERE refund.payment_transaction_id = payment.id
          AND payment.reference = ${reference}
          AND refund.status = 'pending'
          AND (${data.id === undefined ? sql`true` : sql`refund.paystack_refund_id = ${String(data.id)}`})
        RETURNING refund.id::text AS "id",
                  refund.payment_transaction_id::text AS "paymentId"
      `)
      const refund = refundRows[0]
      if (refund) {
        const totals = await db.execute<{ total: number; refunded: number }>(sql`
          SELECT payment.amount_kobo AS "total",
                 COALESCE(sum(refund.amount_kobo)
                   FILTER (WHERE refund.status = 'processed'), 0)::int AS "refunded"
          FROM public.payment_transactions payment
          INNER JOIN public.refund_records refund
            ON refund.payment_transaction_id = payment.id
          WHERE payment.id = ${refund.paymentId}::uuid
          GROUP BY payment.amount_kobo
        `)
        if ((totals[0]?.refunded ?? 0) >= (totals[0]?.total ?? Number.MAX_SAFE_INTEGER)) {
          await db.execute(sql`
            UPDATE public.payment_transactions
            SET status = 'refunded', updated_at = now()
            WHERE id = ${refund.paymentId}::uuid AND status = 'success'
          `)
        }
      } else {
        const alreadyProcessed = await db.execute<{ id: string }>(sql`
          SELECT refund.id::text AS "id"
          FROM public.refund_records refund
          INNER JOIN public.payment_transactions payment
            ON refund.payment_transaction_id = payment.id
          WHERE payment.reference = ${reference}
            AND refund.status = 'processed'
            AND (${data.id === undefined ? sql`true` : sql`refund.paystack_refund_id = ${String(data.id)}`})
          LIMIT 1
        `)
        if (!alreadyProcessed.length) throw new Error('The processed refund could not be matched.')
      }
    } else if (event === 'refund.failed' && reference) {
      const failedRefunds = await db.execute<{ id: string }>(sql`
        SELECT refund.id::text AS "id"
        FROM public.refund_records refund
        INNER JOIN public.payment_transactions payment
          ON refund.payment_transaction_id = payment.id
        WHERE payment.reference = ${reference}
          AND refund.status IN ('pending', 'failed')
          AND (${data.id === undefined ? sql`true` : sql`refund.paystack_refund_id = ${String(data.id)}`})
      `)
      if (!failedRefunds.length) throw new Error('The failed refund could not be matched.')
      for (const refund of failedRefunds) await releaseRefundWalletHold(refund.id)
    } else {
      await db.execute(sql`
        UPDATE public.payment_webhook_events
        SET status = 'ignored', processed_at = now()
        WHERE id = ${eventId}::uuid
      `)
      return NextResponse.json({ received: true, ignored: true })
    }

    await db.execute(sql`
      UPDATE public.payment_webhook_events
      SET status = 'processed', processed_at = now()
      WHERE id = ${eventId}::uuid
    `)
    return NextResponse.json({ received: true })
  } catch {
    await db.execute(sql`
      UPDATE public.payment_webhook_events
      SET status = 'failed', error_code = 'processing_failed'
      WHERE id = ${eventId}::uuid
    `)
    return NextResponse.json(
      { error: 'Webhook processing failed; Paystack may retry.' },
      { status: 503 },
    )
  }
}
