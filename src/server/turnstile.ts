import type { Env } from './env'
import { z } from 'zod'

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
  env: Env,
  token: string,
  remoteIp?: string,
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
  if (!parsed.success || !parsed.data.success || !env.APP_URL) return false
  return parsed.data.hostname.toLowerCase() === new URL(env.APP_URL).hostname.toLowerCase()
}
