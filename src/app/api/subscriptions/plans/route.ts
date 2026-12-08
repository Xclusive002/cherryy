import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { getMonetizationUser } from '../../../../server/monetization/access'

export const runtime = 'nodejs'

export async function GET() {
  const { response } = await getMonetizationUser()
  if (response) return response
  const plans = await getAuthDatabase().execute<{
    id: string
    code: string
    name: string
    description: string
    monthlyPriceKobo: number
    quarterlyPriceKobo: number
    features: unknown
  }>(sql`
    SELECT id::text AS "id",
           code,
           name,
           description,
           monthly_price_kobo AS "monthlyPriceKobo",
           quarterly_price_kobo AS "quarterlyPriceKobo",
           features
    FROM public.subscription_plans
    WHERE enabled
    ORDER BY CASE code WHEN 'free' THEN 0 WHEN 'plus' THEN 1 ELSE 2 END
  `)
  return NextResponse.json({ plans })
}
