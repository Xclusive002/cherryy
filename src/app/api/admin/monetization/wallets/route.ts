import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getMonetizationAdmin } from '../../../../../server/admin-access'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'

export const runtime = 'nodejs'

export async function GET(request: Request) {
  const { response } = await getMonetizationAdmin()
  if (response) return response
  const query = new URL(request.url).searchParams.get('q')?.trim().slice(0, 100) ?? ''
  if (query.length < 2) {
    return NextResponse.json({ wallets: [], message: 'Enter at least two characters to search.' })
  }
  const wallets = await getAuthDatabase().execute<{
    userId: string
    email: string | null
    displayName: string | null
    balance: number
    updatedAt: string
  }>(sql`
    SELECT wallet.user_id::text AS "userId",
           auth_user.email,
           profile.display_name AS "displayName",
           wallet.balance_coins AS "balance",
           wallet.updated_at::text AS "updatedAt"
    FROM public.wallets wallet
    INNER JOIN public.profiles profile ON profile.id = wallet.user_id
    LEFT JOIN auth.users auth_user ON auth_user.id = profile.id
    WHERE auth_user.email ILIKE ${`%${query}%`}
       OR profile.display_name ILIKE ${`%${query}%`}
       OR wallet.user_id::text = ${query}
    ORDER BY wallet.updated_at DESC
    LIMIT 50
  `)
  const ledger = wallets.length
    ? await getAuthDatabase().execute<{
        userId: string
        reference: string
        type: string
        amount: number
        balanceAfter: number
        description: string
        createdAt: string
      }>(sql`
        SELECT user_id::text AS "userId",
               reference,
               type::text AS "type",
               amount_coins AS "amount",
               balance_after AS "balanceAfter",
               description,
               created_at::text AS "createdAt"
        FROM public.wallet_transactions
        WHERE user_id IN (${sql.join(
          wallets.map((wallet) => sql`${wallet.userId}::uuid`),
          sql`, `,
        )})
        ORDER BY created_at DESC
        LIMIT 200
      `)
    : []
  return NextResponse.json({ wallets, ledger })
}
