import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createVerificationEmail,
  verificationDeliveryMessage,
} from '../src/server/auth/verification-email'
import { EmailDeliveryError, ResendEmailProvider } from '../src/server/email-notifications'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Resend verification email', () => {
  it('explains optional profile verification and includes the link in both formats', () => {
    const url = 'https://cherryy.example/auth/callback?verification_token=secret&source=email'
    const message = createVerificationEmail(url)

    expect(message.subject).toContain('Cherryy')
    expect(message.text).toContain(url)
    expect(message.text).toContain('optional check')
    expect(message.html).toContain('Verify my email')
    expect(message.html).toContain(
      'https://cherryy.example/auth/callback?verification_token=secret&amp;source=email',
    )
  })

  it('sends HTML through Resend while keeping HTML optional for other emails', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const provider = new ResendEmailProvider('resend-test-key', 'Cherryy <mail@example.com>')

    await provider.send({
      to: 'adult@example.com',
      subject: 'Confirm your email',
      text: 'Use the confirmation link.',
      html: '<p>Confirm your email</p>',
    })
    await provider.send({
      to: 'adult@example.com',
      subject: 'A new match',
      text: 'Sign in to see who it is.',
    })

    const firstPayload = JSON.parse(fetchMock.mock.calls[0][1].body as string) as {
      html?: string
    }
    const secondPayload = JSON.parse(fetchMock.mock.calls[1][1].body as string) as {
      html?: string
    }
    expect(firstPayload.html).toBe('<p>Confirm your email</p>')
    expect(secondPayload.html).toBeUndefined()
  })

  it('gives actionable guidance for common Resend delivery failures', () => {
    expect(verificationDeliveryMessage(new EmailDeliveryError(401))).toContain('RESEND_API_KEY')
    expect(verificationDeliveryMessage(new EmailDeliveryError(403))).toContain('EMAIL_FROM')
    expect(verificationDeliveryMessage(new EmailDeliveryError(422))).toContain('recipient')
    expect(verificationDeliveryMessage(new EmailDeliveryError(429))).toContain('rate-limiting')
  })
})
