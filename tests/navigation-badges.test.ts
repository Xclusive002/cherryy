import { beforeEach, describe, expect, it, vi } from 'vitest'

const navigationMocks = vi.hoisted(() => ({
  getAuthenticatedUser: vi.fn(),
  getAppNavigationBadgeCounts: vi.fn(),
}))

vi.mock('../src/server/chat-access', () => ({
  getAuthenticatedUser: navigationMocks.getAuthenticatedUser,
}))

vi.mock('../src/server/navigation-badges', () => ({
  getAppNavigationBadgeCounts: navigationMocks.getAppNavigationBadgeCounts,
}))

import { GET } from '../src/app/api/me/navigation-badges/route'

describe('navigation badge endpoint', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('requires an authenticated user', async () => {
    navigationMocks.getAuthenticatedUser.mockResolvedValue(null)

    const response = await GET()

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Sign in to view navigation counts.' })
    expect(navigationMocks.getAppNavigationBadgeCounts).not.toHaveBeenCalled()
  })

  it('returns only the signed-in user counts', async () => {
    navigationMocks.getAuthenticatedUser.mockResolvedValue({ id: 'member-id' })
    navigationMocks.getAppNavigationBadgeCounts.mockResolvedValue({
      unreadChats: 2,
      incomingLikes: 3,
    })

    const response = await GET()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ unreadChats: 2, incomingLikes: 3 })
    expect(navigationMocks.getAppNavigationBadgeCounts).toHaveBeenCalledWith('member-id')
  })
})
