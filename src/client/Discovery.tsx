import { useEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react'
import Image from 'next/image'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { Button, DuotonePhoto, EmptyState, IntentTape, Skeleton, Toast } from './design/primitives'
import { useAuth } from './AuthProvider'
import EmailVerifiedBadge from '../components/email-verified-badge'
import LocationPicker from './LocationPicker'
import { reportReasonSchema, type ReportReason } from '../shared/enums'

const profileReportReasons: ReadonlyArray<readonly [ReportReason, string]> = [
  ['underage', 'Underage'],
  ['harassment', 'Harassment'],
  ['fake_profile', 'Fake profile'],
  ['scam', 'Scam'],
  ['explicit_content', 'Explicit content'],
  ['other', 'Other'],
]

interface DiscoveryPhoto {
  id: string
  position: number
  width: number
  height: number
  url: string
  thumbnailUrl: string
}

interface Candidate {
  id: string
  displayName: string
  age: number
  emailVerified: boolean
  gender: string
  bio: string | null
  location: { cityName: string; countryName: string; [key: string]: unknown }
  photos: DiscoveryPhoto[]
  reasons: string[]
  intent: string
  intentNote: string | null
  distanceBand: string
}

const EMPTY_CANDIDATES: Candidate[] = []

interface FeedResponse {
  candidates: Candidate[]
}

interface MatchItem {
  id: string
  createdAt: number
  isNew: boolean
  displayName: string
  age: number
  emailVerified: boolean
  photoUrl: string | null
  lastMessage: string | null
  lastMessageAt: number | null
  unread: boolean
}

interface MatchesResponse {
  matches: MatchItem[]
}

interface SwipeResponse {
  matched: boolean
  matchId?: string
  idempotent?: boolean
}

const feedKey = ['feed'] as const
const matchesKey = ['matches'] as const

function useDialogFocus(onClose: () => void): RefObject<HTMLElement | null> {
  const dialogRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const dialog = dialogRef.current
    const focusable = () =>
      dialog?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )
    focusable()?.[0]?.focus()
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const items = focusable()
      if (!items?.length) return
      if (event.shiftKey && document.activeElement === items[0]) {
        event.preventDefault()
        items[items.length - 1]?.focus()
      } else if (!event.shiftKey && document.activeElement === items[items.length - 1]) {
        event.preventDefault()
        items[0]?.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previous?.focus()
    }
  }, [])
  return dialogRef
}

async function fetchFeed(): Promise<FeedResponse> {
  const response = await fetch('/api/feed?limit=20')
  if (!response.ok) throw new Error(await responseError(response, 'The feed could not load.'))
  return response.json() as Promise<FeedResponse>
}

async function fetchMatches(): Promise<MatchesResponse> {
  const response = await fetch('/api/matches')
  if (!response.ok) throw new Error(await responseError(response, 'Your matches could not load.'))
  return response.json() as Promise<MatchesResponse>
}

async function responseError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string }
    return body.error ?? fallback
  } catch {
    return fallback
  }
}

