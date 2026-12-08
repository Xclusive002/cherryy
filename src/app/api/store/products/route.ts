import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { getMonetizationUser } from '../../../../server/monetization/access'

export const runtime = 'nodejs'

export async function GET() {
  const { response } = await getMonetizationUser()
  if (response) return response
  const products = await getAuthDatabase().execute<{
    id: string
    code: string
    name: string
    description: string
    priceCoins: number
    quantity: number
    durationSeconds: number | null
  }>(sql`
    SELECT id::text AS "id",
           code,
           name,
           description,
           price_coins AS "priceCoins",
           quantity,
           duration_seconds AS "durationSeconds"
    FROM public.store_products
    WHERE enabled
    ORDER BY price_coins
  `)
  return NextResponse.json({ products })
}
