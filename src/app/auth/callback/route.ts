import { eq } from 'drizzle-orm'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { PENDING_SIGNUP_COOKIE } from '../../../server/auth/pending-signup'
import {
  consumeEmailVerificationToken,
  restoreEmailVerificationToken,
} from '../../../server/auth/verification-email'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { profiles } from '../../../server/db/schema'
import { createSupabaseServerClient } from '../../../server/supabase/server'
import { enforceRateLimit } from '../../../server/upstash-rate-limit'

export const runtime = 'nodejs'
const callbackQuerySchema = z.union([
  z.object({ code: z.string().min(1).max(4096) }),
  z.object({ verificationToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }),
  z.object({ tokenHash: z.string().min(1).max(4096), type: z.literal('email') }),
])

function adminEmail(email: string | undefined): boolean {
  if (!email) return false
  return new Set(
    (process.env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  ).has(email.toLowerCase())
}

function callbackRedirect(
  request: NextRequest,
  path: string,
  clearPendingSignup = false,
): NextResponse {
  const response = NextResponse.redirect(new URL(path, request.url))
  if (clearPendingSignup) {
    response.cookies.set(PENDING_SIGNUP_COOKIE, '', {
      httpOnly: true,
      maxAge: 0,
      path: '/',
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    })
  }
  return response
}

export async function GET(request: NextRequest) {
  const rateLimitResponse = await enforceRateLimit(request, 'auth', [
    { name: 'minute', limit: 12, windowSeconds: 60 },
  ])
  if (rateLimitResponse) return rateLimitResponse

  const code = request.nextUrl.searchParams.get('code')
  const verificationToken = request.nextUrl.searchParams.get('verification_token')
  const tokenHash = request.nextUrl.searchParams.get('token_hash')
  const parsedQuery = callbackQuerySchema.safeParse(
    code
      ? { code }
      : verificationToken
        ? { verificationToken }
        : {
            tokenHash,
            type: request.nextUrl.searchParams.get('type'),
          },
  )
  if (!parsedQuery.success) {
    return callbackRedirect(request, '/?error=email-confirmation-invalid')
  }

  if ('verificationToken' in parsedQuery.data) {
    const token = parsedQuery.data.verificationToken
    const userId = await consumeEmailVerificationToken(token)
    if (!userId) {
      return callbackRedirect(request, '/?error=email-confirmation-invalid')
    }

    let updatedProfile: { id: string } | undefined
    try {
      ;[updatedProfile] = await getAuthDatabase()
        .update(profiles)
        .set({ emailVerifiedAt: new Date(), updatedAt: new Date() })
        .where(eq(profiles.id, userId))
        .returning({ id: profiles.id })
    } catch {
      let tokenRestored = true
      try {
        await restoreEmailVerificationToken(userId, token)
      } catch {
        tokenRestored = false
      }
      console.error('Profile email verification update failed', { tokenRestored })
      return callbackRedirect(request, '/?error=email-confirmation-failed')
    }
    if (!updatedProfile) {
      await restoreEmailVerificationToken(userId, token)
      return callbackRedirect(request, '/?error=email-confirmation-failed')
    }

    const supabase = await createSupabaseServerClient({ writable: true })
    const { data } = await supabase.auth.getUser()
    const destination =
      data.user?.id === userId ? '/profile?email-verified=1' : '/?error=email-verified'
    return callbackRedirect(request, destination, true)
  }

  if ('code' in parsedQuery.data) {
    const hasCodeVerifier = request.cookies
      .getAll()
      .some(({ name }) => name.endsWith('-code-verifier'))
    if (!hasCodeVerifier) {
      return callbackRedirect(request, '/?error=email-verifier-missing')
    }
  }

  const supabase = await createSupabaseServerClient({ writable: true })
  const { error: verificationError } =
    'code' in parsedQuery.data
      ? await supabase.auth.exchangeCodeForSession(parsedQuery.data.code)
      : await supabase.auth.verifyOtp({
          token_hash: parsedQuery.data.tokenHash,
          type: parsedQuery.data.type,
        })
  if (verificationError) {
    console.error('Email confirmation failed', {
      code: verificationError.code ?? 'unknown',
      status: verificationError.status ?? null,
    })
    return callbackRedirect(request, '/?error=email-confirmation-failed')
  }

  const { data, error } = await supabase.auth.getUser()
  const user = data.user
  if (error || !user) {
    return callbackRedirect(request, '/?error=email-confirmation-failed')
  }
  const db = getAuthDatabase()
  let [profile] = await db
    .select({ onboardingDoneAt: profiles.onboardingDoneAt })
    .from(profiles)
    .where(eq(profiles.id, user.id))
    .limit(1)
  if (!profile) {
    await db.insert(profiles).values({ id: user.id, status: 'pending' }).onConflictDoNothing()
    ;[profile] = await db
      .select({ onboardingDoneAt: profiles.onboardingDoneAt })
      .from(profiles)
      .where(eq(profiles.id, user.id))
      .limit(1)
  }
  if (!profile) {
    return callbackRedirect(request, '/?error=profile-setup')
  }
  if ('tokenHash' in parsedQuery.data) {
    await db
      .update(profiles)
      .set({ emailVerifiedAt: new Date(), updatedAt: new Date() })
      .where(eq(profiles.id, user.id))
  }

  const destination = adminEmail(user.email)
    ? '/admin'
    : profile.onboardingDoneAt
      ? '/camera'
      : '/onboarding'
  const ageConfirmed = request.cookies.get('cherryy_age_confirmed')?.value === '1'
  const target = ageConfirmed ? destination : `/?next=${encodeURIComponent(destination)}`
  return callbackRedirect(request, target, true)
}
