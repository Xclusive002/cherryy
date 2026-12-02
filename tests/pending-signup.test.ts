import { beforeEach, describe, expect, it } from 'vitest'
import {
  createPendingSignupTicket,
  PENDING_SIGNUP_TTL_SECONDS,
  readPendingSignupUserId,
} from '../src/server/auth/pending-signup'

const userId = 'f281f3b2-c36a-4a46-92c7-81e64c0a6010'

describe('pending signup tickets', () => {
  beforeEach(() => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key'
  })

  it('accepts a signed ticket for its user until it expires', () => {
    const now = 1_800_000_000_000
    const ticket = createPendingSignupTicket(userId, now)

    expect(readPendingSignupUserId(ticket, now)).toBe(userId)
    expect(readPendingSignupUserId(ticket, now + PENDING_SIGNUP_TTL_SECONDS * 1000 + 1)).toBeNull()
  })

  it('rejects altered tickets', () => {
    const ticket = createPendingSignupTicket(userId)
    const altered = ticket.replace(userId, 'f281f3b2-c36a-4a46-92c7-81e64c0a6011')

    expect(readPendingSignupUserId(altered)).toBeNull()
  })
})
