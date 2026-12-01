import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../server/auth/access'
import { getServerEnv } from '../../../../env'
import {
  createTurnstileProof,
  TURNSTILE_PROOF_COOKIE,
  TurnstileUnavailableError,
  verifyTurnstile,
} from '../../../../server/turnstile'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

const challengeSchema = z.object({
  turnstileToken: z.string().min(1).max(4096),
})

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }

  const rateLimitResponse = await enforceRateLimit(request, 'auth', [
    { name: 'minute', limit: 12, windowSeconds: 60 },
  ])
  if (rateLimitResponse) return rateLimitResponse

  const parsed = challengeSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Complete the security check to continue.' }, { status: 400 })
  }

  const env = getServerEnv()
  if (!env.TURNSTILE_SECRET) {
    return NextResponse.json(
      { error: 'The security check is not configured. Try again later.' },
      { status: 503 },
    )
  }

  let verified: boolean
  try {
    const remoteIp =
      request.headers.get('cf-connecting-ip') ??
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    verified = await verifyTurnstile(
      {
        TURNSTILE_SECRET: env.TURNSTILE_SECRET,
        APP_URL: env.NEXT_PUBLIC_APP_URL,
      },
      parsed.data.turnstileToken,
      remoteIp,
      new URL(request.url).hostname,
    )
  } catch (error) {
    if (error instanceof TurnstileUnavailableError) {
      return NextResponse.json({ error: error.message }, { status: 503 })
    }
    throw error
  }
  if (!verified) {
    return NextResponse.json(
      { error: 'The security check expired. Complete it again to continue.' },
      { status: 403 },
    )
  }

  const response = NextResponse.json({ ok: true })
  response.cookies.set(TURNSTILE_PROOF_COOKIE, createTurnstileProof(env.TURNSTILE_SECRET), {
    httpOnly: true,
    maxAge: 10 * 60,
    path: '/auth/callback',
    sameSite: 'lax',
    secure: new URL(request.url).protocol === 'https:',
  })
  return response
}
