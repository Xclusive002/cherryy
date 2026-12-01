import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import type { CityChoice } from '../shared/location'
import { hasAgeConfirmation, saveAgeConfirmation } from './age-confirmation'
import { useAuth } from './AuthProvider'
import { Button, DuotonePhoto, Field, IntentTape, Sheet, Toast } from './design/primitives'
import LocationPicker from './LocationPicker'
import TurnstileWidget from './TurnstileWidget'

const sampleProfiles = [
  {
    name: 'Maya',
    age: 29,
    intent: 'Something easy, this week',
    location: 'Lisbon · under 5 km',
    photo:
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=960&q=85',
    alt: 'Sample profile portrait of Maya',
  },
  {
    name: 'Jules',
    age: 31,
    intent: 'Good company, tonight',
    location: 'Lisbon · under 2 km',
    photo:
      'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=960&q=85',
    alt: 'Sample profile portrait of Jules',
  },
]

function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="google-mark">
      <path
        fill="#4285F4"
        d="M43.6 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h11a9.4 9.4 0 0 1-4.1 6.2v5.2h6.7c3.9-3.6 6-8.9 6-15.4Z"
      />
      <path
        fill="#34A853"
        d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.7-5.2c-1.8 1.2-4 1.9-6.8 1.9-5.2 0-9.6-3.5-11.2-8.2H5.9v5.4A20 20 0 0 0 24 44Z"
      />
      <path fill="#FBBC05" d="M12.8 27.6a12 12 0 0 1 0-7.2V15H5.9a20 20 0 0 0 0 17.9l6.9-5.3Z" />
      <path
        fill="#EA4335"
        d="M24 12.2c3 0 5.7 1 7.8 3.1l5.9-5.9A19.7 19.7 0 0 0 24 4 20 20 0 0 0 5.9 15l6.9 5.4c1.6-4.8 6-8.2 11.2-8.2Z"
      />
    </svg>
  )
}

export function LandingPage() {
  const { isLoading, user, profileComplete, error } = useAuth()
  const [ageChecked, setAgeChecked] = useState(hasAgeConfirmation)
  const [profileIndex, setProfileIndex] = useState(0)
  const [sampleMessage, setSampleMessage] = useState('')
  const [turnstileToken, setTurnstileToken] = useState('')
  const [signingIn, setSigningIn] = useState(false)
  if (isLoading) return <p className="auth-loading">Checking your sign-in...</p>
  if (user) return <Navigate to={profileComplete ? '/app' : '/onboarding'} replace />
  const profile = sampleProfiles[profileIndex]

  return (
    <main className="cherry-landing">
      <header className="cherry-site-header">
        <Link className="cherry-wordmark" to="/">
          Cherryy
        </Link>
        <Link className="cherry-text-link" to="/legal/safety">
          Safety comes first
        </Link>
      </header>
      <section className="cherry-landing-hero">
        <div className="cherry-landing-copy">
          <p className="cherry-kicker">For adults, wherever you are</p>
          <h1>Casual, with the good kind of clarity.</h1>
          <p className="cherry-lead">
            Meet people who are upfront about what they want. Choose your city, set your intention,
            and see who feels right.
          </p>
          <label className="cherry-age-confirmation">
            <input
              type="checkbox"
              checked={ageChecked}
              onChange={(event) => setAgeChecked(event.target.checked)}
            />
            <span>I’m 18 or older. Cherryy is for adults only.</span>
          </label>
          <TurnstileWidget onToken={setTurnstileToken} />
          <button
            className={`cherry-google-button ${ageChecked && turnstileToken ? '' : 'is-disabled'}`}
            type="button"
            disabled={!ageChecked || !turnstileToken || signingIn}
            onClick={() => {
              if (!ageChecked) {
                setSampleMessage('Confirm you’re 18 or older to continue.')
                return
              }
              setSigningIn(true)
              saveAgeConfirmation()
              void fetch('/api/auth/google', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ turnstileToken }),
              })
                .then(async (response) => {
                  const body = (await response.json()) as { error?: string; url?: string }
                  if (!response.ok || !body.url)
                    throw new Error(body.error ?? 'Google sign-in could not be started.')
                  window.location.assign(body.url)
                })
                .catch((reason: unknown) => {
                  setSampleMessage(
                    reason instanceof Error
                      ? reason.message
                      : 'Google sign-in could not be started.',
                  )
                  setTurnstileToken('')
                })
                .finally(() => setSigningIn(false))
            }}
          >
            <GoogleMark />
            <span>{signingIn ? 'Connecting to Google…' : 'Continue with Google'}</span>
          </button>
          <p className="cherry-privacy-note">Your date of birth stays private.</p>
        </div>
        <div className="cherry-landing-sample">
          <div className="cherry-sample-card" key={profile.name}>
            <DuotonePhoto src={profile.photo} alt={profile.alt} />
            <div className="cherry-sample-card-copy">
              <IntentTape>{profile.intent}</IntentTape>
              <h2>
                {profile.name}, {profile.age}
              </h2>
            </div>
          </div>
          <p className="cherry-sample-location">{profile.location}</p>
          <p className="cherry-sample-note">A sample of discovery. Nothing here is saved.</p>
          <div className="cherry-sample-actions" aria-label="Try the discovery card">
            <Button
              variant="quiet"
              onClick={() => {
                setProfileIndex((index) => (index + 1) % sampleProfiles.length)
                setSampleMessage('Sample profile passed. Take another look.')
              }}
            >
              Pass
            </Button>
            <Button
              onClick={() => setSampleMessage('That was a sample like. Your choice was not sent.')}
            >
              Send like
            </Button>
          </div>
        </div>
        {error && (
          <p className="cherry-error" role="alert">
            {error}
          </p>
        )}
      </section>
      {sampleMessage && (
        <div className="cherry-sample-feedback">
          <Toast>{sampleMessage}</Toast>
          <Button variant="quiet" onClick={() => setSampleMessage('')}>
            Dismiss
          </Button>
        </div>
      )}
      <footer className="cherry-site-footer">
        <span>Cherryy is for adults who say what they’re looking for.</span>
        <nav aria-label="Legal and safety">
          <Link to="/legal/terms">Terms</Link>
          <Link to="/legal/privacy">Privacy</Link>
          <Link to="/legal/community">Community rules</Link>
          <Link to="/legal/safety">Safety</Link>
          <Link to="/legal/attributions">Attributions</Link>
          {import.meta.env.DEV && <Link to="/design">Design room</Link>}
        </nav>
      </footer>
    </main>
  )
}

