import Link from 'next/link'
import type { ReactNode } from 'react'
import {
  appSectionTitles,
  appTabs,
  monetizationLinks,
  type AppTab,
  type AppTabIcon,
} from './app-navigation'
import AppShellInteractions from './app-shell-interactions'
import ChatInbox from './chat-inbox'
import ChatShellSearch from './chat-shell-search'

function NavigationIcon({ tab }: { tab: AppTabIcon }) {
  if (tab === 'nearby') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M20 10.1c0 5.2-8 11.4-8 11.4S4 15.3 4 10.1a8 8 0 1 1 16 0Z" />
        <circle cx="12" cy="10" r="2.5" />
      </svg>
    )
  }
  if (tab === 'chat') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-2.5 2v-5.3A7.5 7.5 0 1 1 20 11.5Z" />
        <path d="M8 11.5h8M8 8.5h5" />
      </svg>
    )
  }
  if (tab === 'camera') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M4 8.5h3l1.5-2h7l1.5 2h3v10H4z" />
        <circle cx="12" cy="13.5" r="3.5" />
      </svg>
    )
  }
  if (tab === 'reels') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <rect x="4" y="3.5" width="16" height="17" rx="3" />
        <path d="m10 8 5 4-5 4zM5 8h14M8 4l3 4m3-4 3 4" />
      </svg>
    )
  }
  if (tab === 'stories') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="8.5" strokeDasharray="3 2" />
        <circle cx="12" cy="12" r="5.5" />
        <circle cx="12" cy="12" r="1.5" />
      </svg>
    )
  }
  if (tab === 'profile') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <circle cx="12" cy="8" r="3.5" />
        <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
      </svg>
    )
  }
  if (tab === 'search') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <circle cx="10.8" cy="10.8" r="6.8" />
        <path d="m16 16 4.5 4.5" />
      </svg>
    )
  }
  if (tab === 'friends') {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <circle cx="9" cy="8" r="3" />
        <path d="M3 19a6 6 0 0 1 12 0m3-13v6m-3-3h6" />
      </svg>
    )
  }
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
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
  const isMoreActive = monetizationLinks.some((item) => item.id === activeTab)
  const desktopTabs = [
    ...appTabs,
    { id: 'profile' as const, label: 'Profile', href: '/profile', icon: 'profile' as const },
  ]

  return (
    <div className="app-shell">
      <header
        className={activeTab === 'camera' ? 'app-shell-header is-camera' : 'app-shell-header'}
      >
        <Link aria-label="Open your profile" className="app-shell-avatar" href="/profile">
          <NavigationIcon tab="profile" />
        </Link>
        <span className="app-shell-section-title">{appSectionTitles[activeTab]}</span>
        {activeTab === 'chats' ? (
          <ChatShellSearch />
        ) : (
          <Link aria-label="Search people" className="app-shell-search" href="/app">
            <NavigationIcon tab="search" />
            <span>Search people</span>
          </Link>
        )}
        <div className="app-shell-header-actions">
          <Link aria-label="Find friends" className="app-shell-header-action" href="/app">
            <NavigationIcon tab="friends" />
          </Link>
          <details
            className={isMoreActive ? 'app-shell-more is-active' : 'app-shell-more'}
            key={activeTab}
          >
            <summary aria-label="More destinations" className="app-shell-header-action">
              <NavigationIcon tab="more" />
            </summary>
            <div className="app-shell-more-menu">
              {monetizationLinks.map((item) => (
                <Link
                  aria-current={activeTab === item.id ? 'page' : undefined}
                  className={activeTab === item.id ? 'is-current' : undefined}
                  href={item.href}
                  key={item.id}
                >
                  {item.label}
                </Link>
              ))}
              <Link href="/profile/edit">Settings</Link>
            </div>
          </details>
        </div>
      </header>
      <div className="app-shell-layout">
        <nav aria-label="Main navigation" className="app-shell-nav">
          {appTabs.map((item) => (
            <Link
              aria-current={activeTab === item.id ? 'page' : undefined}
              className={[
                'app-shell-nav-link',
                item.id === 'camera' ? 'is-camera-tab' : '',
                activeTab === item.id ? 'is-active' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              href={item.href}
              key={item.id}
              title={item.label}
            >
              <NavigationIcon tab={item.icon} />
              <span className="app-shell-nav-label app-shell-nav-tooltip">{item.label}</span>
            </Link>
          ))}
          <div className="app-shell-nav-desktop">
            {desktopTabs.map((item) => (
              <Link
                aria-current={activeTab === item.id ? 'page' : undefined}
                className={
                  activeTab === item.id ? 'app-shell-nav-link is-active' : 'app-shell-nav-link'
                }
                href={item.href}
                key={item.id}
                title={item.label}
              >
                <NavigationIcon tab={item.icon} />
                <span className="app-shell-nav-tooltip">{item.label}</span>
              </Link>
            ))}
          </div>
        </nav>
        <details className="app-shell-people-drawer">
          <summary className="app-shell-sidebar-summary">
            {activeTab === 'chats' ? 'Conversations' : 'Your people'}
          </summary>
          <aside aria-label="Chats and shortcuts" className="app-shell-people-sidebar">
            {activeTab === 'chats' ? (
              <ChatInbox variant="sidebar" />
            ) : (
              <>
                <p className="home-eyebrow">Your people</p>
                <h2>Keep the good ones close.</h2>
                <p>Mutual matches and conversations stay together here.</p>
                <Link className="app-shell-sidebar-link" href="/matches">
                  Open chats
                </Link>
                <Link className="app-shell-sidebar-link" href="/app">
                  Discover profiles
                </Link>
              </>
            )}
          </aside>
        </details>
        <AppShellInteractions>{children}</AppShellInteractions>
      </div>
    </div>
  )
}
