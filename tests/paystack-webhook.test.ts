import { describe, expect, it } from 'vitest'
import {
  getPaystackSubscriptionCode,
  getPaystackWebhookReference,
  paystackWebhookSchema,
} from '../src/server/monetization/webhook-events'

describe('Paystack webhook payload normalization', () => {
  it('accepts nested transaction references used by refund events', () => {
    const parsed = paystackWebhookSchema.parse({
      event: 'refund.processed',
      data: {
        id: 'refund-123',
        transaction: { reference: 'ch_abc123' },
      },
    })

    expect(getPaystackWebhookReference(parsed.data)).toBe('ch_abc123')
  })

  it('accepts nested subscription codes used by invoice events', () => {
    const parsed = paystackWebhookSchema.parse({
      event: 'invoice.payment_failed',
      data: { subscription: { subscription_code: 'SUB_123' } },
    })

    expect(getPaystackSubscriptionCode(parsed.data)).toBe('SUB_123')
  })

  it('keeps supporting flat references and subscription codes', () => {
    const parsed = paystackWebhookSchema.parse({
      event: 'invoice.payment_failed',
      data: {
        reference: 'ch_flat',
        subscription_code: 'SUB_flat',
      },
    })

    expect(getPaystackWebhookReference(parsed.data)).toBe('ch_flat')
    expect(getPaystackSubscriptionCode(parsed.data)).toBe('SUB_flat')
  })
})
