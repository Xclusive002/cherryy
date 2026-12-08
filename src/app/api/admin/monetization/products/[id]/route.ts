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
  description: z.string().trim().max(500),
  priceCoins: z.number().int().min(1).max(10_000_000),
  entitlementKey: z.string().regex(/^[a-z_]{2,80}$/),
  quantity: z.number().int().min(1).max(10_000),
  durationSeconds: z.number().int().min(1).max(31_536_000).nullable(),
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
      { error: 'Provide a valid product and complete changes.' },
      { status: 400 },
    )
  }
  const updated = await getAuthDatabase().transaction(async (tx) => {
    const rows = await tx.execute<{
      code: string
      name: string
      description: string
      priceCoins: number
      entitlementKey: string
      quantity: number
      durationSeconds: number | null
      enabled: boolean
    }>(sql`
      SELECT code, name, description,
             price_coins AS "priceCoins",
             entitlement_key AS "entitlementKey",
             quantity,
             duration_seconds AS "durationSeconds",
             enabled
      FROM public.store_products
      WHERE id = ${id}::uuid
      FOR UPDATE
    `)
    const previous = rows[0]
    if (!previous) return false
    const next = parsed.data
    await tx.execute(sql`
      UPDATE public.store_products
      SET name = ${next.name},
          description = ${next.description},
          price_coins = ${next.priceCoins},
          entitlement_key = ${next.entitlementKey},
          quantity = ${next.quantity},
          duration_seconds = ${next.durationSeconds},
          enabled = ${next.enabled},
          updated_at = now()
      WHERE id = ${id}::uuid
    `)
    await tx.execute(sql`
      INSERT INTO public.monetization_admin_audit_log
        (actor_id, action, reason, previous_value, new_value)
      VALUES (
        ${identity.id}::uuid,
        'store_product.update',
        ${next.reason},
        ${JSON.stringify(previous)}::jsonb,
        ${JSON.stringify({
          name: next.name,
          description: next.description,
          priceCoins: next.priceCoins,
          entitlementKey: next.entitlementKey,
          quantity: next.quantity,
          durationSeconds: next.durationSeconds,
          enabled: next.enabled,
        })}::jsonb
      )
    `)
    return true
  })
  if (!updated) return NextResponse.json({ error: 'Product was not found.' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