export function OnboardingPage() {
  const { isLoading, user, profileComplete, refresh } = useAuth()
  const [displayName, setDisplayName] = useState('')
  const [dob, setDob] = useState('')
  const [gender, setGender] = useState('')
  const [city, setCity] = useState<CityChoice | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [today] = useState(() => new Date().toISOString().slice(0, 10))
  const navigate = useNavigate()

  if (isLoading) return <p className="auth-loading">Checking your sign-in...</p>
  if (!user || !hasAgeConfirmation()) return <Navigate to="/" replace />
  if (profileComplete) return <Navigate to="/app" replace />

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!city) {
      setError('Choose a city before continuing.')
      return
    }

    setSaving(true)
    setError('')
    try {
      const response = await fetch('/api/me/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName, dob, gender, cityId: city.id }),
      })
      const body = (await response.json()) as { error?: string }
      if (!response.ok) throw new Error(body.error ?? 'Your profile could not be saved.')
      await refresh()
      navigate('/app', { replace: true })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Your profile could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="cherry-onboarding">
      <header className="cherry-site-header">
        <Link className="cherry-wordmark" to="/">
          Cherryy
        </Link>
        <Link className="cherry-text-link" to="/legal/safety">
          Safety
        </Link>
      </header>
      <div className="cherry-onboarding-intro">
        <p className="cherry-kicker">Make it yours</p>
        <h1>Start with the basics.</h1>
        <p>Your date of birth stays private. It helps us keep Cherryy adults-only.</p>
      </div>
      <Sheet heading="Your profile">
        <p className="cherry-step-note">One step to get started</p>
        <form
          className="onboarding-form cherry-onboarding-form"
          onSubmit={(event) => void submit(event)}
        >
          <Field
            label="Display name"
            autoComplete="nickname"
            maxLength={80}
            required
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
          />
          <Field
            label="Date of birth"
            autoComplete="bday"
            max={today}
            required
            type="date"
            hint="Only your age is shown to other members."
            value={dob}
            onChange={(event) => setDob(event.target.value)}
          />
          <Field
            label="Gender"
            autoComplete="sex"
            maxLength={40}
            required
            value={gender}
            onChange={(event) => setGender(event.target.value)}
          />
          <LocationPicker onSelect={setCity} />
          {city && (
            <p className="cherry-onboarding-city">
              Your city: {city.name}, {city.countryName}
            </p>
          )}
          {error && (
            <p className="cherry-error" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" disabled={saving}>
            {saving ? 'Saving your profile...' : 'Finish onboarding'}
          </Button>
        </form>
      </Sheet>
      <footer className="cherry-site-footer cherry-onboarding-footer">
        <nav aria-label="Legal and safety">
          <Link to="/legal/terms">Terms</Link>
          <Link to="/legal/privacy">Privacy</Link>
          <Link to="/legal/community">Community rules</Link>
          <Link to="/legal/safety">Safety</Link>
        </nav>
      </footer>
    </main>
  )
}

export function AppHome() {
  const { user, signOut } = useAuth()
  const [error, setError] = useState('')
  const navigate = useNavigate()

  return (
    <main className="cherry-app-page">
      <header className="cherry-site-header">
        <Link className="cherry-wordmark" to="/">
          Cherryy
        </Link>
        <Button
          variant="quiet"
          onClick={() => {
            void signOut()
              .then(() => navigate('/', { replace: true }))
              .catch((reason: unknown) =>
                setError(reason instanceof Error ? reason.message : 'You could not be signed out.'),
              )
          }}
        >
          Sign out
        </Button>
      </header>
      <section className="cherry-app-welcome">
        <p className="cherry-kicker">Your corner of the night</p>
        <h1>Good to see you.</h1>
        <p className="cherry-lead">Signed in as {user?.email}</p>
        <p>Your profile is ready. Discovery is the next part of Cherryy.</p>
        {error && (
          <p className="cherry-error" role="alert">
            {error}
          </p>
        )}
        <button
          className="cherry-text-button"
          type="button"
          onClick={() => navigate('/legal/safety')}
        >
          Read the safety guide
        </button>
      </section>
      <footer className="cherry-site-footer">
        <nav aria-label="Legal and safety">
          <Link to="/legal/terms">Terms</Link>
          <Link to="/legal/privacy">Privacy</Link>
          <Link to="/legal/community">Community rules</Link>
          <Link to="/legal/safety">Safety</Link>
        </nav>
      </footer>
    </main>
  )
}

export function AuthLoading() {
  return <p className="auth-loading">Loading your account...</p>
}
