import { z } from 'zod'
import { citySchema } from './location'
import {
  dealbreakerTags,
  genderChoiceSchema,
  intentStepSchema,
  seekingGenderSchema,
  vibeTags,
} from './onboarding'
import { distanceUnitSchema, intentSchema, moderationStatusSchema } from './enums'

export const ONBOARDING_STEPS = [
  'dob',
  'profile',
  'location',
  'intent',
  'vibe',
  'photos',
  'review',
] as const

export const onboardingFlowStepSchema = z.enum([...ONBOARDING_STEPS, 'complete'])
export type OnboardingFlowStep = z.infer<typeof onboardingFlowStepSchema>

export function resolveOnboardingStep(
  progress: number,
  hasDateOfBirth: boolean,
  isComplete = false,
): OnboardingFlowStep {
  if (isComplete) return 'complete'
  if (!hasDateOfBirth) return 'dob'
  const index = Math.max(1, Math.min(ONBOARDING_STEPS.length - 1, Math.floor(progress)))
  return ONBOARDING_STEPS[index]
}

export const onboardingSnapshotSchema = z.object({
  step: onboardingFlowStepSchema,
  complete: z.boolean(),
  profile: z.object({
    displayName: z.string().nullable(),
    dateOfBirth: z.string().nullable(),
    gender: z.string().nullable(),
    genderChoice: genderChoiceSchema.nullable(),
    genderDescription: z.string().nullable(),
    bio: z.string().nullable(),
    countryCode: z.string().nullable(),
    cityId: z.string().uuid().nullable(),
    distanceUnit: distanceUnitSchema,
    onboardingStep: z.number().int().nonnegative(),
  }),
  preferences: z
    .object({
      seekingGenders: z.array(seekingGenderSchema),
      ageMin: z.number().int(),
      ageMax: z.number().int(),
      maxDistanceKm: z.number().int(),
      sameCountryOnly: z.boolean(),
      canHost: z.boolean().nullable(),
      intent: intentSchema,
      intentNote: z.string().nullable(),
      availabilityMask: z.number().int(),
      vibeTags: z.array(z.enum(vibeTags)),
      dealbreakers: z.array(z.enum(dealbreakerTags)),
    })
    .nullable(),
  location: citySchema.nullable(),
  photos: z.array(
    z.object({
      id: z.string().uuid(),
      position: z.number().int().nonnegative(),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      moderationStatus: moderationStatusSchema,
      createdAt: z.number().int().nonnegative(),
      url: z.string().url().nullable(),
      thumbnailUrl: z.string().url().nullable(),
    }),
  ),
})

export const onboardingProfilePayloadSchema = z
  .object({
    step: z.literal('profile'),
    displayName: z.string().trim().min(1).max(80),
  })
  .merge(
    z.object({
      gender: genderChoiceSchema,
      genderDescription: z.string().trim().min(1).max(40).optional(),
      seekingGenders: z.array(seekingGenderSchema).min(1).max(4),
      ageMin: z.number().int().min(18).max(99),
      ageMax: z.number().int().min(18).max(99),
      maxDistance: z.union([
        z.number().int().min(1).max(5000),
        z.literal('same_country'),
        z.literal('anywhere'),
      ]),
      canHost: z.boolean().nullable().optional().default(null),
    }),
  )
  .refine((value) => value.ageMax >= value.ageMin, {
    path: ['ageMax'],
    message: 'Maximum age must be at least the minimum age.',
  })
  .refine(
    (value) => !value.seekingGenders.includes('everyone') || value.seekingGenders.length === 1,
    {
      path: ['seekingGenders'],
      message: 'Choose everyone on its own, or select specific genders.',
    },
  )
  .refine(
    (value) =>
      (value.gender === 'self_describe' && Boolean(value.genderDescription?.trim())) ||
      (value.gender !== 'self_describe' && value.genderDescription === undefined),
    { path: ['genderDescription'], message: 'Describe your gender to continue.' },
  )

export const onboardingLocationPayloadSchema = z.object({
  step: z.literal('location'),
  cityId: z.string().uuid(),
  distanceUnit: distanceUnitSchema,
})

export const onboardingIntentPayloadSchema = intentStepSchema.extend({
  step: z.literal('intent'),
})

export const onboardingVibePayloadSchema = z.object({
  step: z.literal('vibe'),
  vibeTags: z.array(z.enum(vibeTags)).min(1).max(vibeTags.length),
  dealbreakers: z.array(z.enum(dealbreakerTags)).max(dealbreakerTags.length),
})

export const onboardingPhotosPayloadSchema = z.object({
  step: z.literal('photos'),
})

export const onboardingReviewPayloadSchema = z.object({
  step: z.literal('review'),
  bio: z.string().trim().min(1).max(300),
})
