import { NextResponse, type NextRequest } from 'next/server'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../server/auth/access'
import {
  PENDING_SIGNUP_COOKIE,
  readPendingSignupUserId,
} from '../../../../server/auth/pending-signup'
import {
  emailDeliveryStatus,
  getConfirmationEmailProvider,
  sendEmailVerification,
} from '../../../../server/auth/verification-email'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { createSupabaseAdminClient } from '../../../../server/supabase/admin'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

const resendSchema = z.object({ email: z.string().trim().email().max(254).optional() })

function genericResponse() {
  return NextResponse.json({
    message: 'If this address has a pending account, a verification link is on its way.',
  })
}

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

  const parsedBody = resendSchema.safeParse(await request.json().catch(() => ({})))
  if (!parsedBody.success) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 })
  }

  const pendingSignupUserId = readPendingSignupUserId(
    request.cookies.get(PENDING_SIGNUP_COOKIE)?.value,
  )
  let pendingAccount: { userId: string; email: string }

  if (pendingSignupUserId) {
    const { data, error } =
      await createSupabaseAdminClient().auth.admin.getUserById(pendingSignupUserId)
    if (error || !data.user?.email) {
      return NextResponse.json(
        { error: 'This pending account could not be found. Start again from the home page.' },
        { status: 404 },
      )
    }
    if (data.user.email_confirmed_at) {
      return NextResponse.json({
        message: 'Your email is verified. Sign in to continue.',
        verified: true,
      })
    }
    pendingAccount = { userId: data.user.id, email: data.user.email }
  } else if (parsedBody.data.email) {
    const [account] = await getAuthDatabase().execute<{
      userId: string
      email: string
      emailConfirmedAt: Date | null
    }>(sql`
      SELECT id AS "userId", email, email_confirmed_at AS "emailConfirmedAt"
      FROM auth.users
      WHERE lower(email) = lower(${parsedBody.data.email})
      LIMIT 1
    `)
    if (!account || account.emailConfirmedAt) return genericResponse()
    pendingAccount = { userId: account.userId, email: account.email }
  } else {
    return NextResponse.json(
      { error: 'Sign in or enter an email address to request a verification link.' },
      { status: 400 },
    )
  }

  const emailProvider = getConfirmationEmailProvider()
  if (!emailProvider) {
    return NextResponse.json(
      { error: 'Email confirmation is not configured. Try again later.' },
      { status: 503 },
    )
  }

  try {
    await sendEmailVerification(emailProvider, pendingAccount.userId, pendingAccount.email)
  } catch (deliveryError) {
    console.error('Email verification resend failed', {
      status: emailDeliveryStatus(deliveryError),
    })
    return NextResponse.json(
      { error: 'A verification email could not be sent. Try again shortly.' },
      { status: 503 },
    )
  }

  return genericResponse()
}
