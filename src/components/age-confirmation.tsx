'use client'

import Link from 'next/link'
import { useState } from 'react'
import LoadingIndicator from './loading-indicator'

interface AgeConfirmationProps {
  nextPath: string
}

export default function AgeConfirmation({ nextPath }: AgeConfirmationProps) {
  const [error, setError] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [declined, setDeclined] = useState(false)

  async function confirmAge() {
    setError('')
    setIsSaving(true)
    try {
      const response = await fetch('/api/age-confirmation', { method: 'POST' })
      const result = (await response.json()) as { error?: string }
      if (!response.ok) throw new Error(result.error ?? 'Age confirmation could not be saved.')
      window.location.assign(nextPath)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Age confirmation could not be saved.')
      setIsSaving(false)
    }
  }

  return (
    <main className="home age-screen">
      <header className="home-header">
        <Link aria-label="Cherryy home" className="wordmark" href="/">
          Cherryy
        </Link>
        <span className="age-note">Adults only · 18+</span>
      </header>
      <section aria-labelledby="age-title" className="home-content age-content">
        <div className="home-copy age-copy">
          <p className="home-eyebrow">Before we begin</p>
          <h1 id="age-title">Cherryy is for adults.</h1>
          <p>
            Confirm you are 18 or older to continue. We’ll ask for your date of birth during setup.
          </p>
          <button
            className="home-action"
            type="button"
            aria-busy={isSaving}
            disabled={isSaving}
            onClick={() => void confirmAge()}
          >
            {isSaving && (
              <LoadingIndicator label="Saving your age confirmation…" variant="inline" />
            )}
            {isSaving ? 'Saving confirmation…' : 'I am 18 or older'}
          </button>
          <button className="age-decline" type="button" onClick={() => setDeclined(true)}>
            I am under 18
          </button>
          {declined && (
            <p className="home-error" role="status">
              Cherryy is only for adults 18 and older.
            </p>
          )}
          {error && (
            <p className="home-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <div aria-hidden="true" className="photo-stack">
          <div className="photo-strip" />
          <div className="photo-strip" />
        </div>
      </section>
      <footer className="home-footer">
        <span>Your date of birth stays private.</span>
        <Link href="/legal/privacy">Your privacy</Link>
      </footer>
    </main>
  )
}
