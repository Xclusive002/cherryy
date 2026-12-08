import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../server/auth/access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { getMonetizationUser } from '../../../../server/monetization/access'
import { disablePaystackSubscription } from '../../../../server/monetization/paystack-subscription'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const { user, response } = await getMonetizationUser()
  if (response || !user) return response
  const limited = await enforceRateLimit(
    request,
    'subscription-cancel',
    [{ name: 'user', limit: 3, windowSeconds: 3600 }],
    user.id,
  )
  if (limited) return limited
  const body = await request.json().catch(() => null)
  const parsed = z.object({ subscriptionId: z.string().uuid() }).safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Choose a valid subscription.' }, { status: 400 })
  }

  const rows = await getAuthDatabase().execute<{
    status: string
    subscriptionCode: string | null
    emailToken: string | null
    periodEnd: string | null
  }>(sql`
    SELECT status::text AS "status",
           paystack_subscription_code AS "subscriptionCode",
           paystack_email_token AS "emailToken",
           current_period_end::text AS "periodEnd"
    FROM public.user_subscriptions
    WHERE id = ${parsed.data.subscriptionId}::uuid
      AND user_id = ${user.id}::uuid
      AND status IN ('active', 'past_due', 'cancel_at_period_end')
    LIMIT 1
  `)
  const subscription = rows[0]
  if (!subscription) {
    return NextResponse.json({ error: 'An active subscription was not found.' }, { status: 404 })
  }
  if (subscription.status === 'cancel_at_period_end') {
    return NextResponse.json({
      status: subscription.status,
      periodEnd: subscription.periodEnd,
    })
  }
  if (subscription.subscriptionCode && subscription.emailToken) {
    try {
      await disablePaystackSubscription(subscription.subscriptionCode, subscription.emailToken)
    } catch (reason) {
      if (reason instanceof Error && reason.name === 'TimeoutError') {
        return NextResponse.json(
          { error: 'Paystack did not respond. Your subscription has not been changed.' },
          { status: 504 },
        )
      }
      return NextResponse.json(
        { error: 'Paystack did not confirm cancellation. Your subscription has not been changed.' },
        { status: 502 },
      )
    }
  }
  await getAuthDatabase().execute(sql`
    UPDATE public.user_subscriptions
    SET status = 'cancel_at_period_end',
        cancel_at_period_end = true,
        updated_at = now()
    WHERE id = ${parsed.data.subscriptionId}::uuid
      AND user_id = ${user.id}::uuid
      AND status IN ('active', 'past_due')
  `)
  return NextResponse.json({
    status: 'cancel_at_period_end',
    periodEnd: subscription.periodEnd,
  })
}
