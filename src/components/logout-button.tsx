'use client'

import { useState } from 'react'
import LoadingIndicator from './loading-indicator'

export default function LogoutButton() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function logout(scope: 'local' | 'global') {
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope }),
      })
      const result = (await response.json()) as { error?: string }
      if (!response.ok) throw new Error(result.error ?? 'You could not be signed out.')
      window.location.assign('/')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'You could not be signed out.')
      setBusy(false)
    }
  }

  return (
    <div className="logout-actions">
      <button
        aria-busy={busy}
        type="button"
        className="home-action"
        disabled={busy}
        onClick={() => void logout('local')}
      >
        {busy && <LoadingIndicator label="Logging out…" variant="inline" />}
        {busy ? 'Logging out…' : 'Log out'}
      </button>
      <button
        aria-busy={busy}
        type="button"
        className="age-decline"
        disabled={busy}
        onClick={() => void logout('global')}
      >
        {busy && <LoadingIndicator label="Logging out of all devices…" variant="inline" />}
        {busy ? 'Logging out…' : 'Log out of all devices'}
      </button>
      {error && (
        <p className="home-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
