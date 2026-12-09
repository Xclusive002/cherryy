import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import AppShell from '../src/components/app-shell'

describe('app shell navigation', () => {
  it('groups membership, store, and wallet under More and marks the active destination', () => {
    const markup = renderToStaticMarkup(
      createElement(AppShell, { activeTab: 'store' }, createElement('main', null, 'Content')),
    )

    expect(markup).toContain('href="/app"')
    expect(markup).toContain('href="/matches"')
    expect(markup).toContain('href="/profile"')
    expect(markup).toContain('href="/subscriptions"')
    expect(markup).toContain('href="/store"')
    expect(markup).toContain('href="/wallet"')
    expect(markup).toContain('aria-current="page"')
    expect(markup).toContain('app-shell-more is-active')
  })
})
