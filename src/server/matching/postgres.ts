import { eq, sql, type SQL } from 'drizzle-orm'
import { getAuthDatabase } from '../db/auth-runtime'
import { feedQueue } from '../db/schema'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import * as schema from '../db/schema'
import { ageOnDate } from '../profile-serializer'
import { candidatePassesHardFilters } from './filters'
import { matchFeatures } from './features'
import { topReasons } from './explain'
import { rankCandidates } from './rank'
import { finalScore } from './score'
import { matchingConfig } from './config'
import type { Intent, Visibility } from '../db/schema'
import type { MatchUser } from './types'

interface MatchRow extends Record<string, unknown> {
  id: string
  status: MatchUser['status']
  createdAt: Date | string
  lastActiveAt: Date | string
  dateOfBirth: string
  gender: string
  countryCode: string | null
  lat: number | null
  lng: number | null
  timezone: string | null
  onboardingDoneAt: Date | string | null
  verifiedPhotoAt: Date | string | null
  seekingGenders: string[]
  ageMin: number
  ageMax: number
  maxDistanceKm: number
  sameCountryOnly: boolean
  intent: Intent
  intentNote: string | null
  distanceUnit: 'km' | 'mi'
  availabilityMask: number
  vibeTags: string[]
  dealbreakers: string[]
  canHost: boolean | null
  visibility: Visibility
  bio: string | null
  photoCount: number
  prefVector: string | Record<string, number> | number[] | null
  swipeCount: number
  historicalLikeRate: number
  responseRate: number
  impressionsToday: number
  openReports: number
  openUnderageReport: boolean
  candidateLikedActor?: boolean
}

type MatchExecutor = Pick<PostgresJsDatabase<typeof schema>, 'execute'>

function toSeconds(value: Date | string | null): number | null {
  if (value === null) return null
  const date = value instanceof Date ? value : new Date(value)
  return Math.floor(date.getTime() / 1000)
}

function affinityWeights(value: MatchRow['prefVector']): Record<string, number> {
  let parsed: unknown = value
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value)
    } catch {
      return {}
    }
  }
  if (Array.isArray(parsed)) {
    return Object.fromEntries(
      parsed.map((weight, index) => [`legacy:${index}`, typeof weight === 'number' ? weight : 0]),
    )
  }
  if (parsed && typeof parsed === 'object') {
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number',
      ),
    )
  }
  return {}
}

function rowToUser(row: MatchRow, nowSeconds: number): MatchUser {
  return {
    id: row.id,
    status: row.status,
    createdAt: toSeconds(row.createdAt) ?? nowSeconds,
    lastActiveAt: toSeconds(row.lastActiveAt) ?? nowSeconds,
    age: ageOnDate(row.dateOfBirth, new Date(nowSeconds * 1000)),
    gender: row.gender,
    countryCode: row.countryCode ?? '',
    lat: row.lat,
    lng: row.lng,
    timezone: row.timezone,
    onboardingDoneAt: toSeconds(row.onboardingDoneAt),
    verifiedPhotoAt: toSeconds(row.verifiedPhotoAt),
    seekingGenders: row.seekingGenders,
    ageMin: row.ageMin,
    ageMax: row.ageMax,
    maxDistanceKm: row.maxDistanceKm,
    sameCountryOnly: row.sameCountryOnly,
    intent: row.intent,
    intentNote: row.intentNote,
    distanceUnit: row.distanceUnit,
    availabilityMask: row.availabilityMask,
    vibeTags: row.vibeTags,
    dealbreakers: row.dealbreakers,
    canHost: row.canHost,
    visibility: row.visibility,
    bio: row.bio,
    photoCount: row.photoCount,
    prefVector: affinityWeights(row.prefVector),
    responseRate: row.responseRate,
    impressionsToday: row.impressionsToday,
    openReports: row.openReports,
    openUnderageReport: row.openUnderageReport,
    swipeCount: row.swipeCount,
    historicalLikeRate: row.historicalLikeRate,
    travel: null,
  }
}

