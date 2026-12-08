import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { getMonetizationUser } from '../../../../server/monetization/access'

export const runtime = 'nodejs'

export async function GET() {
  const { response } = await getMonetizationUser()
  if (response) return response
  const packages = await getAuthDatabase().execute<{
    id: string
    code: string
    name: string
    coins: number
    priceKobo: number
    popular: boolean
  }>(sql`
    SELECT id::text AS "id", code, name, coins, price_kobo AS "priceKobo", popular
    FROM public.coin_packages
    WHERE enabled
    ORDER BY price_kobo
  `)
  return NextResponse.json({ packages })
}
