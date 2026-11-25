import { matchingConfig } from './config'
import { distanceBetween } from './features'
import type { MatchFeatures, MatchUser } from './types'

export function finalScore(
  actor: MatchUser,
  candidate: MatchUser,
  features: MatchFeatures,
  nowSeconds = Math.floor(Date.now() / 1000),
): number {
  const weights = matchingConfig.weights
  const base =
    100 *
    (weights.intent * features.intent +
      weights.distance * features.distance +
      weights.availability * features.availability +
      weights.vibe * features.vibe +
      weights.affinity * features.affinity +
      weights.reciprocity * features.reciprocity +
      weights.activity * features.activity)
  const verified = candidate.verifiedPhotoAt !== null ? 1.05 : 1
  const newUser = candidate.createdAt > nowSeconds - 72 * 3600 ? 1.15 : 1
  const exposure = 1 / (1 + candidate.impressionsToday / matchingConfig.exposureCapDivisor)
  const reportRisk = 1 - Math.min(0.5, candidate.openReports * 0.15)
  const responseRate = candidate.responseRate ?? 0.5
  const responseBonus = 0.9 + 0.2 * responseRate
  return base * verified * newUser * exposure * reportRisk * responseBonus
}

export function scoreDistanceLabel(
  actor: MatchUser,
  candidate: MatchUser,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const km = distanceBetween(actor, candidate, nowSeconds)
  if (!Number.isFinite(km)) return 'Distance unavailable'
  if (km < 2) return 'About 2 km apart'
  if (km < 5) return `About ${Math.round(km)} km apart`
  if (km < 10) return `About ${Math.round(km / 5) * 5} km apart`
  return `About ${Math.round(km)} km apart`
}
