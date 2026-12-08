import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getMonetizationAdmin } from '../../../../../server/admin-access'
import { isSameOriginRequest } from '../../../../../server/auth/access'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'
import { releaseRefundWalletHold } from '../../../../../server/monetization/refunds'

export const runtime = 'nodejs'

const requestSchema = z.object({
  paymentReference: z.string().min(1).max(120),
  amountKobo: z.number().int().min(1).max(1_000_000_000),
  reason: z.string().trim().min(5).max(500),
  action: z.enum(['approve', 'reject']),
})
const paystackRefundSchema = z.object({
  status: z.boolean(),
  data: z.object({ id: z.union([z.number(), z.string()]), status: z.string() }),
})

export async function GET() {
  const { response } = await getMonetizationAdmin()
  if (response) return response
  const refunds = await getAuthDatabase().execute(sql`
    SELECT refund.id::text AS "id",
           payment.reference AS "paymentReference",
           payment.type::text AS "paymentType",
           payment.amount_kobo AS "paymentAmountKobo",
           refund.amount_kobo AS "refundAmountKobo",
           refund.reason,
           refund.status::text AS "status",
           refund.paystack_refund_id AS "paystackRefundId",
           auth_user.email,
           refund.created_at::text AS "createdAt",
           refund.updated_at::text AS "updatedAt"
    FROM public.refund_records refund
    INNER JOIN public.payment_transactions payment
      ON payment.id = refund.payment_transaction_id
    LEFT JOIN public.profiles profile ON profile.id = payment.user_id
    LEFT JOIN auth.users auth_user ON auth_user.id = profile.id
    ORDER BY refund.created_at DESC
    LIMIT 100
  `)
  return NextResponse.json({ refunds })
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
  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Provide a valid transaction, amount and reason.' },
      { status: 400 },
    )
  }
  const refundId = randomUUID()
  const holdReference = `refund-hold:${refundId}`
  const approved = parsed.data.action === 'approve'
  let refundSubmitted = false

  try {
    const requestDetails = await getAuthDatabase().transaction(async (tx) => {
      const payments = await tx.execute<{
        id: string
        userId: string | null
        type: string
        amountKobo: number
        status: string
        reference: string
      }>(sql`
        SELECT id::text AS "id",
               user_id::text AS "userId",
               type::text AS "type",
               amount_kobo AS "amountKobo",
               status::text AS "status",
               reference
        FROM public.payment_transactions
        WHERE reference = ${parsed.data.paymentReference}
        FOR UPDATE
      `)
      const payment = payments[0]
      if (!payment || payment.status !== 'success') {
        throw new Error('Only a confirmed successful payment can be refunded.')
      }
      const existing = await tx.execute<{ refunded: number }>(sql`
        SELECT COALESCE(sum(amount_kobo), 0)::int AS "refunded"
        FROM public.refund_records
        WHERE payment_transaction_id = ${payment.id}::uuid
          AND status IN ('requested', 'pending', 'processed')
      `)
      const remaining = payment.amountKobo - (existing[0]?.refunded ?? 0)
      if (parsed.data.amountKobo > remaining) {
        throw new Error('The requested refund exceeds the amount available.')
      }
      if (approved && payment.type === 'coin_topup') {
        if (parsed.data.amountKobo % 100 !== 0 || !payment.userId) {
          throw new Error('This coin refund must be a whole number of coins for an active account.')
        }
        await tx.execute(sql`
          INSERT INTO public.wallets (user_id)
          VALUES (${payment.userId}::uuid)
          ON CONFLICT (user_id) DO NOTHING
        `)
        const wallets = await tx.execute<{ balance: number }>(sql`
          SELECT balance_coins AS "balance"
          FROM public.wallets
          WHERE user_id = ${payment.userId}::uuid
          FOR UPDATE
        `)
        const balance = wallets[0]?.balance
        const coins = parsed.data.amountKobo / 100
        if (balance === undefined || balance < coins) {
          throw new Error('The wallet does not have enough unspent coins to approve this refund.')
        }
        const newBalance = balance - coins
        await tx.execute(sql`
          UPDATE public.wallets
          SET balance_coins = ${newBalance}, updated_at = now()
          WHERE user_id = ${payment.userId}::uuid
        `)
        await tx.execute(sql`
          INSERT INTO public.wallet_transactions
            (user_id, type, amount_coins, balance_after, reference, description)
          VALUES (
            ${payment.userId}::uuid,
            'refund_hold',
            ${coins},
            ${newBalance},
            ${holdReference},
            'Coins held while a refund is processed'
          )
        `)
      }
      await tx.execute(sql`
        INSERT INTO public.refund_records
          (id, payment_transaction_id, requested_by, amount_kobo, reason,
           status, wallet_hold_reference)
        VALUES (
          ${refundId}::uuid,
          ${payment.id}::uuid,
          ${identity.id}::uuid,
          ${parsed.data.amountKobo},
          ${parsed.data.reason},
          ${approved ? 'pending' : 'rejected'}::public.refund_status,
          ${approved && payment.type === 'coin_topup' ? holdReference : null}
        )
      `)
      await tx.execute(sql`
        INSERT INTO public.monetization_admin_audit_log
          (actor_id, target_user_id, action, reason, previous_value,
           new_value, transaction_reference)
        VALUES (
          ${identity.id}::uuid,
          ${payment.userId}::uuid,
          ${approved ? 'refund.approve' : 'refund.reject'},
          ${parsed.data.reason},
          ${JSON.stringify({ paymentStatus: payment.status, availableRefundKobo: remaining })}::jsonb,
          ${JSON.stringify({ refundAmountKobo: parsed.data.amountKobo, status: approved ? 'pending' : 'rejected' })}::jsonb,
          ${payment.reference}
        )
      `)
      return { paymentId: payment.id, type: payment.type }
    })

    if (!approved) return NextResponse.json({ refundId, status: 'rejected' }, { status: 201 })

    const secret = process.env.PAYSTACK_SECRET_KEY
    if (!secret) throw new Error('Paystack is not configured.')
    refundSubmitted = true
    const gatewayResponse = await fetch('https://api.paystack.co/refund', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        transaction: parsed.data.paymentReference,
        amount: parsed.data.amountKobo,
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!gatewayResponse.ok) throw new Error('Paystack did not accept the refund request.')
    const gateway = paystackRefundSchema.safeParse(await gatewayResponse.json())
    if (!gateway.success || !gateway.data.status) {
      throw new Error('Paystack returned an invalid refund response.')
    }
    await getAuthDatabase().execute(sql`
      UPDATE public.refund_records
      SET paystack_refund_id = ${String(gateway.data.data.id)},
          status = ${gateway.data.data.status === 'processed' ? 'processed' : 'pending'}::public.refund_status,
          updated_at = now()
      WHERE id = ${refundId}::uuid
    `)
    if (gateway.data.data.status === 'processed') {
      const result = await getAuthDatabase().execute<{ refunded: number; amount: number }>(sql`
        SELECT payment.amount_kobo AS "amount",
               COALESCE(sum(refund.amount_kobo) FILTER (WHERE refund.status = 'processed'), 0)::int AS "refunded"
        FROM public.payment_transactions payment
        INNER JOIN public.refund_records refund
          ON refund.payment_transaction_id = payment.id
        WHERE payment.id = ${requestDetails.paymentId}::uuid
        GROUP BY payment.amount_kobo
      `)
      if ((result[0]?.refunded ?? 0) >= (result[0]?.amount ?? Number.MAX_SAFE_INTEGER)) {
        await getAuthDatabase().execute(sql`
          UPDATE public.payment_transactions
          SET status = 'refunded', updated_at = now()
          WHERE id = ${requestDetails.paymentId}::uuid
        `)
      }
    }
    return NextResponse.json({ refundId, status: gateway.data.data.status }, { status: 201 })
  } catch (reason) {
    if (approved && !refundSubmitted) {
      await releaseRefundWalletHold(refundId)
    }
    if (reason instanceof Error) {
      const expected = [
        'Only a confirmed successful payment can be refunded.',
        'The requested refund exceeds the amount available.',
        'This coin refund must be a whole number of coins for an active account.',
        'The wallet does not have enough unspent coins to approve this refund.',
      ]
      if (expected.includes(reason.message)) {
        return NextResponse.json({ error: reason.message }, { status: 409 })
      }
      if (reason.message === 'Paystack is not configured.') {
        return NextResponse.json({ error: reason.message }, { status: 503 })
      }
    }
    return NextResponse.json(
      {
        error: refundSubmitted
          ? 'The refund request outcome is unclear. The wallet hold remains in place while you check Paystack.'
          : 'Paystack could not complete the refund request. The wallet hold has been released.',
      },
      { status: 502 },
    )
  }
}
