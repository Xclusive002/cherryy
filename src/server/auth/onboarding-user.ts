import { NextResponse } from 'next/server'
import { parseCookie } from '../auth-helpers'
import { PENDING_SIGNUP_COOKIE, readPendingSignupUserId } from './pending-signup'
import { createSupabaseServerClient } from '../supabase/server'

export async function getOnboardingUser(request: Request) {
  const supabase = await createSupabaseServerClient({ writable: true })
  const { data, error } = await supabase.auth.getUser()
  const signedInUser = !error ? data.user : null
  const pendingSignupUserId = readPendingSignupUserId(parseCookie(request, PENDING_SIGNUP_COOKIE))

  if (pendingSignupUserId && data.user && data.user.id !== pendingSignupUserId) {
    return {
      userId: null,
      signedInUser: null,
      pendingSignupUserId,
      supabase,
      response: NextResponse.json(
        { error: 'This pending signup belongs to a different account. Sign in with that account.' },
        { status: 403 },
      ),
    }
  }

  const userId =
    signedInUser?.id ??
    (pendingSignupUserId && (!data.user || data.user.id === pendingSignupUserId)
      ? pendingSignupUserId
      : null)
  return { userId, signedInUser, pendingSignupUserId, supabase, response: null }
}

export function hasAgeConfirmation(request: Request): boolean {
  return parseCookie(request, 'cherryy_age_confirmed') === '1'
}
