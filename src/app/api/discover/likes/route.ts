import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '../../../../server/chat-access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import {
  serializeDiscoveryProfiles,
  type DiscoveryProfileRecord,
} from '../../../../server/discovery-profile-serializer'
import {
  pendingIncomingLikesCountQuery,
  pendingIncomingLikesQuery,
} from '../../../../server/pending-incoming-likes'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(30),
  offset: z.coerce.number().int().min(0).max(1000).default(0),
})

type IncomingLikeRow = Omit<DiscoveryProfileRecord, 'distanceKm'> & {
  distanceKm: number | string | null
  userId: string
  createdAt: Date
}

export async function GET(request: Request) {
  const user = await getAuthenticatedUser()
  if (!user) {
    return NextResponse.json({ error: 'Sign in to see who likes you.' }, { status: 401 })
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

  const query = querySchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams.entries()),
  )
  if (!query.success) {
    return NextResponse.json({ error: 'The likes list request is invalid.' }, { status: 400 })
  }

  const db = getAuthDatabase()
  const pending = pendingIncomingLikesQuery(user.id)
  const [countRow] = await db.execute<{ count: number }>(pendingIncomingLikesCountQuery(user.id))
  const rows = await db.execute<IncomingLikeRow>(sql`
    WITH pending AS (${pending})
    SELECT requester."id"::text AS "userId",
           COALESCE(requester."display_name", 'Cherryy member') AS "displayName",
           requester."date_of_birth"::text AS "dob",
           requester."gender",
           requester."bio",
           requester."country_code" AS "countryCode",
           country."name" AS "countryName",
           state."name" AS "stateName",
           city."name" AS "cityName",
           own."timezone",
           own."distance_unit" AS "distanceUnit",
           (requester."email_verified_at" IS NOT NULL) AS "emailVerified",
           (requester."verified_photo_at" IS NOT NULL) AS "photoVerified",
           requester_preferences."vibe_tags" AS "interests",
           CASE
             WHEN own."geog" IS NULL OR requester."geog" IS NULL THEN NULL
             ELSE extensions.st_distance(own."geog", requester."geog") / 1000.0
           END AS "distanceKm",
             pending."createdAt" AS "createdAt"
    FROM pending
    INNER JOIN public.profiles requester ON requester."id"::text = pending."actorId"
    INNER JOIN public.preferences requester_preferences
      ON requester_preferences."profile_id" = requester."id"
    INNER JOIN public.profiles own ON own."id" = ${user.id}::uuid
    INNER JOIN public.countries country ON country."iso2" = requester."country_code"
    INNER JOIN public.cities city ON city."id" = requester."city_id"
    LEFT JOIN public.states state ON state."id" = requester."state_id"
    ORDER BY pending."createdAt" DESC, requester."id"
    LIMIT ${query.data.limit}
    OFFSET ${query.data.offset}
  `)
  const ownPreferences = await db.execute<{ vibeTags: string[] }>(sql`
    SELECT "vibe_tags" AS "vibeTags"
    FROM public.preferences
    WHERE "profile_id" = ${user.id}::uuid
    LIMIT 1
  `)
  const profiles = await serializeDiscoveryProfiles(
    rows.map((row) => ({
      ...row,
      userId: row.userId,
      dob: row.dob,
      distanceKm: row.distanceKm === null ? null : Number(row.distanceKm),
      interests: row.interests ?? [],
    })),
    user.id,
    ownPreferences[0]?.vibeTags ?? [],
  )
  const totalCount = countRow?.count ?? 0

  return NextResponse.json({
    likes: profiles,
    count: totalCount,
    nextOffset: query.data.offset + rows.length,
    hasMore: query.data.offset + rows.length < totalCount,
  })
}
