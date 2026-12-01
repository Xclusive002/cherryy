import { and, eq, isNull, or } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../../server/auth/access'
import { getVerifiedChatUser, lockMatchForMember } from '../../../../../server/chat-access'
import { broadcastMatchEvent } from '../../../../../server/chat-realtime'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'
import { feedQueue, matches } from '../../../../../server/db/schema'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ id: string }> }
const matchIdSchema = z.string().uuid()

export async function POST(request: Request, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }

  const { id } = await context.params
  const matchId = matchIdSchema.safeParse(id)
  if (!matchId.success) {
    return NextResponse.json({ error: 'This conversation is not available.' }, { status: 404 })
  }

  const user = await getVerifiedChatUser()
  if (!user) {
    return NextResponse.json(
      { error: 'Sign in with a verified email to unmatch.' },
      { status: 401 },
    )
  }

  const result = await getAuthDatabase().transaction(async (tx) => {
    const match = await lockMatchForMember(matchId.data, user.id, tx)
    if (!match) return null

    const [closed] = await tx
      .update(matches)
      .set({ unmatchedAt: new Date() })
      .where(and(eq(matches.id, match.id), isNull(matches.unmatchedAt)))
      .returning({ id: matches.id })

    if (closed) {
      await tx
        .delete(feedQueue)
        .where(
          or(
            and(eq(feedQueue.userId, match.userA), eq(feedQueue.candidateId, match.userB)),
            and(eq(feedQueue.userId, match.userB), eq(feedQueue.candidateId, match.userA)),
          ),
        )
    }
    return { match, changed: Boolean(closed) }
  })

  if (!result) {
    return NextResponse.json({ error: 'This conversation is not available.' }, { status: 404 })
  }
  if (result.changed) {
    await broadcastMatchEvent(result.match.id, 'conversation_closed', { reason: 'unmatched' })
  }
  return NextResponse.json({ ok: true })
}
