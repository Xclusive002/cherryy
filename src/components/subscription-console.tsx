'use client'

import { useEffect, useState } from 'react'
import { z } from 'zod'
import LoadingIndicator from './loading-indicator'
import '../client/monetization.css'

const plansSchema = z.object({
  plans: z.array(
    z.object({
      id: z.string().uuid(),
      code: z.string(),
      name: z.string(),
      description: z.string(),
      monthlyPriceKobo: z.number().int(),
      quarterlyPriceKobo: z.number().int(),
      features: z.array(z.string()),
    }),
  ),
})
const currentSchema = z.object({
  subscription: z
    .object({
      id: z.string().uuid(),
      planCode: z.string(),
      planName: z.string(),
      status: z.string(),
      source: z.string(),
      interval: z.string().nullable(),
      periodEnd: z.string().nullable(),
      cancelAtPeriodEnd: z.boolean(),
    })
    .nullable(),
  invoices: z.array(
    z.object({
      reference: z.string(),
      amountKobo: z.number().int(),
      status: z.string(),
      createdAt: z.string(),
    }),
  ),
})
const entitlementsSchema = z.object({
  entitlements: z.object({
    purchased: z.array(
      z.object({
        featureKey: z.string(),
        remaining: z.number().nullable(),
      }),
    ),
  }),
})

type Plan = z.infer<typeof plansSchema>['plans'][number]
type Current = z.infer<typeof currentSchema>

function formatNaira(kobo: number): string {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(kobo / 100)
}

async function fetchResult<T>(url: string, schema: z.ZodType<T>): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' })
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : 'Subscription information could not be loaded.'
    throw new Error(message)
  }
  return schema.parse(body)
}

