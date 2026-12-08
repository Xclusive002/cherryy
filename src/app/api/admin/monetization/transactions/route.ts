import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getMonetizationAdmin } from '../../../../../server/admin-access'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'

export const runtime = 'nodejs'

const statusSchema = z.enum(['pending', 'processing', 'success', 'failed', 'refunded'])
const typeSchema = z.enum(['coin_topup', 'subscription', 'refund'])

export async function GET(request: Request) {
  const { response } = await getMonetizationAdmin(false, true)
  if (response) return response
  const url = new URL(request.url)
  const statusValue = url.searchParams.get('status')
  const typeValue = url.searchParams.get('type')
  const status = statusValue ? statusSchema.safeParse(statusValue) : null
  const type = typeValue ? typeSchema.safeParse(typeValue) : null
  const search = url.searchParams.get('q')?.trim().slice(0, 100) ?? ''
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')
  const fromDate = from ? z.string().datetime().safeParse(from) : null
  const toDate = to ? z.string().datetime().safeParse(to) : null
  if (
    (status && !status.success) ||
    (type && !type.success) ||
    (fromDate && !fromDate.success) ||
    (toDate && !toDate.success)
  ) {
    return NextResponse.json({ error: 'Choose valid transaction filters.' }, { status: 400 })
  }
  const where = sql`
    WHERE (${status ? sql`payment.status = ${status.data}` : sql`true`})
      AND (${type ? sql`payment.type = ${type.data}::public.payment_transaction_type` : sql`true`})
      AND (${fromDate ? sql`payment.created_at >= ${new Date(fromDate.data)}` : sql`true`})
      AND (${toDate ? sql`payment.created_at < ${new Date(toDate.data)}` : sql`true`})
      AND (${search ? sql`(payment.reference ILIKE ${`%${search}%`} OR auth_user.email ILIKE ${`%${search}%`})` : sql`true`})
  `
  const transactions = await getAuthDatabase().execute<{
    id: string
    reference: string
    userId: string | null
    email: string | null
    type: string
    status: string
    amountKobo: number
    currency: string
    method: string | null
    feeKobo: number | null
    packageName: string | null
    planName: string | null
    createdAt: string
    paidAt: string | null
  }>(sql`
    SELECT payment.id::text AS "id",
           payment.reference,
           payment.user_id::text AS "userId",
           auth_user.email,
           payment.type::text AS "type",
           payment.status::text AS "status",
           payment.amount_kobo AS "amountKobo",
           payment.currency,
           payment.payment_method AS "method",
           payment.gateway_fee_kobo AS "feeKobo",
           package.name AS "packageName",
           plan.name AS "planName",
           payment.created_at::text AS "createdAt",
           payment.paid_at::text AS "paidAt"
    FROM public.payment_transactions payment
    LEFT JOIN public.profiles profile ON profile.id = payment.user_id
    LEFT JOIN auth.users auth_user ON auth_user.id = profile.id
    LEFT JOIN public.coin_packages package ON package.id = payment.coin_package_id
    LEFT JOIN public.subscription_plans plan ON plan.id = payment.subscription_plan_id
    ${where}
    ORDER BY payment.created_at DESC
    LIMIT 100
  `)
  const webhookEvents = await getAuthDatabase().execute<{
    eventType: string
    reference: string | null
    status: string
    attempts: number
    receivedAt: string
    processedAt: string | null
  }>(sql`
    SELECT event_type AS "eventType",
           reference,
           status,
           attempts,
           received_at::text AS "receivedAt",
           processed_at::text AS "processedAt"
    FROM public.payment_webhook_events
    ORDER BY received_at DESC
    LIMIT 50
  `)
  return NextResponse.json({ transactions, webhookEvents })
}
