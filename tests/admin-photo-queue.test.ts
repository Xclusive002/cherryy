import { beforeEach, describe, expect, it, vi } from 'vitest'

const routeMocks = vi.hoisted(() => ({
  getAdminIdentity: vi.fn(),
  getAuthDatabase: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
}))

vi.mock('../src/server/admin-access', () => ({
  getAdminIdentity: routeMocks.getAdminIdentity,
}))
vi.mock('../src/server/db/auth-runtime', () => ({
  getAuthDatabase: routeMocks.getAuthDatabase,
}))
vi.mock('../src/server/supabase/admin', () => ({
  createSupabaseAdminClient: routeMocks.createSupabaseAdminClient,
}))

import { GET } from '../src/app/api/admin/photos/route'

beforeEach(() => {
  vi.clearAllMocks()
  routeMocks.getAdminIdentity.mockResolvedValue({
    id: 'moderator-id',
    email: 'moderator@example.com',
  })
})

describe('admin photo review queue', () => {
  it('keeps other pending photos visible when one signed URL fails', async () => {
    routeMocks.getAuthDatabase.mockReturnValue({
      execute: vi.fn().mockResolvedValue([
        {
          id: 'first-photo',
          userId: 'first-user',
          email: 'first@example.com',
          storageKey: 'first-user/first-photo.webp',
          createdAt: new Date('2026-01-01T00:00:00Z'),
        },
        {
          id: 'second-photo',
          userId: 'second-user',
          email: 'second@example.com',
          storageKey: 'second-user/second-photo.webp',
          createdAt: new Date('2026-01-02T00:00:00Z'),
        },
      ]),
    })
    const createSignedUrl = vi
      .fn()
      .mockResolvedValueOnce({
        data: { signedUrl: 'https://storage.example/first-photo' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: Object.assign(new Error('Private storage details'), { statusCode: '404' }),
      })
    routeMocks.createSupabaseAdminClient.mockReturnValue({
      storage: { from: vi.fn(() => ({ createSignedUrl })) },
    })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const response = await GET()
    const result = (await response.json()) as {
      photos: Array<{ id: string; imageUrl: string | null }>
    }

    expect(response.status).toBe(200)
    expect(result.photos).toEqual([
      {
        id: 'first-photo',
        userId: 'first-user',
        email: 'first@example.com',
        imageUrl: 'https://storage.example/first-photo',
        createdAt: 1767225600,
      },
      {
        id: 'second-photo',
        userId: 'second-user',
        email: 'second@example.com',
        imageUrl: null,
        createdAt: 1767312000,
      },
    ])
    expect(errorSpy).toHaveBeenCalledWith(
      'Admin photo image signing failed.',
      expect.objectContaining({ storageStatus: '404' }),
    )
    expect(errorSpy.mock.calls.flat().join(' ')).not.toContain('Private storage details')
    errorSpy.mockRestore()
  })

  it('returns a reference when loading the queue fails', async () => {
    routeMocks.getAuthDatabase.mockReturnValue({
      execute: vi
        .fn()
        .mockRejectedValue(Object.assign(new Error('Query failed'), { code: '42P01' })),
    })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const response = await GET()
    const result = (await response.json()) as { error: string }

    expect(response.status).toBe(500)
    expect(result.error).toMatch(/^Photo review could not be loaded\. Reference /)
    expect(errorSpy).toHaveBeenCalledWith(
      'Admin photo review request failed.',
      expect.objectContaining({ stage: 'query', databaseCode: '42P01' }),
    )
    expect(errorSpy.mock.calls.flat().join(' ')).not.toContain('Query failed')
    errorSpy.mockRestore()
  })
})
