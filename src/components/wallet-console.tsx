'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import LoadingIndicator from './loading-indicator'
import '../client/monetization.css'

const walletSchema = z.object({
  wallet: z.object({ balance: z.number().int().nonnegative() }),
  transactions: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      amount: z.number().int(),
      balanceAfter: z.number().int(),
      description: z.string(),
      status: z.string().nullable(),
      reference: z.string(),
      createdAt: z.string(),
    }),
  ),
})
const packagesSchema = z.object({
  packages: z.array(
    z.object({
      id: z.string().uuid(),
      name: z.string(),
      coins: z.number().int(),
      priceKobo: z.number().int(),
      popular: z.boolean(),
    }),
  ),
})
const productsSchema = z.object({
  products: z.array(
    z.object({
      id: z.string().uuid(),
      name: z.string(),
      description: z.string(),
      priceCoins: z.number().int(),
      quantity: z.number().int(),
    }),
  ),
})
const purchasesSchema = z.object({
  purchases: z.array(
    z.object({
      id: z.string(),
      productName: z.string(),
      priceCoins: z.number().int(),
      quantity: z.number().int(),
      status: z.string(),
      createdAt: z.string(),
    }),
  ),
})

type WalletData = z.infer<typeof walletSchema>
type CoinPackage = z.infer<typeof packagesSchema>['packages'][number]
type StoreProduct = z.infer<typeof productsSchema>['products'][number]
type StorePurchase = z.infer<typeof purchasesSchema>['purchases'][number]

async function fetchJson<T>(url: string, schema: z.ZodType<T>): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' })
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : 'Wallet information could not be loaded.'
    throw new Error(message)
  }
  return schema.parse(body)
}

function formatNaira(kobo: number): string {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(kobo / 100)
}

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString()
}

