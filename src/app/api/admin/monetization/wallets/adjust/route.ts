import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getMonetizationAdmin } from '../../../../../../server/admin-access'
import { isSameOriginRequest } from '../../../../../../server/auth/access'
import { getAuthDatabase } from '../../../../../../server/db/auth-runtime'

export const runtime = 'nodejs'

const adjustmentSchema = z.object({
  userId: z.string().uuid(),
  delta: z
    .number()
    .int()
    .min(-1_000_000)
    .max(1_000_000)
    .refine((value) => value !== 0),
  reason: z.string().trim().min(5).max(500),
})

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
  const parsed = adjustmentSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Provide a valid account, coin amount and reason.' },
      { status: 400 },
    )
  }
  const reference = `admin:${randomUUID()}`
  try {
    const balance = await getAuthDatabase().transaction(async (tx) => {
      await tx.execute(sql`
        INSERT INTO public.wallets (user_id)
        SELECT id FROM public.profiles WHERE id = ${parsed.data.userId}::uuid
        ON CONFLICT (user_id) DO NOTHING
      `)
      const rows = await tx.execute<{ previous: number }>(sql`
        SELECT balance_coins AS "previous"
        FROM public.wallets
        WHERE user_id = ${parsed.data.userId}::uuid
        FOR UPDATE
      `)
      const previous = rows[0]?.previous
      if (previous === undefined) throw new Error('The target account was not found.')
      const next = previous + parsed.data.delta
      if (next < 0) throw new Error('This adjustment would make the wallet balance negative.')
      await tx.execute(sql`
        UPDATE public.wallets
        SET balance_coins = ${next}, updated_at = now()
        WHERE user_id = ${parsed.data.userId}::uuid
      `)
      await tx.execute(sql`
        INSERT INTO public.wallet_transactions
          (user_id, type, amount_coins, balance_after, reference, description)
        VALUES (
          ${parsed.data.userId}::uuid,
          ${parsed.data.delta > 0 ? 'admin_credit' : 'admin_debit'}::public.wallet_transaction_type,
          ${Math.abs(parsed.data.delta)},
          ${next},
          ${reference},
          ${`Admin adjustment: ${parsed.data.reason}`}
        )
      `)
      await tx.execute(sql`
        INSERT INTO public.monetization_admin_audit_log
          (actor_id, target_user_id, action, reason, previous_value,
           new_value, transaction_reference)
        VALUES (
          ${identity.id}::uuid,
          ${parsed.data.userId}::uuid,
          'wallet.adjust',
          ${parsed.data.reason},
          ${JSON.stringify({ balanceCoins: previous })}::jsonb,
          ${JSON.stringify({ balanceCoins: next, delta: parsed.data.delta })}::jsonb,
          ${reference}
        )
      `)
      return next
    })
    return NextResponse.json({ balance, reference })
  } catch (reason) {
    if (
      reason instanceof Error &&
      reason.message === 'This adjustment would make the wallet balance negative.'
    ) {
      return NextResponse.json({ error: reason.message }, { status: 409 })
    }
    if (reason instanceof Error && reason.message === 'The target account was not found.') {
      return NextResponse.json({ error: reason.message }, { status: 404 })
    }
    throw reason
  }
}
