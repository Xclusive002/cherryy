'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import EmailVerifiedBadge from './email-verified-badge'
import LoadingIndicator from './loading-indicator'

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

  const loadMatches = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await fetch('/api/matches', { cache: 'no-store' })
      if (!response.ok) throw new Error(await errorMessage(response, 'Chats could not load.'))
      const result = (await response.json()) as { matches: MatchItem[] }
      setMatches(result.matches)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Chats could not load.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadMatches()
  }, [loadMatches])

  return (
    <main className="matches-page">
      <section className="matches-content" aria-labelledby="matches-title">
        <p className="home-eyebrow">The conversation starts here</p>
        <h1 id="matches-title">Your chats</h1>
        {loading && <LoadingIndicator label="Loading your chats…" variant="list" />}
        {error && (
          <div className="matches-error" role="alert">
            <p>{error}</p>
            <button
              aria-busy={loading}
              className="home-action"
              disabled={loading}
              onClick={() => void loadMatches()}
              type="button"
            >
              Try again
            </button>
          </div>
        )}
        {!loading && !error && matches.length === 0 && (
          <div className="matches-empty">
            <h2>No chats yet.</h2>
            <p>When you both like each other, your conversation will appear here.</p>
            <Link className="home-action" href="/app">
              Discover profiles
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
