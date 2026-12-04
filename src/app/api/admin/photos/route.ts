import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getAdminIdentity } from '../../../../server/admin-access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { getSafeDatabaseErrorDetails } from '../../../../server/db-error-details'
import { createSupabaseAdminClient } from '../../../../server/supabase/admin'

export const runtime = 'nodejs'

interface PendingPhotoRow extends Record<string, unknown> {
  id: string
  userId: string
  email: string | null
  storageKey: string
  createdAt: number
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
    const rows = await getAuthDatabase().execute<PendingPhotoRow>(sql`
      SELECT photo."id"::text AS "id",
             photo."user_id"::text AS "userId",
             account."email" AS "email",
             photo."storage_key" AS "storageKey",
             floor(extract(epoch FROM photo."created_at"))::double precision AS "createdAt"
      FROM public.photos photo
      LEFT JOIN auth.users account ON account."id" = photo."user_id"
      WHERE photo."moderation_status" = 'pending'
      ORDER BY photo."created_at" ASC
      LIMIT 100
    `)

    stage = 'storage-client'
    const storage = createSupabaseAdminClient().storage.from('photos')
    stage = 'sign-urls'
    const signedPhotos = await Promise.all(
      rows.map(async (row) => {
        let imageUrl: string | null = null
        try {
          const { data, error } = await storage.createSignedUrl(row.storageKey, 60 * 60)
          if (error || !data?.signedUrl) {
            console.error('Admin photo image signing failed.', {
              requestId,
              errorName: error instanceof Error ? error.name : 'StorageError',
              storageStatus: safeStorageStatus(error),
            })
          } else {
            imageUrl = data.signedUrl
          }
        } catch (error) {
          console.error('Admin photo image signing failed.', {
            requestId,
            errorName: error instanceof Error ? error.name : 'UnknownError',
            storageStatus: safeStorageStatus(error),
          })
        }

        return { row, imageUrl }
      }),
    )

    stage = 'serialize-photos'
    const photos = signedPhotos.map(({ row, imageUrl }) => ({
      id: row.id,
      userId: row.userId,
      email: row.email ?? 'Cherryy member',
      imageUrl,
      createdAt: Math.floor(row.createdAt),
    }))
    return NextResponse.json({ photos })
  } catch (error) {
    console.error('Admin photo review request failed.', {
      requestId,
      stage,
      errorName: error instanceof Error ? error.name : 'UnknownError',
      ...getSafeDatabaseErrorDetails(error),
    })
    return NextResponse.json(
      { error: `Photo review could not be loaded. Reference ${requestId}.` },
      { status: 500 },
    )
  }
}
