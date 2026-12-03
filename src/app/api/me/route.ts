import { eq, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { profiles } from '../../../server/db/schema'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { createSupabaseServerClient } from '../../../server/supabase/server'
import { resolveOnboardingStep } from '../../../shared/onboarding-flow'

export const runtime = 'nodejs'

export async function GET() {
  const supabase = await createSupabaseServerClient({ writable: true })
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user) {
    return NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 })
  }

  const db = getAuthDatabase()
  await db.execute(sql`
    UPDATE public.profiles p
    SET "status" = 'active',
        "updated_at" = now()
    WHERE p."id" = ${data.user.id}::uuid
      AND (
        p."status" = 'active'
        OR (
          p."status" = 'inactive'
          AND p."onboarding_done_at" IS NOT NULL
          AND NOT EXISTS (
            SELECT 1
            FROM public.account_deletion_requests request
            WHERE request."user_id" = p."id"
              AND request."status" IN ('queued', 'processing', 'failed')
          )
        )
      )
  `)
  const [profile] = await db
    .select({
      status: profiles.status,
      onboardingStep: profiles.onboardingStep,
      onboardingDoneAt: profiles.onboardingDoneAt,
      dateOfBirth: profiles.dateOfBirth,
      emailVerifiedAt: profiles.emailVerifiedAt,
    })
    .from(profiles)
    .where(eq(profiles.id, data.user.id))
    .limit(1)

  if (!profile) {
    return NextResponse.json(
      { error: 'Your profile could not be found. Sign in again.' },
      { status: 409 },
    )
  }
  if (profile.status === 'banned') {
    return NextResponse.json({ error: 'This account is not available.' }, { status: 403 })
  }

  return NextResponse.json({
    user: {
      id: data.user.id,
      email: data.user.email ?? null,
      emailVerified: profile.emailVerifiedAt !== null,
    },
    onboarding: {
      status: profile.status,
      step: resolveOnboardingStep(
        profile.onboardingStep,
        Boolean(profile.dateOfBirth),
        Boolean(profile.onboardingDoneAt),
      ),
      stepNumber: profile.onboardingStep,
      complete: profile.onboardingDoneAt !== null,
    },
  })
}
