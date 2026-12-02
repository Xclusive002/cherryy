import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../server/auth/access'
import {
  createPendingSignupTicket,
  PENDING_SIGNUP_COOKIE,
  PENDING_SIGNUP_TTL_SECONDS,
} from '../../../../server/auth/pending-signup'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { profiles } from '../../../../server/db/schema'
import { getPublicEnv } from '../../../../env'
import { createSupabaseAdminClient } from '../../../../server/supabase/admin'
import { createSupabaseServerClient } from '../../../../server/supabase/server'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

const signupSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(72),
})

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

  const supabase = await createSupabaseServerClient({ writable: true })
  const { data, error } = await supabase.auth.signUp({
    email: parsedBody.data.email,
    password: parsedBody.data.password,
    options: { emailRedirectTo: callbackUrl() },
  })

  if (error) {
    const errorCode = 'code' in error ? error.code : 'unknown'
    if (errorCode === 'user_already_exists' || errorCode === 'email_exists') {
      return NextResponse.json(
        { message: 'If this address can be used, a confirmation link is on its way.' },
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
  if (!user || user.identities?.length === 0) {
    return NextResponse.json(
      { message: 'If this address can be used, a confirmation link is on its way.' },
      { status: 202 },
    )
  }

  if (data.session) {
    const { error: deletionError } = await createSupabaseAdminClient().auth.admin.deleteUser(
      user.id,
    )
    const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
    if (deletionError || signOutError) {
      return NextResponse.json(
        {
          error:
            'Email confirmation is disabled in Supabase, and the temporary account could not be cleared. Contact support.',
        },
        { status: 500 },
      )
    }
    return NextResponse.json(
      { error: 'Enable email confirmation in Supabase before creating an account.' },
      { status: 503 },
    )
  }

  await getAuthDatabase()
    .insert(profiles)
    .values({ id: user.id, status: 'pending' })
    .onConflictDoNothing()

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
