import Link from 'next/link'
import type { ReactNode } from 'react'

const navigationItems = [
  { id: 'discovery', label: 'Discovery', mobileLabel: 'Discover', href: '/app' },
  { id: 'chats', label: 'Chats', mobileLabel: 'Chats', href: '/matches' },
  { id: 'reels', label: 'Reels', mobileLabel: 'Reels', href: '/reels' },
  { id: 'activity', label: 'Activity', mobileLabel: 'Activity', href: '/notifications' },
  { id: 'profile', label: 'Profile', mobileLabel: 'Profile', href: '/profile' },
] as const

type AppTab = (typeof navigationItems)[number]['id']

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
  if (tab === 'reels') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <rect x="4" y="3.5" width="16" height="17" rx="2" />
        <path d="m10 9 5 3-5 3V9ZM4.5 8h15M8 3.5l2 4.5m4-4.5 2 4.5" />
      </svg>
    )
  }
  if (tab === 'activity') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4" />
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
              <span className="app-shell-nav-mobile-label">{item.mobileLabel}</span>
            </Link>
          ))}
        </nav>
      </header>
      <div className="app-shell-content">{children}</div>
    </div>
  )
}
