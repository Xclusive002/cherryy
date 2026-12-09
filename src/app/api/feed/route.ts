import { asc, eq, inArray, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { distanceBand, haversineKm } from '../../../shared/geo'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { feedQueue, photos, profiles } from '../../../server/db/schema'
import { rebuildFeedQueue, loadMatchUser } from '../../../server/matching/postgres'
import {
  serializeProfile,
  type ProfilePhotoRecord,
  type ProfileRecord,
} from '../../../server/profile-serializer'
import { createProfileToken } from '../../../server/discovery-tokens'
import { createSupabaseServerClient } from '../../../server/supabase/server'
import { enforceRateLimit } from '../../../server/upstash-rate-limit'
import { getSafeDatabaseErrorDetails } from '../../../server/db-error-details'

export const runtime = 'nodejs'

type FeedProfileRow = ProfileRecord & Record<string, unknown>

const feedQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(500).default(0),
  maxDistanceKm: z.coerce.number().int().min(1).max(20038).optional(),
  sort: z.enum(['match', 'nearby']).default('match'),
})

export async function GET(request: Request) {
  const requestId = crypto.randomUUID()
  let stage = 'authentication'
  try {
    const supabase = await createSupabaseServerClient({ writable: true })
    const { data, error } = await supabase.auth.getUser()
    const user = data.user
    if (error || !user) {
      return NextResponse.json({ error: 'Sign in to view your feed.' }, { status: 401 })
    }

    stage = 'rate-limit'
    const rateLimitResponse = await enforceRateLimit(
      request,
      'geo-search',
      [
        { name: 'minute', limit: 30, windowSeconds: 60 },
        { name: 'day', limit: 500, windowSeconds: 86400 },
      ],
      user.id,
    )
    if (rateLimitResponse) return rateLimitResponse

    const query = feedQuerySchema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams.entries()),
    )
    if (!query.success) {
      return NextResponse.json({ error: 'The feed filters are invalid.' }, { status: 400 })
    }
    const { limit, offset, maxDistanceKm, sort } = query.data

    stage = 'profile'
    const actor = await loadMatchUser(user.id)
    if (!actor || !actor.onboardingDoneAt || !Number.isFinite(actor.age) || actor.age < 18) {
      return NextResponse.json(
        {
          error: 'Finish onboarding before viewing your feed.',
          redirectTo: '/onboarding',
        },
        { status: 403 },
      )
    }
    if (actor.status !== 'active') {
      return NextResponse.json(
        {
          error: 'This account is not available.',
          redirectTo: '/?error=account-unavailable',
        },
        { status: 403 },
      )
    }
    if (actor.openUnderageReport) {
      return NextResponse.json(
        { error: 'Your profile is hidden during a safety review.' },
        { status: 403 },
      )
    }

    stage = 'queue:touch-profile'
    const db = getAuthDatabase()
    await db.update(profiles).set({ updatedAt: new Date() }).where(eq(profiles.id, user.id))
    stage = 'queue:count'
    const [queueCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(feedQueue)
      .where(eq(feedQueue.userId, user.id))
    if (Number(queueCount?.count ?? 0) < 20) {
      stage = 'queue:rebuild'
      await rebuildFeedQueue(user.id, undefined, (rebuildStage) => {
        stage = `queue:rebuild:${rebuildStage}`
      })
    }

    stage = 'queue:read'
    const queue = await db.execute<{
      candidateId: string
      reasons: string[]
    }>(sql`
      SELECT queue.candidate_id::text AS "candidateId",
             queue.reasons
      FROM public.feed_queue queue
      INNER JOIN public.profiles viewer ON viewer."id" = queue."user_id"
      INNER JOIN public.profiles candidate ON candidate."id" = queue."candidate_id"
      INNER JOIN public.preferences candidate_preferences
        ON candidate_preferences."profile_id" = candidate."id"
      WHERE queue.user_id = ${user.id}::uuid
        AND viewer."status" = 'active'
        AND viewer."onboarding_done_at" IS NOT NULL
        AND viewer."date_of_birth" <= current_date - interval '18 years'
        AND candidate."status" = 'active'
        AND candidate."onboarding_done_at" IS NOT NULL
        AND candidate."date_of_birth" <= current_date - interval '18 years'
        AND candidate_preferences."visibility" <> 'hidden'
        AND (
          candidate_preferences."visibility" = 'everyone'
          OR EXISTS (
            SELECT 1 FROM public.swipes incoming
            WHERE incoming."actor_id" = candidate."id"
              AND incoming."target_id" = viewer."id"
              AND incoming."action" IN ('like', 'super')
          )
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.swipes previous_response
          WHERE previous_response."actor_id" = viewer."id"
            AND previous_response."target_id" = candidate."id"
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.matches match_row
          WHERE match_row."unmatched_at" IS NULL
            AND (
              (match_row."user_a" = viewer."id" AND match_row."user_b" = candidate."id")
              OR (match_row."user_b" = viewer."id" AND match_row."user_a" = candidate."id")
            )
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.blocks block
          WHERE (block."blocker_id" = viewer."id" AND block."blocked_id" = candidate."id")
             OR (block."blocker_id" = candidate."id" AND block."blocked_id" = viewer."id")
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.reports safety_report
          WHERE safety_report."target_id" IN (viewer."id", candidate."id")
            AND safety_report."reason" = 'underage'
            AND safety_report."status" = 'open'
        )
        AND (
          ${maxDistanceKm === undefined || maxDistanceKm >= 20038}
          OR (
            viewer."geog" IS NOT NULL
            AND candidate."geog" IS NOT NULL
            AND extensions.st_dwithin(
              viewer."geog",
              candidate."geog",
              ${maxDistanceKm ?? 20038} * 1000.0
            )
          )
        )
        AND (
          ${sort !== 'nearby'}
          OR (viewer."geog" IS NOT NULL AND candidate."geog" IS NOT NULL)
        )
      ORDER BY
        CASE
          WHEN ${sort === 'nearby'}
          THEN extensions.st_distance(viewer."geog", candidate."geog")
          ELSE NULL
        END ASC NULLS LAST,
        queue.score * CASE
        WHEN EXISTS (
          SELECT 1 FROM public.user_entitlements entitlement
          WHERE entitlement.user_id = queue.candidate_id
            AND entitlement.feature_key = 'profile_spotlight'
            AND entitlement.source IN ('purchase', 'admin')
            AND entitlement.available_at <= now()
            AND entitlement.quantity_remaining > 0
            AND (entitlement.expires_at IS NULL OR entitlement.expires_at > now())
        ) THEN 1.8
        WHEN EXISTS (
          SELECT 1 FROM public.user_entitlements entitlement
          WHERE entitlement.user_id = queue.candidate_id
            AND entitlement.feature_key IN ('profile_boost', 'profile_boost_active')
            AND (entitlement.source IN ('purchase', 'admin') OR entitlement.feature_key = 'profile_boost_active')
            AND entitlement.available_at <= now()
            AND entitlement.quantity_remaining > 0
            AND (entitlement.expires_at IS NULL OR entitlement.expires_at > now())
        ) THEN 1.3
        ELSE 1.0
      END DESC, queue.candidate_id
      LIMIT ${limit}
      OFFSET ${offset}
    `)
    if (!queue.length) return NextResponse.json({ candidates: [] })

    stage = 'candidate-query'
    const candidateIds = queue.map((item) => item.candidateId)
    const preferenceRows = await db.execute<{
      profileId: string
      vibeTags: string[]
    }>(sql`
      SELECT "profile_id"::text AS "profileId", "vibe_tags" AS "vibeTags"
      FROM public.preferences
      WHERE "profile_id" = ${user.id}::uuid
         OR "profile_id" = ANY(${candidateIds}::uuid[])
    `)
    const ownInterests = preferenceRows.find((row) => row.profileId === user.id)?.vibeTags ?? []
    const interestsByUser = new Map(
      preferenceRows.map((row) => [row.profileId, row.vibeTags ?? []]),
    )
    const rows = await db.execute<FeedProfileRow>(sql`
      SELECT p."id"::text AS "userId",
             p."display_name" AS "displayName",
             (p."email_verified_at" IS NOT NULL) AS "emailVerified",
             p."date_of_birth"::text AS "dob",
             p."gender",
             p."bio",
             p."country_code" AS "countryCode",
             country."name" AS "countryName",
             state."name" AS "stateName",
             city."name" AS "cityName",
             p."timezone",
             p."distance_unit" AS "distanceUnit"
      FROM public.profiles p
      INNER JOIN public.countries country ON country."iso2" = p."country_code"
      INNER JOIN public.cities city ON city."id" = p."city_id"
      LEFT JOIN public.states state ON state."id" = p."state_id"
      WHERE p."id" = ANY(${candidateIds}::uuid[])
        AND p."status" = 'active'
        AND p."onboarding_done_at" IS NOT NULL
    `)
    const photoRows = await db
      .select({
        id: photos.id,
        userId: photos.userId,
        storageKey: photos.storageKey,
        position: photos.position,
        width: photos.width,
        height: photos.height,
        moderationStatus: photos.moderationStatus,
        createdAt: photos.createdAt,
      })
      .from(photos)
      .where(inArray(photos.userId, candidateIds))
      .orderBy(asc(photos.userId), asc(photos.position))

    const photosByUser = new Map<string, ProfilePhotoRecord[]>()
    for (const photo of photoRows) {
      const records = photosByUser.get(photo.userId) ?? []
      records.push({
        id: photo.id,
        storageKey: photo.storageKey,
        position: photo.position,
        width: photo.width,
        height: photo.height,
        moderationStatus: photo.moderationStatus,
        createdAt: photo.createdAt,
      })
      photosByUser.set(photo.userId, records)
    }

    stage = 'profile-serialization'
    const profileById = new Map(rows.map((row) => [row.userId, row]))
    const queueById = new Map(queue.map((item) => [item.candidateId, item]))
    const candidates = await Promise.all(
      candidateIds.map(async (candidateId) => {
        const record = profileById.get(candidateId)
        const candidate = await loadMatchUser(candidateId)
        const queued = queueById.get(candidateId)
        if (!record || !candidate || !queued) return null

        const profile = await serializeProfile(
          record,
          photosByUser.get(candidateId) ?? [],
          new Date(),
          user.id,
        )
        const distanceKm =
          actor.lat !== null &&
          actor.lng !== null &&
          candidate.lat !== null &&
          candidate.lng !== null
            ? haversineKm(actor.lat, actor.lng, candidate.lat, candidate.lng)
            : null
        if (maxDistanceKm !== undefined && (distanceKm === null || distanceKm > maxDistanceKm)) {
          return null
        }
        return {
          ...profile,
          id: createProfileToken(candidateId),
          reasons: queued.reasons,
          sharedInterests: (interestsByUser.get(candidateId) ?? [])
            .filter((interest) => ownInterests.includes(interest))
            .slice(0, 2),
          intent: candidate.intent,
          intentNote: candidate.intentNote,
          distanceBand:
            distanceKm === null
              ? 'Distance unavailable'
              : distanceBand(distanceKm, actor.distanceUnit),
        }
      }),
    )

    return NextResponse.json({ candidates: candidates.filter((candidate) => candidate !== null) })
  } catch (error) {
    console.error('Discovery feed request failed.', {
      requestId,
      stage,
      errorName: error instanceof Error ? error.name : 'UnknownError',
      ...getSafeDatabaseErrorDetails(error),
    })
    return NextResponse.json(
      {
        error: 'The feed request failed. Try again; if it continues, share this reference.',
        requestId,
      },
      { status: 500, headers: { 'x-request-id': requestId } },
    )
  }
}
