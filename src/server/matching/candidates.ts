import { boundingBox } from '../../shared/geo'
import type { Env } from '../env'
import type { Intent, Visibility } from '../db/schema'
import { candidatePassesHardFilters } from './filters'
import type { MatchUser } from './types'

interface MatchRow {
  id: string
  status: MatchUser['status']
  createdAt: number
  lastActiveAt: number
  dob: string
  gender: string
  countryCode: string
  lat: number | null
  lng: number | null
  timezone: string | null
  onboardingDoneAt: number | null
  verifiedPhotoAt: number | null
  seekingGenders: string
  ageMin: number
  ageMax: number
  maxDistanceKm: number
  sameCountryOnly: number
  intent: Intent
  intentNote: string | null
  distanceUnit: 'km' | 'mi'
  availabilityMask: number
  vibeTags: string
  dealbreakers: string
  canHost: number | null
  visibility: Visibility
  bio: string | null
  photoCount: number
  prefVector: string
  swipeCount: number
  historicalLikeRate: number
  responseRate: number
  impressionsToday: number
  openReports: number
  openUnderageReport: number
  travelLat: number | null
  travelLng: number | null
  travelCountryCode: string | null
  travelExpiresAt: number | null
}

function parseJsonArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : []
  } catch {
    return []
  }
}

function parseWeightMap(value: string): Record<string, number> {
  try {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.fromEntries(
        Object.entries(parsed).filter(
          (entry): entry is [string, number] => typeof entry[1] === 'number',
        ),
      )
    }
    if (Array.isArray(parsed)) {
      return Object.fromEntries(
        parsed.map((value, index) => [`legacy:${index}`, typeof value === 'number' ? value : 0]),
      )
    }
  } catch {
    return {}
  }
  return {}
}

export function ageOn(dateOfBirth: string, nowSeconds = Math.floor(Date.now() / 1000)): number {
  const today = new Date(nowSeconds * 1000)
  const birth = new Date(`${dateOfBirth}T00:00:00Z`)
  let age = today.getUTCFullYear() - birth.getUTCFullYear()
  if (
    today.getUTCMonth() < birth.getUTCMonth() ||
    (today.getUTCMonth() === birth.getUTCMonth() && today.getUTCDate() < birth.getUTCDate())
  )
    age -= 1
  return age
}

function rowToUser(row: MatchRow, nowSeconds: number): MatchUser {
  return {
    id: row.id,
    status: row.status,
    createdAt: row.createdAt,
    lastActiveAt: row.lastActiveAt,
    age: ageOn(row.dob, nowSeconds),
    gender: row.gender,
    countryCode:
      row.travelExpiresAt && row.travelExpiresAt > nowSeconds && row.travelCountryCode
        ? row.travelCountryCode
        : row.countryCode,
    lat: row.travelExpiresAt && row.travelExpiresAt > nowSeconds ? row.travelLat : row.lat,
    lng: row.travelExpiresAt && row.travelExpiresAt > nowSeconds ? row.travelLng : row.lng,
    timezone: row.timezone,
    onboardingDoneAt: row.onboardingDoneAt,
    verifiedPhotoAt: row.verifiedPhotoAt,
    seekingGenders: parseJsonArray(row.seekingGenders),
    ageMin: row.ageMin,
    ageMax: row.ageMax,
    maxDistanceKm: row.maxDistanceKm,
    sameCountryOnly: row.sameCountryOnly === 1,
    intent: row.intent,
    intentNote: row.intentNote,
    distanceUnit: row.distanceUnit,
    availabilityMask: row.availabilityMask,
    vibeTags: parseJsonArray(row.vibeTags),
    dealbreakers: parseJsonArray(row.dealbreakers),
    canHost: row.canHost === null ? null : row.canHost === 1,
    visibility: row.visibility,
    bio: row.bio,
    photoCount: row.photoCount,
    prefVector: parseWeightMap(row.prefVector),
    responseRate: row.responseRate ?? 0.5,
    impressionsToday: row.impressionsToday ?? 0,
    openReports: row.openReports ?? 0,
    openUnderageReport: row.openUnderageReport === 1,
    swipeCount: row.swipeCount ?? 0,
    historicalLikeRate: row.historicalLikeRate ?? 0.5,
    travel:
      row.travelExpiresAt &&
      row.travelExpiresAt > nowSeconds &&
      row.travelLat !== null &&
      row.travelLng !== null
        ? {
            lat: row.travelLat,
            lng: row.travelLng,
            countryCode: row.travelCountryCode ?? row.countryCode,
            expiresAt: row.travelExpiresAt,
          }
        : null,
  }
}

