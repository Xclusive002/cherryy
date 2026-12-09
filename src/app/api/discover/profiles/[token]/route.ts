import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '../../../../../server/chat-access'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'
import {
  serializeDiscoveryProfiles,
  type DiscoveryProfileRecord,
} from '../../../../../server/discovery-profile-serializer'
import { resolveProfileToken } from '../../../../../server/discovery-tokens'
import { enforceRateLimit } from '../../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ token: string }> }

type ProfileRow = Omit<DiscoveryProfileRecord, 'distanceKm'> & {
  distanceKm: number | string | null
  userId: string
  matchedChatId: string | null
}

export async function GET(request: Request, context: RouteContext) {
  const user = await getAuthenticatedUser()
  if (!user) {
    return NextResponse.json({ error: 'Sign in to view this profile.' }, { status: 401 })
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

  const { token } = await context.params
  const parsedToken = z.string().min(1).max(512).safeParse(token)
  const targetId = parsedToken.success ? resolveProfileToken(parsedToken.data) : null
  if (!targetId) {
    return NextResponse.json({ error: 'This profile is not available.' }, { status: 404 })
  }

  const db = getAuthDatabase()
  const rows = await db.execute<ProfileRow>(sql`
    SELECT target."id"::text AS "userId",
           COALESCE(target."display_name", 'Cherryy member') AS "displayName",
           target."date_of_birth"::text AS "dob",
           target."gender",
           target."bio",
           target."country_code" AS "countryCode",
           country."name" AS "countryName",
           state."name" AS "stateName",
           city."name" AS "cityName",
           actor."timezone",
           actor."distance_unit" AS "distanceUnit",
           (target."email_verified_at" IS NOT NULL) AS "emailVerified",
           (target."verified_photo_at" IS NOT NULL) AS "photoVerified",
           target_preferences."vibe_tags" AS "interests",
           CASE
             WHEN actor."geog" IS NULL OR target."geog" IS NULL THEN NULL
             ELSE extensions.st_distance(actor."geog", target."geog") / 1000.0
           END AS "distanceKm",
           active_match."id"::text AS "matchedChatId"
    FROM public.profiles actor
    INNER JOIN public.profiles target ON target."id" = ${targetId}::uuid
    INNER JOIN public.preferences target_preferences
      ON target_preferences."profile_id" = target."id"
     AND target_preferences."visibility" <> 'hidden'
    INNER JOIN public.countries country ON country."iso2" = target."country_code"
    INNER JOIN public.cities city ON city."id" = target."city_id"
    LEFT JOIN public.states state ON state."id" = target."state_id"
    LEFT JOIN LATERAL (
      SELECT match_row."id"
      FROM public.matches match_row
      WHERE match_row."unmatched_at" IS NULL
        AND (
          (match_row."user_a" = actor."id" AND match_row."user_b" = target."id")
          OR (match_row."user_b" = actor."id" AND match_row."user_a" = target."id")
        )
      LIMIT 1
    ) active_match ON true
    WHERE actor."id" = ${user.id}::uuid
      AND actor."status" = 'active'
      AND actor."onboarding_done_at" IS NOT NULL
      AND actor."date_of_birth" <= current_date - interval '18 years'
      AND target."status" = 'active'
      AND target."onboarding_done_at" IS NOT NULL
      AND target."date_of_birth" <= current_date - interval '18 years'
      AND (
        target_preferences."visibility" = 'everyone'
        OR EXISTS (
          SELECT 1 FROM public.swipes incoming
          WHERE incoming."actor_id" = target."id"
            AND incoming."target_id" = actor."id"
            AND incoming."action" IN ('like', 'super')
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE (block."blocker_id" = actor."id" AND block."blocked_id" = target."id")
           OR (block."blocker_id" = target."id" AND block."blocked_id" = actor."id")
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.reports safety_report
        WHERE safety_report."target_id" IN (actor."id", target."id")
          AND safety_report."reason" = 'underage'
          AND safety_report."status" = 'open'
      )
    LIMIT 1
  `)
  const row = rows[0]
  if (!row) {
    return NextResponse.json({ error: 'This profile is not available.' }, { status: 404 })
  }

  const ownPreferences = await db.execute<{ vibeTags: string[] }>(sql`
    SELECT "vibe_tags" AS "vibeTags"
    FROM public.preferences
    WHERE "profile_id" = ${user.id}::uuid
    LIMIT 1
  `)
  const [profile] = await serializeDiscoveryProfiles(
    [
      {
        ...row,
        distanceKm: row.distanceKm === null ? null : Number(row.distanceKm),
        interests: row.interests ?? [],
      },
    ],
    user.id,
    ownPreferences[0]?.vibeTags ?? [],
  )

  return NextResponse.json({ profile: { ...profile, id: token }, matchedChatId: row.matchedChatId })
}
