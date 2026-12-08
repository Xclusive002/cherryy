'use client'

import { useEffect, useState } from 'react'
import { z } from 'zod'
import LoadingIndicator from './loading-indicator'
import type { MonetizationAdminRole } from '../server/admin-access'
import '../client/monetization.css'

type AdminTab =
  | 'overview'
  | 'transactions'
  | 'subscriptions'
  | 'wallets'
  | 'packages'
  | 'products'
  | 'plans'
  | 'refunds'
  | 'audit'
type Row = Record<string, unknown>
type Payload = Record<string, unknown>

const payloadSchema = z.object({}).passthrough()
const tabs: ReadonlyArray<readonly [AdminTab, string]> = [
  ['overview', 'Revenue'],
  ['transactions', 'Payments'],
  ['subscriptions', 'Subscriptions'],
  ['wallets', 'Wallets'],
  ['packages', 'Coin packages'],
  ['products', 'Store products'],
  ['plans', 'Plans'],
  ['refunds', 'Refunds'],
  ['audit', 'Audit log'],
]

function isRow(value: unknown): value is Row {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function rowsFrom(data: Payload | null, key: string): Row[] {
  const rows = data?.[key]
  return Array.isArray(rows) ? rows.filter(isRow) : []
}

function display(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

async function requestJson(url: string): Promise<Payload> {
  const response = await fetch(url, { cache: 'no-store' })
  const raw: unknown = await response.json().catch(() => null)
  const body = payloadSchema.safeParse(raw)
  if (!response.ok) {
    const message =
      body.success && typeof body.data.error === 'string'
        ? body.data.error
        : 'Monetization information could not be loaded.'
    throw new Error(message)
  }
  if (!body.success) throw new Error('The server returned an invalid response.')
  return body.data
}

function formatKobo(value: unknown): string {
  const amount = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(amount)) return display(value)
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(amount / 100)
}

export default function MonetizationAdminConsole({ role }: { role: MonetizationAdminRole }) {
  const [tab, setTab] = useState<AdminTab>(role === 'support_admin' ? 'transactions' : 'overview')
  const [data, setData] = useState<Payload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [range, setRange] = useState('30d')
  const [refresh, setRefresh] = useState(0)
  const [acting, setActing] = useState(false)
  const [walletSearch, setWalletSearch] = useState('')
  const [walletUserId, setWalletUserId] = useState('')
  const [grantUserId, setGrantUserId] = useState('')
  const [grantPlanId, setGrantPlanId] = useState('')
  const [grantMonths, setGrantMonths] = useState('1')
  const [adjustment, setAdjustment] = useState('')
  const [reason, setReason] = useState('')
  const [paymentReference, setPaymentReference] = useState('')
  const [refundAmount, setRefundAmount] = useState('')
  const [refundAction, setRefundAction] = useState<'approve' | 'reject'>('approve')
  const [editingProduct, setEditingProduct] = useState<Row | null>(null)
  const [editingPackage, setEditingPackage] = useState<Row | null>(null)
  const [packageForm, setPackageForm] = useState({
    code: '',
    name: '',
    coins: '500',
    priceKobo: '50000',
    popular: false,
    enabled: true,
  })
  const [productForm, setProductForm] = useState({
    code: '',
    name: '',
    description: '',
    priceCoins: '500',
    entitlementKey: '',
    quantity: '1',
    durationSeconds: '',
    enabled: true,
  })
  const [editingPlan, setEditingPlan] = useState<Row | null>(null)
  const [creatingPlan, setCreatingPlan] = useState(false)
  const [planForm, setPlanForm] = useState({
    code: '',
    name: '',
    description: '',
    monthlyPriceKobo: '350000',
    quarterlyPriceKobo: '900000',
    features: '',
    monthlyPlanCode: '',
    quarterlyPlanCode: '',
    enabled: true,
  })
  const canWrite = role !== 'support_admin'
  const visibleTabs =
    role === 'support_admin' ? tabs.filter(([value]) => value === 'transactions') : tabs

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    const path = {
      overview: `/api/admin/monetization/overview?range=${range}`,
      transactions: `/api/admin/monetization/transactions${statusFilter ? `?status=${statusFilter}` : ''}`,
      subscriptions: `/api/admin/monetization/subscriptions?q=${encodeURIComponent(search)}${statusFilter ? `&status=${encodeURIComponent(statusFilter)}` : ''}`,
      wallets: `/api/admin/monetization/wallets?q=${encodeURIComponent(walletSearch)}`,
      packages: '/api/admin/monetization/packages',
      products: '/api/admin/monetization/products',
      plans: '/api/admin/monetization/plans',
      refunds: '/api/admin/monetization/refunds',
      audit: '/api/admin/monetization/audit-logs',
    }[tab]
    requestJson(path)
      .then((result) => {
        if (!controller.signal.aborted) setData(result)
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setData(null)
          setError(
            cause instanceof Error
              ? cause.message
              : 'Monetization information could not be loaded.',
          )
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [tab, search, statusFilter, range, walletSearch, refresh])

  async function sendAction(url: string, method: 'POST' | 'PATCH', body: Row) {
    setActing(true)
    setError('')
    setNotice('')
    try {
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const raw: unknown = await response.json().catch(() => null)
      const result = payloadSchema.safeParse(raw)
      if (!response.ok) {
        throw new Error(
          result.success && typeof result.data.error === 'string'
            ? result.data.error
            : 'The admin action could not be completed.',
        )
      }
      setNotice('Changes saved and recorded in the audit log.')
      setRefresh((value) => value + 1)
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The admin action could not be completed.')
      return false
    } finally {
      setActing(false)
    }
  }

  async function saveProduct(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = {
      ...productForm,
      priceCoins: Number(productForm.priceCoins),
      quantity: Number(productForm.quantity),
      durationSeconds: productForm.durationSeconds ? Number(productForm.durationSeconds) : null,
      reason,
    }
    const saved = await sendAction(
      editingProduct
        ? `/api/admin/monetization/products/${encodeURIComponent(String(editingProduct.id))}`
        : '/api/admin/monetization/products',
      editingProduct ? 'PATCH' : 'POST',
      body,
    )
    if (saved) {
      setEditingProduct(null)
      setProductForm({
        code: '',
        name: '',
        description: '',
        priceCoins: '500',
        entitlementKey: '',
        quantity: '1',
        durationSeconds: '',
        enabled: true,
      })
      setReason('')
    }
  }

  function selectProduct(item: Row) {
    setEditingProduct(item)
    setProductForm({
      code: String(item.code ?? ''),
      name: String(item.name ?? ''),
      description: String(item.description ?? ''),
      priceCoins: String(item.priceCoins ?? ''),
      entitlementKey: String(item.entitlementKey ?? ''),
      quantity: String(item.quantity ?? '1'),
      durationSeconds: item.durationSeconds === null ? '' : String(item.durationSeconds ?? ''),
      enabled: item.enabled === true,
    })
    setReason('')
  }

  async function savePackage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = {
      ...packageForm,
      coins: Number(packageForm.coins),
      priceKobo: Number(packageForm.priceKobo),
      reason,
    }
    const saved = await sendAction(
      editingPackage
        ? `/api/admin/monetization/packages/${encodeURIComponent(String(editingPackage.id))}`
        : '/api/admin/monetization/packages',
      editingPackage ? 'PATCH' : 'POST',
      body,
    )
    if (saved) {
      setEditingPackage(null)
      setPackageForm({
        code: '',
        name: '',
        coins: '500',
        priceKobo: '50000',
        popular: false,
        enabled: true,
      })
      setReason('')
    }
  }

  function selectPackage(item: Row) {
    setEditingPackage(item)
    setPackageForm({
      code: String(item.code ?? ''),
      name: String(item.name ?? ''),
      coins: String(item.coins ?? ''),
      priceKobo: String(item.priceKobo ?? ''),
      popular: item.popular === true,
      enabled: item.enabled === true,
    })
    setReason('')
  }

  async function savePlan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = {
      ...planForm,
      monthlyPriceKobo: Number(planForm.monthlyPriceKobo),
      quarterlyPriceKobo: Number(planForm.quarterlyPriceKobo),
      features: planForm.features
        .split('\n')
        .map((feature) => feature.trim())
        .filter(Boolean),
      monthlyPlanCode: planForm.monthlyPlanCode || null,
      quarterlyPlanCode: planForm.quarterlyPlanCode || null,
      reason,
    }
    const saved = await sendAction(
      editingPlan
        ? `/api/admin/monetization/plans/${encodeURIComponent(String(editingPlan.id))}`
        : '/api/admin/monetization/plans',
      editingPlan ? 'PATCH' : 'POST',
      body,
    )
    if (saved) {
      setEditingPlan(null)
      setCreatingPlan(false)
      setPlanForm({
        code: '',
        name: '',
        description: '',
        monthlyPriceKobo: '350000',
        quarterlyPriceKobo: '900000',
        features: '',
        monthlyPlanCode: '',
        quarterlyPlanCode: '',
        enabled: true,
      })
      setReason('')
    }
  }

  function selectPlan(item: Row) {
    setEditingPlan(item)
    setCreatingPlan(false)
    setPlanForm({
      code: String(item.code ?? ''),
      name: String(item.name ?? ''),
      description: String(item.description ?? ''),
      monthlyPriceKobo: String(item.monthlyPriceKobo ?? 0),
      quarterlyPriceKobo: String(item.quarterlyPriceKobo ?? 0),
      features: Array.isArray(item.features) ? item.features.join('\n') : '',
      monthlyPlanCode: String(item.monthlyPlanCode ?? ''),
      quarterlyPlanCode: String(item.quarterlyPlanCode ?? ''),
      enabled: item.enabled === true,
    })
    setReason('')
  }

  async function adjustWallet(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const saved = await sendAction('/api/admin/monetization/wallets/adjust', 'POST', {
      userId: walletUserId,
      delta: Number(adjustment),
      reason,
    })
    if (saved) {
      setAdjustment('')
      setReason('')
    }
  }

  async function grantSubscription(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const saved = await sendAction('/api/admin/monetization/subscriptions', 'POST', {
      userId: grantUserId,
      planId: grantPlanId,
      months: Number(grantMonths),
      reason,
    })
    if (saved) {
      setGrantUserId('')
      setGrantPlanId('')
      setGrantMonths('1')
      setReason('')
    }
  }

  async function handleRefund(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const saved = await sendAction('/api/admin/monetization/refunds', 'POST', {
      paymentReference,
      amountKobo: Number(refundAmount),
      reason,
      action: refundAction,
    })
    if (saved) {
      setPaymentReference('')
      setRefundAmount('')
      setReason('')
    }
  }

  const overview = isRow(data?.overview) ? data.overview : null
  const currentRows =
    tab === 'transactions'
      ? rowsFrom(data, 'transactions')
      : tab === 'subscriptions'
        ? rowsFrom(data, 'subscriptions')
        : tab === 'wallets'
          ? rowsFrom(data, 'wallets')
          : tab === 'packages'
            ? rowsFrom(data, 'packages')
            : tab === 'products'
              ? rowsFrom(data, 'products')
              : tab === 'plans'
                ? rowsFrom(data, 'plans')
                : tab === 'refunds'
                  ? rowsFrom(data, 'refunds')
                  : tab === 'audit'
                    ? rowsFrom(data, 'actions')
                    : []

  return (
    <main className="monetization-admin">
      <header className="monetization-admin-heading">
        <div>
          <p className="home-eyebrow">Admin / Monetization</p>
          <h1>Money, clearly.</h1>
        </div>
        <a href="/admin">Back to safety desk</a>
      </header>
      <nav className="admin-tabs monetization-admin-tabs" aria-label="Monetization sections">
        {visibleTabs.map(([value, label]) => (
          <button
            type="button"
            key={value}
            aria-current={tab === value ? 'page' : undefined}
            onClick={() => {
              setTab(value)
              setError('')
              setNotice('')
              setStatusFilter('')
            }}
          >
            {label}
          </button>
        ))}
      </nav>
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

      {tab === 'overview' && (
        <section className="monetization-admin-content">
          <label className="monetization-admin-filter">
            Reporting period
            <select value={range} onChange={(event) => setRange(event.target.value)}>
              <option value="7d">7 days</option>
              <option value="30d">30 days</option>
              <option value="90d">90 days</option>
              <option value="365d">12 months</option>
            </select>
          </label>
          {loading ? (
            <LoadingIndicator label="Loading revenue…" variant="list" />
          ) : overview ? (
            <>
              <div className="monetization-admin-stats">
                {[
                  ['Gross collections', formatKobo(overview.grossKobo)],
                  ['Net estimate', formatKobo(overview.netEstimateKobo)],
                  ['Gateway fees', formatKobo(overview.gatewayFeesKobo)],
                  ['Processed refunds', formatKobo(overview.refundsKobo)],
                  ['Successful payments', display(overview.successfulPayments)],
                  ['Failed payments', display(overview.failedPayments)],
                  ['Pending payments', display(overview.pendingPayments)],
                  ['Active subscriptions', display(overview.activeSubscriptions)],
                  ['Free users', display(overview.freeUsers)],
                  ['Plus members', display(overview.plusSubscribers)],
                  ['Premium members', display(overview.premiumSubscribers)],
                  ['Wallet top-ups', display(overview.coinTopups)],
                ].map(([label, value]) => (
                  <article key={label}>
                    <span>{label}</span>
                    <strong>{value}</strong>
                  </article>
                ))}
              </div>
              <p className="monetization-empty">{display(data?.revenueNote)}</p>
              <DataTable
                title="Revenue by day"
                data={data}
                keyName="revenueByDay"
                moneyKeys={['grossKobo']}
              />
              <DataTable title="Revenue by store product" data={data} keyName="revenueByProduct" />
            </>
          ) : null}
        </section>
      )}

      {['transactions', 'subscriptions'].includes(tab) && (
        <div className="monetization-admin-tools">
          <label>
            Search{' '}
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Reference, name or email"
            />
          </label>
          <label>
            Status
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="">All statuses</option>
              {(tab === 'transactions'
                ? ['pending', 'processing', 'success', 'failed', 'refunded']
                : [
                    'pending',
                    'active',
                    'past_due',
                    'cancel_at_period_end',
                    'expired',
                    'cancelled',
                    'suspended',
                  ]
              ).map((value) => (
                <option key={value} value={value}>
                  {value.replaceAll('_', ' ')}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {tab === 'wallets' && (
        <div className="monetization-admin-tools">
          <label>
            Find a wallet{' '}
            <input
              value={walletSearch}
              onChange={(event) => setWalletSearch(event.target.value)}
              placeholder="Name, email or user ID"
            />
          </label>
        </div>
      )}
      {tab === 'subscriptions' && (
        <div className="monetization-admin-tools">
          <label>
            Change plan to
            <select value={grantPlanId} onChange={(event) => setGrantPlanId(event.target.value)}>
              <option value="">Choose a plan</option>
              {rowsFrom(data, 'plans').map((plan) => (
                <option key={String(plan.id)} value={String(plan.id)}>
                  {String(plan.name)}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {[
        'transactions',
        'subscriptions',
        'wallets',
        'packages',
        'products',
        'plans',
        'refunds',
        'audit',
      ].includes(tab) && (
        <section className="monetization-admin-content">
          {loading ? (
            <LoadingIndicator label={`Loading ${tab}…`} variant="list" />
          ) : (
            <DataTable
              title={
                tab === 'transactions'
                  ? 'Payment activity'
                  : tab === 'subscriptions'
                    ? 'Member subscriptions'
                    : tab === 'wallets'
                      ? 'Wallets'
                      : tab === 'packages'
                        ? 'Coin packages'
                        : tab === 'products'
                          ? 'Store products'
                          : tab === 'plans'
                            ? 'Subscription plans'
                            : tab === 'refunds'
                              ? 'Refund requests'
                              : 'Financial admin actions'
              }
              data={data}
              keyName={
                tab === 'transactions'
                  ? 'transactions'
                  : tab === 'subscriptions'
                    ? 'subscriptions'
                    : tab === 'wallets'
                      ? 'wallets'
                      : tab === 'packages'
                        ? 'packages'
                        : tab === 'products'
                          ? 'products'
                          : tab === 'plans'
                            ? 'plans'
                            : tab === 'refunds'
                              ? 'refunds'
                              : 'actions'
              }
              moneyKeys={
                tab === 'transactions'
                  ? ['amountKobo', 'feeKobo']
                  : tab === 'refunds'
                    ? ['paymentAmountKobo', 'refundAmountKobo']
                    : []
              }
              onSelect={
                tab === 'packages'
                  ? selectPackage
                  : tab === 'products'
                    ? selectProduct
                    : tab === 'plans'
                      ? selectPlan
                      : undefined
              }
              onSubscriptionAction={
                tab === 'subscriptions' && canWrite
                  ? (row, action) => {
                      if (action === 'change_plan' && !grantPlanId) {
                        setError('Choose a plan before changing a subscription.')
                        return
                      }
                      const payload =
                        action === 'change_plan'
                          ? { action, planId: grantPlanId, reason: 'Admin plan change.' }
                          : {
                              action,
                              months: 1,
                              reason: `Admin ${action.replaceAll('_', ' ')} action.`,
                            }
                      void sendAction(
                        `/api/admin/monetization/subscriptions/${encodeURIComponent(String(row.id))}`,
                        'POST',
                        payload,
                      )
                    }
                  : undefined
              }
              selectedPlanId={grantPlanId}
            />
          )}
          {tab === 'transactions' && data && (
            <DataTable title="Webhook processing history" data={data} keyName="webhookEvents" />
          )}
          {tab === 'wallets' && (
            <form
              className="monetization-admin-form"
              onSubmit={(event) => void adjustWallet(event)}
            >
              <h2>Adjust a wallet</h2>
              <label>
                Target user ID{' '}
                <input
                  required
                  value={walletUserId}
                  onChange={(event) => setWalletUserId(event.target.value)}
                />
              </label>
              <label>
                Coin change{' '}
                <input
                  required
                  type="number"
                  step="1"
                  value={adjustment}
                  onChange={(event) => setAdjustment(event.target.value)}
                  placeholder="Use a negative number to debit"
                />
              </label>
              <label>
                Reason{' '}
                <input
                  required
                  minLength={5}
                  maxLength={500}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              <button className="home-action" disabled={!canWrite || acting}>
                Record adjustment
              </button>
            </form>
          )}
          {tab === 'subscriptions' && canWrite && (
            <form
              className="monetization-admin-form"
              onSubmit={(event) => void grantSubscription(event)}
            >
              <h2>Grant a complimentary membership</h2>
              <label>
                User ID{' '}
                <input
                  required
                  value={grantUserId}
                  onChange={(event) => setGrantUserId(event.target.value)}
                />
              </label>
              <label>
                Plan
                <select
                  required
                  value={grantPlanId}
                  onChange={(event) => setGrantPlanId(event.target.value)}
                >
                  <option value="">Choose a plan</option>
                  {rowsFrom(data, 'plans').map((plan) => (
                    <option key={String(plan.id)} value={String(plan.id)}>
                      {String(plan.name)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Months{' '}
                <input
                  required
                  type="number"
                  min="1"
                  max="12"
                  value={grantMonths}
                  onChange={(event) => setGrantMonths(event.target.value)}
                />
              </label>
              <label>
                Reason{' '}
                <input
                  required
                  minLength={5}
                  maxLength={500}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              <button className="home-action" disabled={acting}>
                Grant membership
              </button>
            </form>
          )}
          {tab === 'packages' && canWrite && (
            <form className="monetization-admin-form" onSubmit={(event) => void savePackage(event)}>
              <h2>
                {editingPackage ? `Edit ${String(editingPackage.name)}` : 'Add a coin package'}
              </h2>
              {!editingPackage && (
                <label>
                  Package code{' '}
                  <input
                    required
                    pattern="[a-z0-9-]{2,40}"
                    value={packageForm.code}
                    onChange={(event) =>
                      setPackageForm({ ...packageForm, code: event.target.value })
                    }
                  />
                </label>
              )}
              <label>
                Name{' '}
                <input
                  required
                  maxLength={80}
                  value={packageForm.name}
                  onChange={(event) => setPackageForm({ ...packageForm, name: event.target.value })}
                />
              </label>
              <label>
                Coins{' '}
                <input
                  required
                  type="number"
                  min="1"
                  value={packageForm.coins}
                  onChange={(event) =>
                    setPackageForm({ ...packageForm, coins: event.target.value })
                  }
                />
              </label>
              <label>
                Price in kobo{' '}
                <input
                  required
                  type="number"
                  min="1"
                  value={packageForm.priceKobo}
                  onChange={(event) =>
                    setPackageForm({ ...packageForm, priceKobo: event.target.value })
                  }
                />
              </label>
              <label className="monetization-admin-check">
                <input
                  type="checkbox"
                  checked={packageForm.popular}
                  onChange={(event) =>
                    setPackageForm({ ...packageForm, popular: event.target.checked })
                  }
                />{' '}
                Mark as popular
              </label>
              <label className="monetization-admin-check">
                <input
                  type="checkbox"
                  checked={packageForm.enabled}
                  onChange={(event) =>
                    setPackageForm({ ...packageForm, enabled: event.target.checked })
                  }
                />{' '}
                Available for purchase
              </label>
              <label>
                Reason{' '}
                <input
                  required
                  minLength={5}
                  maxLength={500}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              <button className="home-action" disabled={acting}>
                {editingPackage ? 'Save package' : 'Create package'}
              </button>
            </form>
          )}
          {tab === 'products' && canWrite && (
            <form className="monetization-admin-form" onSubmit={(event) => void saveProduct(event)}>
              <h2>
                {editingProduct ? `Edit ${String(editingProduct.name)}` : 'Add a store product'}
              </h2>
              {!editingProduct && (
                <label>
                  Product code{' '}
                  <input
                    required
                    pattern="[a-z0-9-]{2,40}"
                    value={productForm.code}
                    onChange={(event) =>
                      setProductForm({ ...productForm, code: event.target.value })
                    }
                  />
                </label>
              )}
              <label>
                Name{' '}
                <input
                  required
                  maxLength={80}
                  value={productForm.name}
                  onChange={(event) => setProductForm({ ...productForm, name: event.target.value })}
                />
              </label>
              <label>
                Description{' '}
                <textarea
                  maxLength={500}
                  value={productForm.description}
                  onChange={(event) =>
                    setProductForm({ ...productForm, description: event.target.value })
                  }
                />
              </label>
              <label>
                Price in CC{' '}
                <input
                  required
                  type="number"
                  min="1"
                  value={productForm.priceCoins}
                  onChange={(event) =>
                    setProductForm({ ...productForm, priceCoins: event.target.value })
                  }
                />
              </label>
              <label>
                Entitlement key{' '}
                <input
                  required
                  value={productForm.entitlementKey}
                  onChange={(event) =>
                    setProductForm({ ...productForm, entitlementKey: event.target.value })
                  }
                />
              </label>
              <label>
                Quantity granted{' '}
                <input
                  required
                  type="number"
                  min="1"
                  value={productForm.quantity}
                  onChange={(event) =>
                    setProductForm({ ...productForm, quantity: event.target.value })
                  }
                />
              </label>
              <label>
                Duration in seconds{' '}
                <input
                  type="number"
                  min="1"
                  value={productForm.durationSeconds}
                  onChange={(event) =>
                    setProductForm({ ...productForm, durationSeconds: event.target.value })
                  }
                />
              </label>
              <label className="monetization-admin-check">
                <input
                  type="checkbox"
                  checked={productForm.enabled}
                  onChange={(event) =>
                    setProductForm({ ...productForm, enabled: event.target.checked })
                  }
                />{' '}
                Available in store
              </label>
              <label>
                Reason{' '}
                <input
                  required
                  minLength={5}
                  maxLength={500}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              <button className="home-action" disabled={acting}>
                {editingProduct ? 'Save product' : 'Create product'}
              </button>
            </form>
          )}
          {tab === 'plans' && canWrite && !editingPlan && !creatingPlan && (
            <button
              className="home-action"
              type="button"
              onClick={() => {
                setCreatingPlan(true)
                setPlanForm({
                  code: '',
                  name: '',
                  description: '',
                  monthlyPriceKobo: '350000',
                  quarterlyPriceKobo: '900000',
                  features: '',
                  monthlyPlanCode: '',
                  quarterlyPlanCode: '',
                  enabled: true,
                })
                setReason('')
              }}
            >
              Add a subscription plan
            </button>
          )}
          {tab === 'plans' && canWrite && (editingPlan || creatingPlan) && (
            <form className="monetization-admin-form" onSubmit={(event) => void savePlan(event)}>
              <h2>
                {editingPlan ? `Edit ${String(editingPlan.name)}` : 'Create a subscription plan'}
              </h2>
              {!editingPlan && (
                <label>
                  Plan code{' '}
                  <input
                    required
                    pattern="[a-z0-9-]{2,40}"
                    value={planForm.code}
                    onChange={(event) => setPlanForm({ ...planForm, code: event.target.value })}
                  />
                </label>
              )}
              <label>
                Name{' '}
                <input
                  required
                  maxLength={80}
                  value={planForm.name}
                  onChange={(event) => setPlanForm({ ...planForm, name: event.target.value })}
                />
              </label>
              <label>
                Description{' '}
                <textarea
                  maxLength={500}
                  value={planForm.description}
                  onChange={(event) =>
                    setPlanForm({ ...planForm, description: event.target.value })
                  }
                />
              </label>
              <label>
                Monthly price in kobo{' '}
                <input
                  required
                  type="number"
                  min="0"
                  value={planForm.monthlyPriceKobo}
                  onChange={(event) =>
                    setPlanForm({ ...planForm, monthlyPriceKobo: event.target.value })
                  }
                />
              </label>
              <label>
                Quarterly price in kobo{' '}
                <input
                  required
                  type="number"
                  min="0"
                  value={planForm.quarterlyPriceKobo}
                  onChange={(event) =>
                    setPlanForm({ ...planForm, quarterlyPriceKobo: event.target.value })
                  }
                />
              </label>
              <label>
                Features, one per line{' '}
                <textarea
                  value={planForm.features}
                  onChange={(event) => setPlanForm({ ...planForm, features: event.target.value })}
                />
              </label>
              <label>
                Monthly Paystack plan code{' '}
                <input
                  value={planForm.monthlyPlanCode}
                  onChange={(event) =>
                    setPlanForm({ ...planForm, monthlyPlanCode: event.target.value })
                  }
                />
              </label>
              <label>
                Quarterly Paystack plan code{' '}
                <input
                  value={planForm.quarterlyPlanCode}
                  onChange={(event) =>
                    setPlanForm({ ...planForm, quarterlyPlanCode: event.target.value })
                  }
                />
              </label>
              <label className="monetization-admin-check">
                <input
                  type="checkbox"
                  checked={planForm.enabled}
                  onChange={(event) => setPlanForm({ ...planForm, enabled: event.target.checked })}
                />{' '}
                Available for new subscriptions
              </label>
              <label>
                Reason{' '}
                <input
                  required
                  minLength={5}
                  maxLength={500}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              <button className="home-action" disabled={acting}>
                Save plan
              </button>
            </form>
          )}
          {tab === 'refunds' && canWrite && (
            <form
              className="monetization-admin-form"
              onSubmit={(event) => void handleRefund(event)}
            >
              <h2>Review a refund</h2>
              <label>
                Payment reference{' '}
                <input
                  required
                  value={paymentReference}
                  onChange={(event) => setPaymentReference(event.target.value)}
                />
              </label>
              <label>
                Amount in kobo{' '}
                <input
                  required
                  type="number"
                  min="1"
                  value={refundAmount}
                  onChange={(event) => setRefundAmount(event.target.value)}
                />
              </label>
              <label>
                Decision
                <select
                  value={refundAction}
                  onChange={(event) => setRefundAction(event.target.value as 'approve' | 'reject')}
                >
                  <option value="approve">Approve and request through Paystack</option>
                  <option value="reject">Reject</option>
                </select>
              </label>
              <label>
                Reason{' '}
                <input
                  required
                  minLength={5}
                  maxLength={500}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              <button className="home-action" disabled={acting}>
                Record decision
              </button>
            </form>
          )}
          {!currentRows.length && !loading && (
            <p className="monetization-empty">
              No entries to show. Use search or select another section.
            </p>
          )}
        </section>
      )}
    </main>
  )
}

function DataTable({
  title,
  data,
  keyName,
  moneyKeys = [],
  onSelect,
  onSubscriptionAction,
  selectedPlanId,
}: {
  title: string
  data: Payload | null
  keyName: string
  moneyKeys?: string[]
  onSelect?: (row: Row) => void
  onSubscriptionAction?: (
    row: Row,
    action: 'extend' | 'suspend' | 'restore' | 'revoke' | 'change_plan',
  ) => void
  selectedPlanId?: string
}) {
  const rows = rowsFrom(data, keyName)
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  return (
    <div className="monetization-admin-table">
      <h2>{title}</h2>
      {!rows.length ? (
        <p className="monetization-empty">No entries yet.</p>
      ) : (
        <div className="monetization-table-wrap">
          <table className="monetization-table">
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column} scope="col">
                    {column
                      .replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)
                      .replaceAll('_', ' ')}
                  </th>
                ))}
                {(onSelect || onSubscriptionAction) && <th scope="col">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={String(row.id ?? row.reference ?? index)}>
                  {columns.map((column) => (
                    <td key={column}>
                      {moneyKeys.includes(column) ? formatKobo(row[column]) : display(row[column])}
                    </td>
                  ))}
                  {(onSelect || onSubscriptionAction) && (
                    <td className="monetization-row-actions">
                      {onSelect && (
                        <button type="button" onClick={() => onSelect(row)}>
                          Edit
                        </button>
                      )}
                      {onSubscriptionAction && (
                        <>
                          {selectedPlanId && (
                            <button
                              type="button"
                              onClick={() => onSubscriptionAction(row, 'change_plan')}
                            >
                              Change plan
                            </button>
                          )}
                          <button type="button" onClick={() => onSubscriptionAction(row, 'extend')}>
                            Extend
                          </button>
                          <button
                            type="button"
                            onClick={() => onSubscriptionAction(row, 'suspend')}
                          >
                            Suspend
                          </button>
                          <button
                            type="button"
                            onClick={() => onSubscriptionAction(row, 'restore')}
                          >
                            Restore
                          </button>
                          {row.source === 'admin' && (
                            <button
                              type="button"
                              onClick={() => onSubscriptionAction(row, 'revoke')}
                            >
                              Revoke
                            </button>
                          )}
                        </>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
