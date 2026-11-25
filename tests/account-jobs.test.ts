import { describe, expect, it } from 'vitest'
import type { Env } from '../src/server/env'
import { deleteUserAccount } from '../src/server/account-jobs'

describe('account deletion cleanup', () => {
  it('purges chat state, every owned photo/export object, and the user row', async () => {
    const deletedObjects: string[] = []
    const calledUrls: string[] = []
    const calls: Array<{ sql: string; values: unknown[] }> = []
    let exportPage = 0
    let deletedUser = false
    let userOwnedRows = 4
    const database = {
      prepare(sql: string) {
        let values: unknown[] = []
        return {
          bind(...nextValues: unknown[]) {
            values = nextValues
            return this
          },
          async all() {
            if (sql.includes('FROM matches')) return { results: [{ id: 'match-1' }] }
            return { results: [] }
          },
          async run() {
            calls.push({ sql, values })
            if (sql.startsWith('DELETE FROM users')) {
              deletedUser = true
              userOwnedRows = 0
            }
            return { success: true }
          },
        }
      },
    }
    const media = {
      async list({ prefix, cursor }: { prefix: string; cursor?: string }) {
        if (prefix.startsWith('users/')) {
          return {
            objects: [{ key: `${prefix}photo.webp` }, { key: `${prefix}photo.thumb.webp` }],
            truncated: false,
          }
        }
        exportPage += 1
        if (!cursor) {
          return {
            objects: [{ key: `${prefix}export-1.zip` }],
            truncated: true,
            cursor: 'next',
          }
        }
        return {
          objects: [{ key: `${prefix}export-2.zip` }],
          truncated: false,
        }
      },
      async delete(keys: string | string[]) {
        deletedObjects.push(...(Array.isArray(keys) ? keys : [keys]))
      },
    }
    const env = {
      DB: database,
      MEDIA: media,
      CHAT_ROOM: {
        idFromName: (id: string) => id,
        get: () => ({
          fetch: async (url: string) => {
            calledUrls.push(url)
            return new Response(null, { status: 204 })
          },
        }),
      },
    } as unknown as Env

    await deleteUserAccount(env, 'user-1')

    expect(calledUrls).toEqual(['https://chat.internal/_internal/purge'])
    expect(exportPage).toBe(2)
    expect(deletedObjects).toEqual([
      'users/user-1/photos/photo.webp',
      'users/user-1/photos/photo.thumb.webp',
      'exports/user-1/export-1.zip',
      'exports/user-1/export-2.zip',
    ])
    expect(calls.some(({ sql }) => sql.startsWith('UPDATE admin_actions'))).toBe(true)
    expect(deletedUser).toBe(true)
    expect(userOwnedRows).toBe(0)
  })
})
