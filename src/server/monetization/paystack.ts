import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

const initializationResponseSchema = z.object({
  status: z.boolean(),
  data: z.object({
    authorization_url: z.string().url(),
    access_code: z.string().min(1),
    reference: z.string().min(1),
  }),
})

const verificationResponseSchema = z.object({
  status: z.boolean(),
  data: z.object({
    status: z.string(),
    reference: z.string(),
    amount: z.number().int().nonnegative(),
    currency: z.string(),
    channel: z.string().optional(),
    fees: z.number().int().nonnegative().nullable().optional(),
    customer: z.object({ customer_code: z.string().optional() }).optional(),
    authorization: z.object({ authorization_code: z.string().optional() }).optional(),
  }),
})

export interface VerifiedPaystackTransaction {
  status: string
  reference: string
  amount: number
  currency: string
  channel?: string
  fees?: number | null
  customerCode?: string
  authorizationCode?: string
}

export class PaystackError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'PaystackError'
  }
}

function secretKey(): string {
  return z.string().min(1).parse(process.env.PAYSTACK_SECRET_KEY)
}

export async function initializePaystackTransaction(input: {
  email: string
  amountKobo: number
  reference: string
  callbackUrl: string
  metadata: Record<string, string | number>
  planCode?: string | null
}): Promise<{ authorizationUrl: string; accessCode: string }> {
  const response = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: input.email,
      amount: input.amountKobo,
      reference: input.reference,
      currency: 'NGN',
      callback_url: input.callbackUrl,
      metadata: input.metadata,
      ...(input.planCode ? { plan: input.planCode } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new PaystackError('Paystack could not initialize this payment.', 502)
  const parsed = initializationResponseSchema.safeParse(await response.json())
  if (!parsed.success || !parsed.data.status) {
    throw new PaystackError('Paystack returned an invalid checkout response.', 502)
  }
  if (parsed.data.data.reference !== input.reference) {
    throw new PaystackError('Paystack returned a mismatched payment reference.', 502)
  }
  return {
    authorizationUrl: parsed.data.data.authorization_url,
    accessCode: parsed.data.data.access_code,
  }
}

export async function verifyPaystackTransaction(
  reference: string,
): Promise<VerifiedPaystackTransaction> {
  const response = await fetch(
    `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
    {
      headers: { Authorization: `Bearer ${secretKey()}` },
      signal: AbortSignal.timeout(10_000),
    },
  )
  if (!response.ok) throw new PaystackError('Paystack could not verify this payment.', 502)
  const parsed = verificationResponseSchema.safeParse(await response.json())
  if (!parsed.success || !parsed.data.status) {
    throw new PaystackError('Paystack returned an invalid verification response.', 502)
  }
  const transaction = parsed.data.data
  return {
    status: transaction.status,
    reference: transaction.reference,
    amount: transaction.amount,
    currency: transaction.currency,
    channel: transaction.channel,
    fees: transaction.fees,
    customerCode: transaction.customer?.customer_code,
    authorizationCode: transaction.authorization?.authorization_code,
  }
}

export function isValidPaystackSignature(
  rawBody: string,
  signature: string | null,
  webhookSecret: string | undefined,
): boolean {
  if (!signature || !webhookSecret || !/^[a-f\d]{128}$/i.test(signature)) return false
  const expected = createHmac('sha512', webhookSecret).update(rawBody).digest()
  const provided = Buffer.from(signature, 'hex')
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}
