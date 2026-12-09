import { NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { getAuthenticatedUser } from '../../../server/chat-access'
import {
  serializePhotos,
  type ProfilePhotoRecord,
  type SerializedPhoto,
} from '../../../server/profile-serializer'
import { conversationStatus } from '../../../shared/chat-ui'

export const runtime = 'nodejs'

interface MatchListRow extends Record<string, unknown> {
  id: string
  otherId: string
  displayName: string
  emailVerified: boolean
  photoId: string | null
  storageKey: string | null
  position: number | null
  width: number | null
  height: number | null
  moderationStatus: ProfilePhotoRecord['moderationStatus'] | null
  photoCreatedAt: Date | null
  lastMessage: string | null
  lastMessageAt: Date | null
  lastMessageSenderId: string | null
  lastMessageDeliveredAt: Date | null
  lastMessageReadAt: Date | null
  lastMessageUnread: boolean
  unread: boolean
  matchedAt: Date
}

export async function GET() {
  const user = await getAuthenticatedUser()
  if (!user) {
    return NextResponse.json({ error: 'Sign in to view your matches.' }, { status: 401 })
  }

  const rows = await getAuthDatabase().execute<MatchListRow>(sql`
    SELECT m."id"::text AS "id",
           other."id"::text AS "otherId",
           other."display_name" AS "displayName",
           (other."email_verified_at" IS NOT NULL) AS "emailVerified",
           photo."id"::text AS "photoId",
           photo."storage_key" AS "storageKey",
           photo."position" AS "position",
           photo."width" AS "width",
           photo."height" AS "height",
           photo."moderation_status" AS "moderationStatus",
           photo."created_at" AS "photoCreatedAt",
           latest."body" AS "lastMessage",
           latest."created_at" AS "lastMessageAt",
           latest."sender_id"::text AS "lastMessageSenderId",
           latest."delivered_at" AS "lastMessageDeliveredAt",
           latest."read_at" AS "lastMessageReadAt",
           (latest."sender_id" = CASE
             WHEN m."user_a" = ${user.id}::uuid THEN m."user_b"
             ELSE m."user_a"
           END AND latest."read_at" IS NULL) AS "lastMessageUnread",
           EXISTS (
             SELECT 1 FROM public.messages unread
             WHERE unread."match_id" = m."id"
               AND unread."sender_id" <> ${user.id}::uuid
               AND unread."read_at" IS NULL
           ) AS "unread",
           m."created_at" AS "matchedAt"
    FROM public.matches m
    INNER JOIN public.profiles own
      ON own."id" = ${user.id}::uuid
     AND own."status" = 'active'
     AND own."onboarding_done_at" IS NOT NULL
    INNER JOIN public.profiles other
      ON other."id" = CASE
        WHEN m."user_a" = ${user.id}::uuid THEN m."user_b"
        ELSE m."user_a"
      END
     AND other."status" = 'active'
     AND other."onboarding_done_at" IS NOT NULL
    LEFT JOIN LATERAL (
      SELECT p."id", p."storage_key", p."position", p."width", p."height",
             p."moderation_status", p."created_at"
      FROM public.photos p
      WHERE p."user_id" = other."id" AND p."moderation_status" = 'approved'
      ORDER BY p."position"
      LIMIT 1
    ) photo ON true
    LEFT JOIN LATERAL (
      SELECT message."body", message."created_at", message."sender_id",
             message."delivered_at", message."read_at"
      FROM public.messages message
      WHERE message."match_id" = m."id"
      ORDER BY message."created_at" DESC, message."id" DESC
      LIMIT 1
    ) latest ON true
    WHERE m."unmatched_at" IS NULL
      AND (m."user_a" = ${user.id}::uuid OR m."user_b" = ${user.id}::uuid)
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE (block."blocker_id" = m."user_a" AND block."blocked_id" = m."user_b")
           OR (block."blocker_id" = m."user_b" AND block."blocked_id" = m."user_a")
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.reports safety_report
        WHERE safety_report."target_id" IN (m."user_a", m."user_b")
          AND safety_report."reason" = 'underage'
          AND safety_report."status" = 'open'
      )
    ORDER BY COALESCE(latest."created_at", m."created_at") DESC, m."id" DESC
    LIMIT 100
  `)

  const result = await Promise.all(
    rows.map(async (row) => {
      let photo: SerializedPhoto | null = null
      if (
        row.photoId &&
        row.storageKey &&
        row.position !== null &&
        row.width !== null &&
        row.height !== null &&
        row.moderationStatus &&
        row.photoCreatedAt
      ) {
        const [serialized] = await serializePhotos(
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
          row.otherId,
          user.id,
        )
        photo = serialized ?? null
      }

      return {
        id: row.id,
        displayName: row.displayName ?? 'Cherryy member',
        emailVerified: row.emailVerified,
        photoUrl: photo?.thumbnailUrl ?? null,
        lastMessage: row.lastMessage,
        lastMessageAt: row.lastMessageAt
          ? Math.floor(row.lastMessageAt.getTime() / 1000)
          : Math.floor(row.matchedAt.getTime() / 1000),
        unread: row.unread,
        lastMessageStatus: conversationStatus({
          hasMessage: Boolean(row.lastMessageAt),
          unread: Boolean(row.lastMessageUnread),
          senderId: row.lastMessageSenderId,
          currentUserId: user.id,
          delivered: Boolean(row.lastMessageDeliveredAt),
          opened: Boolean(row.lastMessageReadAt),
        }),
      }
    }),
  )

  return NextResponse.json({ matches: result })
}
