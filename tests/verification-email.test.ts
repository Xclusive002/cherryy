import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createVerificationEmail,
  getConfirmationEmailProvider,
  verificationDeliveryMessage,
} from '../src/server/auth/verification-email'
import { EmailDeliveryError, SendlyEmailProvider } from '../src/server/email-notifications'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('Sendly verification email', () => {
  it('uses the Sendly server-side credentials', () => {
    vi.stubEnv('SENDLY_API_KEY', 'sendly-test-key')
    vi.stubEnv('EMAIL_FROM', 'Cherryy <mail@example.com>')
    vi.stubEnv('RESEND_API_KEY', 'old-resend-key')

    expect(getConfirmationEmailProvider()).toBeInstanceOf(SendlyEmailProvider)
  })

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

  it('sends transactional HTML and plain text through Sendly without link tracking', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }))
    vi.stubGlobal('fetch', fetchMock)
    const provider = new SendlyEmailProvider('sendly-test-key', 'Cherryy <mail@example.com>')

    await provider.send({
      to: 'adult@example.com',
      subject: 'Confirm your email',
      text: 'Use the confirmation link.',
      html: '<p>Confirm your email</p>',
    })
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.sendlyai.com/v1/messages')
    expect(fetchMock.mock.calls[0][1].headers).toEqual({
      Authorization: 'Bearer sendly-test-key',
      'Content-Type': 'application/json',
    })
    await provider.send({
      to: 'adult@example.com',
      subject: 'A new match',
      text: 'Sign in to see who it is.',
    })

    const firstPayload = JSON.parse(fetchMock.mock.calls[0][1].body as string) as {
      channel: string
      to: string[]
      from: string
      html?: string
      tracking: boolean
    }
    const secondPayload = JSON.parse(fetchMock.mock.calls[1][1].body as string) as {
      html?: string
    }
    expect(firstPayload).toMatchObject({
      channel: 'email',
      to: ['adult@example.com'],
      from: 'Cherryy <mail@example.com>',
      tracking: false,
    })
    expect(firstPayload.html).toBe('<p>Confirm your email</p>')
    expect(secondPayload.html).toBeUndefined()
  })

  it('classifies Sendly authentication, permission, and sender errors', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ message: 'Invalid key.' }, { status: 401 }))
      .mockResolvedValueOnce(
        Response.json({ message: 'Missing messages:send scope.' }, { status: 403 }),
      )
      .mockResolvedValueOnce(
        Response.json({ message: 'Unverified sender domain.' }, { status: 400 }),
      )
    vi.stubGlobal('fetch', fetchMock)
    const provider = new SendlyEmailProvider('sendly-test-key', 'Cherryy <mail@example.com>')
    const message = {
      to: 'adult@example.com',
      subject: 'Confirm your email',
      text: 'Use the confirmation link.',
    }

    await expect(provider.send(message)).rejects.toMatchObject({
      status: 401,
      reason: 'unknown',
    })
    await expect(provider.send(message)).rejects.toMatchObject({
      status: 403,
      reason: 'restricted-api-key',
    })
    await expect(provider.send(message)).rejects.toMatchObject({
      status: 400,
      reason: 'invalid-request',
    })
  })

  it('gives actionable guidance for Sendly delivery failures', () => {
    expect(verificationDeliveryMessage(new EmailDeliveryError(401))).toContain('SENDLY_API_KEY')
    expect(
      verificationDeliveryMessage(new EmailDeliveryError(403, 'restricted-api-key')),
    ).toContain('messages:send')
    expect(verificationDeliveryMessage(new EmailDeliveryError(400, 'invalid-request'))).toContain(
      'verified domain',
    )
    expect(verificationDeliveryMessage(new EmailDeliveryError(429, 'rate-limited'))).toContain(
      'rate-limiting',
    )
  })
})
