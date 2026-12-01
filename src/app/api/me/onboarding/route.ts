import { eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isAdultOnDate, isValidDateOfBirth } from '../../../../server/auth-helpers'
import { isSameOriginRequest } from '../../../../server/auth/access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { profiles } from '../../../../server/db/schema'
import { createSupabaseAdminClient } from '../../../../server/supabase/admin'
import { createSupabaseServerClient } from '../../../../server/supabase/server'

const dobSchema = z.object({ dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })

export const runtime = 'nodejs'

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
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
  const user = data.user
  if (error || !user || !user.email_confirmed_at) {
    return NextResponse.json(
      { error: 'Sign in with a verified email to continue.' },
      { status: 401 },
    )
  }

  const db = getAuthDatabase()
  const [profile] = await db
    .select({ status: profiles.status })
    .from(profiles)
    .where(eq(profiles.id, user.id))
    .limit(1)
  if (!profile) {
    return NextResponse.json({ error: 'Your pending profile could not be found.' }, { status: 409 })
  }
  if (profile.status !== 'pending') {
    return NextResponse.json({ error: 'Age verification is no longer editable.' }, { status: 409 })
  }

  if (!isAdultOnDate(body.data.dob)) {
    const { error: deletionError } = await createSupabaseAdminClient().auth.admin.deleteUser(
      user.id,
    )
    if (deletionError) {
      return NextResponse.json(
        { error: 'The under-18 account could not be removed. Contact support.' },
        { status: 500 },
      )
    }
    const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
    if (signOutError) {
      return NextResponse.json(
        { error: 'The account was removed, but this session could not be cleared.' },
        { status: 500 },
      )
    }
    return NextResponse.json(
      { error: 'Cherryy is only for adults 18 and older. This pending account was removed.' },
      { status: 403 },
    )
  }

  await db
    .update(profiles)
    .set({ dateOfBirth: body.data.dob, updatedAt: new Date() })
    .where(eq(profiles.id, user.id))
  return NextResponse.json({ ageConfirmed: true, next: 'profile' })
}
