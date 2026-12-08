import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getMonetizationAdmin } from '../../../../../../server/admin-access'
import { isSameOriginRequest } from '../../../../../../server/auth/access'
import { getAuthDatabase } from '../../../../../../server/db/auth-runtime'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ id: string }> }
const updateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  coins: z.number().int().min(1).max(10_000_000),
  priceKobo: z.number().int().min(1).max(1_000_000_000),
  popular: z.boolean(),
  enabled: z.boolean(),
  reason: z.string().trim().min(5).max(500),
})

export async function PATCH(request: Request, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const { identity, response } = await getMonetizationAdmin(true)
  if (response) return response
  if (!identity)
    return NextResponse.json(
      { error: 'You do not have permission for this action.' },
      { status: 403 },
    )
  const { id } = await context.params
  const validId = z.string().uuid().safeParse(id)
  const parsed = updateSchema.safeParse(await request.json().catch(() => null))
  if (!validId.success || !parsed.success) {
    return NextResponse.json(
      { error: 'Provide a valid package and complete changes.' },
      { status: 400 },
    )
  }

  const updated = await getAuthDatabase().transaction(async (tx) => {
    const packages = await tx.execute<{
      code: string
      name: string
      coins: number
      priceKobo: number
      popular: boolean
      enabled: boolean
    }>(sql`
      SELECT code, name, coins,
             price_kobo AS "priceKobo",
             popular, enabled
      FROM public.coin_packages
      WHERE id = ${id}::uuid
      FOR UPDATE
    `)
    const previous = packages[0]
    if (!previous) return false
    const next = parsed.data
    await tx.execute(sql`
      UPDATE public.coin_packages
      SET name = ${next.name},
          coins = ${next.coins},
          price_kobo = ${next.priceKobo},
          popular = ${next.popular},
          enabled = ${next.enabled},
          updated_at = now()
      WHERE id = ${id}::uuid
    `)
    await tx.execute(sql`
      INSERT INTO public.monetization_admin_audit_log
        (actor_id, action, reason, previous_value, new_value)
      VALUES (
        ${identity.id}::uuid,
        'coin_package.update',
        ${next.reason},
        ${JSON.stringify(previous)}::jsonb,
        ${JSON.stringify({
          name: next.name,
          coins: next.coins,
          priceKobo: next.priceKobo,
          popular: next.popular,
          enabled: next.enabled,
        })}::jsonb
      )
    `)
    return true
  })
  if (!updated) return NextResponse.json({ error: 'Coin package was not found.' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
