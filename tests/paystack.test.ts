import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { addMonthsClamped } from '../src/server/monetization/fulfillment'
import { isValidPaystackSignature } from '../src/server/monetization/paystack'
import {
  dailyLikeLimitForPlan,
  weeklySuperLikeLimitForPlan,
} from '../src/server/monetization/limits'
import { subscriptionIncludesFeature } from '../src/server/monetization/feature-access'

describe('Paystack webhook signature verification', () => {
  const secret = 'test-webhook-secret'
  const body = '{"event":"charge.success","data":{"reference":"ch_123"}}'

  it('accepts a SHA-512 signature for the exact raw body', () => {
    const signature = createHmac('sha512', secret).update(body).digest('hex')
    expect(isValidPaystackSignature(body, signature, secret)).toBe(true)
  })

  it('rejects altered bodies, missing secrets and malformed signatures', () => {
    const signature = createHmac('sha512', secret).update(body).digest('hex')
    expect(isValidPaystackSignature(`${body} `, signature, secret)).toBe(false)
    expect(isValidPaystackSignature(body, signature, undefined)).toBe(false)
    expect(isValidPaystackSignature(body, 'not-a-signature', secret)).toBe(false)
  })
})

describe('subscription period arithmetic', () => {
  it('clamps a month-end subscription date to the final day of the target month', () => {
    expect(addMonthsClamped(new Date('2024-01-31T12:00:00.000Z'), 1).toISOString()).toBe(
      '2024-02-29T12:00:00.000Z',
    )
  })
})

describe('monetization usage limits', () => {
  it('keeps the free like cap while removing it for paid plans', () => {
    expect(dailyLikeLimitForPlan('free')).toBe(20)
    expect(dailyLikeLimitForPlan('plus')).toBeNull()
    expect(dailyLikeLimitForPlan('premium')).toBeNull()
  })

  it('applies each paid plan weekly Super Like allowance', () => {
    expect(weeklySuperLikeLimitForPlan('free')).toBe(0)
    expect(weeklySuperLikeLimitForPlan('plus')).toBe(5)
    expect(weeklySuperLikeLimitForPlan('premium')).toBe(15)
  })

  it('grants rewind to paid members and profile insights only to Premium', () => {
    expect(subscriptionIncludesFeature('plus', 'rewind')).toBe(true)
    expect(subscriptionIncludesFeature('free', 'rewind')).toBe(false)
    expect(subscriptionIncludesFeature('plus', 'profile_insights')).toBe(false)
    expect(subscriptionIncludesFeature('premium', 'profile_insights')).toBe(true)
  })
})