const SELECT_USER = `
SELECT u.id, u.status, u.discovery_paused_at AS discoveryPausedAt,
       u.created_at AS createdAt, u.last_active_at AS lastActiveAt,
       p.dob, p.gender, p.country_code AS countryCode,
       COALESCE(tc.lat, p.lat_coarse) AS lat,
       COALESCE(tc.lng, p.lng_coarse) AS lng,
       p.timezone, p.onboarding_done_at AS onboardingDoneAt, p.verified_photo_at AS verifiedPhotoAt,
       pr.seeking_genders AS seekingGenders, pr.age_min AS ageMin, pr.age_max AS ageMax,
       pr.max_distance_km AS maxDistanceKm, pr.same_country_only AS sameCountryOnly,
       pr.intent, pr.intent_note AS intentNote, p.distance_unit AS distanceUnit,
       pr.availability_mask AS availabilityMask, pr.vibe_tags AS vibeTags,
       pr.dealbreakers, pr.can_host AS canHost, pr.visibility, p.bio,
       (SELECT COUNT(*) FROM photos ph WHERE ph.user_id = u.id AND ph.moderation_status = 'approved') AS photoCount,
       COALESCE(s.pref_vector, '[]') AS prefVector,
       COALESCE(s.response_rate, 0.5) AS responseRate,
       COALESCE(s.impressions_today, 0) AS impressionsToday,
       (SELECT COUNT(*) FROM reports r WHERE r.target_id = u.id AND r.status = 'open') AS openReports,
       (SELECT COUNT(*) FROM reports r WHERE r.target_id = u.id AND r.status = 'open' AND r.reason = 'underage') AS openUnderageReport,
       (SELECT COUNT(*) FROM swipes sx WHERE sx.actor_id = u.id) AS swipeCount,
       COALESCE((SELECT 1.0 * SUM(CASE WHEN sx.action = 'like' THEN 1 ELSE 0 END) / NULLIF(COUNT(*), 0) FROM swipes sx WHERE sx.actor_id = u.id), 0.5) AS historicalLikeRate,
       tc.lat AS travelLat, tc.lng AS travelLng, tc.country_id AS travelCountryId,
       coTravel.iso2 AS travelCountryCode, tl.expires_at AS travelExpiresAt
FROM users u
INNER JOIN profiles p ON p.user_id = u.id
INNER JOIN preferences pr ON pr.user_id = u.id
LEFT JOIN user_signals s ON s.user_id = u.id
LEFT JOIN travel_locations tl ON tl.user_id = u.id AND tl.expires_at > ?
LEFT JOIN cities tc ON tc.id = tl.city_id
LEFT JOIN countries coTravel ON coTravel.id = tl.country_id`

export async function loadMatchUser(
  env: Env,
  userId: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<MatchUser | null> {
  const row = await env.DB.prepare(
    `${SELECT_USER} WHERE u.id = ? AND u.safety_hold_at IS NULL AND u.discovery_paused_at IS NULL LIMIT 1`,
  )
    .bind(nowSeconds, userId)
    .first<MatchRow>()
  return row ? rowToUser(row, nowSeconds) : null
}

export async function buildCandidatePool(
  env: Env,
  actor: MatchUser,
  limit = 300,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<MatchUser[]> {
  const location =
    actor.travel && actor.travel.expiresAt > nowSeconds
      ? actor.travel
      : { lat: actor.lat, lng: actor.lng }
  if (location.lat === null || location.lng === null) return []
  const box = boundingBox(location.lat, location.lng, Math.min(actor.maxDistanceKm, 5000))
  const longitudeConditions = box.longitudeRanges.map(
    () => '(p.lng_coarse >= ? AND p.lng_coarse <= ?)',
  )

  const candidateSql = `${SELECT_USER}
WHERE u.id != ?
  AND u.status = 'active'
  AND u.safety_hold_at IS NULL
  AND u.discovery_paused_at IS NULL
  AND p.onboarding_done_at IS NOT NULL
  AND COALESCE(tc.lat, p.lat_coarse) IS NOT NULL AND COALESCE(tc.lng, p.lng_coarse) IS NOT NULL
  AND COALESCE(tc.lat, p.lat_coarse) >= ? AND COALESCE(tc.lat, p.lat_coarse) <= ?
  AND (${longitudeConditions.join(' OR ').replaceAll('p.lng_coarse', 'COALESCE(tc.lng, p.lng_coarse)')})
  AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?))
  AND NOT EXISTS (SELECT 1 FROM swipes s WHERE s.actor_id = ? AND s.target_id = u.id)
  AND NOT EXISTS (SELECT 1 FROM reports r WHERE r.target_id = u.id AND r.status = 'open' AND r.reason = 'underage')
LIMIT ?`

  const candidateBindings = [
    nowSeconds,
    actor.id,
    box.south,
    box.north,
    ...box.longitudeRanges.flatMap(([west, east]) => [west, east]),
    actor.id,
    actor.id,
    actor.id,
    limit,
  ]
  const { results } = await env.DB.prepare(candidateSql)
    .bind(...candidateBindings)
    .all<MatchRow>()

  const candidates: MatchUser[] = []
  for (const row of results) {
    const candidate = rowToUser(row, nowSeconds)
    const candidateLikedActor = await env.DB.prepare(
      'SELECT 1 AS liked FROM swipes WHERE actor_id = ? AND target_id = ? AND action = ? LIMIT 1',
    )
      .bind(candidate.id, actor.id, 'like')
      .first<{ liked: number }>()
    if (candidatePassesHardFilters(actor, candidate, nowSeconds, Boolean(candidateLikedActor)))
      candidates.push(candidate)
  }
  return candidates.slice(0, limit)
}
