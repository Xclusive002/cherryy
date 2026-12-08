import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getMonetizationAdmin } from '../../../../../server/admin-access'
import { isSameOriginRequest } from '../../../../../server/auth/access'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'

export const runtime = 'nodejs'

const packageSchema = z.object({
  code: z.string().regex(/^[a-z0-9-]{2,40}$/),
  name: z.string().trim().min(2).max(80),
  coins: z.number().int().min(1).max(10_000_000),
  priceKobo: z.number().int().min(1).max(1_000_000_000),
  popular: z.boolean(),
  enabled: z.boolean(),
  reason: z.string().trim().min(5).max(500),
})

export async function GET() {
  const { response } = await getMonetizationAdmin()
  if (response) return response
  const packages = await getAuthDatabase().execute(sql`
    SELECT id::text AS "id",
           code,
           name,
           coins,
           price_kobo AS "priceKobo",
           popular,
           enabled,
           updated_at::text AS "updatedAt"
    FROM public.coin_packages
    ORDER BY coins, code
  `)
  return NextResponse.json({ packages })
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
  const parsed = packageSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Provide complete and valid coin package details.' },
      { status: 400 },
    )
  }
  const coinPackage = parsed.data
  const rows = await getAuthDatabase().transaction(async (tx) => {
    const inserted = await tx.execute<{ id: string }>(sql`
      INSERT INTO public.coin_packages
        (code, name, coins, price_kobo, popular, enabled)
      VALUES (
        ${coinPackage.code},
        ${coinPackage.name},
        ${coinPackage.coins},
        ${coinPackage.priceKobo},
        ${coinPackage.popular},
        ${coinPackage.enabled}
      )
      RETURNING id::text AS "id"
    `)
    await tx.execute(sql`
      INSERT INTO public.monetization_admin_audit_log
        (actor_id, action, reason, new_value)
      VALUES (
        ${identity.id}::uuid,
        'coin_package.create',
        ${coinPackage.reason},
        ${JSON.stringify(coinPackage)}::jsonb
      )
    `)
    return inserted
  })
  return NextResponse.json({ packageId: rows[0]?.id }, { status: 201 })
}
