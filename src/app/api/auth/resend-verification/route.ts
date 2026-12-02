import { eq } from 'drizzle-orm'
import { NextResponse, type NextRequest } from 'next/server'
import { isSameOriginRequest } from '../../../../server/auth/access'
import {
  emailDeliveryStatus,
  getConfirmationEmailProvider,
  sendEmailVerification,
} from '../../../../server/auth/verification-email'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { profiles } from '../../../../server/db/schema'
import { createSupabaseServerClient } from '../../../../server/supabase/server'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }

  const rateLimitResponse = await enforceRateLimit(request, 'auth-resend', [
    { name: 'minute', limit: 2, windowSeconds: 60 },
    { name: 'hour', limit: 5, windowSeconds: 3600 },
  ])
  if (rateLimitResponse) return rateLimitResponse

  const supabase = await createSupabaseServerClient({ writable: true })
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user?.email) {
    return NextResponse.json({ error: 'Sign in to verify your email.' }, { status: 401 })
  }

  const db = getAuthDatabase()
  const [profile] = await db
    .select({
      status: profiles.status,
      onboardingDoneAt: profiles.onboardingDoneAt,
      emailVerifiedAt: profiles.emailVerifiedAt,
    })
    .from(profiles)
    .where(eq(profiles.id, data.user.id))
    .limit(1)
  if (!profile || profile.status === 'banned') {
    return NextResponse.json({ error: 'This profile is not available.' }, { status: 403 })
  }
  if (!profile.onboardingDoneAt) {
    return NextResponse.json(
      { error: 'Finish setting up your profile before verifying your email.' },
      { status: 403 },
    )
  }
  if (profile.emailVerifiedAt) {
    return NextResponse.json({ message: 'Your email is verified.', verified: true })
  }

  const emailProvider = getConfirmationEmailProvider()
  if (!emailProvider) {
    return NextResponse.json(
      { error: 'Email verification is not configured. Try again later.' },
      { status: 503 },
    )
  }

  try {
    await sendEmailVerification(emailProvider, data.user.id, data.user.email)
  } catch (deliveryError) {
    console.error('Profile email verification delivery failed', {
      status: emailDeliveryStatus(deliveryError),
    })
    return NextResponse.json(
      { error: 'A verification email could not be sent. Check the email settings and try again.' },
      { status: 503 },
    )
  }

  return NextResponse.json({
    message: 'Verification email sent. Check your inbox, including Spam and Promotions.',
  })
}
