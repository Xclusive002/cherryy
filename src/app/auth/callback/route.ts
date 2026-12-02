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
import { createSupabaseAdminClient } from '../../../server/supabase/admin'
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
    const userId = await consumeEmailVerificationToken(parsedQuery.data.verificationToken)
    if (!userId) {
      return callbackRedirect(request, '/?error=email-confirmation-invalid')
    }

    const { error } = await createSupabaseAdminClient().auth.admin.updateUserById(userId, {
      email_confirm: true,
    })
    if (error) {
      let tokenRestored = true
      try {
        await restoreEmailVerificationToken(userId, parsedQuery.data.verificationToken)
      } catch {
        tokenRestored = false
      }
      console.error('Email confirmation failed', {
        code: error.code ?? 'unknown',
        status: error.status ?? null,
        tokenRestored,
      })
      return callbackRedirect(request, '/?error=email-confirmation-failed')
    }

    return callbackRedirect(request, '/?error=email-verified', true)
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
  if (!user.email_confirmed_at) {
    const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
    if (signOutError) {
      return callbackRedirect(request, '/?error=session-cleanup')
    }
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

  const destination = adminEmail(user.email)
    ? '/admin'
    : profile.onboardingDoneAt
      ? '/app'
      : '/onboarding'
  const ageConfirmed = request.cookies.get('cherryy_age_confirmed')?.value === '1'
  const target = ageConfirmed ? destination : `/?next=${encodeURIComponent(destination)}`
  return callbackRedirect(request, target, true)
}
