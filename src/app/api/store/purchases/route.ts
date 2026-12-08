import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { getMonetizationUser } from '../../../../server/monetization/access'

export const runtime = 'nodejs'

export async function GET() {
  const { user, response } = await getMonetizationUser()
  if (response || !user) return response
  const purchases = await getAuthDatabase().execute<{
    id: string
    productName: string
    priceCoins: number
    quantity: number
    status: string
    createdAt: string
    reference: string
  }>(sql`
    SELECT id::text AS "id",
           product_name AS "productName",
           price_coins AS "priceCoins",
           quantity,
           status::text AS "status",
           created_at::text AS "createdAt",
           reference
    FROM public.store_purchases
    WHERE user_id = ${user.id}::uuid
    ORDER BY created_at DESC
    LIMIT 50
  `)
  return NextResponse.json({ purchases })
}
