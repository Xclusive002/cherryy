'use client'

import { usePathname, useRouter } from 'next/navigation'
import type { ReactNode, TouchEvent } from 'react'
import { useEffect, useRef, useState } from 'react'
import { appTabs } from './app-navigation'

type Direction = 'next' | 'previous' | 'none'

function currentTabIndex(pathname: string): number {
  if (pathname.startsWith('/chat/')) return -1
  if (pathname === '/nearby') return 0
  return appTabs.findIndex((tab) => tab.href === pathname)
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(
      target.closest(
        'a, button, input, select, textarea, [contenteditable="true"], .chat-contact-row, .chat-row-actions',
      ),
    )
  )
}

export default function AppShellInteractions({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const previousPathname = useRef(pathname)
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const [direction, setDirection] = useState<Direction>('none')

  useEffect(() => {
    if (previousPathname.current === pathname) return
    previousPathname.current = pathname
    if (direction === 'none') return
    const timeout = window.setTimeout(() => setDirection('none'), 240)
    return () => window.clearTimeout(timeout)
  }, [direction, pathname])

  function onTouchStart(event: TouchEvent<HTMLDivElement>) {
    if (window.matchMedia('(min-width: 768px)').matches || event.touches.length !== 1) {
      touchStart.current = null
      return
    }
    if (isInteractiveTarget(event.target)) {
      touchStart.current = null
      return
    }
    const touch = event.touches[0]
    touchStart.current = { x: touch.clientX, y: touch.clientY }
  }

  function onTouchEnd(event: TouchEvent<HTMLDivElement>) {
    const start = touchStart.current
    touchStart.current = null
    if (!start) return

    const touch = event.changedTouches[0]
    const deltaX = touch.clientX - start.x
    const deltaY = touch.clientY - start.y
    if (Math.abs(deltaX) < 72 || Math.abs(deltaX) < Math.abs(deltaY) * 1.3) return

    const index = currentTabIndex(pathname)
    if (index < 0) return
    const nextIndex = index + (deltaX < 0 ? 1 : -1)
    const nextTab = appTabs[nextIndex]
    if (!nextTab) return

    setDirection(deltaX < 0 ? 'next' : 'previous')
    router.push(nextTab.href)
  }

  return (
    <div
      className="app-shell-content"
      data-direction={direction}
      key={pathname}
      onTouchEnd={onTouchEnd}
      onTouchStart={onTouchStart}
    >
      {children}
    </div>
  )
}
