import Link from 'next/link'
import type { ReactNode } from 'react'
import { appSectionTitles, monetizationLinks, type AppTab } from './app-navigation'
import AppShellNavigation from './app-shell-navigation'
import AppShellInteractions from './app-shell-interactions'
import ChatInbox from './chat-inbox'
import ChatShellSearch from './chat-shell-search'
import {
  DiscoverFiltersPanel,
  DiscoverFiltersTrigger,
  DiscoverSearchTrigger,
  DiscoverUiProvider,
} from './discover-controls'
import NavigationIcon from './navigation-icon'

export default function AppShell({
  activeTab,
  children,
}: {
  activeTab: AppTab
  children: ReactNode
}) {
  const isMoreActive = monetizationLinks.some((item) => item.id === activeTab)

  const shell = (
    <div className="app-shell">
      <header className="app-shell-header">
        <Link aria-label="Open your profile" className="app-shell-avatar" href="/profile">
          <NavigationIcon tab="profile" />
        </Link>
        <span className="app-shell-section-title">{appSectionTitles[activeTab]}</span>
        {activeTab === 'chats' ? (
          <ChatShellSearch />
        ) : activeTab === 'discover' ? (
          <DiscoverSearchTrigger />
        ) : (
          <Link aria-label="Search people" className="app-shell-search" href="/app">
            <NavigationIcon tab="search" />
            <span>Search people</span>
          </Link>
        )}
        <div className="app-shell-header-actions">
          {activeTab === 'discover' ? (
            <DiscoverFiltersTrigger />
          ) : (
            <Link aria-label="Find friends" className="app-shell-header-action" href="/app">
              <NavigationIcon tab="friends" />
            </Link>
          )}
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
        <AppShellNavigation activeTab={activeTab} />
        <details className="app-shell-people-drawer">
          <summary className="app-shell-sidebar-summary">
            {activeTab === 'chats'
              ? 'Conversations'
              : activeTab === 'discover'
                ? 'Filters'
                : 'Your people'}
          </summary>
          <aside
            aria-label={activeTab === 'discover' ? 'Discovery filters' : 'Chats and shortcuts'}
            className="app-shell-people-sidebar"
          >
            {activeTab === 'chats' ? (
              <ChatInbox variant="sidebar" />
            ) : activeTab === 'discover' ? (
              <DiscoverFiltersPanel />
            ) : (
              <>
                <p className="home-eyebrow">Your people</p>
                <h2>Keep the good ones close.</h2>
                <p>Mutual matches and conversations stay together here.</p>
                <Link className="app-shell-sidebar-link" href="/chat">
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

  return activeTab === 'discover' ? <DiscoverUiProvider>{shell}</DiscoverUiProvider> : shell
}
