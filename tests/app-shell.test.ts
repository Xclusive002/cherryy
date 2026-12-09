import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import nextConfig from '../next.config'
import AppShell from '../src/components/app-shell'
import { appTabs, monetizationLinks } from '../src/components/app-navigation'

vi.mock('next/navigation', () => ({
  usePathname: () => '/chat',
}))

vi.mock('../src/components/app-shell-interactions', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}))

describe('app shell navigation', () => {
  it('keeps the four destinations in the intended order', () => {
    expect(appTabs.map(({ label }) => label)).toEqual(['Nearby', 'Chat', 'Discover', 'Profile'])
    expect(appTabs.map(({ href }) => href)).toEqual(['/nearby', '/chat', '/app', '/profile'])
  })

  it('renders the same order on mobile and the desktop rail', () => {
    const markup = renderToStaticMarkup(
      createElement(AppShell, { activeTab: 'chats' }, createElement('main', null, 'Content')),
    )
    const navStart = markup.indexOf('<nav aria-label="Main navigation"')
    const desktopStart = markup.indexOf('<div class="app-shell-nav-desktop">', navStart)
    const desktopEnd = markup.indexOf('</div>', desktopStart)
    const hrefs = (section: string) =>
      [...section.matchAll(/href="([^"]+)"/g)].map(([, href]) => href)

    expect(hrefs(markup.slice(navStart, desktopStart))).toEqual(appTabs.map(({ href }) => href))
    expect(hrefs(markup.slice(desktopStart, desktopEnd))).toEqual(appTabs.map(({ href }) => href))
    expect(markup).toContain('data-active="true"')
    expect(markup).toContain('class="app-shell-nav-indicator"')
  })

  it('shows desktop profile and groups monetization destinations under More', () => {
    const markup = renderToStaticMarkup(
      createElement(AppShell, { activeTab: 'store' }, createElement('main', null, 'Content')),
    )

    expect(markup).toContain('href="/nearby"')
    expect(markup).toContain('href="/chat"')
    expect(markup).toContain('href="/app"')
    expect(markup).toContain('href="/profile"')
    for (const item of monetizationLinks) {
      expect(markup).toContain(`href="${item.href}"`)
    }
    expect(markup).toContain('aria-current="page"')
    expect(markup).toContain('app-shell-more is-active')
  })

  it('marks the active destination and labels the icon-only links', () => {
    const markup = renderToStaticMarkup(
      createElement(AppShell, { activeTab: 'discover' }, createElement('main', null, 'Content')),
    )

    expect(markup).toContain('aria-current="page"')
    expect(markup).toContain('title="Discover"')
    expect(markup).toContain('title="Nearby"')
    expect(markup).toContain('title="Profile"')
  })

  it('redirects removed feature URLs to Chat', async () => {
    const redirects = await nextConfig.redirects?.()
    expect(redirects).toEqual(
      expect.arrayContaining([
        { source: '/camera/:path*', destination: '/chat', permanent: true },
        { source: '/reels/:path*', destination: '/chat', permanent: true },
        { source: '/stories/:path*', destination: '/chat', permanent: true },
      ]),
    )
  })
})
