'use client'

import Image from 'next/image'
import { useEffect, useState } from 'react'
import LoadingIndicator from './loading-indicator'
import '../client/admin.css'

type AdminTab = 'reports' | 'photos' | 'reels' | 'users' | 'audit'

interface AdminReport {
  id: string
  reporterEmail: string | null
  targetEmail: string | null
  targetId: string
  reelPostId: string | null
  reason: string
  details: string | null
  status: string
  createdAt: number
}

interface PendingPhoto {
  id: string
  userId: string
  email: string
  imageUrl: string | null
  createdAt: number
}

interface AdminReel {
  id: string
  displayName: string
  email: string
  mediaType: 'photo' | 'video'
  mediaUrl: string | null
  thumbnailUrl: string | null
  caption: string
  moderationStatus: string
  createdAt: number
  comments: Array<{ id: string; authorEmail: string; body: string }>
}

interface AdminUser {
  id: string
  email: string | null
  displayName: string | null
  status: string
  safetyHoldAt: number | null
}

interface AuditAction {
  id: string
  actorEmail: string | null
  targetEmail: string | null
  action: string
  details: string
  createdAt: number
}

type AdminData =
  | { tab: 'reports'; rows: AdminReport[] }
  | { tab: 'photos'; rows: PendingPhoto[] }
  | { tab: 'reels'; rows: AdminReel[] }
  | { tab: 'users'; rows: AdminUser[] }
  | { tab: 'audit'; rows: AuditAction[] }

async function requestJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal })
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null
  if (!response.ok) {
    throw new Error(body?.error ?? 'Admin data could not be loaded.')
  }
  if (!body) throw new Error('The server returned an empty response.')
  return body
}

async function loadTab(tab: AdminTab, search: string, signal: AbortSignal): Promise<AdminData> {
  if (tab === 'reports') {
    const result = await requestJson<{ reports: AdminReport[] }>(
      '/api/admin/reports?status=open',
      signal,
    )
    return { tab, rows: result.reports }
  }
  if (tab === 'photos') {
    const result = await requestJson<{ photos: PendingPhoto[] }>('/api/admin/photos', signal)
    return { tab, rows: result.photos }
  }
  if (tab === 'reels') {
    const result = await requestJson<{ reels: AdminReel[] }>('/api/admin/reels', signal)
    return { tab, rows: result.reels }
  }
  if (tab === 'users') {
    const result = await requestJson<{ users: AdminUser[] }>(
      `/api/admin/users?q=${encodeURIComponent(search)}`,
      signal,
    )
    return { tab, rows: result.users }
  }
  const result = await requestJson<{ actions: AuditAction[] }>('/api/admin/audit', signal)
  return { tab, rows: result.actions }
}

