'use client'

import { useState } from 'react'
import LoadingIndicator from './loading-indicator'

export default function ResendVerification() {
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [isSending, setIsSending] = useState(false)

  async function resend() {
    setMessage('')
    setError('')
    setIsSending(true)
    try {
      const response = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const result = (await response.json()) as {
        error?: string
        message?: string
      }
      if (!response.ok) throw new Error(result.error ?? 'The verification email could not be sent.')
      setMessage(result.message ?? 'Check your inbox for the verification link.')
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'The verification email could not be sent.',
      )
    } finally {
      setIsSending(false)
    }
  }

  return (
    <div className="verification-actions">
      <button
        aria-busy={isSending}
        className="verification-resend"
        disabled={isSending}
        onClick={() => void resend()}
        type="button"
      >
        {isSending && <LoadingIndicator label="Sending verification email…" variant="inline" />}
        {isSending ? 'Sending verification email…' : 'Send verification email'}
      </button>
      {message && (
        <p className="verification-feedback" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="home-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
