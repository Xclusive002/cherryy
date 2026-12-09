import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import AppShell from '../src/components/app-shell'
import { appTabs, monetizationLinks } from '../src/components/app-navigation'

vi.mock('../src/components/app-shell-interactions', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}))

describe('app shell navigation', () => {
  it('keeps the five mobile destinations in the intended order', () => {
    expect(appTabs.map(({ label }) => label)).toEqual([
      'Nearby',
      'Chat',
      'Camera',
      'Reels',
      'Stories',
    ])
    expect(appTabs.map(({ href }) => href)).toEqual([
      '/app',
      '/matches',
      '/camera',
      '/reels',
      '/stories',
    ])
  })

  it('shows desktop profile and groups monetization destinations under More', () => {
    const markup = renderToStaticMarkup(
      createElement(AppShell, { activeTab: 'store' }, createElement('main', null, 'Content')),
    )

    expect(markup).toContain('href="/app"')
    expect(markup).toContain('href="/matches"')
    expect(markup).toContain('href="/profile"')
    for (const item of monetizationLinks) {
      expect(markup).toContain(`href="${item.href}"`)
    }
    expect(markup).toContain('aria-current="page"')
    expect(markup).toContain('app-shell-more is-active')
  })

  it('marks the active camera destination and labels the icon-only links', () => {
    const markup = renderToStaticMarkup(
      createElement(AppShell, { activeTab: 'camera' }, createElement('main', null, 'Content')),
    )

    expect(markup).toContain('class="app-shell-nav-link is-camera-tab is-active"')
    expect(markup).toContain('title="Nearby"')
    expect(markup).toContain('title="Stories"')
  })
})
