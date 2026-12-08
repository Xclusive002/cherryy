import { asc, eq, inArray, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { distanceBand, haversineKm } from '../../../shared/geo'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { feedQueue, photos, profiles } from '../../../server/db/schema'
import { rebuildFeedQueue, loadMatchUser } from '../../../server/matching/postgres'
import {
  serializeProfile,
  type ProfilePhotoRecord,
  type ProfileRecord,
} from '../../../server/profile-serializer'
import { createSupabaseServerClient } from '../../../server/supabase/server'
import { enforceRateLimit } from '../../../server/upstash-rate-limit'
import { getSafeDatabaseErrorDetails } from '../../../server/db-error-details'

export const runtime = 'nodejs'

type FeedProfileRow = ProfileRecord & Record<string, unknown>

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

    const limitValue = new URL(request.url).searchParams.get('limit') ?? '20'
    const limit = Number(limitValue)
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      return NextResponse.json({ error: 'Limit must be between 1 and 50.' }, { status: 400 })
    }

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
      WHERE queue.user_id = ${user.id}::uuid
      ORDER BY queue.score * CASE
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
    `)
    if (!queue.length) return NextResponse.json({ candidates: [] })

    stage = 'candidate-query'
    const candidateIds = queue.map((item) => item.candidateId)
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
        return {
          ...profile,
          reasons: queued.reasons,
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
