import { describe, expect, it, vi } from 'vitest'
import { app } from '../src/server'
import { countryNoticeFor } from '../src/server/trust-safety'
import type { Env } from '../src/server/env'
import { verifyTurnstile } from '../src/server/turnstile'

interface MockOptions {
  permitTarget?: boolean
  admin?: boolean
  email?: string
  matches?: Array<{ id: string }>
}

function createEnv(options: MockOptions = {}) {
  const writes: Array<{ sql: string; values: unknown[] }> = []
  const rateValues = new Map<string, string>()
  const statement = (sql: string) => {
    let values: unknown[] = []
    return {
      sql,
      bind(...args: unknown[]) {
        values = args
        return this
      },
      async first<T>() {
        if (sql.includes('FROM sessions s')) {
          return {
            id: 'reporter',
            email: options.email ?? (options.admin ? 'admin@example.com' : 'reporter@example.com'),
            emailVerified: 1,
            status: 'active',
            isAdmin: options.admin ? 1 : 0,
            profileComplete: 1,
            expiresAt: Math.floor(Date.now() / 1000) + 60,
          } as T
        }
        if (sql.includes('SELECT 1 AS permitted')) {
          return options.permitTarget ? ({ permitted: 1 } as T) : null
        }
        return null
      },
      async all<T>() {
        return { results: (options.matches ?? []) as T[] }
      },
      async run() {
        writes.push({ sql, values })
        return { meta: { changes: 1 } }
      },
    }
  }
  const env = {
    APP_URL: 'https://cherry.example',
    ADMIN_EMAILS: 'admin@example.com',
    DB: {
      prepare: statement,
      async batch(statements: Array<{ sql?: string }>) {
        for (const item of statements) writes.push({ sql: item.sql ?? '', values: [] })
        return []
      },
    },
    CACHE: {
      async get(key: string) {
        return rateValues.get(key) ?? null
      },
      async put(key: string, value: string) {
        rateValues.set(key, value)
      },
      async delete(key: string) {
        rateValues.delete(key)
      },
    },
    CHAT_ROOM: {
      idFromName: (id: string) => id,
      get: () => ({
        async fetch() {
          return new Response(null, { status: 200 })
        },
      }),
    },
    writes,
  } as unknown as Env & { writes: typeof writes }
  return env
}

function sessionHeaders(extra: Record<string, string> = {}) {
  return {
    Cookie: 'cherry_session=testing-token',
    Origin: 'https://cherry.example',
    'Sec-Fetch-Site': 'same-origin',
    ...extra,
  }
}

describe('trust and safety authorization', () => {
  it('does not expose another user’s chat history without match membership', async () => {
    const env = createEnv()
    const response = await app.request(
      'https://cherry.example/api/matches/private-match/messages',
      { headers: sessionHeaders() },
      env,
    )
    expect(response.status).toBe(404)
    expect(env.writes.some(({ sql }) => sql.includes('FROM messages'))).toBe(false)
  })

  it('does not let a user create a report for a profile they cannot access', async () => {
    const env = createEnv()
    const response = await app.request(
      'https://cherry.example/api/reports',
      {
        method: 'POST',
        headers: sessionHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ targetId: 'target-user', reason: 'scam' }),
      },
      env,
    )
    expect(response.status).toBe(404)
    expect(env.writes.some(({ sql }) => sql.includes('INSERT INTO reports'))).toBe(false)
  })

  it('immediately hides a profile and clears queued cards after an underage report', async () => {
    const env = createEnv({ permitTarget: true })
    const response = await app.request(
      'https://cherry.example/api/reports',
      {
        method: 'POST',
        headers: sessionHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ targetId: 'target-user', reason: 'underage' }),
      },
      env,
    )
    expect(response.status).toBe(201)
    expect(env.writes.some(({ sql }) => sql.includes('UPDATE users SET safety_hold_at'))).toBe(true)
    expect(env.writes.some(({ sql }) => sql.includes('DELETE FROM feed_queue'))).toBe(true)
  })

  it('requires administrator authorization for the report queue', async () => {
    const response = await app.request(
      'https://cherry.example/api/admin/reports',
      { headers: sessionHeaders() },
      createEnv(),
    )
    expect(response.status).toBe(403)
  })

  it('accepts an administrator email configured in the live allowlist', async () => {
    const response = await app.request(
      'https://cherry.example/api/admin/reports',
      { headers: sessionHeaders() },
      createEnv({ email: 'admin@example.com' }),
    )
    expect(response.status).toBe(200)
  })

  it('blocks both feed directions, unmatches, removes queued cards and closes chat', async () => {
    const env = createEnv({ permitTarget: true, matches: [{ id: 'active-match' }] })
    const response = await app.request(
      'https://cherry.example/api/users/target-user/block',
      { method: 'POST', headers: sessionHeaders() },
      env,
    )
    expect(response.status).toBe(200)
    expect(env.writes.some(({ sql }) => sql.includes('INSERT INTO blocks'))).toBe(true)
    expect(env.writes.some(({ sql }) => sql.includes('UPDATE matches SET unmatched_at'))).toBe(true)
    expect(env.writes.some(({ sql }) => sql.includes('DELETE FROM feed_queue'))).toBe(true)
  })

  it('applies configured per-country availability notices', () => {
    const env = {
      BLOCKED_COUNTRIES: 'XY, ZZ',
      BLOCKED_COUNTRY_NOTICES: '{"XY":"Not available here yet."}',
    } as Env
    expect(countryNoticeFor(env, 'xy')).toBe('Not available here yet.')
    expect(countryNoticeFor(env, 'ZZ')).toContain('not available')
    expect(countryNoticeFor(env, 'US')).toBeNull()
  })
})

describe('reusable rate limiting', () => {
  it('limits repeated auth requests by network identity', async () => {
    const env = createEnv()
    let lastStatus = 0
    for (let attempt = 0; attempt < 13; attempt += 1) {
      const response = await app.request(
        'https://cherry.example/api/auth/google',
        { headers: { 'cf-connecting-ip': '192.0.2.1' } },
        env,
      )
      lastStatus = response.status
    }
    expect(lastStatus).toBe(429)
  })

  describe('Turnstile verification', () => {
    it('requires a successful challenge for the configured hostname', async () => {
      const fetchMock = vi.fn(
        async () =>
          new Response(JSON.stringify({ success: true, hostname: 'cherry.example' }), {
            status: 200,
          }),
      )
      vi.stubGlobal('fetch', fetchMock)
      try {
        await expect(
          verifyTurnstile(
            { APP_URL: 'https://cherry.example', TURNSTILE_SECRET: 'secret' } as Env,
            'valid-token',
          ),
        ).resolves.toBe(true)
        fetchMock.mockImplementationOnce(
          async () =>
            new Response(JSON.stringify({ success: true, hostname: 'other.example' }), {
              status: 200,
            }),
        )
        await expect(
          verifyTurnstile(
            { APP_URL: 'https://cherry.example', TURNSTILE_SECRET: 'secret' } as Env,
            'wrong-host-token',
          ),
        ).resolves.toBe(false)
      } finally {
        vi.unstubAllGlobals()
      }
    })
  })

  it('rejects disallowed browser origins and adds security headers', async () => {
    const env = createEnv()
    const blocked = await app.request(
      'https://cherry.example/api/health',
      { headers: { Origin: 'https://untrusted.example' } },
      env,
    )
    expect(blocked.status).toBe(403)

    const accepted = await app.request('https://cherry.example/api/health', {}, env)
    expect(accepted.headers.get('Content-Security-Policy')).toContain("object-src 'none'")
    expect(accepted.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(accepted.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin')
  })
})
