import { useState } from 'react'
import Image from 'next/image'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Navigate } from 'react-router-dom'
import { Button, Skeleton, Toast } from './design/primitives'
import { useAuth } from './AuthProvider'
import './admin.css'

type AdminTab = 'reports' | 'photos' | 'users' | 'audit'

interface AdminReport {
  id: string
  reporterEmail: string
  targetEmail: string
  targetId: string
  reason: string
  details: string | null
  status: string
  createdAt: number
}

interface PendingPhoto {
  id: string
  userId: string
  email: string
  imageUrl: string
  createdAt: number
}

interface AdminUser {
  id: string
  email: string
  displayName: string | null
  status: string
  safetyHoldAt: number | null
}

interface AuditAction {
  id: string
  actorEmail: string
  targetEmail: string | null
  action: string
  details: string
  createdAt: number
}

async function adminRequest<T>(url: string): Promise<T> {
  const response = await fetch(url)
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null
  if (!response.ok)
    throw new Error(body && 'error' in body ? body.error : 'Admin data could not be loaded.')
  return body as T
}

async function adminAction(url: string, body?: unknown) {
  const response = await fetch(url, {
    method: 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) {
    const result = (await response.json().catch(() => null)) as { error?: string } | null
    throw new Error(result?.error ?? 'That admin action could not be completed.')
  }
}

export default function AdminConsole() {
  const { user, isLoading } = useAuth()
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<AdminTab>('reports')
  const [search, setSearch] = useState('')
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const [acting, setActing] = useState(false)
  const reports = useQuery({
    queryKey: ['admin', 'reports'],
    queryFn: () => adminRequest<{ reports: AdminReport[] }>('/api/admin/reports?status=open'),
    enabled: tab === 'reports',
  })
  const photos = useQuery({
    queryKey: ['admin', 'photos'],
    queryFn: () => adminRequest<{ photos: PendingPhoto[] }>('/api/admin/photos'),
    enabled: tab === 'photos',
  })
  const users = useQuery({
    queryKey: ['admin', 'users', search],
    queryFn: () =>
      adminRequest<{ users: AdminUser[] }>(`/api/admin/users?q=${encodeURIComponent(search)}`),
    enabled: tab === 'users',
  })
  const audit = useQuery({
    queryKey: ['admin', 'audit'],
    queryFn: () => adminRequest<{ actions: AuditAction[] }>('/api/admin/audit'),
    enabled: tab === 'audit',
  })

  if (isLoading) return <p className="auth-loading">Checking admin access…</p>
  if (!user) return <Navigate to="/" replace />

  async function performAction(url: string, body?: unknown, success = 'The action is complete.') {
    setActing(true)
    setActionError('')
    setNotice('')
    try {
      await adminAction(url, body)
      setNotice(success)
      await queryClient.invalidateQueries({ queryKey: ['admin'] })
    } catch (reason) {
      setActionError(
        reason instanceof Error ? reason.message : 'That action could not be completed.',
      )
    } finally {
      setActing(false)
    }
  }

  const tabs: ReadonlyArray<readonly [AdminTab, string]> = [
    ['reports', 'Reports'],
    ['photos', 'Photos'],
    ['users', 'People'],
    ['audit', 'Audit log'],
  ]

  return (
    <main className="admin-shell">
      <header className="admin-header">
        <div>
          <Link className="cherry-wordmark" to="/">
            Cherryy
          </Link>
          <p>Safety desk</p>
        </div>
        <Link className="cherry-text-link" to="/app">
          Back to discovery
        </Link>
      </header>
      <section className="admin-intro">
        <p className="cherry-kicker">Review with care</p>
        <h1>Keep the room safe.</h1>
        <p>Reports and pending photos are private to authorized moderators.</p>
      </section>
      <nav className="admin-tabs" aria-label="Safety desk sections">
        {tabs.map(([value, label]) => (
          <button
            type="button"
            key={value}
            aria-current={tab === value ? 'page' : undefined}
            onClick={() => {
              setTab(value)
              setActionError('')
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {notice && <Toast>{notice}</Toast>}
      {actionError && <Toast tone="error">{actionError}</Toast>}
      <section className="admin-content" aria-live="polite">
        {tab === 'reports' && (
          <div className="admin-list">
            <h2>Open reports</h2>
            {reports.isLoading ? (
              <Skeleton shape="text" />
            ) : reports.isError ? (
              <Toast tone="error">{reports.error.message}</Toast>
            ) : reports.data?.reports.length ? (
              reports.data.reports.map((report) => (
                <article
                  className={`admin-report ${report.reason === 'underage' ? 'is-priority' : ''}`}
                  key={report.id}
                >
                  <div>
                    <p className="admin-report-reason">{report.reason.replaceAll('_', ' ')}</p>
                    <h3>{report.targetEmail}</h3>
                    <p>Reported by {report.reporterEmail}</p>
                    {report.details && <blockquote>{report.details}</blockquote>}
                    <small>{new Date(report.createdAt * 1000).toLocaleString()}</small>
                  </div>
                  <div className="admin-actions">
                    <Button
                      disabled={acting}
                      variant="quiet"
                      onClick={() =>
                        void performAction(
                          `/api/admin/reports/${encodeURIComponent(report.id)}/resolve`,
                          { status: 'dismissed' },
                          'Report dismissed.',
                        )
                      }
                    >
                      Dismiss
                    </Button>
                    <Button
                      disabled={acting}
                      onClick={() =>
                        void performAction(
                          `/api/admin/reports/${encodeURIComponent(report.id)}/resolve`,
                          { status: 'actioned' },
                          'Report marked actioned.',
                        )
                      }
                    >
                      Mark actioned
                    </Button>
                  </div>
                </article>
              ))
            ) : (
              <p>No open reports.</p>
            )}
          </div>
        )}
        {tab === 'photos' && (
          <div className="admin-list">
            <h2>Photo review</h2>
            {photos.isLoading ? (
              <Skeleton shape="text" />
            ) : photos.isError ? (
              <Toast tone="error">{photos.error.message}</Toast>
            ) : photos.data?.photos.length ? (
              photos.data.photos.map((photo) => (
                <article className="admin-photo" key={photo.id}>
                  <Image
                    src={photo.imageUrl}
                    alt={`Pending profile photo for ${photo.email}`}
                    width={320}
                    height={400}
                    unoptimized
                  />
                  <div>
                    <h3>{photo.email}</h3>
                    <p>Submitted {new Date(photo.createdAt * 1000).toLocaleString()}</p>
                    <div className="admin-actions">
                      <Button
                        disabled={acting}
                        onClick={() =>
                          void performAction(
                            `/api/admin/photos/${encodeURIComponent(photo.id)}/moderate`,
                            { status: 'approved' },
                            'Photo approved.',
                          )
                        }
                      >
                        Approve
                      </Button>
                      <Button
                        disabled={acting}
                        variant="destructive"
                        onClick={() =>
                          void performAction(
                            `/api/admin/photos/${encodeURIComponent(photo.id)}/moderate`,
                            { status: 'rejected' },
                            'Photo rejected.',
                          )
                        }
                      >
                        Reject
                      </Button>
                    </div>
                  </div>
                </article>
              ))
            ) : (
              <p>No photos are waiting for review.</p>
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
            {users.isLoading ? (
              <Skeleton shape="text" />
            ) : users.isError ? (
              <Toast tone="error">{users.error.message}</Toast>
            ) : (
              users.data?.users.map((person) => (
                <article className="admin-user" key={person.id}>
                  <div>
                    <h3>{person.displayName || person.email}</h3>
                    <p>
                      {person.email} · {person.status}
                      {person.safetyHoldAt ? ' · safety hold' : ''}
                    </p>
                  </div>
                  <Button
                    disabled={acting}
                    variant={person.status === 'banned' ? 'quiet' : 'destructive'}
                    onClick={() =>
                      void performAction(
                        `/api/admin/users/${encodeURIComponent(person.id)}/status`,
                        { status: person.status === 'banned' ? 'active' : 'banned' },
                        person.status === 'banned' ? 'User unbanned.' : 'User banned.',
                      )
                    }
                  >
                    {person.status === 'banned' ? 'Unban' : 'Ban'}
                  </Button>
                </article>
              ))
            )}
          </div>
        )}
        {tab === 'audit' && (
          <div className="admin-list">
            <h2>Admin actions</h2>
            {audit.isLoading ? (
              <Skeleton shape="text" />
            ) : audit.isError ? (
              <Toast tone="error">{audit.error.message}</Toast>
            ) : audit.data?.actions.length ? (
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
                    {audit.data.actions.map((entry) => (
                      <tr key={entry.id}>
                        <td>{entry.action.replaceAll('.', ' ')}</td>
                        <td>{entry.actorEmail}</td>
                        <td>{entry.targetEmail ?? 'None'}</td>
                        <td>
                          <time dateTime={new Date(entry.createdAt * 1000).toISOString()}>
                            {new Date(entry.createdAt * 1000).toLocaleString()}
                          </time>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>No admin actions recorded.</p>
            )}
          </div>
        )}
      </section>
    </main>
  )
}