function matchUserFields(
  profileAlias: 'p' | 'candidate',
  preferenceAlias: 'pref' | 'candidate_pref',
) {
  const profile = sql.raw(profileAlias)
  const preference = sql.raw(preferenceAlias)
  return sql`
    ${profile}."id",
    ${profile}."status",
    ${profile}."created_at" AS "createdAt",
    ${profile}."updated_at" AS "lastActiveAt",
    ${profile}."date_of_birth"::text AS "dateOfBirth",
    ${profile}."gender",
    ${profile}."country_code" AS "countryCode",
    extensions.st_y(${profile}."geog"::extensions.geometry) AS "lat",
    extensions.st_x(${profile}."geog"::extensions.geometry) AS "lng",
    ${profile}."timezone",
    ${profile}."onboarding_done_at" AS "onboardingDoneAt",
    ${profile}."verified_photo_at" AS "verifiedPhotoAt",
    ${preference}."seeking_genders" AS "seekingGenders",
    ${preference}."age_min" AS "ageMin",
    ${preference}."age_max" AS "ageMax",
    ${preference}."max_distance_km" AS "maxDistanceKm",
    ${preference}."same_country_only" AS "sameCountryOnly",
    ${preference}."intent",
    ${preference}."intent_note" AS "intentNote",
    ${profile}."distance_unit" AS "distanceUnit",
    ${preference}."availability_mask" AS "availabilityMask",
    ${preference}."vibe_tags" AS "vibeTags",
    ${preference}."dealbreakers",
    ${preference}."can_host" AS "canHost",
    ${preference}."visibility",
    ${profile}."bio",
    (SELECT count(*)::int FROM public.photos photo
      WHERE photo."user_id" = ${profile}."id" AND photo."moderation_status" = 'approved') AS "photoCount",
    COALESCE(signal."pref_vector", '[]'::jsonb)::text AS "prefVector",
    (SELECT count(*)::int FROM public.swipes swipe
      WHERE swipe."actor_id" = ${profile}."id") AS "swipeCount",
    COALESCE(
      (SELECT count(*) FILTER (WHERE swipe."action" IN ('like', 'super'))::float8
         / NULLIF(count(*)::float8, 0)
       FROM public.swipes swipe WHERE swipe."actor_id" = ${profile}."id"),
      0.5
    ) AS "historicalLikeRate",
    COALESCE(signal."response_rate", 0.5) AS "responseRate",
    COALESCE(signal."impressions_today", 0) AS "impressionsToday",
    (SELECT count(*)::int FROM public.reports report
      WHERE report."target_id" = ${profile}."id" AND report."status" = 'open') AS "openReports",
    EXISTS (SELECT 1 FROM public.reports report
      WHERE report."target_id" = ${profile}."id"
        AND report."status" = 'open' AND report."reason" = 'underage') AS "openUnderageReport"
  `
}

export async function loadMatchUser(
  userId: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  executor: MatchExecutor = getAuthDatabase(),
): Promise<MatchUser | null> {
  const rows = await executor.execute<MatchRow>(sql`
    SELECT ${matchUserFields('p', 'pref')}
    FROM public.profiles p
    INNER JOIN public.preferences pref ON pref."profile_id" = p."id"
    LEFT JOIN public.user_signals signal ON signal."user_id" = p."id"
    WHERE p."id" = ${userId}::uuid
    LIMIT 1
  `)
  return rows[0] ? rowToUser(rows[0], nowSeconds) : null
}

