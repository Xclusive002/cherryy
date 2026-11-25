import { matchFeatures } from '../src/server/matching/features'
import { finalScore } from '../src/server/matching/score'
import type { MatchUser } from '../src/server/matching/types'

const countries = ['US', 'GB', 'NG', 'JP', 'BR', 'DE', 'FR', 'IN', 'ZA', 'MX', 'AU', 'CA']
const intents = ['tonight', 'this_week', 'flexible', 'ongoing_casual'] as const
const genders = ['man', 'woman', 'non_binary'] as const

function syntheticUser(index: number): MatchUser {
  const age = 18 + ((index * 7) % 49)
  return {
    id: `U${index.toString().padStart(4, '0')}`,
    status: 'active',
    createdAt: 1_700_000_000 - (index % 30) * 86400,
    lastActiveAt: 1_700_000_000 - (index % 72) * 3600,
    age,
    gender: genders[index % genders.length]!,
    countryCode: countries[index % countries.length]!,
    lat: 20 + ((index * 37) % 140) / 2 - 35,
    lng: -170 + ((index * 53) % 340),
    timezone: 'UTC',
    onboardingDoneAt: 1_700_000_000,
    verifiedPhotoAt: index % 4 === 0 ? 1_700_000_000 : null,
    seekingGenders: ['everyone'],
    ageMin: 18,
    ageMax: 99,
    maxDistanceKm: 500,
    sameCountryOnly: false,
    intent: intents[index % intents.length]!,
    availabilityMask: (1 << (index % 28)) | (1 << ((index + 3) % 28)),
    vibeTags: [`vibe-${index % 12}`],
    dealbreakers: [],
    canHost: index % 3 === 0 ? true : index % 3 === 1 ? false : null,
    visibility: 'everyone',
    bio: index % 5 ? 'Hi' : null,
    photoCount: 1 + (index % 6),
    prefVector: {},
    responseRate: 0.3 + (index % 7) * 0.1,
    impressionsToday: index % 20,
    openReports: 0,
    openUnderageReport: false,
    swipeCount: 0,
    historicalLikeRate: 0.5,
    travel: null,
  }
}

function gini(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const total = sorted.reduce((sum, value) => sum + value, 0)
  if (!total) return 0
  let weighted = 0
  for (let index = 0; index < sorted.length; index += 1) weighted += (index + 1) * sorted[index]!
  return (2 * weighted) / (sorted.length * total) - (sorted.length + 1) / sorted.length
}

const users = Array.from({ length: 500 }, (_, index) => syntheticUser(index))
const scores: number[] = []
let crossCountry = 0
let pairs = 0
const exposure = new Array<number>(users.length).fill(0)
const byGender = new Map<string, number[]>()
const byAge = new Map<string, number[]>()

for (let index = 0; index < users.length; index += 1) {
  const actor = users[index]!
  for (let offset = 1; offset <= 25; offset += 1) {
    const candidate = users[(index + offset) % users.length]!
    if (candidate.status !== 'active') continue
    const features = matchFeatures(actor, candidate)
    const score = finalScore(actor, candidate, features)
    scores.push(score)
    pairs += 1
    if (candidate.countryCode !== actor.countryCode) crossCountry += 1
    exposure[(index + offset) % users.length]! += 1
    const genderScores = byGender.get(candidate.gender) ?? []
    genderScores.push(score)
    byGender.set(candidate.gender, genderScores)
    const ageBucket = `${Math.floor(candidate.age / 5) * 5}-${Math.floor(candidate.age / 5) * 5 + 4}`
    const ageScores = byAge.get(ageBucket) ?? []
    ageScores.push(score)
    byAge.set(ageBucket, ageScores)
  }
}

const average = scores.reduce((sum, value) => sum + value, 0) / Math.max(1, scores.length)
console.log(
  JSON.stringify(
    {
      users: users.length,
      pairs,
      averageScore: Number(average.toFixed(3)),
      scoreMin: Number(Math.min(...scores).toFixed(3)),
      scoreMax: Number(Math.max(...scores).toFixed(3)),
      crossCountryShare: Number((crossCountry / Math.max(1, pairs)).toFixed(3)),
      exposureGini: Number(gini(exposure).toFixed(3)),
      scoreByGender: Object.fromEntries(
        [...byGender].map(([key, values]) => [
          key,
          Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3)),
        ]),
      ),
      scoreByAgeBucket: Object.fromEntries(
        [...byAge].map(([key, values]) => [
          key,
          Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3)),
        ]),
      ),
    },
    null,
    2,
  ),
)
