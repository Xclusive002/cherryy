import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

describe('browser permissions policy', () => {
  it('allows only location and microphone access for the app origin', async () => {
    const config = JSON.parse(await readFile('vercel.json', 'utf8')) as {
      headers: Array<{
        headers: Array<{ key: string; value: string }>
      }>
    }
    const policy = config.headers
      .flatMap((rule) => rule.headers)
      .find((header) => header.key === 'Permissions-Policy')

    expect(policy?.value).toBe('geolocation=(self), microphone=(self)')
    expect(policy?.value).not.toMatch(/\bcamera\b/i)
  })
})
