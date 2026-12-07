import { and, eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { hasAgeConfirmation } from './auth/onboarding-user'
import { isAdultOnDate } from './auth-helpers'
import { getAuthenticatedUser } from './chat-access'
import { getAuthDatabase } from './db/auth-runtime'
import { profiles, reports } from './db/schema'

export interface ReelsMember {
  userId: string
  publicId: string
  email: string | null
}

export type ReelsAccess =
  { member: ReelsMember; response: null } | { member: null; response: NextResponse }

export async function getReelsMember(
  request: Request,
  requireVerifiedEmail = false,
): Promise<ReelsAccess> {
  if (!hasAgeConfirmation(request)) {
    return {
      member: null,
      response: NextResponse.json(
        { error: 'Confirm that you are 18 or older before using Reels.' },
        { status: 403 },
      ),
    }
  }

  const user = await getAuthenticatedUser()
  if (!user) {
    return {
      member: null,
      response: NextResponse.json({ error: 'Sign in to use Reels.' }, { status: 401 }),
    }
  }

  const db = getAuthDatabase()
  const [profile] = await db
    .select({
      publicId: profiles.publicId,
      status: profiles.status,
      dateOfBirth: profiles.dateOfBirth,
      onboardingDoneAt: profiles.onboardingDoneAt,
      emailVerifiedAt: profiles.emailVerifiedAt,
    })
    .from(profiles)
    .where(eq(profiles.id, user.id))
    .limit(1)

  if (
    !profile ||
    profile.status !== 'active' ||
    !profile.onboardingDoneAt ||
    !profile.dateOfBirth ||
    !isAdultOnDate(profile.dateOfBirth)
  ) {
    return {
      member: null,
      response: NextResponse.json(
        { error: 'Finish 18+ onboarding before using Reels.' },
        { status: 403 },
      ),
    }
  }

  const [safetyHold] = await db
    .select({ id: reports.id })
    .from(reports)
    .where(
      and(
        eq(reports.targetId, user.id),
        eq(reports.reason, 'underage'),
        eq(reports.status, 'open'),
      ),
    )
    .limit(1)
  if (safetyHold) {
    return {
      member: null,
      response: NextResponse.json(
        { error: 'Reels are unavailable while your age is under review.' },
        { status: 403 },
      ),
    }
  }

  if (requireVerifiedEmail && !profile.emailVerifiedAt) {
    return {
      member: null,
      response: NextResponse.json(
        { error: 'Verify your email from your profile before posting, liking, or commenting.' },
        { status: 403 },
      ),
    }
  }

  return {
    member: { userId: user.id, publicId: profile.publicId, email: user.email ?? null },
    response: null,
  }
}
