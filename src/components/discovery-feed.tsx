'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { z } from 'zod'
import LoadingIndicator from './loading-indicator'

const feedSchema = z.object({
  candidates: z.array(
    z.object({
      id: z.string().uuid(),
      displayName: z.string(),
      age: z.number().int().min(18),
      emailVerified: z.boolean(),
      gender: z.string(),
      bio: z.string().nullable(),
      location: z.object({
        cityName: z.string(),
        stateName: z.string().nullable(),
        countryName: z.string(),
      }),
      photos: z.array(
        z.object({
          id: z.string().uuid(),
          position: z.number().int().nonnegative(),
          width: z.number().int().positive(),
          height: z.number().int().positive(),
          url: z.string().url(),
          thumbnailUrl: z.string().url(),
        }),
      ),
      reasons: z.array(z.string()),
      intent: z.string(),
      intentNote: z.string().nullable(),
      distanceBand: z.string(),
    }),
  ),
})

const feedAccessErrorSchema = z.object({
  redirectTo: z.enum(['/onboarding', '/?error=account-unavailable']).optional(),
})

type Candidate = z.infer<typeof feedSchema>['candidates'][number]
type SwipeAction = 'like' | 'pass'

function intentLabel(intent: string): string {
  const labels: Record<string, string> = {
    tonight: 'Tonight',
    this_week: 'This week',
    flexible: 'I’m flexible',
    ongoing_casual: 'Something ongoing',
  }
  return labels[intent] ?? 'Open to meeting'
}

async function responseMessage(response: Response, fallback: string): Promise<string> {
  const body = (await response.json().catch(() => null)) as {
    error?: string
    requestId?: string
  } | null
  if (!body?.error) return fallback
  return body.requestId ? `${body.error} Reference: ${body.requestId}` : body.error
}

