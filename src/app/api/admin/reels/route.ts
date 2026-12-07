import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getAdminIdentity } from '../../../../server/admin-access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { getSafeDatabaseErrorDetails } from '../../../../server/db-error-details'
import { createSupabaseAdminClient } from '../../../../server/supabase/admin'

export const runtime = 'nodejs'

interface AdminReelRow extends Record<string, unknown> {
  id: string
  creatorId: string
  displayName: string | null
  email: string | null
  mediaType: 'photo' | 'video'
  storageKey: string
  thumbnailStorageKey: string | null
  caption: string
  moderationStatus: string
  createdAt: Date
}

interface AdminCommentRow extends Record<string, unknown> {
  id: string
  postId: string
  authorEmail: string | null
  body: string
}

function safeStorageStatus(error: unknown): string | number | undefined {
  if (!error || typeof error !== 'object') return undefined
  const { statusCode, status } = error as { statusCode?: unknown; status?: unknown }
  const value = statusCode ?? status
  if (typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599) {
    return value
  }
  return typeof value === 'string' && /^\d{3}$/.test(value) ? value : undefined
}

export async function GET() {
  const requestId = randomUUID()
  let stage = 'authorization'
  try {
    if (!(await getAdminIdentity())) {
      return NextResponse.json({ error: 'Administrator access is required.' }, { status: 403 })
    }

    stage = 'query'
    const rows = await getAuthDatabase().execute<AdminReelRow>(sql`
      SELECT post."id"::text AS "id",
             post."creator_id"::text AS "creatorId",
             profile."display_name" AS "displayName",
             account."email" AS "email",
             post."media_type"::text AS "mediaType",
             post."storage_key" AS "storageKey",
             post."thumbnail_storage_key" AS "thumbnailStorageKey",
             post."caption" AS "caption",
             post."moderation_status"::text AS "moderationStatus",
             post."created_at" AS "createdAt"
      FROM public.reel_posts post
      INNER JOIN public.profiles profile ON profile."id" = post."creator_id"
      LEFT JOIN auth.users account ON account."id" = post."creator_id"
      WHERE post."removed_at" IS NULL
        AND post."moderation_status" IN ('pending', 'approved')
      ORDER BY CASE WHEN post."moderation_status" = 'pending' THEN 0 ELSE 1 END,
               post."created_at" DESC
      LIMIT 100
    `)
    if (!rows.length) return NextResponse.json({ reels: [] })

    stage = 'comments'
    const postIds = rows.map((row) => row.id)
    const comments = await getAuthDatabase().execute<AdminCommentRow>(sql`
      SELECT comment."id"::text AS "id",
             comment."post_id"::text AS "postId",
             account."email" AS "authorEmail",
             comment."body" AS "body"
      FROM (
        SELECT *, row_number() OVER (PARTITION BY "post_id" ORDER BY "created_at" DESC) AS position
        FROM public.reel_comments
        WHERE "post_id" = ANY(${postIds}::uuid[]) AND "removed_at" IS NULL
      ) comment
      LEFT JOIN auth.users account ON account."id" = comment."author_id"
      WHERE comment.position <= 5
      ORDER BY comment."created_at" DESC
    `)
    const commentsByPost = new Map<string, AdminCommentRow[]>()
    for (const comment of comments) {
      const current = commentsByPost.get(comment.postId) ?? []
      current.push(comment)
      commentsByPost.set(comment.postId, current)
    }

    stage = 'sign-urls'
    const storage = createSupabaseAdminClient().storage.from('reels')
    const reels = await Promise.all(
      rows.map(async (row) => {
        let mediaUrl: string | null = null
        try {
          const { data, error } = await storage.createSignedUrl(row.storageKey, 60 * 15)
          if (error || !data?.signedUrl) {
            console.error('Admin Reel media signing failed.', {
              requestId,
              errorName: error instanceof Error ? error.name : 'StorageError',
              storageStatus: safeStorageStatus(error),
            })
          } else {
            mediaUrl = data.signedUrl
          }
        } catch (error) {
          console.error('Admin Reel media signing failed.', {
            requestId,
            errorName: error instanceof Error ? error.name : 'UnknownError',
            storageStatus: safeStorageStatus(error),
          })
        }
        let thumbnailUrl: string | null = null
        if (row.thumbnailStorageKey) {
          const { data, error } = await storage.createSignedUrl(row.thumbnailStorageKey, 60 * 15)
          if (error || !data?.signedUrl) {
            console.error('Admin Reel thumbnail signing failed.', {
              requestId,
              errorName: error instanceof Error ? error.name : 'StorageError',
              storageStatus: safeStorageStatus(error),
            })
          } else {
            thumbnailUrl = data.signedUrl
          }
        }

        return {
          id: row.id,
          displayName: row.displayName ?? 'Cherryy member',
          email: row.email ?? 'Cherryy member',
          mediaType: row.mediaType,
          mediaUrl,
          thumbnailUrl,
          caption: row.caption,
          moderationStatus: row.moderationStatus,
          createdAt: Math.floor(row.createdAt.getTime() / 1000),
          comments: (commentsByPost.get(row.id) ?? []).map((comment) => ({
            id: comment.id,
            authorEmail: comment.authorEmail ?? 'Cherryy member',
            body: comment.body,
          })),
        }
      }),
    )
    return NextResponse.json({ reels })
  } catch (error) {
    console.error('Admin Reel review request failed.', {
      requestId,
      stage,
      errorName: error instanceof Error ? error.name : 'UnknownError',
      ...getSafeDatabaseErrorDetails(error),
    })
    return NextResponse.json(
      { error: `Reel review could not be loaded. Reference ${requestId}.` },
      { status: 500, headers: { 'x-request-id': requestId } },
    )
  }
}
