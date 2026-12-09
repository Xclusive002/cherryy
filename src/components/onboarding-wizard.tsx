'use client'

import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import DateOfBirthForm from './date-of-birth-form'
import LocationPicker from '../client/LocationPicker'
import LoadingIndicator from './loading-indicator'
import { dealbreakerTags, vibeTags } from '../shared/onboarding'
import {
  ONBOARDING_STEPS,
  onboardingFlowStepSchema,
  onboardingSnapshotSchema,
  type OnboardingFlowStep,
} from '../shared/onboarding-flow'
import type { CityChoice } from '../shared/location'
import type { Intent } from '../shared/enums'

type Snapshot = ReturnType<typeof onboardingSnapshotSchema.parse>
type GenderChoice = NonNullable<Snapshot['profile']['genderChoice']>
type SeekingGender = 'men' | 'women' | 'non_binary' | 'everyone'
type MaxDistance = number | 'same_country' | 'anywhere'

interface Draft {
  displayName: string
  gender: GenderChoice | ''
  genderDescription: string
  seekingGenders: SeekingGender[]
  ageMin: number
  ageMax: number
  maxDistance: MaxDistance
  canHost: boolean | null
  distanceUnit: 'km' | 'mi'
  intent: Intent
  intentNote: string
  availabilityMask: number
  vibeTags: (typeof vibeTags)[number][]
  dealbreakers: (typeof dealbreakerTags)[number][]
  bio: string
}

const initialDraft: Draft = {
  displayName: '',
  gender: '',
  genderDescription: '',
  seekingGenders: [],
  ageMin: 18,
  ageMax: 99,
  maxDistance: 50,
  canHost: null,
  distanceUnit: 'km',
  intent: 'flexible',
  intentNote: '',
  availabilityMask: 0,
  vibeTags: [],
  dealbreakers: [],
  bio: '',
}

const intentOptions: { value: Intent; label: string; description: string }[] = [
  { value: 'tonight', label: 'Tonight', description: 'Open to a plan soon.' },
  { value: 'this_week', label: 'This week', description: 'Let’s find a good evening.' },
  { value: 'flexible', label: 'I’m flexible', description: 'See where the conversation goes.' },
  {
    value: 'ongoing_casual',
    label: 'Something ongoing',
    description: 'Casual, with room to meet again.',
  },
]

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const saveResponseSchema = onboardingFlowStepSchema

function availabilityDayIsSet(mask: number, index: number): boolean {
  return (mask & (15 << (index * 4))) !== 0
}

function toggleAvailabilityDay(mask: number, index: number): number {
  const dayMask = 15 << (index * 4)
  return mask & dayMask ? mask & ~dayMask : mask | dayMask
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.'
}

async function responseError(response: Response, fallback: string): Promise<string> {
  const result = (await response.json().catch(() => null)) as { error?: string } | null
  return result?.error ?? fallback
}

