import { after } from 'next/server'
import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import {
  getVerifiedChatUser,
  loadActiveMatch,
  lockMatchForMember,
} from '../../../../../server/chat-access'
import { notifyOfflineChatRecipient } from '../../../../../server/chat-email'
import { limitChatMessage } from '../../../../../server/chat-rate-limit'
import {
  decodeChatCursor,
  encodeChatCursor,
  isUnsafeEarlyMessage,
  messageDeliveryStatus,
} from '../../../../../server/chat-utils'
import { isSameOriginRequest } from '../../../../../server/auth/access'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'
import { messages } from '../../../../../server/db/schema'
import { chatMessageInputSchema } from '../../../../../shared/chat'

export const runtime = 'nodejs'
export const maxDuration = 30

type RouteContext = { params: Promise<{ id: string }> }
const matchIdSchema = z.string().uuid()
const pageSize = 50

function serializeMessage(message: typeof messages.$inferSelect) {
  return {
    id: message.id,
    clientId: message.clientId,
    matchId: message.matchId,
    senderId: message.senderId,
    body: message.body,
    createdAt: Math.floor(message.createdAt.getTime() / 1000),
    deliveredAt: message.deliveredAt ? Math.floor(message.deliveredAt.getTime() / 1000) : null,
    readAt: message.readAt ? Math.floor(message.readAt.getTime() / 1000) : null,
    status: messageDeliveryStatus(message.deliveredAt, message.readAt),
  } as const
}

export async function GET(request: Request, context: RouteContext) {
  const user = await getVerifiedChatUser()
  if (!user) {
    return NextResponse.json(
      { error: 'Sign in with a verified email to view messages.' },
      { status: 401 },
    )
  }

  const { id } = await context.params
  const matchId = matchIdSchema.safeParse(id)
  if (!matchId.success) {
    return NextResponse.json({ error: 'This conversation is not available.' }, { status: 404 })
  }

  const beforeValue = new URL(request.url).searchParams.get('before')
  const cursor = beforeValue ? decodeChatCursor(beforeValue) : null
  if (beforeValue && !cursor) {
    return NextResponse.json({ error: 'That message cursor is invalid.' }, { status: 400 })
  }

  const db = getAuthDatabase()
  const result = await db.transaction(async (tx) => {
    const lockedMatch = await lockMatchForMember(matchId.data, user.id, tx)
    if (!lockedMatch || !(await loadActiveMatch(matchId.data, user.id, tx))) return null

    const where = cursor
      ? and(
          eq(messages.matchId, matchId.data),
          or(
            lt(messages.createdAt, cursor.createdAt),
            and(eq(messages.createdAt, cursor.createdAt), lt(messages.id, cursor.id)),
          ),
        )
      : eq(messages.matchId, matchId.data)
    const rows = await tx
      .select()
      .from(messages)
      .where(where)
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(pageSize + 1)

    const hasMore = rows.length > pageSize
    const page = rows.slice(0, pageSize)
    const cursorRow = page[page.length - 1]
    const incomingIds = page
      .filter((message) => message.senderId !== user.id && message.deliveredAt === null)
      .map((message) => message.id)
    const deliveredAt = new Date()
    if (incomingIds.length) {
      await tx
        .update(messages)
        .set({ deliveredAt })
        .where(and(inArray(messages.id, incomingIds), isNull(messages.deliveredAt)))
    }

    const chronological = page.reverse().map((message) =>
      serializeMessage({
        ...message,
        deliveredAt:
          message.senderId !== user.id ? (message.deliveredAt ?? deliveredAt) : message.deliveredAt,
      }),
    )
    return {
      messages: chronological,
      hasMore,
      cursorRow,
    }
  })

  if (!result) {
    return NextResponse.json({ error: 'This conversation is not available.' }, { status: 404 })
  }
  return NextResponse.json({
    messages: result.messages,
    nextCursor:
      result.hasMore && result.cursorRow
        ? encodeChatCursor(result.cursorRow.createdAt, result.cursorRow.id)
        : null,
  })
}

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

  const parsed = chatMessageInputSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Enter a message up to 2,000 characters.' }, { status: 400 })
  }

  const user = await getVerifiedChatUser()
  if (!user) {
    return NextResponse.json(
      { error: 'Sign in with a verified email to send messages.' },
      { status: 401 },
    )
  }
  if (!(await loadActiveMatch(matchId.data, user.id))) {
    return NextResponse.json({ error: 'This conversation is not available.' }, { status: 404 })
  }

  const db = getAuthDatabase()
  const existing = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.matchId, matchId.data),
        eq(messages.senderId, user.id),
        eq(messages.clientId, parsed.data.clientId),
      ),
    )
    .limit(1)
  if (existing[0]) {
    return NextResponse.json({ message: serializeMessage(existing[0]), duplicate: true })
  }

  const rate = await limitChatMessage(matchId.data, user.id)
  if (!rate.success) {
    return NextResponse.json(
      { error: 'You are sending messages too quickly. Try again shortly.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(Math.max(1, Math.ceil((rate.reset - Date.now()) / 1000))),
        },
      },
    )
  }

  const result = await db.transaction(async (tx) => {
    const lockedMatch = await lockMatchForMember(matchId.data, user.id, tx)
    const activeMatch = lockedMatch ? await loadActiveMatch(matchId.data, user.id, tx) : null
    if (!activeMatch) return { error: 'unavailable' as const }

    const [duplicate] = await tx
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.matchId, matchId.data),
          eq(messages.senderId, user.id),
          eq(messages.clientId, parsed.data.clientId),
        ),
      )
      .limit(1)
    if (duplicate) return { message: serializeMessage(duplicate), duplicate: true as const }

    const counts = await tx.execute<{ count: number }>(sql`
      SELECT count(*)::int AS "count"
      FROM public.messages
      WHERE "match_id" = ${matchId.data}::uuid AND "sender_id" = ${user.id}::uuid
    `)
    if (isUnsafeEarlyMessage(parsed.data.body, Number(counts[0]?.count ?? 0))) {
      return { error: 'early_contact' as const }
    }

    const inserted = await tx
      .insert(messages)
      .values({
        matchId: matchId.data,
        senderId: user.id,
        clientId: parsed.data.clientId,
        body: parsed.data.body,
      })
      .onConflictDoNothing()
      .returning()
    if (inserted[0]) {
      const message = serializeMessage(inserted[0])
      return {
        message,
        duplicate: false as const,
        recipientId: activeMatch.userA === user.id ? activeMatch.userB : activeMatch.userA,
      }
    }

    const [concurrentDuplicate] = await tx
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.matchId, matchId.data),
          eq(messages.senderId, user.id),
          eq(messages.clientId, parsed.data.clientId),
        ),
      )
      .limit(1)
    return concurrentDuplicate
      ? { message: serializeMessage(concurrentDuplicate), duplicate: true as const }
      : { error: 'insert_failed' as const }
  })

  if ('error' in result) {
    if (result.error === 'unavailable') {
      return NextResponse.json({ error: 'This conversation is not available.' }, { status: 404 })
    }
    if (result.error === 'early_contact') {
      return NextResponse.json(
        { error: 'Links and phone numbers are blocked in your first three messages.' },
        { status: 400 },
      )
    }
    throw new Error('The chat message could not be saved.')
  }

  if (!result.duplicate) {
    after(() => notifyOfflineChatRecipient(matchId.data, result.message.id, result.recipientId))
  }
  return NextResponse.json(
    { message: result.message, duplicate: result.duplicate },
    { status: result.duplicate ? 200 : 201 },
  )
}
