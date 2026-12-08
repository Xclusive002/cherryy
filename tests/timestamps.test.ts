import { describe, expect, it } from 'vitest'
import { toEpochSeconds, toIsoTimestamp } from '../src/server/timestamps'

describe('database timestamp serialization', () => {
  const timestamp = '2026-12-08T11:38:31.004Z'

  it('serializes Date objects and database timestamp strings consistently', () => {
    const date = new Date(timestamp)
    expect(toEpochSeconds(date)).toBe(toEpochSeconds(timestamp))
    expect(toIsoTimestamp(date)).toBe(toIsoTimestamp(timestamp))
  })

  it('rejects invalid database timestamps instead of returning malformed values', () => {
    expect(() => toEpochSeconds('not-a-timestamp')).toThrow('A database timestamp is invalid.')
  })
})
