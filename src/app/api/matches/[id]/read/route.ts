import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../../server/auth/access'
import {
  getVerifiedChatUser,
  loadActiveMatch,
  lockMatchForMember,
} from '../../../../../server/chat-access'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'
import { messages } from '../../../../../server/db/schema'
import { chatReadInputSchema } from '../../../../../shared/chat'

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

  const parsed = chatReadInputSchema.safeParse(await request.json().catch(() => ({})))
  if (!parsed.success) {
    return NextResponse.json({ error: 'The delivery update is invalid.' }, { status: 400 })
  }

  const user = await getVerifiedChatUser()
  if (!user) {
    return NextResponse.json(
      { error: 'Sign in with a verified email to update delivery.' },
      { status: 401 },
    )
  }
  const conditions = [eq(messages.matchId, matchId.data), ne(messages.senderId, user.id)]
  if (parsed.data.messageIds?.length) {
    conditions.push(inArray(messages.id, parsed.data.messageIds))
  }
  const now = new Date()
  const update = {
    deliveredAt: sql`COALESCE(${messages.deliveredAt}, ${now})`,
    ...(parsed.data.status === 'read' ? { readAt: sql`COALESCE(${messages.readAt}, ${now})` } : {}),
  }
  const changed = await getAuthDatabase().transaction(async (tx) => {
    const lockedMatch = await lockMatchForMember(matchId.data, user.id, tx)
    if (!lockedMatch || !(await loadActiveMatch(matchId.data, user.id, tx))) return null
    return tx
      .update(messages)
      .set(update)
      .where(
        and(
          ...conditions,
          parsed.data.status === 'read' ? isNull(messages.readAt) : isNull(messages.deliveredAt),
        ),
      )
      .returning({ id: messages.id })
  })

  if (!changed) {
    return NextResponse.json({ error: 'This conversation is not available.' }, { status: 404 })
  }

  return NextResponse.json({ ok: true, count: changed.length })
}