export default function SubscriptionConsole() {
  const [plans, setPlans] = useState<Plan[]>([])
  const [current, setCurrent] = useState<Current | null>(null)
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState('')
  const [availableBoosts, setAvailableBoosts] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    Promise.all([
      fetchResult('/api/subscriptions/plans', plansSchema),
      fetchResult('/api/subscriptions/current', currentSchema),
      fetchResult('/api/entitlements', entitlementsSchema),
    ])
      .then(([planResult, currentResult, entitlementResult]) => {
        if (controller.signal.aborted) return
        setPlans(planResult.plans)
        setCurrent(currentResult)
        setAvailableBoosts(
          entitlementResult.entitlements.purchased
            .filter((item) => item.featureKey === 'profile_boost')
            .reduce((total, item) => total + (item.remaining ?? 0), 0),
        )
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(
            reason instanceof Error
              ? reason.message
              : 'Subscription information could not be loaded.',
          )
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [refresh])

  useEffect(() => {
    const reference = new URLSearchParams(window.location.search).get('payment')
    if (!reference) return
    let active = true
    fetch(`/api/payments/verify/${encodeURIComponent(reference)}`, { cache: 'no-store' })
      .then(async (response) => {
        const body: unknown = await response.json().catch(() => null)
        if (!response.ok) {
          const message =
            body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
              ? body.error
              : 'The subscription payment could not be verified.'
          throw new Error(message)
        }
        return z.object({ status: z.string() }).parse(body)
      })
      .then((result) => {
        if (!active) return
        if (result.status === 'success') {
          setNotice('Payment confirmed. Your membership is active.')
          setRefresh((value) => value + 1)
        } else if (result.status === 'pending') {
          setNotice('Payment is still processing. Check back shortly.')
        } else {
          setError('Payment did not complete. Your membership was not changed.')
        }
      })
      .catch((reason: unknown) => {
        if (active)
          setError(reason instanceof Error ? reason.message : 'Payment verification failed.')
      })
    return () => {
      active = false
    }
  }, [])

  async function checkout(plan: Plan, interval: 'monthly' | 'quarterly') {
    setActing(`${plan.id}:${interval}`)
    setError('')
    setNotice('')
    try {
      const response = await fetch('/api/subscriptions/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify({ type: 'subscription', planId: plan.id, interval }),
      })
      const body: unknown = await response.json().catch(() => null)
      if (!response.ok) {
        const message =
          body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
            ? body.error
            : 'Checkout could not start.'
        throw new Error(message)
      }
      const result = z.object({ authorizationUrl: z.string().url() }).parse(body)
      window.location.assign(result.authorizationUrl)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Checkout could not start.')
      setActing('')
    }
  }

  async function cancelSubscription() {
    if (!current?.subscription) return
    setActing('cancel')
    setError('')
    setNotice('')
    try {
      const response = await fetch('/api/subscriptions/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscriptionId: current.subscription.id }),
      })
      const body: unknown = await response.json().catch(() => null)
      if (!response.ok) {
        const message =
          body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
            ? body.error
            : 'Subscription cancellation could not be completed.'
        throw new Error(message)
      }
      setNotice('Your subscription will remain active until the paid period ends.')
      setRefresh((value) => value + 1)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Subscription cancellation failed.')
    } finally {
      setActing('')
    }
  }

  async function activateBoost() {
    setActing('boost')
    setError('')
    setNotice('')
    try {
      const response = await fetch('/api/entitlements/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feature: 'profile_boost' }),
      })
      const body: unknown = await response.json().catch(() => null)
      if (!response.ok) {
        const message =
          body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
            ? body.error
            : 'Your profile boost could not be activated.'
        throw new Error(message)
      }
      setNotice('Your profile is boosted for 30 minutes.')
      setRefresh((value) => value + 1)
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Your profile boost could not be activated.',
      )
    } finally {
      setActing('')
    }
  }

  return (
    <main className="monetization-page">
      <header className="monetization-heading">
        <div>
          <p className="home-eyebrow">Membership</p>
          <h1>More of what you want.</h1>
          <p className="subscription-description">
            The essentials stay free. Choose extra control and visibility only if it suits you.
          </p>
        </div>
      </header>

      {notice && (
        <p className="monetization-notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="monetization-error" role="alert">
          {error}
        </p>
      )}
      {loading ? (
        <LoadingIndicator label="Loading membership options…" variant="list" />
      ) : (
        <>
          {current?.subscription && (
            <>
              <section
                className="subscription-current"
                aria-labelledby="current-subscription-heading"
              >
                <div>
                  <p className="home-eyebrow">Current membership</p>
                  <h2 id="current-subscription-heading">{current.subscription.planName}</h2>
                  <p>
                    Status: {current.subscription.status.replaceAll('_', ' ')}.
                    {current.subscription.periodEnd
                      ? ` Paid through ${new Date(current.subscription.periodEnd).toLocaleDateString()}.`
                      : ''}
                    {current.subscription.source === 'admin'
                      ? ' This membership is complimentary.'
                      : ''}
                  </p>
                </div>
                {!current.subscription.cancelAtPeriodEnd && (
                  <button
                    type="button"
                    className="home-action home-action-secondary"
                    disabled={Boolean(acting)}
                    onClick={() => void cancelSubscription()}
                  >
                    {acting === 'cancel' ? 'Cancelling…' : 'Cancel renewal'}
                  </button>
                )}
              </section>
              {availableBoosts > 0 && (
                <section className="subscription-current" aria-labelledby="profile-boost-heading">
                  <div>
                    <p className="home-eyebrow">Included benefit</p>
                    <h2 id="profile-boost-heading">
                      {availableBoosts} profile {availableBoosts === 1 ? 'boost' : 'boosts'}{' '}
                      available
                    </h2>
                    <p>Use a boost to increase your discovery placement for 30 minutes.</p>
                  </div>
                  <button
                    type="button"
                    className="home-action"
                    disabled={Boolean(acting)}
                    onClick={() => void activateBoost()}
                  >
                    {acting === 'boost' ? 'Activating…' : 'Use a profile boost'}
                  </button>
                </section>
              )}
            </>
          )}

          <section className="subscription-grid" aria-label="Membership plans">
            {plans.map((plan) => (
              <article
                className={`subscription-plan ${plan.code === 'premium' ? 'is-featured' : ''}`}
                key={plan.id}
              >
                <p className="home-eyebrow">
                  {plan.code === 'free' ? 'Always available' : 'Optional membership'}
                </p>
                <h2>{plan.name}</h2>
                <p>{plan.description}</p>
                <ul>
                  {plan.features.map((feature) => (
                    <li key={feature}>{feature}</li>
                  ))}
                </ul>
                {plan.code === 'free' ? (
                  <p className="subscription-free-note">
                    ₦0. Discover, match, message and stay safe.
                  </p>
                ) : (
                  <div className="subscription-prices">
                    <button
                      type="button"
                      className="home-action"
                      disabled={Boolean(acting)}
                      onClick={() => void checkout(plan, 'monthly')}
                    >
                      {acting === `${plan.id}:monthly`
                        ? 'Opening checkout…'
                        : `Monthly: ${formatNaira(plan.monthlyPriceKobo)}`}
                    </button>
                    <button
                      type="button"
                      className="home-action home-action-secondary"
                      disabled={Boolean(acting)}
                      onClick={() => void checkout(plan, 'quarterly')}
                    >
                      {acting === `${plan.id}:quarterly`
                        ? 'Opening checkout…'
                        : `Quarterly: ${formatNaira(plan.quarterlyPriceKobo)}`}
                    </button>
                  </div>
                )}
              </article>
            ))}
          </section>

          <section className="monetization-section" aria-labelledby="invoices-heading">
            <div className="monetization-section-heading">
              <div>
                <p className="home-eyebrow">Receipts</p>
                <h2 id="invoices-heading">Subscription history</h2>
              </div>
            </div>
            {current?.invoices.length ? (
              <div className="monetization-table-wrap">
                <table className="monetization-table">
                  <thead>
                    <tr>
                      <th scope="col">Reference</th>
                      <th scope="col">Amount</th>
                      <th scope="col">Status</th>
                      <th scope="col">Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {current.invoices.map((invoice) => (
                      <tr key={invoice.reference}>
                        <td>{invoice.reference}</td>
                        <td>{formatNaira(invoice.amountKobo)}</td>
                        <td>{invoice.status}</td>
                        <td>
                          <time dateTime={invoice.createdAt}>
                            {new Date(invoice.createdAt).toLocaleDateString()}
                          </time>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="monetization-empty">Membership payments will appear here.</p>
            )}
          </section>
        </>
      )}
    </main>
  )
}
