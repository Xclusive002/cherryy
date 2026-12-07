'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { z } from 'zod'
import LoadingIndicator from './loading-indicator'

const notificationsSchema = z.object({
  notifications: z.array(
    z.object({
      id: z.string().uuid(),
      type: z.enum(['like', 'comment']),
      postId: z.string().uuid().nullable(),
      actor: z.object({ publicId: z.string().uuid(), displayName: z.string() }),
      createdAt: z.number(),
      read: z.boolean(),
    }),
  ),
})

type NotificationItem = z.infer<typeof notificationsSchema>['notifications'][number]

export default function NotificationsFeed() {
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const [loading, setLoading] = useState(true)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')

  const loadNotifications = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await fetch('/api/notifications', { cache: 'no-store' })
      if (!response.ok) throw new Error('Your activity could not load.')
      setNotifications(notificationsSchema.parse(await response.json()).notifications)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Your activity could not load.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadNotifications()
  }, [loadNotifications])

  async function markAllRead() {
    setWorking(true)
    setError('')
    try {
      const response = await fetch('/api/notifications/read', { method: 'POST' })
      if (!response.ok) throw new Error('Your activity could not be marked as read.')
      setNotifications((current) => current.map((item) => ({ ...item, read: true })))
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Your activity could not be marked as read.',
      )
    } finally {
      setWorking(false)
    }
  }

  const unreadCount = notifications.filter((item) => !item.read).length

  return (
    <section className="activity-screen" aria-labelledby="activity-title">
      <header className="activity-heading">
        <div>
          <p className="home-eyebrow">The little things that mean something</p>
          <h1 id="activity-title">Activity</h1>
          <p>Likes and comments on your photos and videos.</p>
        </div>
        <button
          className="profile-back"
          type="button"
          disabled={working || unreadCount === 0}
          onClick={() => void markAllRead()}
        >
          {working ? 'Saving…' : 'Mark all read'}
        </button>
      </header>
      {error && (
        <p className="reels-error" role="alert">
          {error}
        </p>
      )}
      {loading && <LoadingIndicator label="Loading your activity…" variant="list" />}
      {!loading && !error && !notifications.length && (
        <div className="activity-empty">
          <h2>Nothing new yet.</h2>
          <p>When someone likes or comments on your post, you’ll see it here.</p>
          <Link className="home-action" href="/reels">
            Open Reels
          </Link>
        </div>
      )}
      {!loading && notifications.length > 0 && (
        <ul className="activity-list">
          {notifications.map((item) => (
            <li className={item.read ? '' : 'is-unread'} key={item.id}>
              <span className="activity-unread-mark" aria-hidden="true" />
              <p>
                <Link href={`/creators/${item.actor.publicId}`}>{item.actor.displayName}</Link>{' '}
                {item.type === 'like' ? 'liked' : 'commented on'} your post.
              </p>
              <time dateTime={new Date(item.createdAt * 1000).toISOString()}>
                {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
                  item.createdAt * 1000,
                )}
              </time>
              {item.postId && (
                <Link className="profile-back" href={`/reels?post=${item.postId}`}>
                  View post
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
