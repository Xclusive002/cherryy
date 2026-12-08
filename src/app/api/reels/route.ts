import { randomUUID } from 'node:crypto'
import { after, NextResponse } from 'next/server'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../server/auth/access'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { reelPosts, reelUploads } from '../../../server/db/schema'
import { PhotoInputError, processPhoto } from '../../../server/photo-processing'
import { getReelsMember } from '../../../server/reel-access'
import {
  MAX_REEL_PHOTO_BYTES,
  parseVideoDurationMs,
  ReelMediaError,
} from '../../../server/reel-media'
import { ageOnDate } from '../../../server/profile-serializer'
import { createSupabaseAdminClient } from '../../../server/supabase/admin'
import { enforceRateLimit } from '../../../server/upstash-rate-limit'
import { toEpochSeconds } from '../../../server/timestamps'

export const runtime = 'nodejs'

const createPostSchema = z.object({
  uploadId: z.string().uuid(),
  caption: z.string().trim().max(300).default(''),
  policyAccepted: z.literal(true),
})

class UploadRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

export async function GET(request: Request) {
  const access = await getReelsMember(request)
  if (access.response) return access.response
  const rateLimitResponse = await enforceRateLimit(
    request,
    'reels-feed',
    [
      { name: 'minute', limit: 30, windowSeconds: 60 },
      { name: 'day', limit: 500, windowSeconds: 86400 },
    ],
    access.member.userId,
  )
  if (rateLimitResponse) return rateLimitResponse
  const requestedPost = new URL(request.url).searchParams.get('post')
  const requestedPostId = requestedPost ? z.string().uuid().safeParse(requestedPost) : null
  if (requestedPostId && !requestedPostId.success) {
    return NextResponse.json({ error: 'Choose a valid post.' }, { status: 400 })
  }
  const focusPostId = requestedPostId?.success ? requestedPostId.data : null

  const rows = await getAuthDatabase().execute<{
    id: string
    creatorPublicId: string
    creatorName: string | null
    dob: string
    city: string | null
    state: string | null
    country: string | null
    mediaType: 'photo' | 'video'
    storageKey: string
    thumbnailStorageKey: string | null
    contentType: string
    caption: string
    createdAt: Date | string
    likesCount: number
    commentsCount: number
    likedByViewer: boolean
  }>(sql`
    SELECT post."id"::text AS "id",
           creator."public_id"::text AS "creatorPublicId",
           creator."display_name" AS "creatorName",
           creator."date_of_birth"::text AS "dob",
           city."name" AS "city",
           state."name" AS "state",
           country."name" AS "country",
           post."media_type"::text AS "mediaType",
           post."storage_key" AS "storageKey",
           post."thumbnail_storage_key" AS "thumbnailStorageKey",
           post."content_type" AS "contentType",
           post."caption" AS "caption",
           post."created_at" AS "createdAt",
           (SELECT count(*)::int FROM public.reel_likes like_row
            WHERE like_row."post_id" = post."id") AS "likesCount",
           (SELECT count(*)::int FROM public.reel_comments comment_row
            WHERE comment_row."post_id" = post."id" AND comment_row."removed_at" IS NULL)
              AS "commentsCount",
           EXISTS (
             SELECT 1 FROM public.reel_likes viewer_like
             WHERE viewer_like."post_id" = post."id"
               AND viewer_like."user_id" = ${access.member.userId}::uuid
           ) AS "likedByViewer"
    FROM public.reel_posts post
    INNER JOIN public.profiles creator ON creator."id" = post."creator_id"
    LEFT JOIN public.cities city ON city."id" = creator."city_id"
    LEFT JOIN public.states state ON state."id" = creator."state_id"
    LEFT JOIN public.countries country ON country."iso2" = creator."country_code"
    WHERE post."moderation_status" = 'approved'
      AND post."removed_at" IS NULL
      AND creator."status" = 'active'
      AND creator."onboarding_done_at" IS NOT NULL
      AND creator."date_of_birth" <= CURRENT_DATE - INTERVAL '18 years'
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE (block."blocker_id" = ${access.member.userId}::uuid
               AND block."blocked_id" = creator."id")
           OR (block."blocker_id" = creator."id"
               AND block."blocked_id" = ${access.member.userId}::uuid)
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.reports underage_report
        WHERE underage_report."target_id" = creator."id"
          AND underage_report."reason" = 'underage'
          AND underage_report."status" = 'open'
      )
    ORDER BY CASE WHEN post."id" = ${focusPostId}::uuid THEN 0 ELSE 1 END,
             post."created_at" DESC
    LIMIT 30
  `)

  const storage = createSupabaseAdminClient().storage.from('reels')
  const posts = await Promise.all(
    rows.map(async (row) => {
      const { data, error } = await storage.createSignedUrl(row.storageKey, 15 * 60)
      if (error || !data?.signedUrl) {
        throw new Error('A Reel media URL could not be created.', { cause: error })
      }
      let thumbnailUrl: string | null = null
      if (row.thumbnailStorageKey) {
        const thumbnail = await storage.createSignedUrl(row.thumbnailStorageKey, 15 * 60)
        if (thumbnail.error || !thumbnail.data?.signedUrl) {
          throw new Error('A Reel thumbnail URL could not be created.', {
            cause: thumbnail.error,
          })
        }
        thumbnailUrl = thumbnail.data.signedUrl
      }
      return {
        id: row.id,
        mediaType: row.mediaType,
        url: data.signedUrl,
        thumbnailUrl,
        contentType: row.contentType,
        caption: row.caption,
        createdAt: toEpochSeconds(row.createdAt),
        likesCount: Number(row.likesCount),
        commentsCount: Number(row.commentsCount),
        likedByViewer: row.likedByViewer,
        creator: {
          publicId: row.creatorPublicId,
          displayName: row.creatorName ?? 'Cherryy member',
          age: ageOnDate(row.dob),
          location: [row.city, row.state, row.country].filter(Boolean).join(', '),
        },
      }
    }),
  )

  return NextResponse.json({ posts })
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const access = await getReelsMember(request, true)
  if (access.response) return access.response
  const parsed = createPostSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Choose a valid upload and caption.' }, { status: 400 })
  }

  const rateLimitResponse = await enforceRateLimit(
    request,
    'reel-posts',
    [
      { name: 'hour', limit: 6, windowSeconds: 3600 },
      { name: 'day', limit: 15, windowSeconds: 86400 },
    ],
    access.member.userId,
  )
  if (rateLimitResponse) return rateLimitResponse

  const db = getAuthDatabase()
  const [upload] = await db
    .select({
      id: reelUploads.id,
      storageKey: reelUploads.storageKey,
      mediaType: reelUploads.mediaType,
      contentType: reelUploads.contentType,
      sizeBytes: reelUploads.sizeBytes,
      expiresAt: reelUploads.expiresAt,
      completedAt: reelUploads.completedAt,
    })
    .from(reelUploads)
    .where(
      and(eq(reelUploads.id, parsed.data.uploadId), eq(reelUploads.userId, access.member.userId)),
    )
    .limit(1)
  if (!upload || upload.completedAt || upload.expiresAt.getTime() <= Date.now()) {
    return NextResponse.json(
      { error: 'This upload link has expired. Choose the file again.' },
      { status: 410 },
    )
  }

  const storage = createSupabaseAdminClient().storage.from('reels')
  const { data: file, error: downloadError } = await storage.download(upload.storageKey)
  if (downloadError || !file) {
    throw new Error('The uploaded file could not be verified.', { cause: downloadError })
  }
  if (file.size !== upload.sizeBytes) {
    return NextResponse.json(
      { error: 'The uploaded file size did not match. Choose it again.' },
      { status: 400 },
    )
  }

  const bytes = new Uint8Array(await file.arrayBuffer())
  let finalStorageKey = upload.storageKey
  let thumbnailStorageKey: string | null = null
  let contentType = upload.contentType
  let durationMs: number | null = null
  let moderationStatus: 'pending' | 'approved' = 'approved'
  const generatedStorageKeys: string[] = []

  try {
    if (upload.mediaType === 'photo') {
      if (upload.sizeBytes > MAX_REEL_PHOTO_BYTES) {
        throw new UploadRequestError('Choose a photo under 8 MB.', 413)
      }
      const processed = await processPhoto(bytes, upload.contentType)
      const postId = randomUUID()
      finalStorageKey = `reel-${postId}.webp`
      thumbnailStorageKey = `reel-${postId}-thumb.webp`
      const fullResult = await storage.upload(finalStorageKey, processed.full, {
        contentType: 'image/webp',
        cacheControl: '3600',
        upsert: false,
      })
      if (fullResult.error) {
        throw new Error('The Reel photo could not be stored.', { cause: fullResult.error })
      }
      generatedStorageKeys.push(finalStorageKey)
      const thumbnailResult = await storage.upload(thumbnailStorageKey, processed.thumbnail, {
        contentType: 'image/webp',
        cacheControl: '3600',
        upsert: false,
      })
      if (thumbnailResult.error) {
        throw new Error('The Reel photo preview could not be stored.', {
          cause: thumbnailResult.error,
        })
      }
      generatedStorageKeys.push(thumbnailStorageKey)
      contentType = 'image/webp'
      moderationStatus = 'pending'

      const post = await db.transaction(async (tx) => {
        const eligible = await tx.execute<{ id: string }>(sql`
          SELECT "id"::text AS "id"
          FROM public.profiles
          WHERE "id" = ${access.member.userId}::uuid
            AND "status" = 'active'
            AND "onboarding_done_at" IS NOT NULL
            AND "email_verified_at" IS NOT NULL
            AND "date_of_birth" <= CURRENT_DATE - INTERVAL '18 years'
            AND NOT EXISTS (
              SELECT 1 FROM public.reports
              WHERE "target_id" = ${access.member.userId}::uuid
                AND "reason" = 'underage' AND "status" = 'open'
            )
          FOR UPDATE
        `)
        if (!eligible.length)
          throw new UploadRequestError('Your account is not eligible to post.', 403)
        const [lockedUpload] = await tx
          .select({ id: reelUploads.id, completedAt: reelUploads.completedAt })
          .from(reelUploads)
          .where(
            and(
              eq(reelUploads.id, upload.id),
              eq(reelUploads.userId, access.member.userId),
              isNull(reelUploads.completedAt),
            ),
          )
          .for('update')
          .limit(1)
        if (!lockedUpload) throw new UploadRequestError('This upload has already been used.', 409)

        const [created] = await tx
          .insert(reelPosts)
          .values({
            id: postId,
            creatorId: access.member.userId,
            mediaType: 'photo',
            storageKey: finalStorageKey,
            thumbnailStorageKey,
            contentType,
            sizeBytes: processed.full.byteLength,
            caption: parsed.data.caption,
            contentPolicyAcceptedAt: new Date(),
            moderationStatus,
          })
          .returning({ id: reelPosts.id, moderationStatus: reelPosts.moderationStatus })
        await tx
          .update(reelUploads)
          .set({ completedAt: new Date() })
          .where(eq(reelUploads.id, upload.id))
        return created
      })
      generatedStorageKeys.length = 0
      after(async () => {
        const { error } = await storage.remove([upload.storageKey])
        if (error)
          throw new Error('The temporary Reel upload could not be removed.', { cause: error })
      })
      return NextResponse.json(
        { postId: post.id, moderationStatus: post.moderationStatus },
        { status: 201 },
      )
    }

    durationMs = parseVideoDurationMs(bytes, upload.contentType)
    const [post] = await db.transaction(async (tx) => {
      const eligible = await tx.execute<{ id: string }>(sql`
        SELECT "id"::text AS "id"
        FROM public.profiles
        WHERE "id" = ${access.member.userId}::uuid
          AND "status" = 'active'
          AND "onboarding_done_at" IS NOT NULL
          AND "email_verified_at" IS NOT NULL
          AND "date_of_birth" <= CURRENT_DATE - INTERVAL '18 years'
          AND NOT EXISTS (
            SELECT 1 FROM public.reports
            WHERE "target_id" = ${access.member.userId}::uuid
              AND "reason" = 'underage' AND "status" = 'open'
          )
        FOR UPDATE
      `)
      if (!eligible.length)
        throw new UploadRequestError('Your account is not eligible to post.', 403)
      const [lockedUpload] = await tx
        .select({ id: reelUploads.id })
        .from(reelUploads)
        .where(
          and(
            eq(reelUploads.id, upload.id),
            eq(reelUploads.userId, access.member.userId),
            isNull(reelUploads.completedAt),
          ),
        )
        .for('update')
        .limit(1)
      if (!lockedUpload) throw new UploadRequestError('This upload has already been used.', 409)

      const [created] = await tx
        .insert(reelPosts)
        .values({
          creatorId: access.member.userId,
          mediaType: 'video',
          storageKey: finalStorageKey,
          contentType,
          sizeBytes: upload.sizeBytes,
          durationMs,
          caption: parsed.data.caption,
          contentPolicyAcceptedAt: new Date(),
          moderationStatus,
        })
        .returning({ id: reelPosts.id, moderationStatus: reelPosts.moderationStatus })
      await tx
        .update(reelUploads)
        .set({ completedAt: new Date() })
        .where(eq(reelUploads.id, upload.id))
      return [created]
    })
    return NextResponse.json(
      { postId: post.id, moderationStatus: post.moderationStatus, durationMs },
      { status: 201 },
    )
  } catch (error) {
    if (generatedStorageKeys.length) {
      const { error: cleanupError } = await storage.remove(generatedStorageKeys)
      if (cleanupError) {
        throw new AggregateError([cleanupError], 'The failed Reel photo could not be cleaned up.', {
          cause: error,
        })
      }
    }
    if (error instanceof UploadRequestError || error instanceof ReelMediaError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    if (error instanceof PhotoInputError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    throw error
  }
}
