import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildMatchCelebration,
  createDebouncedAction,
  defaultDiscoverFilters,
  discoverLayoutMode,
  discoverSectionOrder,
  filterDiscoverProfiles,
  readDiscoverFilters,
  removeDiscoverProfile,
  restoreDiscoverProfile,
  type DiscoverProfile,
} from '../src/shared/discover-ui'

const profile: DiscoverProfile = {
  id: 'opaque-profile-token',
  displayName: 'Avery',
  age: 29,
  bio: null,
  emailVerified: true,
  photoVerified: false,
  location: { cityName: 'Lagos', stateName: 'Lagos', countryName: 'Nigeria' },
  distanceBand: 'under 2 km',
  interests: ['Live music', 'Coffee first'],
  sharedInterests: ['Live music'],
  photos: [],
}

afterEach(() => {
  vi.useRealTimers()
})

describe('Discover screen behavior', () => {
  it('keeps the requested sections in order', () => {
    expect(discoverSectionOrder).toEqual([
      'likes-you',
      'quick-add',
      'nearby',
      'discover-grid',
      'invite-code',
    ])
  })

  it('filters candidates and restores saved filters safely', () => {
    const filters = {
      ...defaultDiscoverFilters,
      minAge: 25,
      maxAge: 32,
      country: 'nigeria',
      interests: ['Live music'],
    }

    expect(readDiscoverFilters(JSON.stringify(filters))).toEqual(filters)
    expect(readDiscoverFilters('{invalid')).toEqual(defaultDiscoverFilters)
    expect(readDiscoverFilters(JSON.stringify(defaultDiscoverFilters)).maxDistanceKm).toBe(20038)
    expect(filterDiscoverProfiles([profile], filters)).toEqual([profile])
    expect(filterDiscoverProfiles([profile], { ...filters, minAge: 30 })).toEqual([])
  })

  it('rolls back an optimistic removal in its original position', () => {
    const other: DiscoverProfile = { ...profile, id: 'other-token', displayName: 'Morgan' }
    const original = [profile, other]
    const optimistic = removeDiscoverProfile(original, profile.id)

    expect(optimistic.profiles).toEqual([other])
    expect(optimistic.removed).not.toBeNull()
    expect(restoreDiscoverProfile(optimistic.profiles, optimistic.removed!)).toEqual(original)
  })

  it('creates a chat destination for a mutual-like celebration', () => {
    expect(buildMatchCelebration(profile, 'match-123')).toEqual({
      profile,
      matchId: 'match-123',
      chatHref: '/chat/match-123',
    })
  })

  it('debounces searches and maps the requested responsive breakpoints', () => {
    vi.useFakeTimers()
    const search = vi.fn()
    const debouncedSearch = createDebouncedAction(search, 250)
    debouncedSearch('a')
    debouncedSearch('av')

    vi.advanceTimersByTime(249)
    expect(search).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(search).toHaveBeenCalledOnce()
    expect(search).toHaveBeenCalledWith('av')

    debouncedSearch('unfinished')
    debouncedSearch.cancel()
    vi.advanceTimersByTime(250)
    expect(search).toHaveBeenCalledOnce()

    expect([discoverLayoutMode(390), discoverLayoutMode(900), discoverLayoutMode(1280)]).toEqual([
      'mobile',
      'tablet',
      'desktop',
    ])
  })
})
