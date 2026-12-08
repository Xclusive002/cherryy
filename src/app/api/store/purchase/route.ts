import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../server/auth/access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { getMonetizationUser } from '../../../../server/monetization/access'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

const purchaseSchema = z.object({ productId: z.string().uuid() })

class StorePurchaseError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'StorePurchaseError'
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const parsed = purchaseSchema.safeParse(await request.json().catch(() => null))
  const idempotencyKey = z.string().uuid().safeParse(request.headers.get('idempotency-key'))
  if (!parsed.success || !idempotencyKey.success) {
    return NextResponse.json({ error: 'Choose a valid product and try again.' }, { status: 400 })
  }
  const { user, response } = await getMonetizationUser()
  if (response || !user) return response
  const limited = await enforceRateLimit(
    request,
    'store-purchase',
    [{ name: 'user', limit: 10, windowSeconds: 60 }],
    user.id,
  )
  if (limited) return limited

  const reference = `store:${user.id}:${idempotencyKey.data}`
  try {
    const result = await getAuthDatabase().transaction(async (tx) => {
      const previous = await tx.execute<{ id: string; balance: number | null }>(sql`
        SELECT purchase.id::text AS "id", wallet.balance_coins AS "balance"
        FROM public.store_purchases purchase
        LEFT JOIN public.wallets wallet ON wallet.user_id = purchase.user_id
        WHERE purchase.reference = ${reference}
        LIMIT 1
      `)
      if (previous[0]) {
        return { purchaseId: previous[0].id, balance: previous[0].balance, idempotent: true }
      }

      const products = await tx.execute<{
        id: string
        code: string
        name: string
        priceCoins: number
        entitlementKey: string
        quantity: number
        durationSeconds: number | null
      }>(sql`
        SELECT id::text AS "id",
               code,
               name,
               price_coins AS "priceCoins",
               entitlement_key AS "entitlementKey",
               quantity,
               duration_seconds AS "durationSeconds"
        FROM public.store_products
        WHERE id = ${parsed.data.productId}::uuid AND enabled
        FOR SHARE
      `)
      const product = products[0]
      if (!product) throw new StorePurchaseError('That store item is no longer available.', 404)

      await tx.execute(sql`
        INSERT INTO public.wallets (user_id)
        VALUES (${user.id}::uuid)
        ON CONFLICT (user_id) DO NOTHING
      `)
      const wallets = await tx.execute<{ balance: number }>(sql`
        SELECT balance_coins AS "balance"
        FROM public.wallets
        WHERE user_id = ${user.id}::uuid
        FOR UPDATE
      `)
      const balance = wallets[0]?.balance
      if (balance === undefined) throw new Error('The wallet could not be locked.')

      const repeated = await tx.execute<{ id: string }>(sql`
        SELECT id::text AS "id"
        FROM public.store_purchases
        WHERE reference = ${reference}
        LIMIT 1
      `)
      if (repeated[0]) return { purchaseId: repeated[0].id, balance, idempotent: true }
      if (balance < product.priceCoins) {
        throw new StorePurchaseError('Your wallet does not have enough Cherryy Coins.', 402)
      }

      const newBalance = balance - product.priceCoins
      const purchases = await tx.execute<{ id: string }>(sql`
        INSERT INTO public.store_purchases
          (user_id, product_id, product_code, product_name, price_coins,
           quantity, reference)
        VALUES (
          ${user.id}::uuid,
          ${product.id}::uuid,
          ${product.code},
          ${product.name},
          ${product.priceCoins},
          ${product.quantity},
          ${reference}
        )
        RETURNING id::text AS "id"
      `)
      const purchaseId = purchases[0]?.id
      if (!purchaseId) throw new Error('The store purchase could not be recorded.')
      await tx.execute(sql`
        UPDATE public.wallets
        SET balance_coins = ${newBalance}, updated_at = now()
        WHERE user_id = ${user.id}::uuid
      `)
      await tx.execute(sql`
        INSERT INTO public.wallet_transactions
          (user_id, type, amount_coins, balance_after, reference, description)
        VALUES (
          ${user.id}::uuid,
          'store_purchase',
          ${product.priceCoins},
          ${newBalance},
          ${reference},
          ${`Store purchase: ${product.name}`}
        )
      `)
      const expiresAt =
        product.entitlementKey === 'profile_spotlight' && product.durationSeconds
          ? new Date(Date.now() + product.durationSeconds * 1000)
          : null
      await tx.execute(sql`
        INSERT INTO public.user_entitlements
          (user_id, feature_key, source, source_id, quantity_remaining, expires_at)
        VALUES (
          ${user.id}::uuid,
          ${product.entitlementKey},
          'purchase',
          ${purchaseId}::uuid,
          ${product.quantity},
          ${expiresAt}
        )
      `)
      return { purchaseId, balance: newBalance, idempotent: false }
    })
    return NextResponse.json(result, { status: result.idempotent ? 200 : 201 })
  } catch (reason) {
    if (reason instanceof StorePurchaseError) {
      return NextResponse.json({ error: reason.message }, { status: reason.status })
    }
    throw reason
  }
}
