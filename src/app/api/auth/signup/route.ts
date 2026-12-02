import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../server/auth/access'
import {
  createPendingSignupTicket,
  PENDING_SIGNUP_COOKIE,
  PENDING_SIGNUP_TTL_SECONDS,
} from '../../../../server/auth/pending-signup'
import {
  emailDeliveryStatus,
  getConfirmationEmailProvider,
  sendEmailVerification,
} from '../../../../server/auth/verification-email'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { profiles } from '../../../../server/db/schema'
import { createSupabaseAdminClient } from '../../../../server/supabase/admin'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

const signupSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(72),
})

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  if (request.cookies.get('cherryy_age_confirmed')?.value !== '1') {
    return NextResponse.json(
      { error: 'Confirm that you are 18 or older before creating an account.' },
      { status: 403 },
    )
  }

  const rateLimitResponse = await enforceRateLimit(request, 'auth-signup', [
    { name: 'minute', limit: 6, windowSeconds: 60 },
    { name: 'hour', limit: 20, windowSeconds: 3600 },
  ])
  if (rateLimitResponse) return rateLimitResponse

  const parsedBody = signupSchema.safeParse(await request.json().catch(() => null))
  if (!parsedBody.success) {
    return NextResponse.json(
      { error: 'Enter a valid email address and a password with at least 10 characters.' },
      { status: 400 },
    )
  }

  const emailProvider = getConfirmationEmailProvider()
  if (!emailProvider) {
    return NextResponse.json(
      { error: 'Email confirmation is not configured. Try again later.' },
      { status: 503 },
    )
  }

  const admin = createSupabaseAdminClient()
  const { data, error } = await admin.auth.admin.createUser({
    email: parsedBody.data.email,
    password: parsedBody.data.password,
    email_confirm: false,
  })

  if (error) {
    const errorCode = 'code' in error ? error.code : 'unknown'
    if (errorCode === 'user_already_exists' || errorCode === 'email_exists') {
      return NextResponse.json(
        {
          message:
            'An account may already use this email. Sign in or request a verification email.',
          resend: true,
        },
        { status: 202 },
      )
    }
    console.error('Email signup failed', { code: errorCode, status: error.status ?? null })
    return NextResponse.json(
      { error: 'Your account could not be created. Check your details and try again.' },
      { status: 502 },
    )
  }

  const user = data.user
  if (!user?.email) {
    return NextResponse.json(
      { error: 'Your account could not be created. Try again shortly.' },
      { status: 502 },
    )
  }

  try {
    await getAuthDatabase()
      .insert(profiles)
      .values({ id: user.id, status: 'pending' })
      .onConflictDoNothing()
  } catch (profileError) {
    const errorCode =
      typeof profileError === 'object' &&
      profileError !== null &&
      'code' in profileError &&
      typeof profileError.code === 'string'
        ? profileError.code
        : 'unknown'
    console.error('Pending profile creation failed', { code: errorCode })
    const { error: deletionError } = await admin.auth.admin.deleteUser(user.id)
    if (deletionError) {
      console.error('Failed to clean up account after profile creation failed', {
        code: deletionError.code ?? 'unknown',
        status: deletionError.status ?? null,
      })
    }
    return NextResponse.json(
      {
        error: deletionError
          ? 'Your account could not be set up or safely removed. Contact support.'
          : 'Your profile could not be set up. Please try creating your account again.',
      },
      { status: deletionError ? 500 : 503 },
    )
  }

  try {
    await sendEmailVerification(emailProvider, user.id, user.email)
  } catch (deliveryError) {
    const { error: deletionError } = await admin.auth.admin.deleteUser(user.id)
    console.error('Signup confirmation email delivery failed', {
      status: emailDeliveryStatus(deliveryError),
      cleanupFailed: Boolean(deletionError),
      cleanupCode: deletionError?.code ?? null,
      cleanupStatus: deletionError?.status ?? null,
    })
    return NextResponse.json(
      {
        error: deletionError
          ? 'We could not send the confirmation email or safely remove the temporary account. Contact support.'
          : 'We could not send the confirmation email, so your temporary account was removed. Please try again.',
      },
      { status: deletionError ? 500 : 503 },
    )
  }

  const response = NextResponse.json({ next: '/onboarding' }, { status: 201 })
  response.cookies.set(PENDING_SIGNUP_COOKIE, createPendingSignupTicket(user.id), {
    httpOnly: true,
    maxAge: PENDING_SIGNUP_TTL_SECONDS,
    path: '/',
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
  })
  return response
}
