import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Env } from './env'
import { z } from 'zod'

export const TURNSTILE_PROOF_COOKIE = 'cherryy_turnstile_proof'
const TURNSTILE_PROOF_TTL_SECONDS = 10 * 60

const turnstileResponseSchema = z.object({
  success: z.boolean(),
  hostname: z.string().min(1),
})

export class TurnstileUnavailableError extends Error {
  constructor() {
    super('Turnstile verification is temporarily unavailable.')
  }
}

export async function verifyTurnstile(
  env: Pick<Env, 'TURNSTILE_SECRET' | 'APP_URL'>,
  token: string,
  remoteIp?: string,
  expectedHostname?: string,
): Promise<boolean> {
  if (!env.TURNSTILE_SECRET || !token) return false
  const body = new URLSearchParams({
    secret: env.TURNSTILE_SECRET,
    response: token,
  })
  if (remoteIp) body.set('remoteip', remoteIp)
  let response: Response
  let result: unknown
  try {
    response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    })
    if (!response.ok) throw new TurnstileUnavailableError()
    result = await response.json()
  } catch {
    throw new TurnstileUnavailableError()
  }
  const parsed = turnstileResponseSchema.safeParse(result)
  const hostname = expectedHostname ?? (env.APP_URL ? new URL(env.APP_URL).hostname : null)
  if (!parsed.success || !parsed.data.success || !hostname) return false
  return parsed.data.hostname.toLowerCase() === hostname.toLowerCase()
}

export function createTurnstileProof(secret: string, now = Date.now()): string {
  const expiresAt = Math.floor(now / 1000) + TURNSTILE_PROOF_TTL_SECONDS
  const nonce = randomBytes(16).toString('base64url')
  const payload = `${expiresAt}.${nonce}`
  const signature = createHmac('sha256', secret).update(payload).digest('base64url')
  return `${payload}.${signature}`
}

export function verifyTurnstileProof(value: string | undefined, secret: string, now = Date.now()) {
  if (!value || value.length > 256) return false
  const [expiresAtValue, nonce, signature, ...rest] = value.split('.')
  const expiresAt = Number(expiresAtValue)
  if (
    rest.length ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= Math.floor(now / 1000) ||
    expiresAt > Math.floor(now / 1000) + TURNSTILE_PROOF_TTL_SECONDS ||
    !nonce ||
    !signature
  ) {
    return false
  }
  const payload = `${expiresAtValue}.${nonce}`
  const expected = createHmac('sha256', secret).update(payload).digest('base64url')
  const actualBytes = Buffer.from(signature)
  const expectedBytes = Buffer.from(expected)
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes)
}
