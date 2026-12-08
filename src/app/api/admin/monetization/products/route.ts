import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getMonetizationAdmin } from '../../../../../server/admin-access'
import { isSameOriginRequest } from '../../../../../server/auth/access'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'

export const runtime = 'nodejs'

const productSchema = z.object({
  code: z.string().regex(/^[a-z0-9-]{2,40}$/),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500),
  priceCoins: z.number().int().min(1).max(10_000_000),
  entitlementKey: z.string().regex(/^[a-z_]{2,80}$/),
  quantity: z.number().int().min(1).max(10_000),
  durationSeconds: z.number().int().min(1).max(31_536_000).nullable(),
  enabled: z.boolean(),
  reason: z.string().trim().min(5).max(500),
})

export async function GET() {
  const { response } = await getMonetizationAdmin()
  if (response) return response
  const products = await getAuthDatabase().execute(sql`
    SELECT id::text AS "id",
           code,
           name,
           description,
           price_coins AS "priceCoins",
           entitlement_key AS "entitlementKey",
           quantity,
           duration_seconds AS "durationSeconds",
           enabled,
           created_at::text AS "createdAt",
           updated_at::text AS "updatedAt"
    FROM public.store_products
    ORDER BY created_at
  `)
  return NextResponse.json({ products })
}

export async function POST(request: Request) {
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
  const parsed = productSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Provide complete and valid product details.' },
      { status: 400 },
    )
  }
  const product = parsed.data
  const created = await getAuthDatabase().transaction(async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      INSERT INTO public.store_products
        (code, name, description, price_coins, entitlement_key,
         quantity, duration_seconds, enabled)
      VALUES (
        ${product.code},
        ${product.name},
        ${product.description},
        ${product.priceCoins},
        ${product.entitlementKey},
        ${product.quantity},
        ${product.durationSeconds},
        ${product.enabled}
      )
      RETURNING id::text AS "id"
    `)
    await tx.execute(sql`
      INSERT INTO public.monetization_admin_audit_log
        (actor_id, action, reason, new_value)
      VALUES (
        ${identity.id}::uuid,
        'store_product.create',
        ${product.reason},
        ${JSON.stringify(product)}::jsonb
      )
    `)
    return rows[0]
  })
  return NextResponse.json({ productId: created?.id }, { status: 201 })
}