async function sendSwipe(input: {
  targetId: string
  action: 'like' | 'pass'
}): Promise<SwipeResponse> {
  const response = await fetch('/api/swipes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!response.ok)
    throw new Error(await responseError(response, 'Your response could not be sent.'))
  return response.json() as Promise<SwipeResponse>
}

function preloadPhotos(candidates: Candidate[]) {
  for (const candidate of candidates.slice(0, 5)) {
    for (const photo of candidate.photos) {
      for (const src of [photo.thumbnailUrl, photo.url]) {
        const image = new Image()
        image.src = src
      }
    }
  }
}

function MatchMoment({
  candidate,
  ownPhoto,
  onClose,
}: {
  candidate: Candidate
  ownPhoto: string | null
  onClose: () => void
}) {
  const photo = candidate.photos[0]
  const dialogRef = useDialogFocus(onClose)
  return (
    <div className="discovery-match-backdrop" role="presentation" onClick={onClose}>
      <section
        className="discovery-match-moment"
        role="dialog"
        aria-modal="true"
        aria-labelledby="match-heading"
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="discovery-match-portraits" aria-hidden="true">
          {ownPhoto ? (
            <Image
              className="discovery-match-photo discovery-match-photo--you"
              src={ownPhoto}
              alt=""
              width={320}
              height={400}
              unoptimized
            />
          ) : (
            <div className="discovery-match-photo discovery-match-photo--you" />
          )}
          {photo && (
            <Image
              className="discovery-match-photo discovery-match-photo--them"
              src={photo.url}
              alt=""
              width={photo.width}
              height={photo.height}
              unoptimized
            />
          )}
          <span className="discovery-match-spark" />
        </div>
        <p className="cherry-kicker">The feeling is mutual</p>
        <h2 id="match-heading">You and {candidate.displayName} like each other.</h2>
        <p>Take a moment. Say what you’re both up for.</p>
        <Button onClick={onClose}>Keep discovering</Button>
      </section>
    </div>
  )
}

function ProfileSheet({
  candidate,
  onClose,
  onReported,
}: {
  candidate: Candidate
  onClose: () => void
  onReported: (message: string) => void
}) {
  const [activePhoto, setActivePhoto] = useState(0)
  const [original, setOriginal] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [reportReason, setReportReason] = useState<ReportReason>('other')
  const [reportDetails, setReportDetails] = useState('')
  const [feedback, setFeedback] = useState('')
  const queryClient = useQueryClient()
  const photo = candidate.photos[activePhoto]
  const dialogRef = useDialogFocus(onClose)

  async function submitReport() {
    const response = await fetch('/api/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetId: candidate.id,
        reason: reportReason,
        details: reportDetails,
      }),
    })
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null
      throw new Error(body?.error ?? 'The report could not be sent.')
    }
    await queryClient.invalidateQueries({ queryKey: feedKey })
    onReported('Your report was sent to our safety team.')
    onClose()
  }

  async function blockCandidate() {
    const response = await fetch(`/api/users/${encodeURIComponent(candidate.id)}/block`, {
      method: 'POST',
    })
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null
      throw new Error(body?.error ?? 'This person could not be blocked.')
    }
    await queryClient.invalidateQueries({ queryKey: feedKey })
    await queryClient.invalidateQueries({ queryKey: matchesKey })
    onClose()
  }

  return (
    <div className="discovery-sheet-backdrop" role="presentation" onClick={onClose}>
      <section
        className="discovery-detail-sheet cherry-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="detail-heading"
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          className="discovery-sheet-close"
          type="button"
          onClick={onClose}
          aria-label="Close profile details"
        >
          Close
        </button>
        <div className="discovery-detail-photo">
          {photo ? (
            <figure className={`cherry-photo ${original ? 'is-original' : ''}`}>
              <Image
                src={original ? photo.url : photo.thumbnailUrl}
                alt={`${candidate.displayName}, photo ${activePhoto + 1}`}
                width={photo.width}
                height={photo.height}
                unoptimized
              />
              <button
                className="cherry-photo-toggle"
                type="button"
                aria-pressed={original}
                onClick={() => setOriginal((value) => !value)}
              >
                {original ? 'Duotone' : 'Original color'}
              </button>
            </figure>
          ) : (
            <div className="discovery-no-photo">Photo unavailable</div>
          )}
          {candidate.photos.length > 1 && (
            <nav className="discovery-photo-nav" aria-label="Profile photos">
              {candidate.photos.map((item, index) => (
                <button
                  type="button"
                  key={item.id}
                  aria-label={`Show photo ${index + 1}`}
                  aria-current={index === activePhoto}
                  onClick={() => {
                    setActivePhoto(index)
                    setOriginal(false)
                  }}
                />
              ))}
            </nav>
          )}
        </div>
        <div className="discovery-detail-copy">
          <IntentTape>
            {candidate.intentNote || `${candidate.intent.replaceAll('_', ' ')}`}
          </IntentTape>
          <h2 id="detail-heading">
            {candidate.displayName}, {candidate.age}
            {candidate.emailVerified && <EmailVerifiedBadge />}
          </h2>
          <p className="discovery-location">
            {candidate.location.cityName}, {candidate.location.countryName} ·{' '}
            {candidate.distanceBand}
          </p>
          {candidate.bio && <p className="discovery-bio">{candidate.bio}</p>}
          <section aria-labelledby="why-heading">
            <h3 id="why-heading">Why you match</h3>
            <ul>
              {candidate.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </section>
          <section className="discovery-safety-actions" aria-label="Profile safety">
            {feedback && <p role="status">{feedback}</p>}
            {!reporting ? (
              <Button variant="quiet" onClick={() => setReporting(true)}>
                Report profile
              </Button>
            ) : (
              <div className="discovery-report-form">
                <label htmlFor="profile-report-reason">What happened?</label>
                <select
                  id="profile-report-reason"
                  value={reportReason}
                  onChange={(event) =>
                    setReportReason(reportReasonSchema.parse(event.target.value))
                  }
                >
                  {profileReportReasons.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <label htmlFor="profile-report-details">Details (optional)</label>
                <textarea
                  id="profile-report-details"
                  maxLength={2000}
                  value={reportDetails}
                  onChange={(event) => setReportDetails(event.target.value)}
                />
                <Button
                  onClick={() =>
                    void submitReport().catch((error: unknown) =>
                      setFeedback(
                        error instanceof Error ? error.message : 'The report could not be sent.',
                      ),
                    )
                  }
                >
                  Send report
                </Button>
                <Button variant="quiet" onClick={() => setReporting(false)}>
                  Cancel
                </Button>
              </div>
            )}
            <Button
              variant="destructive"
              onClick={() => {
                if (!window.confirm('Block this person? Neither of you will see the other again.'))
                  return
                void blockCandidate().catch((error: unknown) =>
                  setFeedback(
                    error instanceof Error ? error.message : 'This person could not be blocked.',
                  ),
                )
              }}
            >
              Block person
            </Button>
          </section>
        </div>
      </section>
    </div>
  )
}

function TravelLocationSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const dialogRef = useDialogFocus(onClose)
  return (
    <div className="discovery-sheet-backdrop" role="presentation" onClick={onClose}>
      <section
        className="discovery-travel-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="travel-heading"
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <h2 id="travel-heading">Set a travel location</h2>
          <Button variant="quiet" onClick={onClose}>
            Close
          </Button>
        </header>
        <LocationPicker
          travelModeOnly
          onSelect={async () => {
            await onSaved()
            onClose()
          }}
        />
      </section>
    </div>
  )
}

