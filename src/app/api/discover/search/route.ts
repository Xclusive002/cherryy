import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '../../../../server/chat-access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import {
  serializeDiscoveryProfiles,
  type DiscoveryProfileRecord,
} from '../../../../server/discovery-profile-serializer'
import { loadMatchUser } from '../../../../server/matching/postgres'
import { serializePhotos, type ProfilePhotoRecord } from '../../../../server/profile-serializer'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

const querySchema = z.object({
  q: z.string().trim().min(1).max(80),
})

type SearchProfileRow = Omit<DiscoveryProfileRecord, 'distanceKm'> & {
  distanceKm: number | string | null
  userId: string
}

interface SearchMatchRow extends Record<string, unknown> {
  matchId: string
  userId: string
  displayName: string
  photoId: string | null
  storageKey: string | null
  position: number | null
  width: number | null
  height: number | null
  moderationStatus: ProfilePhotoRecord['moderationStatus'] | null
  photoCreatedAt: Date | null
}

export async function GET(request: Request) {
  const user = await getAuthenticatedUser()
  if (!user) {
    return NextResponse.json({ error: 'Sign in to search Cherryy.' }, { status: 401 })
  }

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

  const query = querySchema.safeParse({
    q: new URL(request.url).searchParams.get('q') ?? '',
  })
  if (!query.success) {
    return NextResponse.json({ error: 'Enter a name to search.' }, { status: 400 })
  }

  const actor = await loadMatchUser(user.id)
  if (!actor || !actor.onboardingDoneAt || !Number.isFinite(actor.age) || actor.age < 18) {
    return NextResponse.json(
      { error: 'Finish onboarding before searching profiles.' },
      { status: 403 },
    )
  }
  if (actor.status !== 'active') {
    return NextResponse.json({ error: 'This account is not available.' }, { status: 403 })
  }
  if (actor.openUnderageReport) {
    return NextResponse.json(
      { error: 'Your profile is hidden during a safety review.' },
      { status: 403 },
    )
  }

  const db = getAuthDatabase()
  const peopleRows = await db.execute<SearchProfileRow>(sql`
    SELECT profile."id"::text AS "userId",
           COALESCE(profile."display_name", 'Cherryy member') AS "displayName",
           profile."date_of_birth"::text AS "dob",
           profile."gender",
           profile."bio",
           profile."country_code" AS "countryCode",
           country."name" AS "countryName",
           state."name" AS "stateName",
           city."name" AS "cityName",
           own."timezone",
           own."distance_unit" AS "distanceUnit",
           (profile."email_verified_at" IS NOT NULL) AS "emailVerified",
           (profile."verified_photo_at" IS NOT NULL) AS "photoVerified",
           preference."vibe_tags" AS "interests",
           CASE
             WHEN own."geog" IS NULL OR profile."geog" IS NULL THEN NULL
             ELSE extensions.st_distance(own."geog", profile."geog") / 1000.0
           END AS "distanceKm"
    FROM public.feed_queue queue
    INNER JOIN public.profiles profile ON profile."id" = queue."candidate_id"
    INNER JOIN public.preferences preference ON preference."profile_id" = profile."id"
    INNER JOIN public.profiles own ON own."id" = ${user.id}::uuid
    INNER JOIN public.countries country ON country."iso2" = profile."country_code"
    INNER JOIN public.cities city ON city."id" = profile."city_id"
    LEFT JOIN public.states state ON state."id" = profile."state_id"
    WHERE queue."user_id" = ${user.id}::uuid
      AND profile."status" = 'active'
      AND profile."onboarding_done_at" IS NOT NULL
      AND profile."date_of_birth" <= current_date - interval '18 years'
      AND preference."visibility" <> 'hidden'
      AND (
        preference."visibility" = 'everyone'
        OR EXISTS (
          SELECT 1 FROM public.swipes incoming
          WHERE incoming."actor_id" = profile."id"
            AND incoming."target_id" = own."id"
            AND incoming."action" IN ('like', 'super')
        )
      )
      AND position(lower(${query.data.q}) in lower(profile."display_name")) > 0
      AND NOT EXISTS (
        SELECT 1 FROM public.matches matched
        WHERE matched."unmatched_at" IS NULL
          AND (
            (matched."user_a" = ${user.id}::uuid AND matched."user_b" = profile."id")
            OR (matched."user_b" = ${user.id}::uuid AND matched."user_a" = profile."id")
          )
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE (block."blocker_id" = ${user.id}::uuid AND block."blocked_id" = profile."id")
           OR (block."blocker_id" = profile."id" AND block."blocked_id" = ${user.id}::uuid)
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.reports safety_report
        WHERE safety_report."target_id" IN (${user.id}::uuid, profile."id")
          AND safety_report."reason" = 'underage'
          AND safety_report."status" = 'open'
      )
    ORDER BY queue."score" DESC, profile."display_name"
    LIMIT 15
  `)
  const ownPreferences = await db.execute<{ vibeTags: string[] }>(sql`
    SELECT "vibe_tags" AS "vibeTags"
    FROM public.preferences
    WHERE "profile_id" = ${user.id}::uuid
    LIMIT 1
  `)
  const people = await serializeDiscoveryProfiles(
    peopleRows.map((row) => ({
      ...row,
      distanceKm: row.distanceKm === null ? null : Number(row.distanceKm),
      interests: row.interests ?? [],
    })),
    user.id,
    ownPreferences[0]?.vibeTags ?? [],
  )

  const matchRows = await db.execute<SearchMatchRow>(sql`
    SELECT match_row."id"::text AS "matchId",
           other."id"::text AS "userId",
           COALESCE(other."display_name", 'Cherryy member') AS "displayName",
           photo."id"::text AS "photoId",
           photo."storage_key" AS "storageKey",
           photo."position" AS "position",
           photo."width" AS "width",
           photo."height" AS "height",
           photo."moderation_status" AS "moderationStatus",
           photo."created_at" AS "photoCreatedAt"
    FROM public.matches match_row
    INNER JOIN public.profiles other
      ON other."id" = CASE
        WHEN match_row."user_a" = ${user.id}::uuid THEN match_row."user_b"
        ELSE match_row."user_a"
      END
     AND other."status" = 'active'
     AND other."onboarding_done_at" IS NOT NULL
     AND other."date_of_birth" <= current_date - interval '18 years'
    INNER JOIN public.preferences other_preferences
      ON other_preferences."profile_id" = other."id"
     AND other_preferences."visibility" <> 'hidden'
    LEFT JOIN LATERAL (
      SELECT candidate_photo."id", candidate_photo."storage_key",
             candidate_photo."position", candidate_photo."width", candidate_photo."height",
             candidate_photo."moderation_status", candidate_photo."created_at"
      FROM public.photos candidate_photo
      WHERE candidate_photo."user_id" = other."id"
        AND candidate_photo."moderation_status" = 'approved'
      ORDER BY candidate_photo."position"
      LIMIT 1
    ) photo ON true
    WHERE match_row."unmatched_at" IS NULL
      AND (match_row."user_a" = ${user.id}::uuid OR match_row."user_b" = ${user.id}::uuid)
      AND position(lower(${query.data.q}) in lower(other."display_name")) > 0
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE (block."blocker_id" = match_row."user_a" AND block."blocked_id" = match_row."user_b")
           OR (block."blocker_id" = match_row."user_b" AND block."blocked_id" = match_row."user_a")
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.reports safety_report
        WHERE safety_report."target_id" IN (match_row."user_a", match_row."user_b")
          AND safety_report."reason" = 'underage'
          AND safety_report."status" = 'open'
      )
    ORDER BY other."display_name"
    LIMIT 15
  `)
  const matches = await Promise.all(
    matchRows.map(async (row) => {
      let photoUrl: string | null = null
      if (
        row.photoId &&
        row.storageKey &&
        row.position !== null &&
        row.width !== null &&
        row.height !== null &&
        row.moderationStatus &&
        row.photoCreatedAt
      ) {
        const [photo] = await serializePhotos(
          [
            {
              id: row.photoId,
              storageKey: row.storageKey,
              position: row.position,
              width: row.width,
              height: row.height,
              moderationStatus: row.moderationStatus,
              createdAt: row.photoCreatedAt,
            },
          ],
          row.userId,
          user.id,
        )
        photoUrl = photo?.thumbnailUrl ?? null
      }

      return { id: row.matchId, displayName: row.displayName, photoUrl }
    }),
  )

  return NextResponse.json({ people, matches })
}
