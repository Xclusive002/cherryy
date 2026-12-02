import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../server/auth/access'
import {
  PENDING_SIGNUP_COOKIE,
  readPendingSignupUserId,
} from '../../../../server/auth/pending-signup'
import { getPublicEnv } from '../../../../env'
import { createSupabaseAdminClient } from '../../../../server/supabase/admin'
import { createSupabaseServerClient } from '../../../../server/supabase/server'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

const resendSchema = z.object({ email: z.string().trim().email().max(254).optional() })

function callbackUrl(): string {
  return new URL('/auth/callback', getPublicEnv().NEXT_PUBLIC_APP_URL).toString()
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }

  const rateLimitResponse = await enforceRateLimit(request, 'auth-resend', [
    { name: 'minute', limit: 2, windowSeconds: 60 },
    { name: 'hour', limit: 5, windowSeconds: 3600 },
  ])
  if (rateLimitResponse) return rateLimitResponse

  const parsedBody = resendSchema.safeParse(await request.json().catch(() => ({})))
  if (!parsedBody.success) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 })
  }

  const pendingSignupUserId = readPendingSignupUserId(
    request.cookies.get(PENDING_SIGNUP_COOKIE)?.value,
  )
  let email = parsedBody.data.email
  if (pendingSignupUserId) {
    const { data, error } =
      await createSupabaseAdminClient().auth.admin.getUserById(pendingSignupUserId)
    if (error || !data.user?.email) {
      return NextResponse.json(
        { error: 'This pending account could not be found. Start again from the home page.' },
        { status: 404 },
      )
    }
    if (data.user.email_confirmed_at) {
      return NextResponse.json({
        message: 'Your email is verified. Sign in to continue.',
        verified: true,
      })
    }
    email = data.user.email
  }
  if (!email) {
    return NextResponse.json(
      { error: 'Sign in or enter an email address to request a verification link.' },
      { status: 400 },
    )
  }

  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.auth.resend({
    type: 'signup',
    email,
    options: { emailRedirectTo: callbackUrl() },
  })
  if (error) {
    const errorCode = 'code' in error ? error.code : 'unknown'
    console.error('Email verification resend failed', {
      code: errorCode,
      status: error.status ?? null,
    })
    return NextResponse.json(
      { error: 'A verification email could not be sent. Try again shortly.' },
      { status: 503 },
    )
  }

  return NextResponse.json({
    message: 'If this address has a pending account, a verification link is on its way.',
  })
}
