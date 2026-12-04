import type { Env } from './env'
import { z } from 'zod'

export interface EmailMessage {
  to: string
  subject: string
  text: string
  html?: string
}

export interface EmailProvider {
  send(message: EmailMessage): Promise<void>
}

export type ResendFailureReason =
  'domain-unverified' | 'testing-restriction' | 'restricted-api-key' | 'sender-rejected' | 'unknown'

export class EmailDeliveryError extends Error {
  constructor(
    readonly status: number,
    readonly reason: ResendFailureReason = 'unknown',
  ) {
    super(`Email delivery failed with status ${status}.`)
    this.name = 'EmailDeliveryError'
  }
}

function classifyResendFailure(status: number, name: string, message: string): ResendFailureReason {
  const details = `${name} ${message}`.toLowerCase()
  if (/testing|only send emails? to|only send.*own email/.test(details)) {
    return 'testing-restriction'
  }
  if (/restricted.*api.?key|api.?key.*restricted|permission.*api.?key/.test(details)) {
    return 'restricted-api-key'
  }
  if (/domain/.test(details) && /verif|authorized|authorised|not allowed/.test(details)) {
    return 'domain-unverified'
  }
  if (status === 403 && /sender|\bfrom\b/.test(details)) return 'sender-rejected'
  return 'unknown'
}

export class ResendEmailProvider implements EmailProvider {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      }),
    })
    if (!response.ok) {
      let payload: unknown
      try {
        payload = await response.json()
      } catch {
        throw new EmailDeliveryError(response.status)
      }
      const error =
        payload && typeof payload === 'object'
          ? (payload as { name?: unknown; message?: unknown })
          : {}
      const name = typeof error.name === 'string' ? error.name : ''
      const detail = typeof error.message === 'string' ? error.message : ''
      throw new EmailDeliveryError(
        response.status,
        classifyResendFailure(response.status, name, detail),
      )
    }
  }
}

type ChatEmailJob =
  | { type: 'new-match'; matchId: string; userId: string }
  | { type: 'message-notification'; matchId: string; messageId: string }

const chatEmailJobSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('new-match'),
    matchId: z.string().min(1).max(64),
    userId: z.string().min(1).max(64),
  }),
  z.object({
    type: z.literal('message-notification'),
    matchId: z.string().min(1).max(64),
    messageId: z.string().min(1).max(64),
  }),
])

function provider(env: Env): EmailProvider | null {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return null
  return new ResendEmailProvider(env.RESEND_API_KEY, env.EMAIL_FROM)
}

async function sendMatchNotice(
  env: Env,
  email: EmailProvider,
  job: Extract<ChatEmailJob, { type: 'new-match' }>,
) {
  const recipient = await env.DB.prepare(
    `SELECT u.email FROM users u
     LEFT JOIN account_settings s ON s.user_id = u.id
     WHERE u.id = ? AND u.status = 'active'
       AND COALESCE(s.notify_new_matches, 1) = 1 LIMIT 1`,
  )
    .bind(job.userId)
    .first<{ email: string }>()
  if (!recipient) return
  const match = await env.DB.prepare(
    `SELECT id FROM matches WHERE id = ? AND unmatched_at IS NULL
     AND (user_a = ? OR user_b = ?)
     AND NOT EXISTS (
       SELECT 1 FROM blocks b
       WHERE (b.blocker_id = matches.user_a AND b.blocked_id = matches.user_b)
          OR (b.blocker_id = matches.user_b AND b.blocked_id = matches.user_a)
     ) LIMIT 1`,
  )
    .bind(job.matchId, job.userId, job.userId)
    .first()
  if (!match) return
  await email.send({
    to: recipient.email,
    subject: 'You have a new match on Cherryy',
    text: 'You have a new mutual match on Cherryy. Sign in to see who it is.',
  })
}

async function sendMessageNotice(
  env: Env,
  email: EmailProvider,
  job: Extract<ChatEmailJob, { type: 'message-notification' }>,
): Promise<void> {
  const row = await env.DB.prepare(
    `SELECT m.created_at AS createdAt, m.read_at AS readAt,
       m.delivered_at AS deliveredAt,
       CASE WHEN mt.user_a = m.sender_id THEN mt.user_b ELSE mt.user_a END AS recipientId
     FROM messages m INNER JOIN matches mt ON mt.id = m.match_id
     WHERE m.id = ? AND m.match_id = ? AND mt.unmatched_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = mt.user_a AND b.blocked_id = mt.user_b)
            OR (b.blocker_id = mt.user_b AND b.blocked_id = mt.user_a)
       ) LIMIT 1`,
  )
    .bind(job.messageId, job.matchId)
    .first<{
      createdAt: number
      readAt: number | null
      deliveredAt: number | null
      recipientId: string
    }>()
  if (!row || row.readAt || row.deliveredAt || Math.floor(Date.now() / 1000) - row.createdAt < 600)
    return

  const room = env.REALTIME.forMatch(job.matchId)
  const presenceResponse = await room.fetch('https://chat.internal/_internal/presence', {
    method: 'POST',
  })
  if (!presenceResponse.ok) throw new Error('Chat presence could not be checked for notification.')
  const presence = (await presenceResponse.json()) as { users?: string[] }
  if (presence.users?.includes(row.recipientId)) return

  const recipient = await env.DB.prepare(
    `SELECT u.email FROM users u
     LEFT JOIN account_settings s ON s.user_id = u.id
     WHERE u.id = ? AND u.status = 'active'
       AND COALESCE(s.notify_new_messages, 1) = 1 LIMIT 1`,
  )
    .bind(row.recipientId)
    .first<{ email: string }>()
  if (!recipient) return
  await email.send({
    to: recipient.email,
    subject: 'A new message is waiting on Cherryy',
    text: 'You have a new message on Cherryy. Sign in to read it.',
  })
}

export async function handleChatEmailJob(env: Env, input: unknown): Promise<boolean> {
  const parsed = chatEmailJobSchema.safeParse(input)
  if (!parsed.success) return false
  const job: ChatEmailJob = parsed.data
  const email = provider(env)
  if (!email) return true

  if (job.type === 'new-match') {
    await sendMatchNotice(env, email, job)
    return true
  }
  await sendMessageNotice(env, email, job)
  return true
}
