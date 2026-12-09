import { z } from 'zod'

export const discoverSectionOrder = [
  'likes-you',
  'quick-add',
  'nearby',
  'discover-grid',
  'invite-code',
] as const

export const discoverFiltersSchema = z.object({
  minAge: z.number().int().min(18).max(99),
  maxAge: z.number().int().min(18).max(99),
  maxDistanceKm: z.number().int().min(1).max(20038),
  country: z.string().max(80),
  state: z.string().max(80),
  city: z.string().max(80),
  interests: z.array(z.string().max(60)).max(30),
  onlineNow: z.boolean(),
})

export type DiscoverFilters = z.infer<typeof discoverFiltersSchema>

export const defaultDiscoverFilters: DiscoverFilters = {
  minAge: 18,
  maxAge: 99,
  maxDistanceKm: 20038,
  country: '',
  state: '',
  city: '',
  interests: [],
  onlineNow: false,
}

export interface DiscoverProfile {
  id: string
  matchedChatId?: string | null
  displayName: string
  age: number
  bio: string | null
  emailVerified: boolean
  photoVerified: boolean
  location: {
    cityName: string
    stateName: string | null
    countryName: string
  }
  distanceBand: string
  interests: string[]
  sharedInterests: string[]
  intent?: string | null
  photos: Array<{ url: string; thumbnailUrl: string; id: string }>
}

export function readDiscoverFilters(value: string | null): DiscoverFilters {
  if (!value) return defaultDiscoverFilters
  try {
    const parsed: unknown = JSON.parse(value)
    const result = discoverFiltersSchema.safeParse(parsed)
    if (!result.success || result.data.minAge > result.data.maxAge) return defaultDiscoverFilters
    return result.data
  } catch {
    return defaultDiscoverFilters
  }
}

export function filterDiscoverProfiles(
  profiles: DiscoverProfile[],
  filters: DiscoverFilters,
): DiscoverProfile[] {
  const includes = (value: string, query: string) =>
    !query || value.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())

  return profiles.filter(
    (profile) =>
      profile.age >= filters.minAge &&
      profile.age <= filters.maxAge &&
      includes(profile.location.countryName, filters.country) &&
      includes(profile.location.stateName ?? '', filters.state) &&
      includes(profile.location.cityName, filters.city) &&
      (!filters.interests.length ||
        filters.interests.some((interest) => profile.interests.includes(interest))),
  )
}

export interface RemovedDiscoverProfile {
  profile: DiscoverProfile
  index: number
}

export function removeDiscoverProfile(
  profiles: DiscoverProfile[],
  profileId: string,
): { profiles: DiscoverProfile[]; removed: RemovedDiscoverProfile | null } {
  const index = profiles.findIndex((profile) => profile.id === profileId)
  if (index < 0) return { profiles, removed: null }
  return {
    profiles: profiles.filter((profile) => profile.id !== profileId),
    removed: { profile: profiles[index], index },
  }
}

export function restoreDiscoverProfile(
  profiles: DiscoverProfile[],
  removed: RemovedDiscoverProfile,
): DiscoverProfile[] {
  if (profiles.some((profile) => profile.id === removed.profile.id)) return profiles
  const next = [...profiles]
  next.splice(Math.min(removed.index, next.length), 0, removed.profile)
  return next
}

export function discoverLayoutMode(width: number): 'mobile' | 'tablet' | 'desktop' {
  if (width >= 1024) return 'desktop'
  if (width >= 768) return 'tablet'
  return 'mobile'
}

export function createDebouncedAction<T extends unknown[]>(
  action: (...args: T) => void,
  delayMs: number,
) {
  let timeout: ReturnType<typeof setTimeout> | undefined
  const debounced = (...args: T) => {
    if (timeout) clearTimeout(timeout)
    timeout = setTimeout(() => {
      timeout = undefined
      action(...args)
    }, delayMs)
  }
  debounced.cancel = () => {
    if (timeout) clearTimeout(timeout)
    timeout = undefined
  }
  return debounced
}

export function buildMatchCelebration(
  profile: DiscoverProfile,
  matchId: string,
): { profile: DiscoverProfile; matchId: string; chatHref: string } {
  return { profile, matchId, chatHref: `/chat/${matchId}` }
}
