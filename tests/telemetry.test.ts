import { describe, expect, it } from 'vitest'
import { sanitizeTelemetryPath, sanitizeTelemetryUrl } from '../src/shared/telemetry'

describe('telemetry URL privacy', () => {
  it('redacts private route identifiers and query strings', () => {
    expect(
      sanitizeTelemetryUrl(
        'https://cherryy.com/chat/02cabb2c-4c64-4d7b-bf93-5d7a256cbc20?token=secret',
      ),
    ).toBe('https://cherryy.com/chat/[match]')
    expect(sanitizeTelemetryUrl('https://cherryy.com/admin/users/user-123?email=private')).toBe(
      'https://cherryy.com/admin/users/[user]',
    )
  })

  it('preserves public route names', () => {
    expect(sanitizeTelemetryUrl('https://cherryy.com/onboarding?step=2')).toBe(
      'https://cherryy.com/onboarding',
    )
  })

  it('redacts private identifiers in framework route labels', () => {
    expect(sanitizeTelemetryPath('/chat/abc123')).toBe('/chat/[match]')
  })
})
