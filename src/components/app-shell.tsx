import Link from 'next/link'
import type { ReactNode } from 'react'

const navigationItems = [
  { id: 'discovery', label: 'Discover', href: '/app' },
  { id: 'chats', label: 'Chats', href: '/matches' },
  { id: 'profile', label: 'Profile', href: '/profile' },
] as const

const moreItems = [
  { id: 'membership', label: 'Membership', href: '/subscriptions' },
  { id: 'store', label: 'Store', href: '/store' },
  { id: 'wallet', label: 'Wallet', href: '/wallet' },
] as const

type AppTab = (typeof navigationItems)[number]['id'] | (typeof moreItems)[number]['id'] | 'more'

function NavigationIcon({ tab }: { tab: AppTab }) {
  if (tab === 'discovery') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="8.5" />
        <path d="m15.5 8.5-2.2 4.8-4.8 2.2 2.2-4.8 4.8-2.2Z" />
      </svg>
    )
  }
  if (tab === 'chats') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-2.5 2v-5.3A7.5 7.5 0 1 1 20 11.5Z" />
        <path d="M8 11.5h8M8 8.5h5" />
      </svg>
    )
  }
  if (tab === 'more') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <circle cx="5" cy="12" r="1" />
        <circle cx="12" cy="12" r="1" />
        <circle cx="19" cy="12" r="1" />
      </svg>
    )
  }
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <circle cx="12" cy="8" r="3.5" />
      <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
    </svg>
  )
}

export default function AppShell({
  activeTab,
  children,
}: {
  activeTab: AppTab
  children: ReactNode
}) {
  const moreIsActive = moreItems.some((item) => item.id === activeTab)

  return (
    <div className="app-shell">
      <header className="app-shell-header">
        <Link aria-label="Cherryy home" className="wordmark" href="/app">
          Cherryy
        </Link>
        <nav aria-label="Main navigation" className="app-shell-nav">
          {navigationItems.map((item) => (
            <Link
              aria-current={activeTab === item.id ? 'page' : undefined}
              className={
                activeTab === item.id ? 'app-shell-nav-link is-active' : 'app-shell-nav-link'
              }
              href={item.href}
              key={item.id}
            >
              <NavigationIcon tab={item.id} />
              <span className="app-shell-nav-desktop-label">{item.label}</span>
              <span className="app-shell-nav-mobile-label">{item.label}</span>
            </Link>
          ))}
          <details
            className={moreIsActive ? 'app-shell-more is-active' : 'app-shell-more'}
            key={activeTab}
          >
            <summary className="app-shell-nav-link app-shell-more-trigger">
              <NavigationIcon tab="more" />
              <span>More</span>
            </summary>
            <div aria-label="Membership and purchases" className="app-shell-more-menu" role="group">
              {moreItems.map((item) => (
                <Link
                  aria-current={activeTab === item.id ? 'page' : undefined}
                  className={activeTab === item.id ? 'is-current' : undefined}
                  href={item.href}
                  key={item.id}
                >
                  {item.label}
                </Link>
              ))}
            </div>
          </details>
        </nav>
      </header>
      <div className="app-shell-content">{children}</div>
    </div>
  )
}
