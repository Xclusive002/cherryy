import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '../../../../server/chat-access'
import { getAppNavigationBadgeCounts } from '../../../../server/navigation-badges'

export const runtime = 'nodejs'

export async function GET() {
  const user = await getAuthenticatedUser()
  if (!user) {
    return NextResponse.json({ error: 'Sign in to view navigation counts.' }, { status: 401 })
  }

  return NextResponse.json(await getAppNavigationBadgeCounts(user.id))
}
