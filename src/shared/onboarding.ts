import { z } from 'zod'
import { distanceUnitSchema, intentSchema } from './enums'

export const onboardingStepSchema = z.enum([
  'dob',
  'location',
  'preferences',
  'intent',
  'vibe',
  'photos',
  'review',
])

export const genderChoiceSchema = z.enum(['man', 'woman', 'non_binary', 'self_describe'])
export const seekingGenderSchema = z.enum(['men', 'women', 'non_binary', 'everyone'])

export const vibeTags = [
  'Drinks out',
  'Dancing',
  'Quiet night in',
  'Spontaneous plans',
  'Trying somewhere new',
  'Live music',
  'Long conversations',
  'Late-night food',
  'Coffee first',
  'Art and galleries',
  'Outdoor walks',
  'City exploring',
  'Weekend escapes',
  'Travelling',
  'Low-key evenings',
  'Dress up and go out',
  'Film night',
  'Cooking together',
  'Board games',
  'Good playlists',
  'Meet new people',
  'Keep it private',
  'Plan ahead',
  'Last-minute plans',
  'Brunch dates',
  'Comedy shows',
  'Beach days',
  'Bookshops',
  'Dancing lessons',
  'A little adventure',
] as const

export const dealbreakerTags = [
  'Smokes',
  'Heavy drinking',
  'Not open to talking about protection',
  'Hosts only',
  'Doesn’t respect a no',
  'Pressures me to drink',
  'Doesn’t communicate plans',
  'Cancels without notice',
  'Not comfortable meeting in public first',
  'Not open about what they want',
  'Disrespectful messages',
  'No clear recent photos',
  'Not willing to verify age',
  'Keeps pushing after I say no',
] as const

export const dobStepSchema = z.object({
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
})

export const locationStepSchema = z.object({
  cityId: z.string().min(1).max(64),
  distanceUnit: distanceUnitSchema,
})

export const preferencesStepSchema = z
  .object({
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
  })
  .refine((value) => value.ageMax >= value.ageMin, {
    path: ['ageMax'],
    message: 'Maximum age must be at least the minimum age.',
  })
  .refine(
    (value) =>
      (value.gender === 'self_describe' && Boolean(value.genderDescription?.trim())) ||
      (value.gender !== 'self_describe' && value.genderDescription === undefined),
    { path: ['genderDescription'], message: 'Describe your gender to continue.' },
  )

export const intentStepSchema = z.object({
  intent: intentSchema,
  intentNote: z.string().trim().max(120).optional().default(''),
  availabilityMask: z.number().int().min(0).max(268435455),
})

export const vibeStepSchema = z.object({
  vibeTags: z.array(z.enum(vibeTags)).min(1).max(vibeTags.length),
  dealbreakers: z.array(z.enum(dealbreakerTags)).max(dealbreakerTags.length),
})

export const reviewStepSchema = z.object({
  bio: z.string().trim().min(1).max(300),
})

export const onboardingDraftSchema = z.object({
  displayName: z.string().optional(),
  dob: dobStepSchema.shape.dob.optional(),
  cityId: locationStepSchema.shape.cityId.optional(),
  countryIso2: z.string().length(2).optional(),
  stateId: z.string().nullable().optional(),
  cityName: z.string().optional(),
  countryName: z.string().optional(),
  stateName: z.string().nullable().optional(),
  distanceUnit: distanceUnitSchema.optional(),
  gender: z.string().optional(),
  genderChoice: genderChoiceSchema.optional(),
  genderDescription: z.string().optional(),
  seekingGenders: z.array(seekingGenderSchema).optional(),
  ageMin: z.number().optional(),
  ageMax: z.number().optional(),
  maxDistanceKm: z.number().optional(),
  maxDistanceOption: z
    .union([z.number(), z.literal('same_country'), z.literal('anywhere')])
    .optional(),
  sameCountryOnly: z.boolean().optional(),
  intent: intentSchema.optional(),
  intentNote: z.string().optional(),
  availabilityMask: z.number().optional(),
  vibeTags: z.array(z.string()).optional(),
  dealbreakers: z.array(z.string()).optional(),
  bio: z.string().optional(),
})

export type OnboardingStep = z.infer<typeof onboardingStepSchema>
export type OnboardingDraft = z.infer<typeof onboardingDraftSchema>
