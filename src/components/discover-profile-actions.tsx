'use client'

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { reportReasonSchema, type ReportReason } from '../shared/enums'
import type { DiscoverProfile } from '../shared/discover-ui'

const reportLabels: Record<ReportReason, string> = {
  underage: 'Under 18',
  harassment: 'Harassment',
  fake_profile: 'Fake profile',
  scam: 'Scam',
  explicit_content: 'Explicit content',
  other: 'Something else',
}

export default function DiscoverProfileActions({
  profile,
  matchedChatId,
  onLike,
  onBlock,
  onReport,
  onShare,
  children,
  likeLabel = 'Like',
}: {
  profile: DiscoverProfile
  matchedChatId?: string | null
  onLike: () => void
  onBlock: () => Promise<void>
  onReport: (reason: ReportReason, details: string) => Promise<void>
  onShare: () => Promise<void>
  children?: ReactNode
  likeLabel?: string
}) {
  const [dialog, setDialog] = useState(false)
  const [reason, setReason] = useState<ReportReason>('other')
  const [details, setDetails] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [success, setSuccess] = useState('')
  const dialogRef = useRef<HTMLDivElement>(null)
  const reportButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!dialog) return
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.querySelector<HTMLSelectElement>('select')?.focus()
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setDialog(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      previousFocus?.focus()
    }
  }, [dialog])

  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      await onReport(reportReasonSchema.parse(reason), details.trim())
      setSuccess('Report sent. The profile is hidden while we review it.')
      setDialog(false)
      setDetails('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The report could not be sent.')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function blockProfile() {
    if (
      !window.confirm(
        `Block ${profile.displayName}? They will no longer see you, and you will not see them.`,
      )
    ) {
      return
    }
    setError('')
    try {
      await onBlock()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The profile could not be blocked.')
    }
  }

  async function shareProfile() {
    setError('')
    try {
      await onShare()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The profile link could not be shared.')
    }
  }

  return (
    <div className="discover-profile-actions">
      {children}
      <button className="home-action" onClick={onLike} type="button">
        {likeLabel}
      </button>
      {matchedChatId ? (
        <Link className="home-action home-action-secondary" href={`/chat/${matchedChatId}`}>
          Chat
        </Link>
      ) : (
        <span className="discover-chat-lock">Chat opens after a mutual like</span>
      )}
      <details className="discover-profile-more">
        <summary aria-label={`More actions for ${profile.displayName}`}>More</summary>
        <div className="discover-profile-more-menu">
          <button onClick={shareProfile} type="button">
            Share profile
          </button>
          <button
            onClick={() => {
              setError('')
              setDialog(true)
            }}
            ref={reportButtonRef}
            type="button"
          >
            Report profile
          </button>
          <button onClick={blockProfile} type="button">
            Block profile
          </button>
        </div>
      </details>
      {success && (
        <p className="discover-success" role="status">
          {success}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {dialog && (
        <div
          className="discover-dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !isSubmitting) setDialog(false)
          }}
        >
          <div
            aria-labelledby="discover-report-title"
            aria-modal="true"
            className="discover-report-dialog"
            onKeyDown={(event) => {
              if (event.key !== 'Tab') return
              const focusable = Array.from(
                event.currentTarget.querySelectorAll<HTMLElement>(
                  'button:not([disabled]), select:not([disabled]), textarea:not([disabled])',
                ),
              )
              if (!focusable.length) return
              if (event.shiftKey && document.activeElement === focusable[0]) {
                event.preventDefault()
                focusable[focusable.length - 1].focus()
              } else if (
                !event.shiftKey &&
                document.activeElement === focusable[focusable.length - 1]
              ) {
                event.preventDefault()
                focusable[0].focus()
              }
            }}
            ref={dialogRef}
            role="dialog"
          >
            <p className="home-eyebrow">Help keep Cherryy safe</p>
            <h2 id="discover-report-title">Report {profile.displayName}</h2>
            <form onSubmit={submitReport}>
              <label htmlFor="discover-report-reason">What happened?</label>
              <select
                id="discover-report-reason"
                onChange={(event) => setReason(reportReasonSchema.parse(event.target.value))}
                value={reason}
              >
                {reportReasonSchema.options.map((option) => (
                  <option key={option} value={option}>
                    {reportLabels[option]}
                  </option>
                ))}
              </select>
              <label htmlFor="discover-report-details">Details (optional)</label>
              <textarea
                id="discover-report-details"
                maxLength={2000}
                onChange={(event) => setDetails(event.target.value)}
                value={details}
              />
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <div className="discover-dialog-actions">
                <button
                  className="home-action-secondary"
                  disabled={isSubmitting}
                  onClick={() => setDialog(false)}
                  type="button"
                >
                  Cancel
                </button>
                <button className="home-action" disabled={isSubmitting} type="submit">
                  {isSubmitting ? 'Sending...' : 'Send report'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
