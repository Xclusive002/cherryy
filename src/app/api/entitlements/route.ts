import { NextResponse } from 'next/server'
import { getMonetizationUser } from '../../../server/monetization/access'
import { getEntitlementSummary } from '../../../server/monetization/entitlements'

export const runtime = 'nodejs'

export async function GET() {
  const { user, response } = await getMonetizationUser()
  if (response || !user) return response
  const entitlements = await getEntitlementSummary(user.id)
  return NextResponse.json({ entitlements })
}
