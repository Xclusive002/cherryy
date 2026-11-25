import { describe, expect, it } from 'vitest'
import {
  isAdultOnDate,
  isCsrfRequestAllowed,
  isSessionUnexpired,
  signOAuthState,
  verifyOAuthState,
} from '../src/server/auth-helpers'

describe('authentication safeguards', () => {
  it('rejects an OAuth callback with mismatched state', async () => {
    const secret = 'test-secret-with-at-least-thirty-two-characters'
    const cookie = await signOAuthState('expected-state', secret)
    await expect(verifyOAuthState(cookie, 'different-state', secret)).resolves.toBe(false)
  })

  it('rejects expired sessions', () => {
    expect(isSessionUnexpired(1_000, 1_000)).toBe(false)
    expect(isSessionUnexpired(999, 1_000)).toBe(false)
    expect(isSessionUnexpired(1_001, 1_000)).toBe(true)
  })

  it('rejects an onboarding date of birth for someone under 18', () => {
    const now = new Date('2026-11-21T12:00:00.000Z')
    expect(isAdultOnDate('2009-11-22', now)).toBe(false)
    expect(isAdultOnDate('2008-11-21', now)).toBe(true)
  })

  it('rejects unsafe cross-origin state-changing requests', () => {
    const request = new Request('https://cherry.example/api/auth/logout', {
      method: 'POST',
      headers: {
        Origin: 'https://attacker.example',
        'Sec-Fetch-Site': 'cross-site',
      },
    })
    expect(isCsrfRequestAllowed(request, 'https://cherry.example')).toBe(false)
  })

  it('accepts same-origin state-changing requests', () => {
    const request = new Request('https://cherry.example/api/auth/logout', {
      method: 'POST',
      headers: {
        Origin: 'https://cherry.example',
        'Sec-Fetch-Site': 'same-origin',
      },
    })
    expect(isCsrfRequestAllowed(request, 'https://cherry.example')).toBe(true)
  })
})
