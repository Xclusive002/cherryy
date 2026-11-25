import { describe, expect, it } from 'vitest'
import { app } from '../src/server'

describe('health route', () => {
  it('returns a valid health response', async () => {
    const response = await app.request('/api/health')
    expect(response.status).toBe(200)

    const body = await response.json()
    expect(body).toEqual(expect.objectContaining({ ok: true }))
    expect(typeof body.time).toBe('string')
  })
})
