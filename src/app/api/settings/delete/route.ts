import { and, eq, inArray, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../server/auth/access'
import { getVerifiedChatUser } from '../../../../server/chat-access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { accountDeletionRequests, profiles } from '../../../../server/db/schema'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

const confirmationSchema = z.object({ confirmation: z.literal('DELETE') })

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const parsed = confirmationSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Type DELETE to confirm account removal.' }, { status: 400 })
  }

  const user = await getVerifiedChatUser()
  if (!user) {
    return NextResponse.json(
      { error: 'Sign in with a verified email to delete your account.' },
      {
        status: 401,
      },
    )
  }
  const rateLimitResponse = await enforceRateLimit(
    request,
    'account-deletion',
    [{ name: 'day', limit: 3, windowSeconds: 86400 }],
    user.id,
  )
  if (rateLimitResponse) return rateLimitResponse

  const result = await getAuthDatabase().transaction(async (tx) => {
    const lockedProfiles = await tx.execute<{ id: string }>(sql`
      SELECT "id"::text AS "id"
      FROM public.profiles
      WHERE "id" = ${user.id}::uuid
      FOR UPDATE
    `)
    if (!lockedProfiles.length) return 'missing' as const

    const [existing] = await tx
      .select({
        id: accountDeletionRequests.id,
        status: accountDeletionRequests.status,
        attempts: accountDeletionRequests.attempts,
      })
      .from(accountDeletionRequests)
      .where(
        and(
          eq(accountDeletionRequests.userId, user.id),
          inArray(accountDeletionRequests.status, ['queued', 'processing', 'failed']),
        ),
      )
      .limit(1)
    if (existing) {
      if (existing.status === 'failed' && existing.attempts >= 5) {
        await tx
          .update(accountDeletionRequests)
          .set({ status: 'queued', attempts: 0, updatedAt: new Date() })
          .where(eq(accountDeletionRequests.id, existing.id))
      }
      await tx
        .update(profiles)
        .set({ status: 'inactive', updatedAt: new Date() })
        .where(eq(profiles.id, user.id))
      return 'queued' as const
    }

    await tx.insert(accountDeletionRequests).values({ userId: user.id }).onConflictDoNothing()
    await tx
      .update(profiles)
      .set({ status: 'inactive', updatedAt: new Date() })
      .where(eq(profiles.id, user.id))
    return 'queued' as const
  })

  if (result === 'missing') {
    return NextResponse.json({ error: 'Your profile could not be found.' }, { status: 404 })
  }
  return NextResponse.json({ ok: true, queued: true }, { status: 202 })
}
