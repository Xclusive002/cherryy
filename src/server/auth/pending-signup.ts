import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

export const PENDING_SIGNUP_COOKIE = 'cherryy_pending_signup'
export const PENDING_SIGNUP_TTL_SECONDS = 7 * 24 * 60 * 60

const userIdSchema = z.string().uuid()

function signingSecret(): string {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret) throw new Error('Pending signup signing is not configured.')
  return secret
}

function signature(payload: string): string {
  return createHmac('sha256', signingSecret()).update(payload).digest('base64url')
}

export function createPendingSignupTicket(userId: string, now = Date.now()): string {
  if (!userIdSchema.safeParse(userId).success) {
    throw new Error('Pending signup user ID is invalid.')
  }
  const expiresAt = Math.floor(now / 1000) + PENDING_SIGNUP_TTL_SECONDS
  const payload = `${userId}.${expiresAt}`
  return `${payload}.${signature(payload)}`
}

export function readPendingSignupUserId(
  ticket: string | undefined,
  now = Date.now(),
): string | null {
  if (!ticket || ticket.length > 160) return null

  const [userId, expiresAtValue, suppliedSignature, extra] = ticket.split('.')
  if (extra !== undefined || !userIdSchema.safeParse(userId).success) return null

  const expiresAt = Number(expiresAtValue)
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(now / 1000)) return null

  const payload = `${userId}.${expiresAt}`
  const expected = Buffer.from(signature(payload), 'base64url')
  const supplied = Buffer.from(suppliedSignature ?? '', 'base64url')
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return null

  return userId
}
