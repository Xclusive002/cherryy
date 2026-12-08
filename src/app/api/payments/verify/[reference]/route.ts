import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'
import {
  fulfillVerifiedPayment,
  PaymentVerificationError,
} from '../../../../../server/monetization/fulfillment'
import {
  PaystackError,
  verifyPaystackTransaction,
} from '../../../../../server/monetization/paystack'
import { createSupabaseServerClient } from '../../../../../server/supabase/server'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ reference: string }> }

export async function GET(_request: Request, context: RouteContext) {
  const { reference } = await context.params
  const parsedReference = z
    .string()
    .regex(/^ch_[a-f\d]{32}$/i)
    .safeParse(reference)
  if (!parsedReference.success) {
    return NextResponse.json({ error: 'Choose a valid payment reference.' }, { status: 400 })
  }
  const supabase = await createSupabaseServerClient({ writable: true })
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user) {
    return NextResponse.json({ error: 'Sign in to verify this payment.' }, { status: 401 })
  }

  const db = getAuthDatabase()
  const rows = await db.execute<{ status: string }>(sql`
    SELECT status::text AS "status"
    FROM public.payment_transactions
    WHERE reference = ${parsedReference.data}
      AND user_id = ${data.user.id}::uuid
    LIMIT 1
  `)
  const payment = rows[0]
  if (!payment) return NextResponse.json({ error: 'Payment was not found.' }, { status: 404 })
  if (payment.status === 'success') {
    return NextResponse.json({ reference: parsedReference.data, status: 'success' })
  }
  if (payment.status === 'failed' || payment.status === 'refunded') {
    return NextResponse.json({ reference: parsedReference.data, status: payment.status })
  }

  try {
    const verified = await verifyPaystackTransaction(parsedReference.data)
    if (verified.status === 'success') {
      await fulfillVerifiedPayment(verified)
      return NextResponse.json({ reference: parsedReference.data, status: 'success' })
    }
    if (verified.status === 'failed' || verified.status === 'abandoned') {
      await db.execute(sql`
        UPDATE public.payment_transactions
        SET status = 'failed',
            failure_reason = ${verified.status},
            updated_at = now()
        WHERE reference = ${parsedReference.data} AND user_id = ${data.user.id}::uuid
          AND status IN ('pending', 'processing')
      `)
      await db.execute(sql`
        UPDATE public.user_subscriptions
        SET status = 'cancelled', updated_at = now()
        WHERE id = (
          SELECT (metadata->>'subscriptionId')::uuid
          FROM public.payment_transactions
          WHERE reference = ${parsedReference.data}
            AND type = 'subscription'
          LIMIT 1
        )
          AND status = 'pending'
      `)
      return NextResponse.json({ reference: parsedReference.data, status: 'failed' })
    }
    return NextResponse.json(
      { reference: parsedReference.data, status: 'pending' },
      { status: 202 },
    )
  } catch (reason) {
    if (reason instanceof PaymentVerificationError) {
      await db.execute(sql`
        UPDATE public.payment_transactions
        SET failure_reason = 'verification_mismatch', updated_at = now()
        WHERE reference = ${parsedReference.data} AND status <> 'success'
      `)
      return NextResponse.json({ error: reason.message }, { status: 409 })
    }
    if (reason instanceof PaystackError) {
      return NextResponse.json({ error: reason.message }, { status: reason.status })
    }
    if (reason instanceof Error && reason.name === 'TimeoutError') {
      return NextResponse.json(
        { error: 'Payment verification timed out. Try again shortly.' },
        { status: 504 },
      )
    }
    return NextResponse.json(
      { error: 'Payment verification is temporarily unavailable.' },
      { status: 502 },
    )
  }
}