export default function OnboardingWizard({
  mode = 'onboarding',
}: {
  mode?: 'onboarding' | 'edit'
}) {
  const router = useRouter()
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [step, setStep] = useState<OnboardingFlowStep>('dob')
  const [draft, setDraft] = useState<Draft>(initialDraft)
  const [location, setLocation] = useState<CityChoice | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [isUploading, setIsUploading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [distanceUnitTouched, setDistanceUnitTouched] = useState(false)

  const loadSnapshot = useCallback(async () => {
    setIsLoading(true)
    setLoadError('')
    try {
      const response = await fetch('/api/me/onboarding', { cache: 'no-store' })
      if (!response.ok) throw new Error(await responseError(response, 'Your setup could not load.'))
      const next = onboardingSnapshotSchema.parse(await response.json())
      if (next.complete && mode === 'onboarding') {
        router.replace('/camera')
        return
      }
      if (mode === 'edit' && !next.complete) {
        throw new Error('Complete onboarding before editing your profile.')
      }
      setSnapshot(next)
      setStep((current) =>
        mode === 'edit' ? (current === 'dob' ? 'profile' : current) : next.step,
      )
      setLocation(next.location)
      const preferences = next.preferences
      setDraft({
        displayName: next.profile.displayName ?? '',
        gender: next.profile.genderChoice ?? '',
        genderDescription: next.profile.genderDescription ?? '',
        seekingGenders: preferences?.seekingGenders ?? [],
        ageMin: preferences?.ageMin ?? 18,
        ageMax: preferences?.ageMax ?? 99,
        maxDistance: preferences?.sameCountryOnly
          ? 'same_country'
          : preferences && preferences.maxDistanceKm >= 5000
            ? 'anywhere'
            : (preferences?.maxDistanceKm ?? 50),
        canHost: preferences?.canHost ?? null,
        distanceUnit: next.profile.distanceUnit ?? next.location?.defaultDistanceUnit ?? 'km',
        intent: preferences?.intent ?? 'flexible',
        intentNote: preferences?.intentNote ?? '',
        availabilityMask: preferences?.availabilityMask ?? 0,
        vibeTags: preferences?.vibeTags ?? [],
        dealbreakers: preferences?.dealbreakers ?? [],
        bio: next.profile.bio ?? '',
      })
    } catch (error) {
      setLoadError(getErrorMessage(error))
    } finally {
      setIsLoading(false)
    }
  }, [mode, router])

  useEffect(() => {
    void loadSnapshot()
  }, [loadSnapshot])

  const stepIndex = ONBOARDING_STEPS.indexOf(step as (typeof ONBOARDING_STEPS)[number])
  const stepCount = mode === 'edit' ? ONBOARDING_STEPS.length - 1 : ONBOARDING_STEPS.length
  const stepNumber = mode === 'edit' ? Math.max(1, stepIndex) : stepIndex + 1
  const title = useMemo(() => {
    const titles: Record<OnboardingFlowStep, string> = {
      dob: 'How old are you?',
      profile: 'A little about you',
      location: 'Where are you tonight?',
      intent: 'What are you up for?',
      vibe: 'Make it feel like you',
      photos: 'Choose your photos',
      review: 'Put the finishing touch on it',
      complete: 'Your profile is ready',
    }
    return titles[step]
  }, [step])

  function updateDraft(patch: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...patch }))
    setActionError('')
  }

  async function saveStep(
    stepName: Exclude<OnboardingFlowStep, 'dob' | 'complete'>,
    payload: object,
  ) {
    setIsSaving(true)
    setActionError('')
    try {
      const response = await fetch('/api/me/onboarding', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ step: stepName, editing: mode === 'edit', ...payload }),
      })
      if (!response.ok)
        throw new Error(await responseError(response, 'This step could not be saved.'))
      const result = (await response.json()) as { complete: boolean; nextStep: unknown }
      const nextStep = saveResponseSchema.parse(result.nextStep)
      if (mode === 'edit') {
        if (stepName === 'review') {
          router.replace('/profile')
          router.refresh()
          return
        }
        const editSteps: Exclude<OnboardingFlowStep, 'dob' | 'complete'>[] = [
          'profile',
          'location',
          'intent',
          'vibe',
          'photos',
          'review',
        ]
        setStep(editSteps[editSteps.indexOf(stepName) + 1] ?? 'profile')
        return
      }
      if (result.complete || nextStep === 'complete') {
        router.replace('/camera')
        router.refresh()
        return
      }
      setStep(nextStep)
    } catch (error) {
      setActionError(getErrorMessage(error))
    } finally {
      setIsSaving(false)
    }
  }

  async function selectLocation(city: CityChoice) {
    const distanceUnit =
      !snapshot?.profile.cityId && !distanceUnitTouched
        ? (city.defaultDistanceUnit ?? draft.distanceUnit)
        : draft.distanceUnit
    updateDraft({ distanceUnit })
    setLocation(city)
    await saveStep('location', { cityId: city.id, distanceUnit })
  }

  async function uploadPhotos(files: FileList | null) {
    if (!files?.length || !snapshot) return
    const availableSlots = Math.max(0, 6 - snapshot.photos.length)
    const selected = Array.from(files)
    if (selected.length > availableSlots) {
      setActionError(`You can add ${availableSlots} more photo${availableSlots === 1 ? '' : 's'}.`)
      return
    }

    setIsUploading(true)
    setActionError('')
    try {
      for (const file of selected) {
        const formData = new FormData()
        formData.append('photo', file)
        const response = await fetch('/api/onboarding/photos', { method: 'POST', body: formData })
        if (!response.ok) {
          throw new Error(await responseError(response, `${file.name} could not be uploaded.`))
        }
        await loadSnapshot()
      }
    } catch (error) {
      setActionError(getErrorMessage(error))
    } finally {
      setIsUploading(false)
    }
  }

  async function removePhoto(photoId: string) {
    setActionError('')
    try {
      const response = await fetch(`/api/onboarding/photos/${encodeURIComponent(photoId)}`, {
        method: 'DELETE',
      })
      if (!response.ok)
        throw new Error(await responseError(response, 'That photo could not be removed.'))
      await loadSnapshot()
    } catch (error) {
      setActionError(getErrorMessage(error))
    }
  }

  function submitProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft.gender) {
      setActionError('Choose how you describe yourself.')
      return
    }
    const { genderDescription, ...profile } = draft
    void saveStep('profile', {
      ...profile,
      gender: draft.gender,
      genderDescription: draft.gender === 'self_describe' ? genderDescription : undefined,
      maxDistance: draft.maxDistance,
      canHost: draft.canHost,
    })
  }

  function submitIntent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void saveStep('intent', {
      intent: draft.intent,
      intentNote: draft.intentNote,
      availabilityMask: draft.availabilityMask,
    })
  }

  function submitVibe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void saveStep('vibe', {
      vibeTags: draft.vibeTags,
      dealbreakers: draft.dealbreakers,
    })
  }

  function submitReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void saveStep('review', { bio: draft.bio })
  }

  function goBack() {
    if (stepIndex > 1) setStep(ONBOARDING_STEPS[stepIndex - 1])
  }

  if (isLoading && !snapshot) {
    return <LoadingIndicator label="Loading your saved setup…" variant="form" />
  }
  if (loadError && !snapshot) {
    return (
      <div className="onboarding-load-error">
        <p role="alert">{loadError}</p>
        <button
          aria-busy={isLoading}
          className="home-action"
          type="button"
          disabled={isLoading}
          onClick={() => void loadSnapshot()}
        >
          {isLoading && <LoadingIndicator label="Loading your setup…" variant="inline" />}
          {isLoading ? 'Loading your setup…' : 'Try again'}
        </button>
      </div>
    )
  }
  if (!snapshot) return null

  return (
    <div className="onboarding-wizard" aria-busy={isSaving || isUploading}>
      <div className="onboarding-progress" aria-label="Onboarding progress">
        <div className="onboarding-progress-copy">
          <span>
            Step {stepNumber} of {stepCount}
          </span>
          <span>
            {mode === 'edit'
              ? 'Changes update your profile as you save'
              : step === 'dob'
                ? 'Age stays private'
                : 'Your profile stays private until you finish'}
          </span>
        </div>
        <div
          className="onboarding-progress-track"
          role="progressbar"
          aria-valuemin={1}
          aria-valuemax={stepCount}
          aria-valuenow={stepNumber}
          aria-label={`Step ${stepNumber} of ${stepCount}`}
        >
          <span style={{ width: `${(stepNumber / stepCount) * 100}%` }} />
        </div>
      </div>

      <header className="onboarding-step-heading">
        <p className="home-eyebrow">
          {mode === 'edit' ? 'Your Cherryy profile' : 'Set up your Cherryy profile'}
        </p>
        <h1>{title}</h1>
        {step !== 'dob' && (
          <p>
            {step === 'profile'
              ? mode === 'edit'
                ? 'Update your introduction and who you want to meet. Your email and exact birth date stay private.'
                : 'Start with the details people should know. Your email and date of birth stay private.'
              : step === 'location'
                ? 'Choose a city, not a street address. We only show a broad distance.'
                : step === 'intent'
                  ? 'Be direct about the kind of connection you want.'
                  : step === 'vibe'
                    ? 'A few details help us find people who fit your kind of evening.'
                    : step === 'photos'
                      ? 'Add at least two clear photos. They stay private until approved.'
                      : 'Check your details and add a short introduction before you join.'}
          </p>
        )}
      </header>

      {step === 'dob' && <DateOfBirthForm onNext={() => void loadSnapshot()} />}

      {step === 'profile' && (
        <form className="onboarding-form" onSubmit={submitProfile}>
          <label className="onboarding-field" htmlFor="onboarding-name">
            <span>What should we call you?</span>
            <input
              id="onboarding-name"
              autoComplete="nickname"
              maxLength={80}
              required
              value={draft.displayName}
              onChange={(event) => updateDraft({ displayName: event.target.value })}
            />
          </label>
          <label className="onboarding-field" htmlFor="onboarding-gender">
            <span>How do you describe yourself?</span>
            <select
              id="onboarding-gender"
              required
              value={draft.gender}
              onChange={(event) => updateDraft({ gender: event.target.value as GenderChoice })}
            >
              <option value="" disabled>
                Choose one
              </option>
              <option value="woman">Woman</option>
              <option value="man">Man</option>
              <option value="non_binary">Non-binary</option>
              <option value="self_describe">I use another word</option>
            </select>
          </label>
          {draft.gender === 'self_describe' && (
            <label className="onboarding-field" htmlFor="onboarding-gender-description">
              <span>What word do you use?</span>
              <input
                id="onboarding-gender-description"
                maxLength={40}
                required
                value={draft.genderDescription}
                onChange={(event) => updateDraft({ genderDescription: event.target.value })}
              />
            </label>
          )}

          <fieldset className="onboarding-fieldset">
            <legend>Who would you like to meet?</legend>
            <div className="onboarding-choice-grid">
              {(['women', 'men', 'non_binary', 'everyone'] as const).map((value) => (
                <label className="onboarding-check" key={value}>
                  <input
                    type="checkbox"
                    checked={draft.seekingGenders.includes(value)}
                    onChange={() => {
                      const next: SeekingGender[] =
                        value === 'everyone'
                          ? draft.seekingGenders.includes('everyone')
                            ? []
                            : ['everyone']
                          : draft.seekingGenders
                                .filter((item) => item !== 'everyone')
                                .includes(value)
                            ? draft.seekingGenders.filter(
                                (item) => item !== value && item !== 'everyone',
                              )
                            : [...draft.seekingGenders.filter((item) => item !== 'everyone'), value]
                      updateDraft({ seekingGenders: next })
                    }}
                  />
                  <span>
                    {value === 'non_binary'
                      ? 'Non-binary people'
                      : value === 'everyone'
                        ? 'Everyone'
                        : ` ${value[0].toUpperCase()}${value.slice(1)}`}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="onboarding-range-row">
            <label className="onboarding-field" htmlFor="age-min">
              <span>Youngest age</span>
              <input
                id="age-min"
                type="number"
                min={18}
                max={99}
                value={draft.ageMin}
                onChange={(event) => updateDraft({ ageMin: Number(event.target.value) })}
              />
            </label>
            <label className="onboarding-field" htmlFor="age-max">
              <span>Oldest age</span>
              <input
                id="age-max"
                type="number"
                min={18}
                max={99}
                value={draft.ageMax}
                onChange={(event) => updateDraft({ ageMax: Number(event.target.value) })}
              />
            </label>
          </div>
          <label className="onboarding-field" htmlFor="max-distance">
            <span>How far would you travel?</span>
            <select
              id="max-distance"
              value={String(draft.maxDistance)}
              onChange={(event) => {
                const value = event.target.value
                updateDraft({
                  maxDistance:
                    value === 'same_country' || value === 'anywhere' ? value : Number(value),
                })
              }}
            >
              <option value="25">Very close</option>
              <option value="50">Around town</option>
              <option value="100">A short drive</option>
              <option value="250">A wider radius</option>
              <option value="500">Further afield</option>
              <option value="1000">Across the region</option>
              <option value="2500">A long way to meet</option>
              <option value="5000">Anywhere</option>
              <option value="same_country">Within my country</option>
            </select>
          </label>
          <label className="onboarding-field" htmlFor="onboarding-can-host">
            <span>Could you host?</span>
            <select
              id="onboarding-can-host"
              value={draft.canHost === null ? '' : draft.canHost ? 'yes' : 'no'}
              onChange={(event) =>
                updateDraft({
                  canHost: event.target.value === '' ? null : event.target.value === 'yes',
                })
              }
            >
              <option value="">Prefer not to say</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </label>
          <button aria-busy={isSaving} className="home-action" type="submit" disabled={isSaving}>
            {isSaving && <LoadingIndicator label="Saving your profile…" variant="inline" />}
            {isSaving ? 'Saving profile…' : 'Save and continue'}
          </button>
        </form>
      )}

      {step === 'location' && (
        <div className="onboarding-form">
          <fieldset className="onboarding-fieldset">
            <legend>Show distance in</legend>
            <div className="onboarding-choice-grid onboarding-unit-choices">
              {(['km', 'mi'] as const).map((unit) => (
                <label className="onboarding-check" key={unit}>
                  <input
                    type="radio"
                    name="distance-unit"
                    checked={draft.distanceUnit === unit}
                    onChange={() => {
                      setDistanceUnitTouched(true)
                      updateDraft({ distanceUnit: unit })
                    }}
                  />
                  <span>{unit === 'km' ? 'Kilometres' : 'Miles'}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <LocationPicker initialCity={location} showTravelMode={false} onSelect={selectLocation} />
        </div>
      )}

      {step === 'intent' && (
        <form className="onboarding-form" onSubmit={submitIntent}>
          <fieldset className="onboarding-fieldset">
            <legend>Choose what feels right</legend>
            <div className="onboarding-intent-options">
              {intentOptions.map((option) => (
                <label
                  className={`onboarding-intent-option${draft.intent === option.value ? ' is-selected' : ''}`}
                  key={option.value}
                >
                  <input
                    type="radio"
                    name="intent"
                    value={option.value}
                    checked={draft.intent === option.value}
                    onChange={() => updateDraft({ intent: option.value })}
                  />
                  <span>
                    <strong>{option.label}</strong>
                    <small>{option.description}</small>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="onboarding-field" htmlFor="intent-note">
            <span>Add a little more context (optional)</span>
            <textarea
              id="intent-note"
              maxLength={120}
              rows={3}
              value={draft.intentNote}
              onChange={(event) => updateDraft({ intentNote: event.target.value })}
            />
          </label>
          <fieldset className="onboarding-fieldset">
            <legend>When are you usually free?</legend>
            <div className="onboarding-day-grid">
              {days.map((day, index) => (
                <label className="onboarding-check" key={day}>
                  <input
                    type="checkbox"
                    checked={availabilityDayIsSet(draft.availabilityMask, index)}
                    onChange={() =>
                      updateDraft({
                        availabilityMask: toggleAvailabilityDay(draft.availabilityMask, index),
                      })
                    }
                  />
                  <span>{day}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <button aria-busy={isSaving} className="home-action" type="submit" disabled={isSaving}>
            {isSaving && <LoadingIndicator label="Saving your plans…" variant="inline" />}
            {isSaving ? 'Saving your plans…' : 'Save and continue'}
          </button>
        </form>
      )}

      {step === 'vibe' && (
        <form className="onboarding-form" onSubmit={submitVibe}>
          <fieldset className="onboarding-fieldset">
            <legend>Pick a few things you enjoy</legend>
            <div className="onboarding-tag-grid">
              {vibeTags.map((tag) => (
                <label className="onboarding-tag" key={tag}>
                  <input
                    type="checkbox"
                    checked={draft.vibeTags.includes(tag)}
                    onChange={() =>
                      updateDraft({
                        vibeTags: draft.vibeTags.includes(tag)
                          ? draft.vibeTags.filter((item) => item !== tag)
                          : [...draft.vibeTags, tag],
                      })
                    }
                  />
                  <span>{tag}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="onboarding-fieldset">
            <legend>What matters to you? (optional)</legend>
            <div className="onboarding-tag-grid">
              {dealbreakerTags.map((tag) => (
                <label className="onboarding-tag" key={tag}>
                  <input
                    type="checkbox"
                    checked={draft.dealbreakers.includes(tag)}
                    onChange={() =>
                      updateDraft({
                        dealbreakers: draft.dealbreakers.includes(tag)
                          ? draft.dealbreakers.filter((item) => item !== tag)
                          : [...draft.dealbreakers, tag],
                      })
                    }
                  />
                  <span>{tag}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <button
            aria-busy={isSaving}
            className="home-action"
            type="submit"
            disabled={isSaving || !draft.vibeTags.length}
          >
            {isSaving && <LoadingIndicator label="Saving your interests…" variant="inline" />}
            {isSaving ? 'Saving your interests…' : 'Save and continue'}
          </button>
        </form>
      )}

      {step === 'photos' && (
        <div className="onboarding-form">
          <div className="onboarding-photo-grid">
            {snapshot.photos.map((photo) => (
              <article className="onboarding-photo" key={photo.id}>
                {photo.url ? (
                  <Image
                    src={photo.thumbnailUrl ?? photo.url}
                    alt={`Your photo ${photo.position + 1}`}
                    width={photo.width}
                    height={photo.height}
                    unoptimized
                  />
                ) : (
                  <div className="onboarding-photo-rejected">Photo unavailable</div>
                )}
                <div className="onboarding-photo-status">
                  <span>
                    {photo.moderationStatus === 'approved'
                      ? 'Approved'
                      : photo.moderationStatus === 'rejected'
                        ? 'Not approved'
                        : 'In review'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void removePhoto(photo.id)}
                    aria-label={`Remove photo ${photo.position + 1}`}
                    disabled={isUploading}
                  >
                    Remove
                  </button>
                </div>
              </article>
            ))}
          </div>
          {snapshot.photos.length < 6 && (
            <label className="onboarding-photo-upload">
              <span>
                {isUploading && <LoadingIndicator label="Uploading photos…" variant="inline" />}
                {isUploading ? 'Uploading photos…' : 'Add photos'}
              </span>
              <small>JPG, PNG or WebP. Up to 8 MB each.</small>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                disabled={isUploading}
                onChange={(event) => {
                  void uploadPhotos(event.currentTarget.files)
                  event.currentTarget.value = ''
                }}
              />
            </label>
          )}
          <button
            aria-busy={isSaving}
            className="home-action"
            type="button"
            disabled={
              isSaving ||
              isUploading ||
              snapshot.photos.filter((photo) => photo.moderationStatus !== 'rejected').length < 2
            }
            onClick={() => void saveStep('photos', {})}
          >
            {isSaving && <LoadingIndicator label="Saving your photos…" variant="inline" />}
            {isSaving ? 'Saving photos…' : 'Continue with these photos'}
          </button>
          {snapshot.photos.filter((photo) => photo.moderationStatus !== 'rejected').length < 2 && (
            <p className="onboarding-inline-note">
              Add two photos that are awaiting review or approved to continue.
            </p>
          )}
        </div>
      )}

      {step === 'review' && (
        <form className="onboarding-form" onSubmit={submitReview}>
          <div className="onboarding-review">
            <p>
              <strong>{draft.displayName || 'Your name'}</strong>
            </p>
            <p>
              {location
                ? [location.name, location.stateName, location.countryName]
                    .filter(Boolean)
                    .join(', ')
                : 'Choose a city'}
            </p>
            <p>{intentOptions.find((option) => option.value === draft.intent)?.label}</p>
            <p>
              {snapshot.photos.filter((photo) => photo.moderationStatus !== 'rejected').length}{' '}
              photos ready
            </p>
          </div>
          <label className="onboarding-field" htmlFor="onboarding-bio">
            <span>What should someone know before they say hello?</span>
            <textarea
              id="onboarding-bio"
              maxLength={300}
              minLength={1}
              required
              rows={4}
              value={draft.bio}
              onChange={(event) => updateDraft({ bio: event.target.value })}
            />
            <small>{draft.bio.trim().length}/300 characters</small>
          </label>
          <button aria-busy={isSaving} className="home-action" type="submit" disabled={isSaving}>
            {isSaving && <LoadingIndicator label="Saving your profile…" variant="inline" />}
            {isSaving
              ? mode === 'edit'
                ? 'Saving changes…'
                : 'Finishing your profile…'
              : mode === 'edit'
                ? 'Save changes'
                : 'Complete my profile'}
          </button>
        </form>
      )}

      {stepIndex > 1 && (
        <button
          className="onboarding-back"
          type="button"
          onClick={goBack}
          disabled={isSaving || isUploading}
        >
          Back to the previous step
        </button>
      )}
      {actionError && (
        <p className="home-error onboarding-error" role="alert">
          {actionError}
        </p>
      )}
      {loadError && snapshot && (
        <p className="home-error onboarding-error" role="alert">
          {loadError}
        </p>
      )}
      {isLoading && snapshot && (
        <LoadingIndicator label="Refreshing your saved setup…" variant="inline" />
      )}
    </div>
  )
}
