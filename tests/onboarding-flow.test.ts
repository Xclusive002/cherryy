import { describe, expect, it } from 'vitest'
import {
  onboardingProfilePayloadSchema,
  resolveOnboardingStep,
} from '../src/shared/onboarding-flow'
import { stableLocationUuid } from '../src/server/location-ids'

describe('onboarding flow', () => {
  it('starts at age confirmation and resumes at profile after DOB is saved', () => {
    expect(resolveOnboardingStep(0, false)).toBe('dob')
    expect(resolveOnboardingStep(0, true)).toBe('profile')
  })

  it('resumes saved steps, clamps progress, and marks completion explicitly', () => {
    expect(resolveOnboardingStep(3, true)).toBe('intent')
    expect(resolveOnboardingStep(99, true)).toBe('review')
    expect(resolveOnboardingStep(0, true, true)).toBe('complete')
  })

  it('preserves an explicit false hosting preference and defaults an omitted preference', () => {
    const profile = {
      step: 'profile' as const,
      displayName: 'Cherry',
      gender: 'woman' as const,
      seekingGenders: ['men' as const],
      ageMin: 18,
      ageMax: 99,
      maxDistance: 50,
    }

    expect(onboardingProfilePayloadSchema.parse({ ...profile, canHost: false }).canHost).toBe(false)
    expect(onboardingProfilePayloadSchema.parse(profile).canHost).toBeNull()
  })
})

describe('location IDs', () => {
  it('generates stable, type-specific UUIDs accepted by the database schema', () => {
    const countryId = stableLocationUuid('country', 1)
    expect(countryId).toBe(stableLocationUuid('country', '1'))
    expect(countryId).not.toBe(stableLocationUuid('state', 1))
    expect(countryId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
  })
})
