import { beforeEach, describe, expect, it, vi } from 'vitest'

const routeMocks = vi.hoisted(() => ({
  getAdminIdentity: vi.fn(),
  getVerifiedChatUser: vi.fn(),
  lockMatchForMember: vi.fn(),
  loadActiveMatch: vi.fn(),
  getAuthDatabase: vi.fn(),
  isSameOriginRequest: vi.fn(),
}))

vi.mock('../src/server/admin-access', () => ({
  getAdminIdentity: routeMocks.getAdminIdentity,
}))
vi.mock('../src/server/chat-access', () => ({
  getVerifiedChatUser: routeMocks.getVerifiedChatUser,
  lockMatchForMember: routeMocks.lockMatchForMember,
  loadActiveMatch: routeMocks.loadActiveMatch,
}))
vi.mock('../src/server/db/auth-runtime', () => ({
  getAuthDatabase: routeMocks.getAuthDatabase,
}))
vi.mock('../src/server/auth/access', () => ({
  isSameOriginRequest: routeMocks.isSameOriginRequest,
}))

const rateLimitMocks = vi.hoisted(() => ({ limit: vi.fn() }))
vi.mock('@upstash/ratelimit', () => ({
  Ratelimit: class {
    limit = rateLimitMocks.limit

    static slidingWindow() {
      return {}
    }
  },
}))
vi.mock('@upstash/redis', () => ({
  Redis: class {},
}))

import { GET as getAdminReports } from '../src/app/api/admin/reports/route'
import { GET as getMatchMessages } from '../src/app/api/matches/[id]/messages/route'
import { POST as postProfileReport } from '../src/app/api/reports/route'
import { POST as postProfileBlock } from '../src/app/api/users/[id]/block/route'
import { enforceRateLimit } from '../src/server/upstash-rate-limit'
import {
  blockProfile,
  createSafetyReport,
  type SafetyExecutor,
} from '../src/server/trust-safety-actions'

beforeEach(() => {
  vi.clearAllMocks()
  routeMocks.isSameOriginRequest.mockReturnValue(true)
  routeMocks.getAdminIdentity.mockResolvedValue(null)
  routeMocks.getVerifiedChatUser.mockResolvedValue(null)

  const globalCache = globalThis as typeof globalThis & {
    cherryyRateLimitRedis?: unknown
    cherryyRateLimiters?: Map<string, unknown>
  }
  globalCache.cherryyRateLimitRedis = undefined
  globalCache.cherryyRateLimiters = new Map()
  process.env.UPSTASH_REDIS_REST_URL = 'https://redis.example'
  process.env.UPSTASH_REDIS_REST_TOKEN = 'test-token'
})

describe('native trust and safety authorization', () => {
  it('does not expose the admin queue to non-admin sessions', async () => {
    const response = await getAdminReports(new Request('https://cherryy.test/api/admin/reports'))
    expect(response.status).toBe(403)
    expect(routeMocks.getAuthDatabase).not.toHaveBeenCalled()
  })

  it('requires a verified session before recording a profile report', async () => {
    const response = await postProfileReport(
      new Request('https://cherryy.test/api/reports', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targetId: '00000000-0000-4000-8000-000000000001', reason: 'scam' }),
      }),
    )
    expect(response.status).toBe(401)
    expect(routeMocks.getAuthDatabase).not.toHaveBeenCalled()
  })

  it('requires a verified session before blocking a profile', async () => {
    const response = await postProfileBlock(
      new Request('https://cherryy.test/api/users/00000000-0000-4000-8000-000000000001/block', {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }) },
    )
    expect(response.status).toBe(401)
    expect(routeMocks.getAuthDatabase).not.toHaveBeenCalled()
  })

  it('does not read messages when the signed-in user is not a match member', async () => {
    const userId = '00000000-0000-4000-8000-000000000001'
    const matchId = '00000000-0000-4000-8000-000000000002'
    routeMocks.getVerifiedChatUser.mockResolvedValue({
      id: userId,
      email_confirmed_at: '2025-01-01T00:00:00.000Z',
    })
    routeMocks.lockMatchForMember.mockResolvedValue(null)
    const transaction = vi.fn(async (callback: (executor: object) => unknown) =>
      callback({ execute: vi.fn() }),
    )
    routeMocks.getAuthDatabase.mockReturnValue({ transaction })

    const response = await getMatchMessages(
      new Request(`https://cherryy.test/api/matches/${matchId}/messages`),
      { params: Promise.resolve({ id: matchId }) },
    )
    expect(response.status).toBe(404)
    expect(transaction).toHaveBeenCalledOnce()
    expect(routeMocks.lockMatchForMember).toHaveBeenCalledWith(
      matchId,
      userId,
      expect.objectContaining({ execute: expect.any(Function) }),
    )
  })
})

describe('native Upstash rate limits', () => {
  it('returns 429 and a retry delay after a limit is reached', async () => {
    rateLimitMocks.limit.mockResolvedValue({
      success: false,
      reset: Date.now() + 10_000,
    })
    const response = await enforceRateLimit(
      new Request('https://cherryy.test/api/feed'),
      'geo-search-test',
      [{ name: 'minute', limit: 1, windowSeconds: 60 }],
      'user-id',
    )
    expect(response?.status).toBe(429)
    expect(response?.headers.get('Retry-After')).toBeTruthy()
  })

  it('fails closed with an explicit service error when Redis is unavailable', async () => {
    rateLimitMocks.limit.mockRejectedValue(new Error('redis unavailable'))
    const response = await enforceRateLimit(
      new Request('https://cherryy.test/api/feed'),
      'geo-search-test',
      [{ name: 'minute', limit: 1, windowSeconds: 60 }],
      'user-id',
    )
    expect(response?.status).toBe(503)
    await expect(response?.json()).resolves.toMatchObject({
      error: 'Rate limiting is temporarily unavailable. Try again shortly.',
    })
  })

  describe('transactional safety actions', () => {
    it('clears queued cards and returns active conversations for underage review', async () => {
      const execute = vi
        .fn()
        .mockResolvedValueOnce([{ id: 'report-id' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'match-id' }])
      const result = await createSafetyReport({ execute } as unknown as SafetyExecutor, {
        reporterId: 'reporter-id',
        targetId: 'target-id',
        matchId: null,
        reason: 'underage',
        details: null,
      })
      expect(result).toEqual({ id: 'report-id', affectedMatchIds: ['match-id'] })
      expect(execute).toHaveBeenCalledTimes(3)
    })

    it('inserts a mutual block, closes matches and clears both feed directions', async () => {
      const execute = vi
        .fn()
        .mockResolvedValueOnce([{ id: 'match-id' }])
        .mockResolvedValue([])
      const matchIds = await blockProfile(
        { execute } as unknown as SafetyExecutor,
        'blocker-id',
        'blocked-id',
      )
      expect(matchIds).toEqual(['match-id'])
      expect(execute).toHaveBeenCalledTimes(4)
    })
  })
})
