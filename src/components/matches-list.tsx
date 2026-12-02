'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import EmailVerifiedBadge from './email-verified-badge'

interface MatchItem {
  id: string
  displayName: string
  emailVerified: boolean
  photoUrl: string | null
  lastMessage: string | null
  lastMessageAt: number
  unread: boolean
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string }
    return body.error ?? fallback
  } catch {
    return fallback
  }
}

export default function MatchesList() {
  const [matches, setMatches] = useState<MatchItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void fetch('/api/matches', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error(await errorMessage(response, 'Matches could not load.'))
        return (await response.json()) as { matches: MatchItem[] }
      })
      .then((result) => {
        if (active) setMatches(result.matches)
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : 'Matches could not load.')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  return (
    <main className="matches-page">
      <header className="matches-header">
        <Link className="chat-back" href="/app">
          Back to discovery
        </Link>
        <Link className="wordmark" href="/app">
          Cherryy
        </Link>
      </header>
      <section className="matches-content" aria-labelledby="matches-title">
        <p className="home-eyebrow">The conversation starts here</p>
        <h1 id="matches-title">Your matches</h1>
        {loading && <p role="status">Loading your matches…</p>}
        {error && (
          <p className="matches-error" role="alert">
            {error}
          </p>
        )}
        {!loading && !error && matches.length === 0 && (
          <div className="matches-empty">
            <h2>No conversations yet.</h2>
            <p>When you both say yes, you can start a chat here.</p>
            <Link className="home-action" href="/app">
              Explore profiles
            </Link>
          </div>
        )}
        {matches.length > 0 && (
          <ul className="matches-list">
            {matches.map((match) => (
              <li key={match.id}>
                <Link className="match-row" href={`/chat/${encodeURIComponent(match.id)}`}>
                  {match.photoUrl ? (
                    <Image
                      className="match-photo"
                      src={match.photoUrl}
                      alt=""
                      width={320}
                      height={320}
                      unoptimized
                    />
                  ) : (
                    <span className="match-photo match-photo--empty" aria-hidden="true" />
                  )}
                  <span className="match-copy">
                    <span className="match-name">
                      {match.displayName}
                      {match.emailVerified && <EmailVerifiedBadge />}
                    </span>
                    <span className={match.unread ? 'match-preview is-unread' : 'match-preview'}>
                      {match.lastMessage ?? 'Say what you’re up for.'}
                    </span>
                  </span>
                  <time dateTime={new Date(match.lastMessageAt * 1000).toISOString()}>
                    {new Date(match.lastMessageAt * 1000).toLocaleDateString([], {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </time>
                  {match.unread && <span className="match-unread" aria-label="Unread messages" />}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}
