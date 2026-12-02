'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useState, type FormEvent } from 'react'
import { createSupabaseBrowserClient } from '../server/supabase/browser'

interface HomePageContentProps {
  initialError?: string
  initialNotice?: string
  initialMode?: 'signup' | 'signin'
  countryNotice?: string | null
}

export default function HomePageContent({
  initialError,
  initialNotice,
  initialMode = 'signup',
  countryNotice,
}: HomePageContentProps) {
  const [error, setError] = useState(initialError ?? '')
  const [notice, setNotice] = useState(initialNotice ?? '')
  const [mode, setMode] = useState<'signup' | 'signin'>(initialMode)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isResending, setIsResending] = useState(false)
  const [showResend, setShowResend] = useState(false)
  const [showOriginalPhoto, setShowOriginalPhoto] = useState(false)

  async function submitAuthForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    setShowResend(false)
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
          resend?: boolean
        }
        if (!response.ok) throw new Error(result.error ?? 'Your account could not be created.')
        if (result.next) {
          window.location.assign(result.next)
          return
        }
        setNotice(result.message ?? 'Check your email for a confirmation link.')
        setShowResend(result.resend ?? false)
        return
      }

      const { error: signInError } = await createSupabaseBrowserClient().auth.signInWithPassword({
        email,
        password,
      })
      if (signInError) {
        if (signInError.code === 'email_not_confirmed') {
          setShowResend(true)
          throw new Error('Verify your email before signing in. We can send another link.')
        }
        throw new Error('That email and password combination did not work.')
      }
      window.location.assign('/app')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Your account could not be opened.')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function resendVerification() {
    setError('')
    setNotice('')
    setIsResending(true)
    try {
      const response = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const result = (await response.json()) as { error?: string; message?: string }
      if (!response.ok) throw new Error(result.error ?? 'The verification email could not be sent.')
      setNotice(result.message ?? 'If this address is pending, a verification link is on its way.')
      setShowResend(false)
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'The verification email could not be sent.',
      )
    } finally {
      setIsResending(false)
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
            right. Your profile stays private while you set it up.
          </p>
          <section aria-label="Create or access your account" className="home-auth">
            <div aria-label="Account options" className="auth-mode-switch" role="group">
              <button
                aria-pressed={mode === 'signup'}
                className={mode === 'signup' ? 'is-selected' : ''}
                onClick={() => {
                  setMode('signup')
                  setError('')
                  setNotice('')
                  setShowResend(false)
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
                  setShowResend(false)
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
                className="home-action auth-submit"
                disabled={isSubmitting || Boolean(countryNotice)}
                type="submit"
              >
                {isSubmitting
                  ? mode === 'signup'
                    ? 'Creating your account…'
                    : 'Signing you in…'
                  : mode === 'signup'
                    ? 'Continue to onboarding'
                    : 'Sign in'}
              </button>
              {showResend && (
                <button
                  className="auth-resend"
                  disabled={isResending || !email}
                  onClick={() => void resendVerification()}
                  type="button"
                >
                  {isResending ? 'Sending a new link…' : 'Resend verification email'}
                </button>
              )}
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
            Your password is stored securely by Supabase. Your date of birth stays private.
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