export default function DiscoveryFeed() {
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isResponding, setIsResponding] = useState(false)
  const [isOnline, setIsOnline] = useState(true)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [lastSwipe, setLastSwipe] = useState<Candidate | null>(null)
  const [newMatch, setNewMatch] = useState<{ candidate: Candidate; matchId: string } | null>(null)

  const loadFeed = useCallback(async () => {
    setIsLoading(true)
    setError('')
    try {
      const response = await fetch('/api/feed?limit=20', { cache: 'no-store' })
      if (!response.ok) {
        const accessError = feedAccessErrorSchema.safeParse(
          await response
            .clone()
            .json()
            .catch(() => null),
        )
        if (response.status === 403 && accessError.success && accessError.data.redirectTo) {
          window.location.assign(accessError.data.redirectTo)
          return
        }
        throw new Error(await responseMessage(response, 'The discovery feed could not load.'))
      }
      const feed = feedSchema.parse(await response.json())
      setCandidates(feed.candidates)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The discovery feed could not load.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadFeed()
    const updateOnline = () => setIsOnline(navigator.onLine)
    updateOnline()
    window.addEventListener('online', updateOnline)
    window.addEventListener('offline', updateOnline)
    return () => {
      window.removeEventListener('online', updateOnline)
      window.removeEventListener('offline', updateOnline)
    }
  }, [loadFeed])

  async function respond(action: SwipeAction) {
    const candidate = candidates[0]
    if (!candidate || isResponding || !isOnline) return

    setIsResponding(true)
    setError('')
    setFeedback('')
    try {
      const response = await fetch('/api/swipes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetId: candidate.id, action }),
      })
      if (!response.ok) {
        throw new Error(await responseMessage(response, 'Your response could not be sent.'))
      }
      const result = z
        .object({ matched: z.boolean(), matchId: z.string().uuid().optional() })
        .parse(await response.json())
      setCandidates((current) => current.filter((item) => item.id !== candidate.id))
      setLastSwipe(result.matched ? null : candidate)
      if (result.matched && result.matchId) {
        setNewMatch({ candidate, matchId: result.matchId })
      } else if (action === 'like') {
        setFeedback('Like sent. If they like you back, you’ll match.')
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Your response could not be sent.')
    } finally {
      setIsResponding(false)
    }
  }

  async function rewindLastSwipe() {
    if (!lastSwipe || isResponding || !isOnline) return
    setIsResponding(true)
    setError('')
    setFeedback('')
    try {
      const response = await fetch('/api/swipes/rewind', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetId: lastSwipe.id }),
      })
      if (!response.ok) {
        throw new Error(await responseMessage(response, 'Your last response could not be rewound.'))
      }
      setLastSwipe(null)
      await loadFeed()
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Your last response could not be rewound.',
      )
    } finally {
      setIsResponding(false)
    }
  }

  const candidate = candidates[0]

  return (
    <section className="discovery-feed" aria-label="Ranked profile discovery">
      <header className="discovery-feed-heading">
        <div>
          <p className="home-eyebrow">Picked for your rhythm</p>
          <h1>Meet with clarity.</h1>
          <p>Profiles are ordered by your preferences and Cherryy’s matching signals.</p>
        </div>
        <p className="discovery-feed-count" aria-live="polite">
          {candidates.length ? `${candidates.length} in this round` : 'Your next introduction'}
        </p>
      </header>

      {!isOnline && (
        <p className="discovery-feed-message" role="status">
          You’re offline. Reconnect to load profiles or send a response.
        </p>
      )}
      {lastSwipe && (
        <button
          className="discovery-pass"
          type="button"
          disabled={isResponding || !isOnline}
          onClick={() => void rewindLastSwipe()}
        >
          {isResponding ? 'Rewinding…' : 'Undo last response'}
        </button>
      )}
      {error && (
        <div className="discovery-feed-empty" role="alert">
          <h2>The feed couldn’t load.</h2>
          <p>{error}</p>
          <p>
            This is a request error. If there are no eligible profiles, Cherryy will show an empty
            state instead.
          </p>
          <button
            aria-busy={isLoading}
            className="home-action"
            disabled={isLoading}
            type="button"
            onClick={() => void loadFeed()}
          >
            {isLoading && <LoadingIndicator label="Loading profiles…" variant="inline" />}
            {isLoading ? 'Loading profiles…' : 'Try again'}
          </button>
        </div>
      )}
      {isLoading && !error && (
        <LoadingIndicator
          label="Finding profiles that fit your radius and rhythm…"
          variant="feed"
        />
      )}
      {!isLoading && !error && !candidate && (
        <div className="discovery-feed-empty">
          <h2>No profiles are available yet.</h2>
          <p>
            This is a normal empty state, not a loading error. Profiles appear when eligible people
            finish setup and match your preferences.
          </p>
          <div className="discovery-feed-actions">
            <button
              aria-busy={isLoading}
              className="home-action"
              disabled={isLoading}
              type="button"
              onClick={() => void loadFeed()}
            >
              {isLoading && <LoadingIndicator label="Loading profiles…" variant="inline" />}
              {isLoading ? 'Loading profiles…' : 'Refresh profiles'}
            </button>
            <Link className="profile-back" href="/profile/edit">
              Update preferences
            </Link>
            <Link className="profile-back" href="/matches">
              Open chats
            </Link>
          </div>
        </div>
      )}
      {!isLoading && !error && candidate && (
        <article className="discovery-profile">
          <div className="discovery-profile-photo">
            {candidate.photos[0] ? (
              <Image
                src={candidate.photos[0].url}
                alt={`${candidate.displayName}'s profile`}
                fill
                priority
                sizes="(max-width: 700px) 100vw, 46rem"
                unoptimized
              />
            ) : (
              <p>Photos are being prepared.</p>
            )}
            <div className="discovery-profile-name">
              <h2>
                {candidate.displayName}, {candidate.age}
              </h2>
              {candidate.emailVerified && <span>Email verified</span>}
            </div>
            <span className="discovery-intent-tape">{intentLabel(candidate.intent)}</span>
          </div>
          <div className="discovery-profile-details">
            <p className="discovery-profile-location">
              {[
                candidate.location.cityName,
                candidate.location.stateName,
                candidate.location.countryName,
              ]
                .filter(Boolean)
                .join(', ')}
              <span>{candidate.distanceBand}</span>
            </p>
            {candidate.bio && <p className="discovery-profile-bio">{candidate.bio}</p>}
            {candidate.intentNote && (
              <p className="discovery-profile-intent">{candidate.intentNote}</p>
            )}
            {candidate.reasons.length > 0 && (
              <p className="discovery-profile-reasons">
                A good fit: {candidate.reasons.slice(0, 3).join(', ')}
              </p>
            )}
          </div>
          <div className="discovery-feed-actions">
            <button
              aria-busy={isResponding}
              className="discovery-pass"
              type="button"
              disabled={isResponding || !isOnline}
              onClick={() => void respond('pass')}
            >
              {isResponding && <LoadingIndicator label="Sending your response…" variant="inline" />}
              {isResponding ? 'Sending…' : 'Pass'}
            </button>
            <button
              aria-busy={isResponding}
              className="home-action"
              type="button"
              disabled={isResponding || !isOnline}
              onClick={() => void respond('like')}
            >
              {isResponding && <LoadingIndicator label="Sending your response…" variant="inline" />}
              {isResponding ? 'Sending…' : 'Send like'}
            </button>
          </div>
          {isResponding && <LoadingIndicator label="Sending your response…" variant="inline" />}
        </article>
      )}
      {feedback && (
        <p className="discovery-feed-message" role="status">
          {feedback}
        </p>
      )}
      {newMatch && (
        <section className="discovery-match-note" aria-labelledby="discovery-match-title">
          <p className="home-eyebrow">The feeling is mutual</p>
          <h2 id="discovery-match-title">You and {newMatch.candidate.displayName} matched.</h2>
          <div className="discovery-feed-actions">
            <Link className="home-action" href={`/chat/${newMatch.matchId}`}>
              Start your chat
            </Link>
            <button className="discovery-pass" type="button" onClick={() => setNewMatch(null)}>
              Back to profiles
            </button>
          </div>
        </section>
      )}
    </section>
  )
}
