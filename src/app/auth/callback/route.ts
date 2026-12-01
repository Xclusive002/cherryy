import { eq } from 'drizzle-orm'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { isSafeInternalPath } from '../../../server/auth/access'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { profiles } from '../../../server/db/schema'
import { createSupabaseServerClient } from '../../../server/supabase/server'
import { TURNSTILE_PROOF_COOKIE, verifyTurnstileProof } from '../../../server/turnstile'
import { enforceRateLimit } from '../../../server/upstash-rate-limit'

export const runtime = 'nodejs'
const callbackQuerySchema = z.object({
  code: z.string().min(1).max(4096),
  next: z.string().max(2048).optional(),
})

function adminEmail(email: string | undefined): boolean {
  if (!email) return false
  return new Set(
    (process.env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  ).has(email.toLowerCase())
}

function callbackRedirect(request: NextRequest, path: string): NextResponse {
  const response = NextResponse.redirect(new URL(path, request.url))
  response.cookies.set(TURNSTILE_PROOF_COOKIE, '', {
    httpOnly: true,
    maxAge: 0,
    path: '/auth/callback',
    sameSite: 'lax',
    secure: request.nextUrl.protocol === 'https:',
  })
  return response
}

export async function GET(request: NextRequest) {
  const rateLimitResponse = await enforceRateLimit(request, 'auth', [
    { name: 'minute', limit: 12, windowSeconds: 60 },
  ])
  if (rateLimitResponse) return rateLimitResponse

  if (request.cookies.get('cherryy_age_confirmed')?.value !== '1') {
    return callbackRedirect(request, '/?error=age-confirmation-required')
  }

  const parsedQuery = callbackQuerySchema.safeParse({
    code: request.nextUrl.searchParams.get('code'),
    next: request.nextUrl.searchParams.get('next') ?? undefined,
  })
  if (!parsedQuery.success) {
    return callbackRedirect(request, '/?error=oauth-callback')
  }

  const supabase = await createSupabaseServerClient({ writable: true })
  const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(parsedQuery.data.code)
  if (exchangeError) {
    return callbackRedirect(request, '/?error=oauth-callback')
  }

  const { data, error } = await supabase.auth.getUser()
  const user = data.user
  if (error || !user) {
    return callbackRedirect(request, '/?error=oauth-callback')
  }
  if (!user.email_confirmed_at) {
    const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
    if (signOutError) {
      return callbackRedirect(request, '/?error=session-cleanup')
    }
    return callbackRedirect(request, '/?error=email-unverified')
  }

  const db = getAuthDatabase()
  let [profile] = await db
    .select({ onboardingDoneAt: profiles.onboardingDoneAt })
    .from(profiles)
    .where(eq(profiles.id, user.id))
    .limit(1)
  if (!profile) {
    const secret = process.env.TURNSTILE_SECRET
    const proof = request.cookies.get(TURNSTILE_PROOF_COOKIE)?.value
    if (!secret || !verifyTurnstileProof(proof, secret)) {
      const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
      if (signOutError) return callbackRedirect(request, '/?error=session-cleanup')
      return callbackRedirect(request, '/?error=security-check-required')
    }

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

  const requestedNext = parsedQuery.data.next ?? null
  const destination =
    isSafeInternalPath(requestedNext) && requestedNext !== '/'
      ? requestedNext
      : profile.onboardingDoneAt
        ? '/app'
        : '/onboarding'
  const safeDestination =
    destination.startsWith('/admin') && !adminEmail(user.email)
      ? profile.onboardingDoneAt
        ? '/app'
        : '/onboarding'
      : destination
  return callbackRedirect(request, safeDestination)
}
