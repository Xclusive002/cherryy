import { z } from 'zod'

const disableResponseSchema = z.object({ status: z.boolean() })

export async function disablePaystackSubscription(code: string, emailToken: string): Promise<void> {
  const secret = z.string().min(1).parse(process.env.PAYSTACK_SECRET_KEY)
  const response = await fetch('https://api.paystack.co/subscription/disable', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ code, token: emailToken }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error('Paystack could not cancel the recurring subscription.')
  const result = disableResponseSchema.safeParse(await response.json())
  if (!result.success || !result.data.status) {
    throw new Error('Paystack did not confirm the recurring subscription cancellation.')
  }
}