async function postAction(url: string, body?: unknown): Promise<void> {
  const response = await fetch(url, {
    method: 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (response.ok) return
  const result = (await response.json().catch(() => null)) as { error?: string } | null
  throw new Error(result?.error ?? 'That admin action could not be completed.')
}

function formatTime(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString()
}

export default function TrustSafetyConsole() {
  const [tab, setTab] = useState<AdminTab>('reports')
  const [search, setSearch] = useState('')
  const [data, setData] = useState<AdminData | null>(null)
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [focusReelId, setFocusReelId] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    loadTab(tab, search, controller.signal)
      .then(setData)
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : 'Admin data could not be loaded.')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [tab, search, refresh])

  async function performAction(
    url: string,
    body: unknown,
    successMessage: string,
    confirmation?: string,
  ) {
    if (confirmation && !window.confirm(confirmation)) return
    setActing(true)
    setNotice('')
    setError('')
    try {
      await postAction(url, body)
      setNotice(successMessage)
      setRefresh((value) => value + 1)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'That action could not be completed.')
    } finally {
      setActing(false)
    }
  }

  const tabs: ReadonlyArray<readonly [AdminTab, string]> = [
    ['reports', 'Reports'],
    ['photos', 'Profile photos'],
    ['reels', 'Reels'],
    ['users', 'People'],
    ['audit', 'Audit log'],
  ]

  return (
    <main className="admin-shell">
      <header className="admin-header">
        <div>
          <a className="wordmark" href="/">
            Cherryy
          </a>
          <p>Safety desk</p>
        </div>
        <a className="cherry-text-link" href="/app">
          Back to discovery
        </a>
      </header>

      <section className="admin-intro">
        <p className="home-eyebrow">Review with care</p>
        <h1>Keep the room safe.</h1>
        <p>Review reports, remove unsafe posts, and moderate comments from one safety desk.</p>
      </section>

      <nav className="admin-tabs" aria-label="Safety desk sections">
        {tabs.map(([value, label]) => (
          <button
            type="button"
            key={value}
            aria-current={tab === value ? 'page' : undefined}
            onClick={() => {
              setTab(value)
              setNotice('')
              setError('')
            }}
          >
            {label}
          </button>
        ))}
      </nav>

      {notice && (
        <p className="admin-notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}

      <section className="admin-content" aria-live="polite" aria-busy={loading}>
        {tab === 'reports' && (
          <div className="admin-list">
            <h2>Open reports</h2>
            {loading ? (
              <LoadingIndicator label="Loading reports…" variant="list" />
            ) : data?.tab === 'reports' && data.rows.length ? (
              data.rows.map((report) => (
                <article
                  className={`admin-report ${report.reason === 'underage' ? 'is-priority' : ''}`}
                  key={report.id}
                >
                  <div>
                    <p className="admin-report-reason">{report.reason.replaceAll('_', ' ')}</p>
                    <h3>{report.targetEmail ?? 'Cherryy member'}</h3>
                    <p>Reported by {report.reporterEmail ?? 'Cherryy member'}</p>
                    {report.details && <blockquote>{report.details}</blockquote>}
                    {report.reelPostId && (
                      <button
                        className="admin-button is-quiet"
                        type="button"
                        onClick={() => {
                          setFocusReelId(report.reelPostId ?? '')
                          setTab('reels')
                        }}
                      >
                        Review reported post
                      </button>
                    )}
                    <small>{formatTime(report.createdAt)}</small>
                  </div>
                  <div className="admin-actions">
                    <button
                      aria-busy={acting}
                      className="admin-button is-quiet"
                      type="button"
                      disabled={acting}
                      onClick={() =>
                        void performAction(
                          `/api/admin/reports/${encodeURIComponent(report.id)}/resolve`,
                          { status: 'dismissed' },
                          'Report dismissed.',
                        )
                      }
                    >
                      {acting && <LoadingIndicator label="Updating report…" variant="inline" />}
                      Dismiss
                    </button>
                    <button
                      aria-busy={acting}
                      className="admin-button"
                      type="button"
                      disabled={acting}
                      onClick={() =>
                        void performAction(
                          `/api/admin/reports/${encodeURIComponent(report.id)}/resolve`,
                          { status: 'actioned' },
                          'Report marked actioned.',
                        )
                      }
                    >
                      {acting && <LoadingIndicator label="Updating report…" variant="inline" />}
                      Mark actioned
                    </button>
                  </div>
                </article>
              ))
            ) : (
              !loading && <p>No open reports.</p>
            )}
          </div>
        )}

        {tab === 'photos' && (
          <div className="admin-list">
            <h2>Photo review</h2>
            {loading ? (
              <LoadingIndicator label="Loading photos…" variant="list" />
            ) : data?.tab === 'photos' && data.rows.length ? (
              data.rows.map((photo) => (
                <article className="admin-photo" key={photo.id}>
                  {photo.imageUrl ? (
                    <Image
                      src={photo.imageUrl}
                      alt={`Pending profile photo for ${photo.email}`}
                      width={320}
                      height={400}
                      unoptimized
                    />
                  ) : (
                    <div
                      className="admin-photo-unavailable"
                      role="img"
                      aria-label="Photo unavailable"
                    >
                      This photo could not be opened. Reload to try again.
                    </div>
                  )}
                  <div>
                    <h3>{photo.email}</h3>
                    <p>Submitted {formatTime(photo.createdAt)}</p>
                    <div className="admin-actions">
                      <button
                        aria-busy={acting}
                        className="admin-button"
                        type="button"
                        disabled={acting || !photo.imageUrl}
                        onClick={() =>
                          void performAction(
                            `/api/admin/photos/${encodeURIComponent(photo.id)}/moderate`,
                            { status: 'approved' },
                            'Photo approved.',
                          )
                        }
                      >
                        {acting && <LoadingIndicator label="Reviewing photo…" variant="inline" />}
                        Approve
                      </button>
                      <button
                        aria-busy={acting}
                        className="admin-button is-danger"
                        type="button"
                        disabled={acting || !photo.imageUrl}
                        onClick={() =>
                          void performAction(
                            `/api/admin/photos/${encodeURIComponent(photo.id)}/moderate`,
                            { status: 'rejected' },
                            'Photo rejected.',
                            'Reject this photo? It will no longer be shown.',
                          )
                        }
                      >
                        {acting && <LoadingIndicator label="Reviewing photo…" variant="inline" />}
                        Reject
                      </button>
                    </div>
                  </div>
                </article>
              ))
            ) : (
              !loading &&
              !error &&
              data?.tab === 'photos' && <p>No photos are waiting for review.</p>
            )}
          </div>
        )}

        {tab === 'reels' && (
          <div className="admin-list">
            <h2>Photo and video posts</h2>
            {loading ? (
              <LoadingIndicator label="Loading Reel posts…" variant="list" />
            ) : data?.tab === 'reels' && data.rows.length ? (
              data.rows.map((reel) => (
                <article
                  className={`admin-reel ${focusReelId === reel.id ? 'is-priority' : ''}`}
                  id={`admin-reel-${reel.id}`}
                  key={reel.id}
                >
                  <div className="admin-reel-media">
                    {reel.mediaUrl ? (
                      reel.mediaType === 'video' ? (
                        <video
                          controls
                          playsInline
                          preload="metadata"
                          poster={reel.thumbnailUrl ?? undefined}
                          src={reel.mediaUrl}
                        />
                      ) : (
                        <Image
                          src={reel.mediaUrl}
                          alt={`Photo post from ${reel.displayName}`}
                          width={320}
                          height={400}
                          unoptimized
                        />
                      )
                    ) : (
                      <div className="admin-photo-unavailable">Media could not be opened.</div>
                    )}
                  </div>
                  <div className="admin-reel-details">
                    <p className="admin-report-reason">
                      {reel.moderationStatus} {reel.mediaType}
                    </p>
                    <h3>{reel.displayName}</h3>
                    <p>{reel.email}</p>
                    {reel.caption && <p>{reel.caption}</p>}
                    <small>{formatTime(reel.createdAt)}</small>
                    <div className="admin-actions">
                      {reel.moderationStatus === 'pending' ? (
                        <>
                          <button
                            className="admin-button"
                            type="button"
                            disabled={acting || !reel.mediaUrl}
                            onClick={() =>
                              void performAction(
                                `/api/admin/reels/${encodeURIComponent(reel.id)}/moderate`,
                                { status: 'approved' },
                                'Reel photo approved.',
                              )
                            }
                          >
                            Approve photo
                          </button>
                          <button
                            className="admin-button is-danger"
                            type="button"
                            disabled={acting || !reel.mediaUrl}
                            onClick={() =>
                              void performAction(
                                `/api/admin/reels/${encodeURIComponent(reel.id)}/moderate`,
                                { status: 'rejected' },
                                'Reel photo rejected.',
                                'Reject this photo? It will not be shown.',
                              )
                            }
                          >
                            Reject photo
                          </button>
                        </>
                      ) : (
                        <button
                          className="admin-button is-danger"
                          type="button"
                          disabled={acting}
                          onClick={() =>
                            void performAction(
                              `/api/admin/reels/${encodeURIComponent(reel.id)}/remove`,
                              undefined,
                              'Post removed from Reels.',
                              'Remove this post from the feed and creator profile?',
                            )
                          }
                        >
                          Take down post
                        </button>
                      )}
                    </div>
                    {reel.comments.length > 0 && (
                      <div className="admin-reel-comments">
                        <h4>Recent comments</h4>
                        {reel.comments.map((comment) => (
                          <div className="admin-reel-comment" key={comment.id}>
                            <p>
                              <strong>{comment.authorEmail}</strong> {comment.body}
                            </p>
                            <button
                              className="admin-button is-quiet"
                              type="button"
                              disabled={acting}
                              onClick={() =>
                                void performAction(
                                  `/api/admin/reels/comments/${encodeURIComponent(comment.id)}/remove`,
                                  undefined,
                                  'Comment removed.',
                                  'Remove this comment?',
                                )
                              }
                            >
                              Remove comment
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </article>
              ))
            ) : (
              !loading && <p>No Reel posts need action.</p>
            )}
          </div>
        )}

        {tab === 'users' && (
          <div className="admin-list">
            <h2>People lookup</h2>
            <label htmlFor="admin-user-search">Search by name, email or ID</label>
            <input
              id="admin-user-search"
              value={search}
              maxLength={100}
              onChange={(event) => setSearch(event.target.value)}
            />
            {loading ? (
              <LoadingIndicator label="Searching accounts…" variant="list" />
            ) : data?.tab === 'users' && data.rows.length ? (
              data.rows.map((person) => (
                <article className="admin-user" key={person.id}>
                  <div>
                    <h3>{person.displayName || person.email || 'Cherryy member'}</h3>
                    <p>
                      {person.email ?? person.id} · {person.status}
                      {person.safetyHoldAt ? ' · safety review open' : ''}
                    </p>
                  </div>
                  <button
                    aria-busy={acting}
                    className={`admin-button ${person.status === 'banned' ? 'is-quiet' : 'is-danger'}`}
                    type="button"
                    disabled={acting}
                    onClick={() =>
                      void performAction(
                        `/api/admin/users/${encodeURIComponent(person.id)}/status`,
                        { status: person.status === 'banned' ? 'active' : 'banned' },
                        person.status === 'banned' ? 'Account reactivated.' : 'Account banned.',
                        person.status === 'banned'
                          ? undefined
                          : 'Ban this account? Active matches will be closed immediately.',
                      )
                    }
                  >
                    {acting && <LoadingIndicator label="Updating account…" variant="inline" />}
                    {person.status === 'banned' ? 'Reactivate' : 'Ban account'}
                  </button>
                </article>
              ))
            ) : (
              !loading && <p>No accounts found. Try a name, email or ID.</p>
            )}
          </div>
        )}

        {tab === 'audit' && (
          <div className="admin-list">
            <h2>Admin actions</h2>
            {loading ? (
              <LoadingIndicator label="Loading the audit log…" variant="list" />
            ) : data?.tab === 'audit' && data.rows.length ? (
              <div className="admin-table-wrap">
                <table className="admin-audit-table">
                  <thead>
                    <tr>
                      <th scope="col">Action</th>
                      <th scope="col">Moderator</th>
                      <th scope="col">Account</th>
                      <th scope="col">When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((entry) => (
                      <tr key={entry.id}>
                        <td>{entry.action.replaceAll('.', ' ')}</td>
                        <td>{entry.actorEmail ?? 'Former moderator'}</td>
                        <td>{entry.targetEmail ?? 'None'}</td>
                        <td>
                          <time dateTime={new Date(entry.createdAt * 1000).toISOString()}>
                            {formatTime(entry.createdAt)}
                          </time>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              !loading && <p>No admin actions recorded.</p>
            )}
          </div>
        )}
      </section>
    </main>
  )
}
