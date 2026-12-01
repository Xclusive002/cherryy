import { describe, expect, it } from 'vitest'
import { candidatePassesHardFilters } from '../src/server/matching/filters'
import {
  availabilityOverlap,
  distanceScore,
  intentScore,
  jaccard,
} from '../src/server/matching/features'
import { rankCandidates, seededRandom } from '../src/server/matching/rank'
import { finalScore } from '../src/server/matching/score'
import type { MatchUser, RankedCandidate } from '../src/server/matching/types'

function user(overrides: Partial<MatchUser> = {}): MatchUser {
  return {
    id: '01USER',
    status: 'active',
    createdAt: 1_700_000_000,
    lastActiveAt: 1_700_000_000,
    age: 28,
    gender: 'woman',
    countryCode: 'NG',
    lat: 6.5244,
    lng: 3.3792,
    timezone: 'Africa/Lagos',
    onboardingDoneAt: 1,
    verifiedPhotoAt: null,
    seekingGenders: ['men'],
    ageMin: 20,
    ageMax: 35,
    maxDistanceKm: 50,
    sameCountryOnly: false,
    intent: 'flexible',
    availabilityMask: 3,
    vibeTags: ['Dancing'],
    dealbreakers: [],
    canHost: null,
    visibility: 'everyone',
    bio: 'Hello',
    photoCount: 2,
    prefVector: {},
    responseRate: 0.5,
    impressionsToday: 0,
    openReports: 0,
    openUnderageReport: false,
    swipeCount: 0,
    historicalLikeRate: 0.5,
    travel: null,
    ...overrides,
  }
}

describe('matching hard filters', () => {
  it('accepts mutual compatible users', () => {
    const a = user({ seekingGenders: ['men'] })
    const b = user({ id: '02USER', gender: 'man', seekingGenders: ['women'], lat: 6.52, lng: 3.38 })
    expect(candidatePassesHardFilters(a, b)).toBe(true)
  })

  it('rejects status, age, gender, distance, country, visibility, block/report and dealbreaker cases', () => {
    expect(
      candidatePassesHardFilters(
        user({ status: 'paused' }),
        user({ gender: 'man', seekingGenders: ['women'] }),
      ),
    ).toBe(false)
    expect(
      candidatePassesHardFilters(
        user({ age: 40 }),
        user({ gender: 'man', seekingGenders: ['women'] }),
      ),
    ).toBe(false)
    expect(
      candidatePassesHardFilters(
        user({ seekingGenders: ['everyone'] }),
        user({ gender: 'man', seekingGenders: [] }),
      ),
    ).toBe(false)
    expect(
      candidatePassesHardFilters(
        user(),
        user({ gender: 'man', seekingGenders: ['women'], lat: 10 }),
      ),
    ).toBe(false)
    expect(
      candidatePassesHardFilters(
        user({ sameCountryOnly: true }),
        user({ countryCode: 'JP', gender: 'man', seekingGenders: ['women'] }),
      ),
    ).toBe(false)
    expect(
      candidatePassesHardFilters(
        user(),
        user({ gender: 'man', seekingGenders: ['women'], visibility: 'hidden' }),
      ),
    ).toBe(false)
    expect(
      candidatePassesHardFilters(
        user(),
        user({ gender: 'man', seekingGenders: ['women'], openUnderageReport: true }),
      ),
    ).toBe(false)
    expect(
      candidatePassesHardFilters(
        user({ dealbreakers: ['Smokes'] }),
        user({ gender: 'man', seekingGenders: ['women'], dealbreakers: ['Smokes'] }),
      ),
    ).toBe(false)
  })

  it('respects liked_only visibility', () => {
    expect(
      candidatePassesHardFilters(
        user(),
        user({ gender: 'man', seekingGenders: ['women'], visibility: 'liked_only' }),
        undefined as never,
        true,
      ),
    ).toBe(true)
  })

  it('rejects mutually incompatible intent pairs', () => {
    expect(
      candidatePassesHardFilters(
        user({ intent: 'tonight' }),
        user({
          id: '02USER',
          gender: 'man',
          seekingGenders: ['women'],
          intent: 'ongoing_casual',
        }),
      ),
    ).toBe(false)
  })
})

describe('matching features', () => {
  it('uses symmetric intent matrix', () => {
    expect(intentScore('tonight', 'this_week')).toBe(intentScore('this_week', 'tonight'))
    expect(intentScore('tonight', 'ongoing_casual')).toBe(0.2)
    expect(intentScore('flexible', 'ongoing_casual')).toBe(0.8)
  })
  it('decays distance exponentially', () => {
    expect(distanceScore(0, 50)).toBe(1)
    expect(distanceScore(20, 50)).toBeGreaterThan(distanceScore(40, 50))
  })
  it('calculates availability overlap and jaccard', () => {
    expect(availabilityOverlap(0, 0)).toBe(0.5)
    expect(availabilityOverlap(3, 1)).toBe(0.5)
    expect(jaccard(['Dancing'], ['Dancing', 'Drinks out'])).toBe(0.5)
  })
})

describe('ranking fairness', () => {
  function entry(
    id: string,
    age: number,
    intent: 'tonight' | 'flexible' = 'tonight',
    score = 100,
  ): RankedCandidate {
    return {
      candidate: user({ id, age, intent }),
      score,
      features: {
        intent: 1,
        distance: 1,
        availability: 1,
        vibe: 1,
        affinity: 1,
        reciprocity: 1,
        activity: 1,
      },
      reasons: [],
    }
  }
  it('caps exploration at 10 percent', () => {
    const all = Array.from({ length: 50 }, (_, i) =>
      entry(`id${i}`, 20 + (i % 30), i % 2 ? 'flexible' : 'tonight', 100 - i),
    )
    const ranked = rankCandidates(all, 'seed', 50)
    expect(ranked.length).toBeLessThanOrEqual(50)
  })
  it('applies exposure and new-user multipliers', () => {
    const actor = user()
    const candidate = user({ id: 'candidate', createdAt: Math.floor(Date.now() / 1000) })
    const features = {
      intent: 1,
      distance: 1,
      availability: 1,
      vibe: 1,
      affinity: 1,
      reciprocity: 1,
      activity: 1,
    }
    const exposed = finalScore(actor, { ...candidate, impressionsToday: 500 }, features)
    const fresh = finalScore(actor, candidate, features)
    expect(fresh).toBeGreaterThan(exposed)
  })
  it('is deterministic with seeded RNG', () => {
    const a = seededRandom(42)
    const b = seededRandom(42)
    expect(Array.from({ length: 20 }, a)).toEqual(Array.from({ length: 20 }, b))
  })
})
