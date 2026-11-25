import type { Intent } from '../db/schema'
import { haversineKm } from '../../shared/geo'
import { effectiveLocation } from './filters'
import type { MatchFeatures, MatchUser } from './types'

export function intentScore(a: Intent, b: Intent): number {
  if (a === b) return 1
  if (a === 'flexible' || b === 'flexible') return 0.8
  const pair = new Set([a, b])
  if (pair.has('tonight') && pair.has('this_week')) return 0.6
  if (pair.has('tonight') && pair.has('ongoing_casual')) return 0.2
  if (pair.has('this_week') && pair.has('ongoing_casual')) return 0.5
  return 0.5
}

export function distanceScore(distanceKm: number, radiusKm: number): number {
  return radiusKm <= 0 ? 0 : Math.exp(-distanceKm / (0.4 * radiusKm))
}

function timezoneOffsetHours(timezone: string | null, nowSeconds = 1_700_000_000): number {
  if (!timezone) return 0
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      timeZoneName: 'shortOffset',
    }).formatToParts(new Date(nowSeconds * 1000))
    const offset = parts.find((part) => part.type === 'timeZoneName')?.value ?? 'GMT'
    const match = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(offset)
    if (!match) return 0
    return (match[1] === '+' ? 1 : -1) * (Number(match[2]) + Number(match[3] ?? 0) / 60)
  } catch {
    return 0
  }
}

export function availabilityOverlap(
  maskA: number,
  maskB: number,
  timezoneA?: string | null,
  timezoneB?: string | null,
  nowSeconds = 1_700_000_000,
): number {
  const blockShift = Math.round(
    (timezoneOffsetHours(timezoneB ?? null, nowSeconds) -
      timezoneOffsetHours(timezoneA ?? null, nowSeconds)) /
      6,
  )
  let normalizedB = maskB
  if (blockShift !== 0) {
    const shift = ((blockShift % 28) + 28) % 28
    normalizedB = ((maskB << shift) | (maskB >>> (28 - shift))) & 0x0fffffff
  }
  if (maskA === 0 && normalizedB === 0) return 0.5
  const union = maskA | normalizedB
  if (union === 0) return 0.5
  const popcount = (value: number) => {
    let count = 0
    for (let remaining = value; remaining > 0; remaining &= remaining - 1) count += 1
    return count
  }
  return popcount(maskA & normalizedB) / popcount(union)
}

export function jaccard(a: string[], b: string[]): number {
  const left = new Set(a)
  const right = new Set(b)
  if (!left.size && !right.size) return 1
  let intersection = 0
  for (const item of left) if (right.has(item)) intersection += 1
  const union = new Set([...left, ...right]).size
  return union ? intersection / union : 0
}

export function complementarity(a: MatchUser, b: MatchUser): number {
  if ((a.canHost === true && b.canHost === false) || (a.canHost === false && b.canHost === true))
    return 1
  return 0.5
}

export function sigmoid(value: number): number {
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, value))))
}

export function sparseFeatures(user: MatchUser): Record<string, number> {
  const features: Record<string, number> = {
    [`age:${Math.floor(user.age / 5) * 5}`]: 1,
    [`intent:${user.intent}`]: 1,
    [`distance:${Math.floor(Math.log2(Math.max(1, user.maxDistanceKm)))}`]: 1,
    [`hasBio:${user.bio?.trim() ? 'yes' : 'no'}`]: 1,
    [`photoCount:${Math.min(6, user.photoCount)}`]: 1,
  }
  for (const tag of user.vibeTags) features[`vibe:${tag}`] = 1
  return features
}

export function dot(weights: Record<string, number>, features: Record<string, number>): number {
  return Object.entries(features).reduce(
    (sum, [key, value]) => sum + (weights[key] ?? 0) * value,
    0,
  )
}

export function affinityScore(actor: MatchUser, candidate: MatchUser): number {
  return sigmoid(dot(actor.prefVector, sparseFeatures(candidate)))
}

export function reciprocityScore(actor: MatchUser, candidate: MatchUser): number {
  if (candidate.swipeCount < 10) return 0.5
  const learned = sigmoid(dot(candidate.prefVector, sparseFeatures(actor)))
  const historical = candidate.historicalLikeRate
  return learned * 0.7 + historical * 0.3
}

export function activityScore(user: MatchUser, nowSeconds = Math.floor(Date.now() / 1000)): number {
  const hours = Math.max(0, (nowSeconds - user.lastActiveAt) / 3600)
  return Math.exp(-hours / 48)
}

export function distanceBetween(
  a: MatchUser,
  b: MatchUser,
  nowSeconds = Math.floor(Date.now() / 1000),
): number {
  const aLocation = effectiveLocation(a, nowSeconds)
  const bLocation = effectiveLocation(b, nowSeconds)
  if (
    aLocation.lat === null ||
    aLocation.lng === null ||
    bLocation.lat === null ||
    bLocation.lng === null
  )
    return Infinity
  return haversineKm(aLocation.lat, aLocation.lng, bLocation.lat, bLocation.lng)
}

export function matchFeatures(
  actor: MatchUser,
  candidate: MatchUser,
  nowSeconds = Math.floor(Date.now() / 1000),
): MatchFeatures {
  const distance = distanceBetween(actor, candidate, nowSeconds)
  const radius = Math.min(actor.maxDistanceKm, candidate.maxDistanceKm)
  return {
    intent: intentScore(actor.intent, candidate.intent),
    distance: distanceScore(distance, radius),
    availability: availabilityOverlap(
      actor.availabilityMask,
      candidate.availabilityMask,
      actor.timezone,
      candidate.timezone,
      nowSeconds,
    ),
    vibe:
      0.7 * jaccard(actor.vibeTags, candidate.vibeTags) + 0.3 * complementarity(actor, candidate),
    affinity: affinityScore(actor, candidate),
    reciprocity: reciprocityScore(actor, candidate),
    activity: activityScore(candidate, nowSeconds),
  }
}
