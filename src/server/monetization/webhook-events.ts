import { z } from 'zod'

export const paystackWebhookSchema = z.object({
  event: z.string().min(1).max(100),
  data: z
    .object({
      reference: z.string().min(1).max(120).optional(),
      transaction_reference: z.string().min(1).max(120).optional(),
      transaction: z
        .object({ reference: z.string().min(1).max(120).optional() })
        .passthrough()
        .optional(),
      id: z.union([z.number(), z.string()]).optional(),
      subscription_code: z.string().min(1).max(120).optional(),
      subscription: z
        .object({ subscription_code: z.string().min(1).max(120).optional() })
        .passthrough()
        .optional(),
      email_token: z.string().min(1).max(200).optional(),
      customer: z.object({ customer_code: z.string().optional() }).optional(),
    })
    .passthrough(),
})

export function getPaystackWebhookReference(data: z.infer<typeof paystackWebhookSchema>['data']) {
  return data.reference ?? data.transaction_reference ?? data.transaction?.reference ?? null
}

export function getPaystackSubscriptionCode(data: z.infer<typeof paystackWebhookSchema>['data']) {
  return data.subscription_code ?? data.subscription?.subscription_code ?? null
}