export function candidateQuery(actorId: string, targetId?: string): SQL<MatchRow> {
  const targetFilter = targetId ? sql`AND candidate."id" = ${targetId}::uuid` : sql``
  return sql<MatchRow>`
    WITH actor AS (
      SELECT p."id", p."status", p."date_of_birth", p."gender", p."country_code",
             p."geog", p."onboarding_done_at", pref."seeking_genders", pref."age_min",
             pref."age_max", pref."max_distance_km", pref."intent", pref."same_country_only",
             pref."dealbreakers"
      FROM public.profiles p
      INNER JOIN public.preferences pref ON pref."profile_id" = p."id"
      WHERE p."id" = ${actorId}::uuid
        AND p."status" = 'active'
        AND p."onboarding_done_at" IS NOT NULL
        AND p."date_of_birth" <= current_date - interval '18 years'
        AND p."geog" IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.reports report
          WHERE report."target_id" = p."id"
            AND report."status" = 'open' AND report."reason" = 'underage'
        )
    )
    SELECT ${matchUserFields('candidate', 'candidate_pref')},
      EXISTS (
        SELECT 1 FROM public.swipes reciprocal
        WHERE reciprocal."actor_id" = candidate."id"
          AND reciprocal."target_id" = actor."id"
          AND reciprocal."action" IN ('like', 'super')
      ) AS "candidateLikedActor"
    FROM public.profiles candidate
    INNER JOIN public.preferences candidate_pref ON candidate_pref."profile_id" = candidate."id"
    LEFT JOIN public.user_signals signal ON signal."user_id" = candidate."id"
    CROSS JOIN actor
    WHERE candidate."id" <> actor."id"
      AND candidate."status" = 'active'
      AND candidate."onboarding_done_at" IS NOT NULL
      AND candidate."date_of_birth" <= current_date - interval '18 years'
      AND candidate."geog" IS NOT NULL
      AND extensions.st_dwithin(
        candidate."geog",
        actor."geog",
      LEAST(actor."max_distance_km", candidate_pref."max_distance_km") * 1000.0
      )
      AND EXTRACT(YEAR FROM age(current_date, candidate."date_of_birth"))
        BETWEEN actor."age_min" AND actor."age_max"
      AND EXTRACT(YEAR FROM age(current_date, actor."date_of_birth"))
        BETWEEN candidate_pref."age_min" AND candidate_pref."age_max"
      AND (
        actor."seeking_genders" && ARRAY[
          CASE WHEN candidate."gender" = 'man' THEN 'men'
               WHEN candidate."gender" = 'woman' THEN 'women'
               ELSE 'non_binary' END
        ]::text[]
        OR 'everyone' = ANY(actor."seeking_genders")
      )
      AND (
        candidate_pref."seeking_genders" && ARRAY[
          CASE WHEN actor."gender" = 'man' THEN 'men'
               WHEN actor."gender" = 'woman' THEN 'women'
               ELSE 'non_binary' END
        ]::text[]
        OR 'everyone' = ANY(candidate_pref."seeking_genders")
      )
      AND NOT (
        (actor."intent" = 'tonight' AND candidate_pref."intent" = 'ongoing_casual')
        OR (actor."intent" = 'ongoing_casual' AND candidate_pref."intent" = 'tonight')
      )
      AND candidate_pref."visibility" <> 'hidden'
      AND (
        candidate_pref."visibility" = 'everyone'
        OR EXISTS (
          SELECT 1 FROM public.swipes liked
          WHERE liked."actor_id" = candidate."id"
            AND liked."target_id" = actor."id"
            AND liked."action" IN ('like', 'super')
        )
      )
      AND (
        (NOT actor."same_country_only" AND NOT candidate_pref."same_country_only")
        OR candidate."country_code" = actor."country_code"
      )
      AND NOT (actor."dealbreakers" && candidate_pref."dealbreakers")
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE block."blocker_id" = actor."id" AND block."blocked_id" = candidate."id"
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE block."blocker_id" = candidate."id" AND block."blocked_id" = actor."id"
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.swipes prior
        WHERE prior."actor_id" = actor."id" AND prior."target_id" = candidate."id"
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.reports report
        WHERE report."target_id" = candidate."id"
          AND report."status" = 'open' AND report."reason" = 'underage'
      )
      ${targetFilter}
    ORDER BY candidate."created_at" DESC
    LIMIT 300
  `
}

export async function buildCandidatePool(
  actorId: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  reportStage?: (stage: string) => void,
): Promise<MatchUser[]> {
  reportStage?.('query-candidates')
  const rows = await getAuthDatabase().execute<MatchRow>(candidateQuery(actorId))
  reportStage?.('load-actor')
  const actor = await loadMatchUser(actorId, nowSeconds)
  if (!actor) return []
  reportStage?.('filter-candidates')
  return rows
    .filter((row) =>
      candidatePassesHardFilters(
        actor,
        rowToUser(row, nowSeconds),
        nowSeconds,
        Boolean(row.candidateLikedActor),
      ),
    )
    .map((row) => rowToUser(row, nowSeconds))
}

export async function rebuildFeedQueue(
  actorId: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  reportStage?: (stage: string) => void,
): Promise<number> {
  reportStage?.('load-actor')
  const actor = await loadMatchUser(actorId, nowSeconds)
  if (!actor) return 0

  reportStage?.('retrieve-candidates')
  const candidates = await buildCandidatePool(actorId, nowSeconds, (stage) => {
    reportStage?.(`retrieve-candidates:${stage}`)
  })
  reportStage?.('score-candidates')
  const scored = candidates.map((candidate) => {
    const features = matchFeatures(actor, candidate, nowSeconds)
    return {
      candidate,
      features,
      score: finalScore(actor, candidate, features, nowSeconds),
      reasons: topReasons(actor, candidate, features),
    }
  })
  const ranked = rankCandidates(scored, `${actorId}:${nowSeconds}`, matchingConfig.queueSize)
  reportStage?.('persist-queue')
  const db = getAuthDatabase()
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      SELECT "id" FROM public.profiles WHERE "id" = ${actorId}::uuid FOR UPDATE
    `)
    await tx.delete(feedQueue).where(eq(feedQueue.userId, actorId))
    if (ranked.length) {
      await tx.insert(feedQueue).values(
        ranked.map((entry) => ({
          userId: actorId,
          candidateId: entry.candidate.id,
          score: entry.score,
          reasons: entry.reasons,
          createdAt: new Date(nowSeconds * 1000),
        })),
      )
    }
  })
  reportStage?.('complete')
  return ranked.length
}
