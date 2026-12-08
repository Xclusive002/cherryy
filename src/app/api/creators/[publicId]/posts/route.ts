import { and, desc, eq, isNull, or, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'
import { getReelsMember } from '../../../../../server/reel-access'
import { reelPosts } from '../../../../../server/db/schema'
import { createSupabaseAdminClient } from '../../../../../server/supabase/admin'
import { toEpochSeconds, toIsoTimestamp } from '../../../../../server/timestamps'
import { enforceRateLimit } from '../../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ publicId: string }> }
const cursorDateSchema = z.string().datetime()

export async function GET(request: Request, context: RouteContext) {
  const access = await getReelsMember(request)
  if (access.response) return access.response
  const rateLimitResponse = await enforceRateLimit(
    request,
    'creator-posts',
    [{ name: 'minute', limit: 30, windowSeconds: 60 }],
    access.member.userId,
  )
  if (rateLimitResponse) return rateLimitResponse

  const { publicId } = await context.params
  const parsedPublicId = z.string().uuid().safeParse(publicId)
  if (!parsedPublicId.success) {
    return NextResponse.json({ error: 'This creator is not available.' }, { status: 404 })
  }

  const url = new URL(request.url)
  const rawCursor = url.searchParams.get('cursor')
  let cursor: { createdAt: Date; id: string } | null = null
  if (rawCursor) {
    const [createdAt, id, ...extra] = rawCursor.split('|')
    if (extra.length || !createdAt || !id || !cursorDateSchema.safeParse(createdAt).success) {
      return NextResponse.json({ error: 'Choose a valid page of creator posts.' }, { status: 400 })
    }
    const parsedId = z.string().uuid().safeParse(id)
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Choose a valid page of creator posts.' }, { status: 400 })
    }
    cursor = { createdAt: new Date(createdAt), id: parsedId.data }
  }

  const db = getAuthDatabase()
  const creatorRows = await db.execute<{ id: string }>(sql`
    SELECT creator."id"::text AS "id"
    FROM public.profiles creator
    WHERE creator."public_id" = ${parsedPublicId.data}::uuid
      AND creator."status" = 'active'
      AND creator."onboarding_done_at" IS NOT NULL
      AND creator."date_of_birth" <= CURRENT_DATE - INTERVAL '18 years'
      AND NOT EXISTS (
        SELECT 1 FROM public.reports hold
        WHERE hold."target_id" = creator."id"
          AND hold."reason" = 'underage' AND hold."status" = 'open'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE (block."blocker_id" = ${access.member.userId}::uuid
               AND block."blocked_id" = creator."id")
           OR (block."blocker_id" = creator."id"
               AND block."blocked_id" = ${access.member.userId}::uuid)
      )
    LIMIT 1
  `)
  const creatorId = creatorRows[0]?.id
  if (!creatorId) {
    return NextResponse.json({ error: 'This creator is not available.' }, { status: 404 })
  }
  const canManage = creatorId === access.member.userId
  const statusCondition = canManage
    ? or(eq(reelPosts.moderationStatus, 'approved'), eq(reelPosts.moderationStatus, 'pending'))
    : eq(reelPosts.moderationStatus, 'approved')
  const cursorCondition = cursor
    ? sql`(${reelPosts.createdAt}, ${reelPosts.id}) < (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`
    : sql`TRUE`
  const rows = await db
    .select({
      id: reelPosts.id,
      mediaType: reelPosts.mediaType,
      storageKey: reelPosts.storageKey,
      thumbnailStorageKey: reelPosts.thumbnailStorageKey,
      caption: reelPosts.caption,
      moderationStatus: reelPosts.moderationStatus,
      createdAt: reelPosts.createdAt,
    })
    .from(reelPosts)
    .where(
      and(
        eq(reelPosts.creatorId, creatorId),
        isNull(reelPosts.removedAt),
        statusCondition,
        cursorCondition,
      ),
    )
    .orderBy(desc(reelPosts.createdAt), desc(reelPosts.id))
    .limit(26)

  const hasMore = rows.length > 25
  const visibleRows = rows.slice(0, 25)
  const storage = createSupabaseAdminClient().storage.from('reels')
  const posts = await Promise.all(
    visibleRows.map(async (post) => {
      const { data: media, error: mediaError } = await storage.createSignedUrl(
        post.storageKey,
        15 * 60,
      )
      if (mediaError || !media?.signedUrl) {
        throw new Error('A creator post URL could not be created.', { cause: mediaError })
      }
      let thumbnailUrl: string | null = null
      if (post.thumbnailStorageKey) {
        const { data: thumbnail, error: thumbnailError } = await storage.createSignedUrl(
          post.thumbnailStorageKey,
          15 * 60,
        )
        if (thumbnailError || !thumbnail?.signedUrl) {
          throw new Error('A creator post preview URL could not be created.', {
            cause: thumbnailError,
          })
        }
        thumbnailUrl = thumbnail.signedUrl
      }
      return {
        id: post.id,
        mediaType: post.mediaType,
        url: media.signedUrl,
        thumbnailUrl,
        caption: post.caption,
        moderationStatus: post.moderationStatus,
        createdAt: toEpochSeconds(post.createdAt),
      }
    }),
  )

  const lastPost = visibleRows[visibleRows.length - 1]
  return NextResponse.json({
    posts,
    nextCursor: hasMore && lastPost ? `${toIsoTimestamp(lastPost.createdAt)}|${lastPost.id}` : null,
  })
}
