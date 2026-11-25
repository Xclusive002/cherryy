import type { Env } from './env'
import { createUlid } from './auth-helpers'
import { chatClientEventSchema } from '../shared/chat'
import { z } from 'zod'

interface SocketAttachment {
  userId: string
  matchId: string
}

interface ChatMessage {
  id: string
  clientId: string
  matchId: string
  senderId: string
  body: string
  createdAt: number
  deliveredAt: number | null
  readAt: number | null
  status: 'sent' | 'delivered' | 'read'
}

const BURST_WINDOW_SECONDS = 10
const BURST_LIMIT = 5
const SUSTAINED_WINDOW_SECONDS = 300
const SUSTAINED_LIMIT = 30
const internalReadSchema = z.object({
  userId: z.string().min(1).max(64),
  matchId: z.string().min(1).max(64),
  readAt: z.number().int().nonnegative(),
})

export function containsUnsafeContactDetails(body: string): boolean {
  const hasLink =
    /(?:https?:\/\/|www\.)\S+/i.test(body) ||
    /(?:^|[\s([{])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}\b/i.test(body)
  const hasPhone = /(?:\+?\d[\s().-]*){7,}/.test(body)
  return hasLink || hasPhone
}

function isActiveMatchQuery(matchId: string, userId?: string) {
  const membershipSql = userId ? 'AND (m.user_a = ? OR m.user_b = ?)' : ''
  return {
    sql: `SELECT m.user_a AS userA, m.user_b AS userB FROM matches m
      WHERE m.id = ? AND m.unmatched_at IS NULL ${membershipSql}
      AND NOT EXISTS (
        SELECT 1 FROM blocks b
        WHERE (b.blocker_id = m.user_a AND b.blocked_id = m.user_b)
           OR (b.blocker_id = m.user_b AND b.blocked_id = m.user_a)
      )
      AND NOT EXISTS (
        SELECT 1 FROM users held
        WHERE held.safety_hold_at IS NOT NULL AND held.id IN (m.user_a, m.user_b)
      )
      AND NOT EXISTS (
        SELECT 1 FROM users paused
        WHERE paused.discovery_paused_at IS NOT NULL AND paused.id IN (m.user_a, m.user_b)
          AND COALESCE(
            (SELECT pause_chat_allowed FROM account_settings WHERE user_id = paused.id),
            1
          ) = 0
      ) LIMIT 1`,
    values: userId ? [matchId, userId, userId] : [matchId],
  }
}

export class ChatRoom implements DurableObject {
  private messageWork: Promise<void> = Promise.resolve()

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env,
  ) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (request.method === 'POST' && url.pathname === '/_internal/presence') {
      const users = this.state
        .getWebSockets()
        .map((socket) => this.attachment(socket)?.userId)
        .filter((userId): userId is string => Boolean(userId))
      return Response.json({ users: [...new Set(users)] })
    }

    if (request.method === 'POST' && url.pathname === '/_internal/close') {
      for (const socket of this.state.getWebSockets()) {
        socket.close(4003, 'This match is no longer available.')
      }
      return Response.json({ ok: true })
    }

    if (request.method === 'POST' && url.pathname === '/_internal/purge') {
      for (const socket of this.state.getWebSockets()) {
        socket.close(4003, 'This account has been removed.')
      }
      await this.state.storage.deleteAll()
      return Response.json({ ok: true })
    }

    if (request.method === 'POST' && url.pathname === '/_internal/read') {
      const body = internalReadSchema.safeParse(await request.json().catch(() => null))
      if (!body.success) {
        return Response.json({ error: 'Invalid read receipt.' }, { status: 400 })
      }
      const rows = await this.env.DB.prepare(
        `SELECT id, sender_id AS senderId FROM messages
         WHERE match_id = ? AND sender_id != ? AND read_at = ?`,
      )
        .bind(body.data.matchId, body.data.userId, body.data.readAt)
        .all<{ id: string; senderId: string }>()
      for (const row of rows.results) {
        this.sendToUser(row.senderId, { type: 'delivery', messageId: row.id, status: 'read' })
      }
      return Response.json({ ok: true })
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket', { status: 426 })
    }

    const userId = request.headers.get('x-cherry-user-id')
    const matchId = request.headers.get('x-cherry-match-id')
    if (!userId || !matchId) return new Response('Unauthorized', { status: 401 })
    const membership = isActiveMatchQuery(matchId, userId)
    const row = await this.env.DB.prepare(membership.sql)
      .bind(...membership.values)
      .first()
    if (!row) return new Response('This conversation is not available.', { status: 403 })

    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]
    this.state.acceptWebSocket(server, [`match:${matchId}`, `user:${userId}`])
    server.serializeAttachment({ userId, matchId } satisfies SocketAttachment)
    server.send(JSON.stringify({ type: 'connected', userId }))
    await this.deliverPending(matchId, userId)
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const operation = this.messageWork.then(() => this.processWebSocketMessage(socket, raw))
    this.messageWork = operation.then(
      () => undefined,
      () => undefined,
    )
    await operation
  }

  private async processWebSocketMessage(
    socket: WebSocket,
    raw: string | ArrayBuffer,
  ): Promise<void> {
    const attachment = this.attachment(socket)
    if (!attachment) {
      socket.close(1011, 'Conversation state is unavailable.')
      return
    }
    let payload: unknown
    try {
      payload = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw))
    } catch {
      this.send(socket, { type: 'error', message: 'Send a valid chat request.' })
      return
    }

    const parsedEvent = chatClientEventSchema.safeParse(payload)
    if (!parsedEvent.success) {
      this.send(socket, { type: 'error', message: 'Send a valid chat request.' })
      return
    }
    const event = parsedEvent.data
    const activeQuery = isActiveMatchQuery(attachment.matchId, attachment.userId)
    const active = await this.env.DB.prepare(activeQuery.sql)
      .bind(...activeQuery.values)
      .first<{ userA: string; userB: string }>()
    if (!active) {
      socket.close(4003, 'This match is no longer available.')
      return
    }

    if (event.type === 'typing') {
      const otherUserId = this.otherUser(active, attachment.userId)
      this.sendToUser(otherUserId, {
        type: 'typing',
        userId: attachment.userId,
        isTyping: event.isTyping,
      })
      return
    }

    if (event.type === 'delivered') {
      await this.markDelivered(attachment, event.messageId)
      return
    }

    const clientId = event.clientId
    const body = event.body.trim()

    const existing = await this.env.DB.prepare(
      `SELECT id, client_id AS clientId, match_id AS matchId, sender_id AS senderId, body,
        created_at AS createdAt, delivered_at AS deliveredAt, read_at AS readAt
       FROM messages WHERE match_id = ? AND sender_id = ? AND client_id = ? LIMIT 1`,
    )
      .bind(attachment.matchId, attachment.userId, clientId)
      .first<Omit<ChatMessage, 'status'>>()
    if (existing) {
      this.send(socket, { type: 'message', message: this.withStatus(existing) })
      if (!this.state.getWebSockets(`user:${this.otherUser(active, attachment.userId)}`).length) {
        await this.enqueueMessageNotice(attachment.matchId, existing.id)
      }
      return
    }

    const count = await this.env.DB.prepare(
      'SELECT COUNT(*) AS count FROM messages WHERE match_id = ?',
    )
      .bind(attachment.matchId)
      .first<{ count: number }>()
    if ((count?.count ?? 0) < 3 && containsUnsafeContactDetails(body)) {
      this.send(socket, {
        type: 'blocked',
        clientId,
        message:
          'Links and phone numbers are blocked in your first three messages to help keep you safe.',
      })
      return
    }

    const now = Math.floor(Date.now() / 1000)
    const rateLimitError = await this.checkRateLimit(attachment.userId, now)
    if (rateLimitError) {
      this.send(socket, { type: 'rate_limited', clientId, message: rateLimitError })
      return
    }

    const otherUserId = this.otherUser(active, attachment.userId)
    const recipientConnected = this.state.getWebSockets(`user:${otherUserId}`).length > 0
    const id = createUlid()
    const deliveredAt = recipientConnected ? now : null
    const inserted = await this.env.DB.prepare(
      `INSERT INTO messages (id, match_id, sender_id, body, client_id, created_at, delivered_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(match_id, sender_id, client_id) DO NOTHING`,
    )
      .bind(id, attachment.matchId, attachment.userId, body, clientId, now, deliveredAt)
      .run()

    const saved = await this.env.DB.prepare(
      `SELECT id, client_id AS clientId, match_id AS matchId, sender_id AS senderId, body,
        created_at AS createdAt, delivered_at AS deliveredAt, read_at AS readAt
       FROM messages WHERE match_id = ? AND sender_id = ? AND client_id = ? LIMIT 1`,
    )
      .bind(attachment.matchId, attachment.userId, clientId)
      .first<Omit<ChatMessage, 'status'>>()
    if (!saved) throw new Error('The chat message could not be loaded after saving.')
    const message = this.withStatus(saved)
    this.broadcastMatch(attachment.matchId, { type: 'message', message })

    if (!recipientConnected) {
      await this.enqueueMessageNotice(attachment.matchId, message.id)
    } else if (inserted.meta.changes) {
      this.sendToUser(attachment.userId, {
        type: 'delivery',
        messageId: message.id,
        status: 'delivered',
      })
    }
  }

  async webSocketClose(socket: WebSocket): Promise<void> {
    const attachment = this.attachment(socket)
    if (attachment && this.state.getWebSockets(`user:${attachment.userId}`).length === 1) {
      const match = await this.env.DB.prepare(
        'SELECT user_a AS userA, user_b AS userB FROM matches WHERE id = ? LIMIT 1',
      )
        .bind(attachment.matchId)
        .first<{ userA: string; userB: string }>()
      if (match) {
        this.sendToUser(this.otherUser(match, attachment.userId), {
          type: 'typing',
          userId: attachment.userId,
          isTyping: false,
        })
      }
    }
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    socket.close(1011, 'The chat connection encountered an error.')
  }

  private attachment(socket: WebSocket): SocketAttachment | null {
    return (socket.deserializeAttachment() as SocketAttachment | null) ?? null
  }

  private send(socket: WebSocket, payload: unknown): void {
    socket.send(JSON.stringify(payload))
  }

  private sendToUser(userId: string, payload: unknown): void {
    for (const socket of this.state.getWebSockets(`user:${userId}`)) this.send(socket, payload)
  }

  private broadcastMatch(matchId: string, payload: unknown): void {
    for (const socket of this.state.getWebSockets(`match:${matchId}`)) this.send(socket, payload)
  }

  private otherUser(match: { userA: string; userB: string }, userId: string): string {
    return match.userA === userId ? match.userB : match.userA
  }

  private withStatus(message: Omit<ChatMessage, 'status'>): ChatMessage {
    return {
      ...message,
      status: message.readAt ? 'read' : message.deliveredAt ? 'delivered' : 'sent',
    }
  }

  private async checkRateLimit(userId: string, now: number): Promise<string | null> {
    return this.state.storage.transaction(async (transaction) => {
      const burstKey = `rate:${userId}:burst`
      const sustainedKey = `rate:${userId}:sustained`
      const burst = (await transaction.get<{ start: number; count: number }>(burstKey)) ?? {
        start: now,
        count: 0,
      }
      const sustained = (await transaction.get<{ start: number; count: number }>(sustainedKey)) ?? {
        start: now,
        count: 0,
      }
      if (now - burst.start >= BURST_WINDOW_SECONDS) {
        burst.start = now
        burst.count = 0
      }
      if (now - sustained.start >= SUSTAINED_WINDOW_SECONDS) {
        sustained.start = now
        sustained.count = 0
      }
      if (burst.count >= BURST_LIMIT) return 'You are sending messages quickly. Wait a few seconds.'
      if (sustained.count >= SUSTAINED_LIMIT)
        return 'You have reached the recent message limit. Try again in a few minutes.'
      burst.count += 1
      sustained.count += 1
      await transaction.put(burstKey, burst)
      await transaction.put(sustainedKey, sustained)
      return null
    })
  }

  private async deliverPending(matchId: string, recipientId: string): Promise<void> {
    const now = Math.floor(Date.now() / 1000)
    const result = await this.env.DB.prepare(
      `UPDATE messages SET delivered_at = ?
       WHERE match_id = ? AND sender_id != ? AND delivered_at IS NULL AND read_at IS NULL`,
    )
      .bind(now, matchId, recipientId)
      .run()
    if (!result.meta.changes) return
    const senderIds = await this.env.DB.prepare(
      `SELECT DISTINCT sender_id AS senderId FROM messages
       WHERE match_id = ? AND sender_id != ? AND delivered_at = ?`,
    )
      .bind(matchId, recipientId, now)
      .all<{ senderId: string }>()
    for (const row of senderIds.results) {
      this.sendToUser(row.senderId, { type: 'delivery-sync', status: 'delivered' })
    }
  }

  private async markDelivered(attachment: SocketAttachment, messageId: string): Promise<void> {
    const now = Math.floor(Date.now() / 1000)
    const result = await this.env.DB.prepare(
      `UPDATE messages SET delivered_at = ?
       WHERE id = ? AND match_id = ? AND sender_id != ? AND delivered_at IS NULL`,
    )
      .bind(now, messageId, attachment.matchId, attachment.userId)
      .run()
    if (!result.meta.changes) return
    const message = await this.env.DB.prepare(
      'SELECT sender_id AS senderId FROM messages WHERE id = ? LIMIT 1',
    )
      .bind(messageId)
      .first<{ senderId: string }>()
    if (message) {
      this.sendToUser(message.senderId, { type: 'delivery', messageId, status: 'delivered' })
    }
  }

  private async enqueueMessageNotice(matchId: string, messageId: string): Promise<void> {
    const key = `notification-queued:${messageId}`
    if (await this.state.storage.get<boolean>(key)) return
    await this.env.CHERRY_JOBS.send(
      { type: 'message-notification', matchId, messageId },
      { delaySeconds: 600 },
    )
    await this.state.storage.put(key, true)
  }
}