export default function WalletConsole({ mode = 'wallet' }: { mode?: 'wallet' | 'store' }) {
  const [wallet, setWallet] = useState<WalletData | null>(null)
  const [packages, setPackages] = useState<CoinPackage[]>([])
  const [products, setProducts] = useState<StoreProduct[]>([])
  const [purchases, setPurchases] = useState<StorePurchase[]>([])
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    Promise.all([
      fetchJson('/api/wallet', walletSchema),
      fetchJson('/api/wallet/packages', packagesSchema),
      fetchJson('/api/store/products', productsSchema),
      fetchJson('/api/store/purchases', purchasesSchema),
    ])
      .then(([walletResult, packageResult, productResult, purchaseResult]) => {
        if (controller.signal.aborted) return
        setWallet(walletResult)
        setPackages(packageResult.packages)
        setProducts(productResult.products)
        setPurchases(purchaseResult.purchases)
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(
            reason instanceof Error ? reason.message : 'Wallet information could not be loaded.',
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
              : 'The payment could not be verified.'
          throw new Error(message)
        }
        return z.object({ status: z.string() }).parse(body)
      })
      .then((result) => {
        if (!active) return
        if (result.status === 'success') {
          setNotice('Payment confirmed. Your wallet has been updated.')
          setRefresh((value) => value + 1)
        } else if (result.status === 'pending') {
          setNotice('Payment is still processing. Check back shortly.')
        } else {
          setError('Payment did not complete. No coins were added.')
        }
      })
      .catch((reason: unknown) => {
        if (active)
          setError(reason instanceof Error ? reason.message : 'The payment could not be verified.')
      })
    return () => {
      active = false
    }
  }, [])

  async function startCheckout(body: unknown, key: string) {
    const response = await fetch('/api/payments/initialize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(body),
    })
    const result: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const message =
        result &&
        typeof result === 'object' &&
        'error' in result &&
        typeof result.error === 'string'
          ? result.error
          : 'Checkout could not start.'
      throw new Error(message)
    }
    const checkout = z.object({ authorizationUrl: z.string().url() }).parse(result)
    window.location.assign(checkout.authorizationUrl)
  }

  async function buyCoins(item: CoinPackage) {
    setActing(item.id)
    setError('')
    setNotice('')
    try {
      await startCheckout({ type: 'coin_topup', packageId: item.id }, crypto.randomUUID())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Coin checkout could not start.')
      setActing('')
    }
  }

  async function buyProduct(item: StoreProduct) {
    setActing(item.id)
    setError('')
    setNotice('')
    try {
      const response = await fetch('/api/store/purchase', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify({ productId: item.id }),
      })
      const body: unknown = await response.json().catch(() => null)
      if (!response.ok) {
        const message =
          body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
            ? body.error
            : 'Purchase could not be completed.'
        throw new Error(message)
      }
      setNotice(`${item.name} is ready to use.`)
      setRefresh((value) => value + 1)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Purchase could not be completed.')
    } finally {
      setActing('')
    }
  }

  return (
    <main className="monetization-page">
      <header className="monetization-heading">
        <div>
          <p className="home-eyebrow">
            {mode === 'wallet' ? 'Your Cherryy wallet' : 'Cherryy Store'}
          </p>
          <h1>
            {mode === 'wallet' ? 'Keep a little extra in reach.' : 'Make room for a little more.'}
          </h1>
          <p>
            {mode === 'wallet'
              ? 'Coins are for in-app features only. They cannot be transferred or withdrawn.'
              : 'Use Cherryy Coins for individual features, without a subscription.'}
          </p>
        </div>
        <Link className="monetization-back" href={mode === 'wallet' ? '/profile' : '/wallet'}>
          {mode === 'wallet' ? 'Back to profile' : 'Open wallet'}
        </Link>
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
        <LoadingIndicator label="Loading your wallet…" variant="list" />
      ) : (
        <>
          {mode === 'wallet' && (
            <section className="wallet-balance" aria-label="Current coin balance">
              <div>
                <p>Available balance</p>
                <strong>
                  {wallet?.wallet.balance.toLocaleString('en-NG') ?? '0'} <span>CC</span>
                </strong>
              </div>
              <Link href="/subscriptions">Compare membership</Link>
            </section>
          )}

          {mode === 'wallet' && (
            <section className="monetization-section" aria-labelledby="coin-packages-heading">
              <div className="monetization-section-heading">
                <div>
                  <p className="home-eyebrow">Add to your balance</p>
                  <h2 id="coin-packages-heading">Choose a coin package</h2>
                </div>
                <p>1 CC = ₦1 in the Cherryy Store.</p>
              </div>
              {packages.length ? (
                <div className="coin-package-list">
                  {packages.map((item) => (
                    <article
                      className={item.popular ? 'coin-package is-popular' : 'coin-package'}
                      key={item.id}
                    >
                      {item.popular && <span className="coin-package-ribbon">Popular</span>}
                      <h3>{item.name}</h3>
                      <p className="coin-package-amount">{item.coins.toLocaleString('en-NG')} CC</p>
                      <p>{formatNaira(item.priceKobo)}</p>
                      <button
                        className="home-action"
                        type="button"
                        disabled={Boolean(acting)}
                        onClick={() => void buyCoins(item)}
                      >
                        {acting === item.id ? 'Opening checkout…' : 'Buy coins'}
                      </button>
                    </article>
                  ))}
                </div>
              ) : (
                <p className="monetization-empty">Coin packages are not available right now.</p>
              )}
            </section>
          )}

          <section className="monetization-section" aria-labelledby="store-heading">
            <div className="monetization-section-heading">
              <div>
                <p className="home-eyebrow">Cherryy Store</p>
                <h2 id="store-heading">Use coins your way</h2>
              </div>
            </div>
            {products.length ? (
              <div className="store-product-list">
                {products.map((item) => (
                  <article className="store-product" key={item.id}>
                    <div>
                      <h3>{item.name}</h3>
                      <p>{item.description}</p>
                      <strong>{item.priceCoins.toLocaleString('en-NG')} CC</strong>
                    </div>
                    <button
                      className="store-buy-button"
                      type="button"
                      disabled={Boolean(acting)}
                      onClick={() => void buyProduct(item)}
                    >
                      {acting === item.id ? 'Buying…' : 'Buy'}
                    </button>
                  </article>
                ))}
              </div>
            ) : (
              <p className="monetization-empty">The store is taking a short pause.</p>
            )}
          </section>

          {mode === 'wallet' && (
            <section className="monetization-section" aria-labelledby="wallet-history-heading">
              <div className="monetization-section-heading">
                <div>
                  <p className="home-eyebrow">Your activity</p>
                  <h2 id="wallet-history-heading">Wallet history</h2>
                </div>
              </div>
              {wallet?.transactions.length ? (
                <div className="monetization-table-wrap">
                  <table className="monetization-table">
                    <thead>
                      <tr>
                        <th scope="col">Activity</th>
                        <th scope="col">Change</th>
                        <th scope="col">Balance</th>
                        <th scope="col">When</th>
                      </tr>
                    </thead>
                    <tbody>
                      {wallet.transactions.map((transaction) => (
                        <tr key={transaction.id}>
                          <td>{transaction.description}</td>
                          <td>
                            {transaction.type === 'topup' || transaction.type === 'admin_credit'
                              ? '+'
                              : '−'}
                            {transaction.amount.toLocaleString('en-NG')} CC
                          </td>
                          <td>{transaction.balanceAfter.toLocaleString('en-NG')} CC</td>
                          <td>
                            <time dateTime={transaction.createdAt}>
                              {formatDate(transaction.createdAt)}
                            </time>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="monetization-empty">Your wallet activity will appear here.</p>
              )}
            </section>
          )}

          <section className="monetization-section" aria-labelledby="purchase-history-heading">
            <div className="monetization-section-heading">
              <div>
                <p className="home-eyebrow">Store receipts</p>
                <h2 id="purchase-history-heading">Recent purchases</h2>
              </div>
            </div>
            {purchases.length ? (
              <ul className="purchase-history">
                {purchases.map((purchase) => (
                  <li key={purchase.id}>
                    <span>
                      {purchase.productName} · {purchase.quantity} item
                      {purchase.quantity === 1 ? '' : 's'}
                    </span>
                    <span>
                      {purchase.priceCoins.toLocaleString('en-NG')} CC · {purchase.status}
                    </span>
                    <time dateTime={purchase.createdAt}>{formatDate(purchase.createdAt)}</time>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="monetization-empty">Your store purchases will appear here.</p>
            )}
          </section>
        </>
      )}
    </main>
  )
}
