import { Hono } from 'hono'
import { z } from 'zod'
import { reportReasonSchema } from '../shared/enums'
import type { Env } from './env'
import { isCsrfRequestAllowed } from './auth-helpers'
import type { AppContext, AuthUser } from './session'
import { recordReport } from './trust-safety'

export const chatRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser | null } }>()

const pageSize = 50
const reportSchema = z.object({
  reason: reportReasonSchema,
  details: z.string().trim().max(2000).optional(),
})

interface MatchAccess {
  id: string
  userA: string
  userB: string
}

async function activeMatch(context: AppContext, matchId: string, user: AuthUser) {
  return context.env.DB.prepare(
    `SELECT m.id, m.user_a AS userA, m.user_b AS userB
     FROM matches m
     WHERE m.id = ? AND m.unmatched_at IS NULL AND (m.user_a = ? OR m.user_b = ?)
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
     )
     LIMIT 1`,
  )
    .bind(matchId, user.id, user.id)
    .first<MatchAccess>()
}

function decodeCursor(cursor: string): { createdAt: number; id: string } | null {
  try {
    const [createdAt, id] = atob(cursor).split(':')
    const timestamp = Number(createdAt)
    if (!Number.isSafeInteger(timestamp) || !id || id.length > 64) return null
    return { createdAt: timestamp, id }
  } catch {
    return null
  }
}

function encodeCursor(createdAt: number, id: string): string {
  return btoa(`${createdAt}:${id}`)
}

function chatRoom(env: Env, matchId: string) {
  return env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(matchId))
}

