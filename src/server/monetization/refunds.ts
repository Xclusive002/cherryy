import { sql } from 'drizzle-orm'
import { getAuthDatabase } from '../db/auth-runtime'

export async function releaseRefundWalletHold(refundId: string): Promise<void> {
  await getAuthDatabase().transaction(async (tx) => {
    const rows = await tx.execute<{
      status: string
      userId: string | null
      holdReference: string | null
      amountCoins: number | null
    }>(sql`
      SELECT refund.status::text AS "status",
             payment.user_id::text AS "userId",
             refund.wallet_hold_reference AS "holdReference",
             ledger.amount_coins AS "amountCoins"
      FROM public.refund_records refund
      INNER JOIN public.payment_transactions payment
        ON payment.id = refund.payment_transaction_id
      LEFT JOIN public.wallet_transactions ledger
        ON ledger.reference = refund.wallet_hold_reference
      WHERE refund.id = ${refundId}::uuid
      FOR UPDATE OF refund
    `)
    const refund = rows[0]
    if (!refund || refund.status !== 'pending') return
    if (refund.userId && refund.holdReference && refund.amountCoins) {
      await tx.execute(sql`
        INSERT INTO public.wallets (user_id)
        VALUES (${refund.userId}::uuid)
        ON CONFLICT (user_id) DO NOTHING
      `)
      const wallets = await tx.execute<{ balance: number }>(sql`
        SELECT balance_coins AS "balance"
        FROM public.wallets
        WHERE user_id = ${refund.userId}::uuid
        FOR UPDATE
      `)
      const balance = wallets[0]?.balance
      if (balance === undefined)
        throw new Error('The wallet could not be opened for refund release.')
      const restored = balance + refund.amountCoins
      await tx.execute(sql`
        UPDATE public.wallets
        SET balance_coins = ${restored}, updated_at = now()
        WHERE user_id = ${refund.userId}::uuid
      `)
      await tx.execute(sql`
        INSERT INTO public.wallet_transactions
          (user_id, type, amount_coins, balance_after, reference, description)
        VALUES (
          ${refund.userId}::uuid,
          'reversal',
          ${refund.amountCoins},
          ${restored},
          ${`refund-release:${refundId}`},
          'Coins restored after a failed refund'
        )
      `)
    }
    await tx.execute(sql`
      UPDATE public.refund_records
      SET status = 'failed', updated_at = now()
      WHERE id = ${refundId}::uuid AND status = 'pending'
    `)
  })
}