function DiscoveryCard({
  candidate,
  active,
  disabled,
  onDetails,
  onSwipe,
}: {
  candidate: Candidate
  active: boolean
  disabled: boolean
  onDetails: () => void
  onSwipe: (action: 'like' | 'pass') => void
}) {
  const [drag, setDrag] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const start = useRef<{ x: number; y: number } | null>(null)
  const photo = candidate.photos[0]
  function pointerDown(event: PointerEvent<HTMLElement>) {
    if (!active || disabled || (event.target as HTMLElement).closest('button')) return
    start.current = { x: event.clientX - drag.x, y: event.clientY - drag.y }
    setDragging(true)
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function pointerMove(event: PointerEvent<HTMLElement>) {
    if (!start.current) return
    const x = event.clientX - start.current.x
    const y = event.clientY - start.current.y
    setDrag({ x, y })
  }
  function pointerUp() {
    if (!start.current) return
    start.current = null
    setDragging(false)
    if (Math.abs(drag.x) > 100) {
      onSwipe(drag.x > 0 ? 'like' : 'pass')
    } else {
      setDrag({ x: 0, y: 0 })
    }
  }
  return (
    <article
      className={`discovery-card ${active ? 'is-active' : ''}`}
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={pointerUp}
      onPointerCancel={() => {
        start.current = null
        setDragging(false)
        setDrag({ x: 0, y: 0 })
      }}
      style={{
        transform: `translate3d(${drag.x}px, ${drag.y}px, 0) rotate(${drag.x * 0.045}deg)`,
        transition: dragging ? 'none' : undefined,
      }}
      aria-label={`Profile for ${candidate.displayName}, ${candidate.age}`}
    >
      {photo ? (
        <DuotonePhoto
          src={photo.thumbnailUrl}
          alt={`${candidate.displayName}'s profile photo`}
          className="discovery-card-photo"
          width={photo.width}
          height={photo.height}
        />
      ) : (
        <div className="discovery-no-photo">Photo unavailable</div>
      )}
      <div className="discovery-card-overlay">
        <IntentTape>{candidate.intentNote || candidate.intent.replaceAll('_', ' ')}</IntentTape>
        <h2>
          {candidate.displayName}
          <span>, {candidate.age}</span>
          {candidate.emailVerified && <EmailVerifiedBadge />}
        </h2>
        <p>
          {candidate.location.cityName} · {candidate.distanceBand}
        </p>
      </div>
      <button className="discovery-card-detail" type="button" onClick={onDetails}>
        Profile details
      </button>
    </article>
  )
}

export function DiscoveryExperience() {
  const queryClient = useQueryClient()
  const { signOut, countryNotice } = useAuth()
  const navigate = useNavigate()
  const [selected, setSelected] = useState<Candidate | null>(null)
  const [matched, setMatched] = useState<Candidate | null>(null)
  const [message, setMessage] = useState('')
  const [notice, setNotice] = useState('')
  const [online, setOnline] = useState(navigator.onLine)
  const [waitingLong, setWaitingLong] = useState(false)
  const [undoAvailable, setUndoAvailable] = useState(false)
  const [undoConsumed, setUndoConsumed] = useState(false)
  const [travelPickerOpen, setTravelPickerOpen] = useState(false)
  const [wideningDistance, setWideningDistance] = useState(false)
  const undoUsed = useRef(false)
  const lastPassId = useRef<string | null>(null)
  const feed = useQuery({
    queryKey: feedKey,
    queryFn: fetchFeed,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    retry: 1,
  })
  const candidates = useMemo(() => feed.data?.candidates ?? EMPTY_CANDIDATES, [feed.data])
  const top = candidates[0]
  const swipe = useMutation({
    mutationFn: sendSwipe,
    onMutate: async ({ targetId, action }) => {
      await queryClient.cancelQueries({ queryKey: feedKey })
      const previous = queryClient.getQueryData<FeedResponse>(feedKey)
      const candidate = previous?.candidates.find((item) => item.id === targetId) ?? null
      if (action === 'pass' && candidate && !undoUsed.current) {
        lastPassId.current = targetId
        sessionStorage.setItem('cherry-last-pass-id', targetId)
        setUndoAvailable(true)
      }
      queryClient.setQueryData<FeedResponse>(feedKey, (current) => ({
        candidates: current?.candidates.filter((item) => item.id !== targetId) ?? [],
      }))
      return { previous, candidate }
    },
    onSuccess: (result, _variables, context) => {
      if (result.matched && context?.candidate) {
        if (result.matchId) sessionStorage.setItem(`cherry-seen-match:${result.matchId}`, '1')
        setMatched(context.candidate)
        void queryClient.invalidateQueries({ queryKey: matchesKey })
      }
      if (context?.previous?.candidates.length && context.previous.candidates.length <= 10) {
        void queryClient.invalidateQueries({ queryKey: feedKey })
      }
    },
    onError: (error, variables, context) => {
      if (context?.previous) queryClient.setQueryData(feedKey, context.previous)
      if (
        variables.action === 'pass' &&
        context?.candidate &&
        context.previous?.candidates.some((item) => item.id === context.candidate?.id)
      ) {
        lastPassId.current = null
        setUndoAvailable(false)
        sessionStorage.removeItem('cherry-last-pass-id')
      }
      setMessage(
        error instanceof Error ? error.message : 'Your response could not be sent. Try again.',
      )
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: feedKey })
    },
  })

  useEffect(() => {
    const timer = window.setTimeout(() => {
      undoUsed.current = sessionStorage.getItem('cherry-pass-undo-used') === '1'
      lastPassId.current = sessionStorage.getItem('cherry-last-pass-id')
      setUndoConsumed(undoUsed.current)
      setUndoAvailable(Boolean(lastPassId.current) && !undoUsed.current)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    const onlineHandler = () => setOnline(true)
    const offlineHandler = () => setOnline(false)
    window.addEventListener('online', onlineHandler)
    window.addEventListener('offline', offlineHandler)
    return () => {
      window.removeEventListener('online', onlineHandler)
      window.removeEventListener('offline', offlineHandler)
    }
  }, [])

  useEffect(() => {
    if (!feed.isLoading) return
    const timer = window.setTimeout(() => setWaitingLong(true), 2500)
    return () => window.clearTimeout(timer)
  }, [feed.isLoading])

  useEffect(() => {
    if (candidates.length) preloadPhotos(candidates)
  }, [candidates])

  const visible = useMemo(() => candidates.slice(0, 3), [candidates])
  const matches = useQuery({
    queryKey: matchesKey,
    queryFn: fetchMatches,
    staleTime: 15_000,
    refetchInterval: 15_000,
  })
  const ownProfile = useQuery({
    queryKey: ['my-profile'],
    queryFn: async () => {
      const response = await fetch('/api/onboarding/profile')
      if (!response.ok) return null
      const body = (await response.json()) as {
        profile?: { photos?: Array<{ url: string; thumbnailUrl: string }> }
      }
      return body.profile ?? null
    },
    staleTime: 60_000,
  })
  const nextMatch = matches.data?.matches.find((item) => item.isNew)

  useEffect(() => {
    if (!nextMatch || matched) return
    const key = `cherry-seen-match:${nextMatch.id}`
    if (sessionStorage.getItem(key)) return
    sessionStorage.setItem(key, '1')
    const candidate: Candidate = {
      id: nextMatch.id,
      displayName: nextMatch.displayName,
      age: nextMatch.age,
      gender: '',
      intent: 'flexible',
      intentNote: null,
      distanceBand: '',
      location: { cityName: '', countryName: '' },
      photos: nextMatch.photoUrl
        ? [
            {
              id: nextMatch.id,
              position: 0,
              url: nextMatch.photoUrl,
              thumbnailUrl: nextMatch.photoUrl,
            },
          ]
        : [],
      reasons: [],
      bio: null,
    }
    const timer = window.setTimeout(() => setMatched(candidate), 0)
    return () => window.clearTimeout(timer)
  }, [nextMatch, matched])

  async function act(action: 'like' | 'pass') {
    if (!top || swipe.isPending) return
    if (!online) {
      setMessage('You’re offline. Reconnect before sending a response.')
      return
    }
    await swipe.mutateAsync({ targetId: top.id, action })
  }

  async function undo() {
    if (!lastPassId.current || undoUsed.current || !online) return
    try {
      const response = await fetch(`/api/swipes/${encodeURIComponent(lastPassId.current)}`, {
        method: 'DELETE',
      })
      if (!response.ok)
        throw new Error(await responseError(response, 'That pass could not be undone.'))
      undoUsed.current = true
      lastPassId.current = null
      setUndoConsumed(true)
      setUndoAvailable(false)
      sessionStorage.setItem('cherry-pass-undo-used', '1')
      sessionStorage.removeItem('cherry-last-pass-id')
      await queryClient.invalidateQueries({ queryKey: feedKey })
      setNotice('Your last pass is undone.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'That pass could not be undone.')
    }
  }

  async function widenDistance() {
    if (!online || wideningDistance) return
    setWideningDistance(true)
    setMessage('')
    try {
      const response = await fetch('/api/me/discovery/widen-radius', { method: 'POST' })
      if (!response.ok)
        throw new Error(
          await responseError(response, 'Your discovery distance could not be widened.'),
        )
      const body = (await response.json()) as { maxDistanceKm: number }
      await queryClient.invalidateQueries({ queryKey: feedKey })
      setNotice(`Your discovery distance is now ${body.maxDistanceKm} km.`)
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : 'Your discovery distance could not be widened.',
      )
    } finally {
      setWideningDistance(false)
    }
  }

  return (
    <main className="discovery-shell">
      <header className="discovery-header">
        <Link className="cherry-wordmark" to="/app">
          Cherryy
        </Link>
        <nav aria-label="Main navigation">
          <Link aria-current="page" to="/app">
            Discover
          </Link>
          <Link to="/matches">
            Matches
            {Boolean(matches.data?.matches.some((item) => item.unread)) && (
              <span className="discovery-unread-nav" aria-label="Unread messages" />
            )}
          </Link>
        </nav>
        <p className={`discovery-network ${online ? 'is-online' : 'is-offline'}`} role="status">
          {online ? 'Online' : 'Offline'}
        </p>
        <Button
          variant="quiet"
          onClick={() => {
            void signOut()
              .then(() => navigate('/', { replace: true }))
              .catch((error: unknown) =>
                setMessage(error instanceof Error ? error.message : 'You could not be signed out.'),
              )
          }}
        >
          Sign out
        </Button>
      </header>
      <section className="discovery-intro">
        <div>
          <p className="cherry-kicker">A little closer</p>
          <h1>Meet with clarity.</h1>
        </div>
        {undoAvailable && !undoConsumed && (
          <Button variant="quiet" disabled={!online} onClick={() => void undo()}>
            Undo last pass
          </Button>
        )}
      </section>

      {!online && (
        <Toast tone="error">
          You’re offline. Your feed stays here, but responses need a connection.
        </Toast>
      )}
      {countryNotice && <Toast tone="error">{countryNotice}</Toast>}
      {feed.isLoading && (
        <div className="discovery-loading" aria-label="Loading profiles">
          <Skeleton shape="photo" className="discovery-card-skeleton" />
          <p>
            {waitingLong
              ? 'Still looking. This can take a moment on a slow connection…'
              : 'Finding people who fit your radius and rhythm…'}
          </p>
        </div>
      )}
      {notice && (
        <div className="discovery-feedback">
          <Toast>{notice}</Toast>
          <Button variant="quiet" onClick={() => setNotice('')}>
            Dismiss
          </Button>
        </div>
      )}
      {feed.isError && !feed.data && (
        <section className="discovery-error" role="alert">
          <h2>Your feed did not load.</h2>
          <p>{feed.error.message} Check your connection, then try again.</p>
          <Button onClick={() => void feed.refetch()}>Try again</Button>
        </section>
      )}
      {!feed.isLoading && !feed.isError && !top && (
        <EmptyState
          heading="That’s everyone for now."
          action={
            <div className="discovery-empty-actions">
              <Button disabled={!online || wideningDistance} onClick={() => void widenDistance()}>
                {wideningDistance ? 'Widening distance…' : 'Widen my distance'}
              </Button>
              <Button variant="quiet" disabled={!online} onClick={() => setTravelPickerOpen(true)}>
                Set a travel location
              </Button>
              <Link className="cherry-button cherry-button--quiet" to="/matches">
                See your matches
              </Link>
            </div>
          }
        >
          Widen your distance or turn on travel mode to meet people in another city.
        </EmptyState>
      )}
      {top && (
        <section className="discovery-stage" aria-label="Profile discovery deck">
          <div className="discovery-deck" aria-live="polite">
            {[...visible].reverse().map((candidate) => (
              <DiscoveryCard
                key={candidate.id}
                candidate={candidate}
                active={candidate.id === top.id}
                disabled={swipe.isPending}
                onDetails={() => setSelected(candidate)}
                onSwipe={(action) => void act(action)}
              />
            ))}
          </div>
          <div className="discovery-actions">
            <Button
              variant="quiet"
              disabled={swipe.isPending || !online}
              onClick={() => void act('pass')}
            >
              Pass
            </Button>
            <Button disabled={swipe.isPending || !online} onClick={() => void act('like')}>
              {swipe.isPending ? 'Sending…' : 'Send like'}
            </Button>
          </div>
          <button type="button" className="discovery-why-link" onClick={() => setSelected(top)}>
            Why you match
          </button>
          {swipe.isPending && (
            <p className="discovery-slow-note" role="status">
              Sending your response…
            </p>
          )}
          {swipe.isError && <Toast tone="error">{swipe.error.message}</Toast>}
        </section>
      )}
      {message && (
        <div className="discovery-feedback">
          <Toast tone="error">{message}</Toast>
          <Button variant="quiet" onClick={() => setMessage('')}>
            Dismiss
          </Button>
        </div>
      )}
      {selected && (
        <ProfileSheet
          candidate={selected}
          onClose={() => setSelected(null)}
          onReported={setNotice}
        />
      )}
      {travelPickerOpen && (
        <TravelLocationSheet
          onClose={() => setTravelPickerOpen(false)}
          onSaved={async () => {
            await queryClient.invalidateQueries({ queryKey: feedKey })
            setNotice('Travel location saved. Your feed is refreshing.')
          }}
        />
      )}
      {matched && (
        <MatchMoment
          candidate={matched}
          ownPhoto={ownProfile.data?.photos?.[0]?.url ?? null}
          onClose={() => setMatched(null)}
        />
      )}
    </main>
  )
}

export function MatchesScreen() {
  const { signOut } = useAuth()
  const navigate = useNavigate()
  const [signOutError, setSignOutError] = useState('')
  const [matched, setMatched] = useState<Candidate | null>(null)
  const matches = useQuery({
    queryKey: matchesKey,
    queryFn: fetchMatches,
    staleTime: 15_000,
    refetchInterval: 15_000,
  })
  const ownProfile = useQuery({
    queryKey: ['my-profile'],
    queryFn: async () => {
      const response = await fetch('/api/onboarding/profile')
      if (!response.ok) return null
      const body = (await response.json()) as {
        profile?: { photos?: Array<{ url: string; thumbnailUrl: string }> }
      }
      return body.profile ?? null
    },
    staleTime: 60_000,
  })
  const newMatch = matches.data?.matches.find((item) => item.isNew)
  useEffect(() => {
    if (!newMatch || matched || sessionStorage.getItem(`cherry-seen-match:${newMatch.id}`)) return
    sessionStorage.setItem(`cherry-seen-match:${newMatch.id}`, '1')
    const candidate: Candidate = {
      id: newMatch.id,
      displayName: newMatch.displayName,
      age: newMatch.age,
      gender: '',
      intent: 'flexible',
      intentNote: null,
      distanceBand: '',
      location: { cityName: '', countryName: '' },
      photos: newMatch.photoUrl
        ? [
            {
              id: newMatch.id,
              position: 0,
              url: newMatch.photoUrl,
              thumbnailUrl: newMatch.photoUrl,
            },
          ]
        : [],
      reasons: [],
      bio: null,
    }
    const timer = window.setTimeout(() => setMatched(candidate), 0)
    return () => window.clearTimeout(timer)
  }, [matched, newMatch])
  return (
    <main className="discovery-shell">
      <header className="discovery-header">
        <Link className="cherry-wordmark" to="/app">
          Cherryy
        </Link>
        <nav aria-label="Main navigation">
          <Link to="/app">Discover</Link>
          <Link aria-current="page" to="/matches">
            Matches
          </Link>
        </nav>
        <Button
          variant="quiet"
          onClick={() => {
            void signOut()
              .then(() => navigate('/', { replace: true }))
              .catch((error: unknown) =>
                setSignOutError(
                  error instanceof Error ? error.message : 'You could not be signed out.',
                ),
              )
          }}
        >
          Sign out
        </Button>
      </header>
      <section className="discovery-intro">
        <div>
          <p className="cherry-kicker">Mutual yes</p>
          <h1>Your matches.</h1>
        </div>
      </section>
      {signOutError && <Toast tone="error">{signOutError}</Toast>}
      {matches.isLoading && <p role="status">Loading your matches…</p>}
      {matches.isError && (
        <section role="alert">
          <p>Your matches could not load. Check your connection and try again.</p>
          <Button onClick={() => void matches.refetch()}>Try again</Button>
        </section>
      )}
      {!matches.isLoading && matches.data?.matches.length === 0 && (
        <EmptyState heading="No mutual likes yet.">
          Keep discovering. A good conversation starts with two yeses.
        </EmptyState>
      )}
      <ul className="matches-list">
        {matches.data?.matches.map((item) => (
          <li key={item.id}>
            <Link className="matches-row" to={`/chat/${encodeURIComponent(item.id)}`}>
              {item.photoUrl ? (
                <Image src={item.photoUrl} alt="" width={320} height={320} unoptimized />
              ) : (
                <span className="matches-avatar">{item.displayName.slice(0, 1)}</span>
              )}
              <span className="matches-copy">
                <strong>
                  {item.displayName}, {item.age}
                  {item.emailVerified && <EmailVerifiedBadge />}
                </strong>
                <span>{item.lastMessage ?? 'You both like each other. Start a conversation.'}</span>
              </span>
              <span className="matches-meta">
                {item.unread && <i className="matches-unread" aria-label="Unread message" />}
                {item.createdAt && (
                  <time
                    dateTime={new Date(item.lastMessageAt ?? item.createdAt * 1000).toISOString()}
                  >
                    {new Date(item.lastMessageAt ?? item.createdAt * 1000).toLocaleDateString()}
                  </time>
                )}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {matched && (
        <MatchMoment
          candidate={matched}
          ownPhoto={ownProfile.data?.photos?.[0]?.url ?? null}
          onClose={() => setMatched(null)}
        />
      )}
    </main>
  )
}
