'use client'

import { useState, type FormEvent } from 'react'
import LoadingIndicator from './loading-indicator'

interface DateOfBirthFormProps {
  onNext: () => void
}

export default function DateOfBirthForm({ onNext }: DateOfBirthFormProps) {
  const [dob, setDob] = useState('')
  const [error, setError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setIsSaving(true)
    try {
      const response = await fetch('/api/me/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dob }),
      })
      const result = (await response.json()) as { error?: string }
      if (!response.ok) throw new Error(result.error ?? 'Your date of birth could not be saved.')
      onNext()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Your date of birth could not be saved.')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <form className="dob-form" onSubmit={(event) => void submit(event)}>
      <label htmlFor="date-of-birth">Date of birth</label>
      <input
        id="date-of-birth"
        name="dob"
        type="date"
        autoComplete="bday"
        required
        value={dob}
        max={new Date().toISOString().slice(0, 10)}
        onChange={(event) => setDob(event.target.value)}
      />
      <button
        aria-busy={isSaving}
        className="home-action"
        type="submit"
        disabled={!dob || isSaving}
      >
        {isSaving && <LoadingIndicator label="Checking your age…" variant="inline" />}
        {isSaving ? 'Checking your age…' : 'Confirm my age'}
      </button>
      {error && (
        <p className="home-error" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}
