'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useState } from 'react'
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
  const [showOriginalPhoto, setShowOriginalPhoto] = useState(false)

  async function signInWithGoogle() {
    setError('')
    setIsSigningIn(true)
    try {
      const callback = new URL('/auth/callback', window.location.origin)
      callback.searchParams.set('next', nextPath)
      const { error: signInError } = await createSupabaseBrowserClient().auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: callback.toString() },
      })
      if (signInError) throw signInError
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Google sign-in could not be started.')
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
          <button
            className="home-action google-action"
            type="button"
            disabled={isSigningIn || Boolean(countryNotice)}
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
        <aside aria-label="Sample profile preview" className="landing-preview">
          <article className="landing-profile-card">
            <div className={`landing-profile-photo ${showOriginalPhoto ? 'is-original' : ''}`}>
              <Image
                alt="Portrait of a Nigerian woman in a patterned headwrap"
                className="landing-profile-image"
                height={1200}
                sizes="(max-width: 680px) 80vw, (max-width: 1200px) 38vw, 480px"
                src="https://images.unsplash.com/photo-1530785602389-07594beb8b73?auto=format&fit=crop&w=960&q=85"
                width={960}
              />
              <div className="landing-profile-topline">
                <span>Sample profile</span>
                <button
                  aria-label={
                    showOriginalPhoto ? 'Show the duotone photo' : 'Show original photo colors'
                  }
                  aria-pressed={showOriginalPhoto}
                  className="landing-photo-toggle"
                  onClick={() => setShowOriginalPhoto((value) => !value)}
                  type="button"
                >
                  {showOriginalPhoto ? 'Duotone' : 'Original colors'}
                </button>
              </div>
              <span className="landing-profile-intent">Something easy, this week</span>
              <h2 className="landing-profile-name">Amara, 29</h2>
            </div>
            <div className="landing-profile-details">
              <div className="landing-profile-location">
                <strong>Lagos, Nigeria</strong>
                <span>Under 5 km away</span>
              </div>
              <div aria-hidden="true" className="landing-profile-actions">
                <span>Pass</span>
                <span>Send like</span>
              </div>
            </div>
          </article>
        </aside>
      </section>

      <footer className="home-footer">
        <span>For adults 18 and older.</span>
        <Link href="/legal/privacy">Your privacy</Link>
      </footer>
    </main>
  )
}
