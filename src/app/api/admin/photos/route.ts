import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getAdminIdentity } from '../../../../server/admin-access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { createSupabaseAdminClient } from '../../../../server/supabase/admin'

export const runtime = 'nodejs'

interface PendingPhotoRow extends Record<string, unknown> {
  id: string
  userId: string
  email: string | null
  storageKey: string
  createdAt: Date
}

export async function GET() {
  if (!(await getAdminIdentity())) {
    return NextResponse.json({ error: 'Administrator access is required.' }, { status: 403 })
  }
  const rows = await getAuthDatabase().execute<PendingPhotoRow>(sql`
    SELECT photo."id"::text AS "id",
           photo."user_id"::text AS "userId",
           account."email" AS "email",
           photo."storage_key" AS "storageKey",
           photo."created_at" AS "createdAt"
    FROM public.photos photo
    LEFT JOIN auth.users account ON account."id" = photo."user_id"
    WHERE photo."moderation_status" = 'pending'
    ORDER BY photo."created_at" ASC
    LIMIT 100
  `)
  const storage = createSupabaseAdminClient().storage.from('photos')
  const photos = await Promise.all(
    rows.map(async (row) => {
      const { data, error } = await storage.createSignedUrl(row.storageKey, 60 * 60)
      if (error || !data?.signedUrl) {
        throw new Error('A moderation photo URL could not be created.', { cause: error })
      }
      return {
        id: row.id,
        userId: row.userId,
        email: row.email ?? 'Cherryy member',
        imageUrl: data.signedUrl,
        createdAt: Math.floor(row.createdAt.getTime() / 1000),
      }
    }),
  )
  return NextResponse.json({ photos })
}
