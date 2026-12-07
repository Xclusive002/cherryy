import { NextResponse } from 'next/server'
import { and, eq, isNull } from 'drizzle-orm'
import { isSameOriginRequest } from '../../../../server/auth/access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { getReelsMember } from '../../../../server/reel-access'
import { reelNotifications } from '../../../../server/db/schema'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const access = await getReelsMember(request)
  if (access.response) return access.response

  await getAuthDatabase()
    .update(reelNotifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(reelNotifications.recipientId, access.member.userId),
        isNull(reelNotifications.readAt),
      ),
    )
  return NextResponse.json({ ok: true })
}
