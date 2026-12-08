import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { getMonetizationUser } from '../../../server/monetization/access'

export const runtime = 'nodejs'

export async function GET() {
  const { user, response } = await getMonetizationUser()
  if (response || !user) return response

  const db = getAuthDatabase()
  await db.execute(sql`
    INSERT INTO public.wallets (user_id)
    VALUES (${user.id}::uuid)
    ON CONFLICT (user_id) DO NOTHING
  `)
  const [wallet] = await db.execute<{ balance: number; updatedAt: string }>(sql`
    SELECT balance_coins AS "balance", updated_at::text AS "updatedAt"
    FROM public.wallets
    WHERE user_id = ${user.id}::uuid
    LIMIT 1
  `)
  const transactions = await db.execute<{
    id: string
    type: string
    amount: number
    balanceAfter: number
    description: string
    status: string | null
    reference: string
    createdAt: string
  }>(sql`
    SELECT ledger.id::text AS "id",
           ledger.type::text AS "type",
           ledger.amount_coins AS "amount",
           ledger.balance_after AS "balanceAfter",
           ledger.description,
           payment.status::text AS "status",
           ledger.reference,
           ledger.created_at::text AS "createdAt"
    FROM public.wallet_transactions ledger
    LEFT JOIN public.payment_transactions payment
      ON payment.id = ledger.payment_transaction_id
    WHERE ledger.user_id = ${user.id}::uuid
    ORDER BY ledger.created_at DESC
    LIMIT 30
  `)
  return NextResponse.json({
    wallet: { balance: wallet?.balance ?? 0, updatedAt: wallet?.updatedAt ?? null },
    transactions: transactions.map((item) => ({
      ...item,
    })),
  })
}
