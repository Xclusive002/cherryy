'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useState, type FormEvent, type ReactNode } from 'react'
import { createSupabaseBrowserClient } from '../server/supabase/browser'
import LoadingIndicator from './loading-indicator'

interface HomePageContentProps {
  initialError?: string
  initialNotice?: string
  initialMode?: 'signup' | 'signin'
  countryNotice?: string | null
  children: ReactNode
}

export default function HomePageContent({
  initialError,
  initialNotice,
  initialMode = 'signup',
  countryNotice,
  children,
}: HomePageContentProps) {
  const [error, setError] = useState(initialError ?? '')
  const [notice, setNotice] = useState(initialNotice ?? '')
  const [mode, setMode] = useState<'signup' | 'signin'>(initialMode)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [showOriginalPhoto, setShowOriginalPhoto] = useState(false)

  async function submitAuthForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    setIsSubmitting(true)

    try {
      if (mode === 'signup') {
        const response = await fetch('/api/auth/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        })
        const result = (await response.json()) as {
          error?: string
          message?: string
          next?: string
        }
        if (!response.ok) throw new Error(result.error ?? 'Your account could not be created.')
        if (result.next) {
          window.location.assign(result.next)
          return
        }
        setNotice(result.message ?? 'Check your email for a confirmation link.')
        return
      }

      const { error: signInError } = await createSupabaseBrowserClient().auth.signInWithPassword({
        email,
        password,
      })
      if (signInError) {
        if (signInError.code === 'email_not_confirmed') {
          throw new Error(
            'Supabase is still requiring email confirmation. Turn off Confirm email in Supabase, then try again.',
          )
        }
        throw new Error('That email and password combination did not work.')
      }
      window.location.assign('/chat')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Your account could not be opened.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="home home-landing">
      <header className="home-header">
        <Link aria-label="Cherryy home" className="wordmark" href="/">
          Cherryy
        </Link>
        <nav aria-label="Landing page sections" className="landing-nav">
          <Link href="#how-it-works">How it works</Link>
          <Link href="#privacy">Privacy</Link>
          <Link href="#safety">Safety</Link>
        </nav>
        <Link className="landing-header-action" href="#create-account">
          Join Cherryy
        </Link>
      </header>

      <section aria-labelledby="home-title" className="home-content">
        <div className="home-copy">
          <p className="home-eyebrow">Made with Nigerians in mind.</p>
          <h1 id="home-title">Casual, with the good kind of clarity.</h1>
          <p>
            Cherryy is an adults-only dating app made with Nigerians in mind. Start with a city in
            Nigeria, say what kind of casual connection you want, and let mutual interest lead the
            way. You can also choose another country.
          </p>
          <section
            aria-label="Create or access your account"
            className="home-auth"
            id="create-account"
          >
            <div aria-label="Account options" className="auth-mode-switch" role="group">
              <button
                aria-pressed={mode === 'signup'}
                className={mode === 'signup' ? 'is-selected' : ''}
                onClick={() => {
                  setMode('signup')
                  setError('')
                  setNotice('')
                }}
                type="button"
              >
                Create account
              </button>
              <button
                aria-pressed={mode === 'signin'}
                className={mode === 'signin' ? 'is-selected' : ''}
                onClick={() => {
                  setMode('signin')
                  setError('')
                  setNotice('')
                }}
                type="button"
              >
                Sign in
              </button>
            </div>
            <form className="home-auth-form" onSubmit={(event) => void submitAuthForm(event)}>
              <label htmlFor="account-email">Email address</label>
              <input
                autoComplete="email"
                id="account-email"
                name="email"
                onChange={(event) => setEmail(event.target.value)}
                required
                type="email"
                value={email}
              />
              <label htmlFor="account-password">Password</label>
              <input
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                id="account-password"
                minLength={mode === 'signup' ? 10 : undefined}
                name="password"
                maxLength={72}
                onChange={(event) => setPassword(event.target.value)}
                required
                type="password"
                value={password}
              />
              {mode === 'signup' && (
                <p className="auth-password-hint">Use at least 10 characters.</p>
              )}
              <button
                aria-busy={isSubmitting}
                className="home-action auth-submit"
                disabled={isSubmitting || Boolean(countryNotice)}
                type="submit"
              >
                {isSubmitting && (
                  <LoadingIndicator
                    label={mode === 'signup' ? 'Creating your account…' : 'Signing you in…'}
                    variant="inline"
                  />
                )}
                {isSubmitting
                  ? mode === 'signup'
                    ? 'Creating your account…'
                    : 'Signing you in…'
                  : mode === 'signup'
                    ? 'Continue to onboarding'
                    : 'Sign in'}
              </button>
            </form>
          </section>
          {error && (
            <p className="home-error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="home-notice" role="status">
              {notice}
            </p>
          )}
          {countryNotice && (
            <p className="home-error" role="status">
              {countryNotice}
            </p>
          )}
          <p className="home-privacy">
            Your password is protected by Supabase. Your date of birth and exact location stay
            private.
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

      {children}

      <footer className="home-footer">
        <span>Cherryy is for adults 18 and older.</span>
        <nav aria-label="Footer navigation" className="landing-footer-nav">
          <Link href="#how-it-works">How it works</Link>
          <Link href="#privacy">Privacy</Link>
          <Link href="#safety">Safety</Link>
          <Link href="#faq">FAQ</Link>
        </nav>
      </footer>
    </main>
  )
}
