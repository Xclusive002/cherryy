import { haversineKm } from '../../shared/geo'
import type { MatchUser } from './types'

export function effectiveLocation(user: MatchUser, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (user.travel && user.travel.expiresAt > nowSeconds) {
    return { lat: user.travel.lat, lng: user.travel.lng, countryCode: user.travel.countryCode }
  }
  return { lat: user.lat, lng: user.lng, countryCode: user.countryCode }
}

export function normalizedGender(gender: string): string {
  return gender.startsWith('self_describe:') ? 'non_binary' : gender
}

export function seekingGenderName(gender: string): string {
  const normalized = normalizedGender(gender)
  if (normalized === 'man') return 'men'
  if (normalized === 'woman') return 'women'
  return 'non_binary'
}

export function intentsCompatible(a: MatchUser['intent'], b: MatchUser['intent']): boolean {
  return !(
    (a === 'tonight' && b === 'ongoing_casual') ||
    (a === 'ongoing_casual' && b === 'tonight')
  )
}

export function candidatePassesHardFilters(
  actor: MatchUser,
  candidate: MatchUser,
  nowSeconds = Math.floor(Date.now() / 1000),
  candidateLikedActor = false,
): boolean {
  if (actor.status !== 'active' || candidate.status !== 'active') return false
  if (!actor.onboardingDoneAt || !candidate.onboardingDoneAt) return false
  if (actor.age < 18 || candidate.age < 18) return false
  if (candidate.visibility === 'hidden') return false
  if (candidate.visibility === 'liked_only' && !candidateLikedActor) return false

  const actorGender = seekingGenderName(actor.gender)
  const candidateGender = seekingGenderName(candidate.gender)
  if (!actor.seekingGenders.includes(candidateGender) && !actor.seekingGenders.includes('everyone'))
    return false
  if (
    !candidate.seekingGenders.includes(actorGender) &&
    !candidate.seekingGenders.includes('everyone')
  )
    return false
  if (!intentsCompatible(actor.intent, candidate.intent)) return false
  if (actor.age < candidate.ageMin || actor.age > candidate.ageMax) return false
  if (candidate.age < actor.ageMin || candidate.age > actor.ageMax) return false

  const a = effectiveLocation(actor, nowSeconds)
  const c = effectiveLocation(candidate, nowSeconds)
  if (a.lat === null || a.lng === null || c.lat === null || c.lng === null) return false
  const distance = haversineKm(a.lat, a.lng, c.lat, c.lng)
  const radius = Math.min(actor.maxDistanceKm, candidate.maxDistanceKm)
  if (distance > radius) return false
  if (actor.sameCountryOnly || candidate.sameCountryOnly) {
    if (a.countryCode !== c.countryCode) return false
  }

  if (actor.openUnderageReport || candidate.openUnderageReport) return false

  for (const trait of candidate.dealbreakers) {
    if (actor.dealbreakers.includes(trait)) return false
  }
  for (const trait of actor.dealbreakers) {
    if (candidate.dealbreakers.includes(trait)) return false
  }
  return true
}
