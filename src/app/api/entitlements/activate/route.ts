import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../server/auth/access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { getMonetizationUser } from '../../../../server/monetization/access'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

const activationSchema = z.object({ feature: z.literal('profile_boost') })

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const parsed = activationSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Choose a valid membership benefit.' }, { status: 400 })
  }
  const { user, response } = await getMonetizationUser()
  if (response || !user) return response
  const limited = await enforceRateLimit(
    request,
    'entitlement-activation',
    [{ name: 'user', limit: 3, windowSeconds: 60 }],
    user.id,
  )
  if (limited) return limited

  const result = await getAuthDatabase().transaction(async (tx) => {
    const profiles = await tx.execute<{ id: string }>(sql`
      SELECT id::text AS "id"
      FROM public.profiles
      WHERE id = ${user.id}::uuid
      FOR UPDATE
    `)
    if (!profiles[0]) return { error: 'Your profile could not be found.', status: 404 }

    const active = await tx.execute<{ id: string }>(sql`
      SELECT id::text AS "id"
      FROM public.user_entitlements
      WHERE user_id = ${user.id}::uuid
        AND feature_key = 'profile_boost_active'
        AND quantity_remaining > 0
        AND available_at <= now()
        AND (expires_at IS NULL OR expires_at > now())
      LIMIT 1
      FOR UPDATE
    `)
    if (active[0]) return { error: 'Your profile is already boosted.', status: 409 }

    const available = await tx.execute<{ id: string; source: 'subscription' | 'admin' }>(sql`
      SELECT id::text AS "id", source
      FROM public.user_entitlements
      WHERE user_id = ${user.id}::uuid
        AND feature_key = 'profile_boost'
        AND source IN ('subscription', 'purchase', 'admin')
        AND quantity_remaining > 0
        AND available_at <= now()
        AND (expires_at IS NULL OR expires_at > now())
      ORDER BY expires_at ASC NULLS LAST, created_at ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    `)
    const entitlement = available[0]
    if (!entitlement)
      return { error: 'You have no membership profile boosts available.', status: 403 }

    await tx.execute(sql`
      UPDATE public.user_entitlements
      SET quantity_remaining = quantity_remaining - 1
      WHERE id = ${entitlement.id}::uuid
    `)
    await tx.execute(sql`
      INSERT INTO public.user_entitlements
        (user_id, feature_key, source, source_id, quantity_remaining,
         available_at, expires_at)
      VALUES (
        ${user.id}::uuid,
        'profile_boost_active',
        ${entitlement.source},
        ${entitlement.id}::uuid,
        1,
        now(),
        now() + interval '30 minutes'
      )
    `)
    return { activated: true, expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString() }
  })

  if ('error' in result) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }
  return NextResponse.json(result, { status: 201 })
}
