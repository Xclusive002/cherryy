import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../server/auth/access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { currentPlanCodeQuery } from '../../../../server/monetization/entitlements'
import { subscriptionIncludesFeature } from '../../../../server/monetization/feature-access'
import { createSupabaseServerClient } from '../../../../server/supabase/server'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'
import { rebuildFeedQueue } from '../../../../server/matching/postgres'

export const runtime = 'nodejs'

const requestSchema = z.object({ targetId: z.string().uuid() })

class RewindError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'RewindError'
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Choose a valid profile to rewind.' }, { status: 400 })
  }
  const supabase = await createSupabaseServerClient({ writable: true })
  const { data, error } = await supabase.auth.getUser()
  const user = data.user
  if (error || !user) {
    return NextResponse.json({ error: 'Sign in to rewind your last response.' }, { status: 401 })
  }
  const limited = await enforceRateLimit(
    request,
    'swipe-rewind',
    [{ name: 'user', limit: 5, windowSeconds: 60 }],
    user.id,
  )
  if (limited) return limited

  try {
    const db = getAuthDatabase()
    await db.transaction(async (tx) => {
      const profiles = await tx.execute<{ id: string }>(sql`
        SELECT id::text AS "id"
        FROM public.profiles
        WHERE id = ${user.id}::uuid
        FOR UPDATE
      `)
      if (!profiles[0]) throw new RewindError('Your profile could not be found.', 404)

      const planRows = await tx.execute<{ planCode: string }>(currentPlanCodeQuery(user.id))
      const hasPlanEntitlement = subscriptionIncludesFeature(
        planRows[0]?.planCode ?? 'free',
        'rewind',
      )
      const swipes = await tx.execute<{ id: string; targetId: string; action: string }>(sql`
        SELECT id::text AS "id",
               target_id::text AS "targetId",
               action::text AS "action"
        FROM public.swipes
        WHERE actor_id = ${user.id}::uuid
        ORDER BY created_at DESC, id DESC
        LIMIT 1
        FOR UPDATE
      `)
      const swipe = swipes[0]
      if (!swipe || swipe.targetId !== parsed.data.targetId) {
        throw new RewindError('Only your most recent response can be rewound.', 409)
      }

      const matches = await tx.execute<{ exists: boolean }>(sql`
        SELECT EXISTS (
          SELECT 1
          FROM public.matches
          WHERE user_a = LEAST(${user.id}::uuid, ${swipe.targetId}::uuid)
            AND user_b = GREATEST(${user.id}::uuid, ${swipe.targetId}::uuid)
            AND unmatched_at IS NULL
        ) AS "exists"
      `)
      if (matches[0]?.exists) {
        throw new RewindError(
          'A matched response cannot be rewound. You can unmatch from the chat.',
          409,
        )
      }

      if (!hasPlanEntitlement) {
        const entitlements = await tx.execute<{ id: string }>(sql`
          SELECT id::text AS "id"
          FROM public.user_entitlements
          WHERE user_id = ${user.id}::uuid
            AND feature_key = 'rewind'
            AND source IN ('purchase', 'admin')
            AND available_at <= now()
            AND quantity_remaining > 0
            AND (expires_at IS NULL OR expires_at > now())
          ORDER BY expires_at ASC NULLS LAST, created_at ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        `)
        const entitlement = entitlements[0]
        if (!entitlement) {
          throw new RewindError(
            'Rewind is included with Plus or Premium, or available in the store.',
            403,
          )
        }
        await tx.execute(sql`
          UPDATE public.user_entitlements
          SET quantity_remaining = quantity_remaining - 1
          WHERE id = ${entitlement.id}::uuid
        `)
      }

      await tx.execute(sql`
        DELETE FROM public.swipes
        WHERE id = ${swipe.id}::uuid AND actor_id = ${user.id}::uuid
      `)
    })
    await rebuildFeedQueue(user.id)
    return NextResponse.json({ ok: true })
  } catch (reason) {
    if (reason instanceof RewindError) {
      return NextResponse.json({ error: reason.message }, { status: reason.status })
    }
    throw reason
  }
}
