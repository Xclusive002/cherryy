'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { appTabs, type AppTab } from './app-navigation'
import NavigationIcon from './navigation-icon'

const badgeCountsSchema = z.object({
  unreadChats: z.number().int().nonnegative(),
  incomingLikes: z.number().int().nonnegative(),
})

type BadgeCounts = z.infer<typeof badgeCountsSchema>

function NavigationLink({
  activeTab,
  badgeCounts,
  item,
}: {
  activeTab: AppTab
  badgeCounts: BadgeCounts | null
  item: (typeof appTabs)[number]
}) {
  const count =
    item.id === 'chats'
      ? (badgeCounts?.unreadChats ?? 0)
      : item.id === 'discover'
        ? (badgeCounts?.incomingLikes ?? 0)
        : 0
  const badgeLabel =
    item.id === 'chats' ? `${count} unread conversations` : `${count} incoming likes`

  return (
    <Link
      aria-current={activeTab === item.id ? 'page' : undefined}
      aria-label={count > 0 ? `${item.label}, ${badgeLabel}` : item.label}
      className={`app-shell-nav-link${activeTab === item.id ? ' is-active' : ''}`}
      href={item.href}
      title={item.label}
    >
      <NavigationIcon active={activeTab === item.id} tab={item.icon} />
      {count > 0 && (
        <span aria-hidden="true" className="app-shell-nav-badge">
          {count > 99 ? '99+' : count}
        </span>
      )}
      <span className="app-shell-nav-tooltip">{item.label}</span>
      {activeTab === item.id && <span aria-hidden="true" className="app-shell-nav-indicator" />}
    </Link>
  )
}

export default function AppShellNavigation({ activeTab }: { activeTab: AppTab }) {
  const pathname = usePathname()
  const [badgeCounts, setBadgeCounts] = useState<BadgeCounts | null>(null)
  const [badgeError, setBadgeError] = useState('')

  useEffect(() => {
    let active = true
    let loading = false

    async function loadBadgeCounts() {
      if (loading) return
      loading = true
      try {
        const response = await fetch('/api/me/navigation-badges', { cache: 'no-store' })
        if (!response.ok) throw new Error('Navigation counts could not be loaded.')
        const result = badgeCountsSchema.safeParse(await response.json())
        if (!result.success) throw new Error('Navigation counts had an invalid response.')
        if (active) {
          setBadgeCounts(result.data)
          setBadgeError('')
        }
      } catch {
        if (active) setBadgeError('Unread and incoming-like counts are unavailable.')
      } finally {
        loading = false
      }
    }

    void loadBadgeCounts()
    const interval = window.setInterval(() => void loadBadgeCounts(), 30_000)
    window.addEventListener('cherryy:navigation-badges-changed', loadBadgeCounts)
    return () => {
      active = false
      window.clearInterval(interval)
      window.removeEventListener('cherryy:navigation-badges-changed', loadBadgeCounts)
    }
  }, [pathname])

  return (
    <nav aria-label="Main navigation" className="app-shell-nav">
      {appTabs.map((item) => (
        <NavigationLink activeTab={activeTab} badgeCounts={badgeCounts} item={item} key={item.id} />
      ))}
      <div className="app-shell-nav-desktop">
        {appTabs.map((item) => (
          <NavigationLink
            activeTab={activeTab}
            badgeCounts={badgeCounts}
            item={item}
            key={item.id}
          />
        ))}
      </div>
      {badgeError && (
        <span className="visually-hidden" role="status">
          {badgeError}
        </span>
      )}
    </nav>
  )
}
