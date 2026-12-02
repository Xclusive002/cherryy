import { eq } from 'drizzle-orm'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { isAdultOnDate, isValidDateOfBirth } from '../../../../server/auth-helpers'
import { isSameOriginRequest } from '../../../../server/auth/access'
import {
  PENDING_SIGNUP_COOKIE,
  readPendingSignupUserId,
} from '../../../../server/auth/pending-signup'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { profiles } from '../../../../server/db/schema'
import { createSupabaseAdminClient } from '../../../../server/supabase/admin'
import { createSupabaseServerClient } from '../../../../server/supabase/server'

const dobSchema = z.object({ dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })

export const runtime = 'nodejs'

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  if (request.cookies.get('cherryy_age_confirmed')?.value !== '1') {
    return NextResponse.json(
      { error: 'Confirm that you are 18 or older before continuing.' },
      { status: 403 },
    )
  }
  const body = dobSchema.safeParse(await request.json().catch(() => null))
  if (!body.success || !isValidDateOfBirth(body.data.dob)) {
    return NextResponse.json(
      { error: 'Enter a real date of birth that is not in the future.' },
      { status: 400 },
    )
  }

  const supabase = await createSupabaseServerClient({ writable: true })
  const { data, error } = await supabase.auth.getUser()
  const signedInUser = !error ? data.user : null
  const pendingSignupUserId = readPendingSignupUserId(
    request.cookies.get(PENDING_SIGNUP_COOKIE)?.value,
  )
  if (pendingSignupUserId && data.user && data.user.id !== pendingSignupUserId) {
    return NextResponse.json(
      { error: 'This pending signup belongs to a different account. Sign in with that account.' },
      { status: 403 },
    )
  }
  const userId =
    signedInUser?.id ??
    (pendingSignupUserId && (!data.user || data.user.id === pendingSignupUserId)
      ? pendingSignupUserId
      : null)
  if (!userId) {
    return NextResponse.json(
      { error: 'Create an account or verify your email to continue.' },
      { status: 401 },
    )
  }

  const db = getAuthDatabase()
  const [profile] = await db
    .select({ status: profiles.status, emailVerifiedAt: profiles.emailVerifiedAt })
    .from(profiles)
    .where(eq(profiles.id, userId))
    .limit(1)
  if (!profile) {
    return NextResponse.json({ error: 'Your pending profile could not be found.' }, { status: 409 })
  }
  if (profile.status !== 'pending') {
    return NextResponse.json({ error: 'Age verification is no longer editable.' }, { status: 409 })
  }

  if (!isAdultOnDate(body.data.dob)) {
    const { error: deletionError } = await createSupabaseAdminClient().auth.admin.deleteUser(userId)
    if (deletionError) {
      return NextResponse.json(
        { error: 'The under-18 account could not be removed. Contact support.' },
        { status: 500 },
      )
    }
    const { error: signOutError } = signedInUser
      ? await supabase.auth.signOut({ scope: 'local' })
      : { error: null }
    if (signOutError) {
      return NextResponse.json(
        { error: 'The account was removed, but this session could not be cleared.' },
        { status: 500 },
      )
    }
    const response = NextResponse.json(
      { error: 'Cherryy is only for adults 18 and older. This pending account was removed.' },
      { status: 403 },
    )
    if (pendingSignupUserId === userId) {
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

  await db
    .update(profiles)
    .set({ dateOfBirth: body.data.dob, updatedAt: new Date() })
    .where(eq(profiles.id, userId))
  return NextResponse.json({
    ageConfirmed: true,
    emailVerified: Boolean(profile.emailVerifiedAt),
    next: 'profile',
  })
}
