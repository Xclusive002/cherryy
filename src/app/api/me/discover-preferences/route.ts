import { eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '../../../../server/chat-access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { profiles } from '../../../../server/db/schema'

export const runtime = 'nodejs'

export async function GET() {
  const user = await getAuthenticatedUser()
  if (!user) {
    return NextResponse.json({ error: 'Sign in to view your preferences.' }, { status: 401 })
  }

  const [profile] = await getAuthDatabase()
    .select({ distanceUnit: profiles.distanceUnit })
    .from(profiles)
    .where(eq(profiles.id, user.id))
    .limit(1)
  if (!profile) {
    return NextResponse.json({ error: 'Your profile could not be found.' }, { status: 404 })
  }

  return NextResponse.json({ distanceUnit: profile.distanceUnit })
}
