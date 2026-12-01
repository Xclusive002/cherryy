import { beforeEach, describe, expect, it, vi } from 'vitest'

const jobMocks = vi.hoisted(() => ({
  runDailyCleanup: vi.fn(),
  runFeedRefresh: vi.fn(),
  runHourlyMaintenance: vi.fn(),
}))

vi.mock('../src/server/cron/jobs', () => jobMocks)

import { GET as getDaily } from '../src/app/api/cron/daily/route'
import { GET as getFeedRefresh } from '../src/app/api/cron/feed-refresh/route'
import { GET as getHourly } from '../src/app/api/cron/hourly/route'

const secret = 'a-test-cron-secret-that-is-at-least-thirty-two-characters'

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = secret
  jobMocks.runDailyCleanup.mockResolvedValue({
    expiredSessions: 0,
    oldFeedQueueRows: 0,
    resolvedReportsPurged: 0,
    inactiveProfiles: 0,
    completedDeletionRequests: 0,
    failedDeletionRequests: 0,
  })
  jobMocks.runFeedRefresh.mockResolvedValue({
    processed: 0,
    refreshed: 0,
    queuedCandidates: 0,
    cursorReset: false,
  })
  jobMocks.runHourlyMaintenance.mockResolvedValue({
    decayedVectors: 0,
    resetDailyCounters: 0,
    expiredTravelModes: 0,
  })
})

describe('protected cron routes', () => {
  it('rejects unauthorized requests before running any job', async () => {
    const request = new Request('https://cherryy.test/api/cron/feed-refresh')
    const responses = await Promise.all([
      getFeedRefresh(request),
      getHourly(new Request('https://cherryy.test/api/cron/hourly')),
      getDaily(new Request('https://cherryy.test/api/cron/daily')),
    ])

    expect(responses.map((response) => response.status)).toEqual([401, 401, 401])
    expect(jobMocks.runFeedRefresh).not.toHaveBeenCalled()
    expect(jobMocks.runHourlyMaintenance).not.toHaveBeenCalled()
    expect(jobMocks.runDailyCleanup).not.toHaveBeenCalled()
  })

  it('returns count-only results for authorized job requests', async () => {
    const response = await getFeedRefresh(
      new Request('https://cherryy.test/api/cron/feed-refresh', {
        headers: { authorization: `Bearer ${secret}` },
      }),
    )

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      processed: 0,
      refreshed: 0,
      queuedCandidates: 0,
      cursorReset: false,
    })
  })

  it('surfaces deletion failures with a failing response and aggregate counts', async () => {
    jobMocks.runDailyCleanup.mockResolvedValue({
      expiredSessions: 0,
      oldFeedQueueRows: 0,
      resolvedReportsPurged: 0,
      inactiveProfiles: 0,
      completedDeletionRequests: 0,
      failedDeletionRequests: 1,
    })
    const response = await getDaily(
      new Request('https://cherryy.test/api/cron/daily', {
        headers: { authorization: `Bearer ${secret}` },
      }),
    )

    expect(response.status).toBe(500)
    await expect(response.json()).resolves.toMatchObject({ failedDeletionRequests: 1 })
  })
})
