'use client'

import Link from 'next/link'
import { useState } from 'react'
import TurnstileWidget from '../client/TurnstileWidget'
import { createSupabaseBrowserClient } from '../server/supabase/browser'

interface HomePageContentProps {
  nextPath: string
  initialError?: string
  countryNotice?: string | null
}

export default function HomePageContent({
  nextPath,
  initialError,
  countryNotice,
}: HomePageContentProps) {
  const [error, setError] = useState(countryNotice ?? initialError ?? '')
  const [isSigningIn, setIsSigningIn] = useState(false)
  const [turnstileToken, setTurnstileToken] = useState('')

  async function signInWithGoogle() {
    setError('')
    setIsSigningIn(true)
    try {
      const challengeResponse = await fetch('/api/auth/turnstile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ turnstileToken }),
      })
      if (!challengeResponse.ok) {
        const body = (await challengeResponse.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error ?? 'The security check could not be verified.')
      }

      const callback = new URL('/auth/callback', window.location.origin)
      callback.searchParams.set('next', nextPath)
      const { error: signInError } = await createSupabaseBrowserClient().auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: callback.toString() },
      })
      if (signInError) throw signInError
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Google sign-in could not be started.')
      setTurnstileToken('')
      setIsSigningIn(false)
    }
  }

  return (
    <main className="home">
      <header className="home-header">
        <Link aria-label="Cherryy home" className="wordmark" href="/">
          Cherryy
        </Link>
        <span className="age-note">Adults only · 18+</span>
      </header>

      <section aria-labelledby="home-title" className="home-content">
        <div className="home-copy">
          <p className="home-eyebrow">Clear intentions. Your pace.</p>
          <h1 id="home-title">Casual, with the good kind of clarity.</h1>
          <p>
            Meet adults who are upfront about what they want. Start with a city and see who feels
            right.
          </p>
          {!countryNotice && <TurnstileWidget onToken={setTurnstileToken} />}
          <button
            className="home-action google-action"
            type="button"
            disabled={isSigningIn || !turnstileToken || Boolean(countryNotice)}
            onClick={() => void signInWithGoogle()}
          >
            {isSigningIn ? 'Connecting to Google…' : 'Continue with Google'}
          </button>
          {error && (
            <p className="home-error" role="alert">
              {error}
            </p>
          )}
          <p className="home-privacy">
            Your date of birth stays private. You can leave whenever you like.
          </p>
        </div>
        <div aria-hidden="true" className="photo-stack">
          <div className="photo-strip" />
          <div className="photo-strip" />
        </div>
      </section>

      <footer className="home-footer">
        <span>For adults 18 and older.</span>
        <Link href="/legal/privacy">Your privacy</Link>
      </footer>
    </main>
  )
}
