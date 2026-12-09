import { describe, expect, it } from 'vitest'
import { openProfileToken, sealProfileId } from '../src/server/discovery-tokens'

const profileId = '022f8e93-4741-4d1f-950d-3453f0b5eb59'
const secret = 'test-only-secret'

describe('opaque discovery profile tokens', () => {
  it('encrypts profile ids so public references do not reveal them', () => {
    const token = sealProfileId(profileId, secret)

    expect(token).not.toContain(profileId)
    expect(openProfileToken(token, secret)).toBe(profileId)
  })

  it('rejects altered tokens and tokens encrypted with another secret', () => {
    const token = sealProfileId(profileId, secret)
    const alteredToken = `${token.slice(0, -1)}${token.endsWith('a') ? 'b' : 'a'}`

    expect(openProfileToken(alteredToken, secret)).toBeNull()
    expect(openProfileToken(token, 'another-secret')).toBeNull()
  })
})