async function notifyRoom(
  env: Env,
  matchId: string,
  path: '/_internal/close' | '/_internal/read',
  body?: unknown,
): Promise<void> {
  const response = await chatRoom(env, matchId).fetch(`https://chat.internal${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`The chat room did not accept ${path}.`)
}

chatRoutes.get('/chat/:matchId/ws', async (context) => {
  const user = context.get('user')
  if (!user) return context.json({ error: 'Sign in to open this conversation.' }, 401)
  const appUrl = context.env.APP_URL ?? context.req.url
  if (!isCsrfRequestAllowed(context.req.raw, appUrl)) {
    return context.json({ error: 'This chat connection did not pass the origin check.' }, 403)
  }
  const matchId = z.string().min(1).max(64).safeParse(context.req.param('matchId'))
  if (!matchId.success) return context.json({ error: 'This conversation is not available.' }, 404)
  const match = await activeMatch(context, matchId.data, user)
  if (!match) return context.json({ error: 'This conversation is not available.' }, 404)

  const id = context.env.CHAT_ROOM.idFromName(match.id)
  const stub = context.env.CHAT_ROOM.get(id)
  const headers = new Headers(context.req.raw.headers)
  headers.set('x-cherry-user-id', user.id)
  headers.set('x-cherry-match-id', match.id)
  return stub.fetch(new Request(context.req.raw, { headers }))
})

chatRoutes.get('/matches/:matchId/messages', async (context) => {
  const user = context.get('user')
  if (!user) return context.json({ error: 'Sign in to view this conversation.' }, 401)
  const matchId = z.string().min(1).max(64).safeParse(context.req.param('matchId'))
  if (!matchId.success) return context.json({ error: 'This conversation is not available.' }, 404)
  const match = await activeMatch(context, matchId.data, user)
  if (!match) return context.json({ error: 'This conversation is not available.' }, 404)

  const beforeValue = context.req.query('before')
  const before = beforeValue ? decodeCursor(beforeValue) : null
  if (beforeValue && !before) return context.json({ error: 'That message cursor is invalid.' }, 400)
  const results = await context.env.DB.prepare(
    `    SELECT id, client_id AS clientId, match_id AS matchId, sender_id AS senderId, body, created_at AS createdAt,
       delivered_at AS deliveredAt, read_at AS readAt
     FROM messages
     WHERE match_id = ? AND (? IS NULL OR created_at < ? OR (created_at = ? AND id < ?))
     ORDER BY created_at DESC, id DESC LIMIT ?`,
  )
    .bind(
      match.id,
      before?.createdAt ?? null,
      before?.createdAt ?? null,
      before?.createdAt ?? null,
      before?.id ?? null,
      pageSize + 1,
    )
    .all<{
      id: string
      clientId: string | null
      matchId: string
      senderId: string
      body: string
      createdAt: number
      deliveredAt: number | null
      readAt: number | null
    }>()
  const hasMore = results.results.length > pageSize
  const rows = results.results.slice(0, pageSize)
  const messages = rows.reverse().map((row) => ({
    ...row,
    status: row.readAt ? 'read' : row.deliveredAt ? 'delivered' : 'sent',
  }))
  const oldest = messages[0]
  return context.json({
    messages,
    nextCursor: hasMore && oldest ? encodeCursor(oldest.createdAt, oldest.id) : null,
  })
})

chatRoutes.post('/matches/:matchId/read', async (context) => {
  const user = context.get('user')
  if (!user) return context.json({ error: 'Sign in to update this conversation.' }, 401)
  const matchId = z.string().min(1).max(64).safeParse(context.req.param('matchId'))
  if (!matchId.success) return context.json({ error: 'This conversation is not available.' }, 404)
  const match = await activeMatch(context, matchId.data, user)
  if (!match) return context.json({ error: 'This conversation is not available.' }, 404)
  const now = Math.floor(Date.now() / 1000)
  const updated = await context.env.DB.prepare(
    `UPDATE messages SET read_at = ?, delivered_at = COALESCE(delivered_at, ?)
     WHERE match_id = ? AND sender_id != ? AND read_at IS NULL`,
  )
    .bind(now, now, match.id, user.id)
    .run()
  await notifyRoom(context.env, match.id, '/_internal/read', {
    userId: user.id,
    matchId: match.id,
    readAt: now,
  })
  return context.json({ ok: true, count: updated.meta.changes })
})

chatRoutes.post('/matches/:matchId/unmatch', async (context) => {
  const user = context.get('user')
  if (!user) return context.json({ error: 'Sign in to unmatch.' }, 401)
  const matchId = z.string().min(1).max(64).safeParse(context.req.param('matchId'))
  if (!matchId.success) return context.json({ error: 'This conversation is not available.' }, 404)
  const match = await activeMatch(context, matchId.data, user)
  if (!match) return context.json({ error: 'This conversation is not available.' }, 404)
  const now = Math.floor(Date.now() / 1000)
  await context.env.DB.batch([
    context.env.DB.prepare(
      'UPDATE matches SET unmatched_at = ? WHERE id = ? AND unmatched_at IS NULL',
    ).bind(now, match.id),
    context.env.DB.prepare(
      'DELETE FROM feed_queue WHERE (user_id = ? AND candidate_id = ?) OR (user_id = ? AND candidate_id = ?)',
    ).bind(match.userA, match.userB, match.userB, match.userA),
  ])
  await notifyRoom(context.env, match.id, '/_internal/close')
  return context.json({ ok: true })
})

chatRoutes.post('/matches/:matchId/block', async (context) => {
  const user = context.get('user')
  if (!user) return context.json({ error: 'Sign in to block this person.' }, 401)
  const matchId = z.string().min(1).max(64).safeParse(context.req.param('matchId'))
  if (!matchId.success) return context.json({ error: 'This conversation is not available.' }, 404)
  const match = await activeMatch(context, matchId.data, user)
  if (!match) return context.json({ error: 'This conversation is not available.' }, 404)
  const blockedId = match.userA === user.id ? match.userB : match.userA
  const now = Math.floor(Date.now() / 1000)
  await context.env.DB.batch([
    context.env.DB.prepare(
      'INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?) ON CONFLICT(blocker_id, blocked_id) DO NOTHING',
    ).bind(user.id, blockedId, now),
    context.env.DB.prepare(
      'UPDATE matches SET unmatched_at = ? WHERE id = ? AND unmatched_at IS NULL',
    ).bind(now, match.id),
    context.env.DB.prepare(
      'DELETE FROM feed_queue WHERE (user_id = ? AND candidate_id = ?) OR (user_id = ? AND candidate_id = ?)',
    ).bind(match.userA, match.userB, match.userB, match.userA),
  ])
  await notifyRoom(context.env, match.id, '/_internal/close')
  return context.json({ ok: true })
})

chatRoutes.post('/matches/:matchId/report', async (context) => {
  const user = context.get('user')
  if (!user) return context.json({ error: 'Sign in to report this person.' }, 401)
  const matchId = z.string().min(1).max(64).safeParse(context.req.param('matchId'))
  if (!matchId.success) return context.json({ error: 'This conversation is not available.' }, 404)
  const match = await activeMatch(context, matchId.data, user)
  if (!match) return context.json({ error: 'This conversation is not available.' }, 404)
  const parsed = reportSchema.safeParse(await context.req.json().catch(() => null))
  if (!parsed.success) return context.json({ error: 'Choose a valid report reason.' }, 400)
  const targetId = match.userA === user.id ? match.userB : match.userA
  await recordReport(context.env, {
    reporterId: user.id,
    targetId,
    matchId: match.id,
    reason: parsed.data.reason,
    details: parsed.data.details,
  })
  return context.json({ ok: true }, 201)
})
