import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAdminIdentity } from '../../../../server/admin-access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'

export const runtime = 'nodejs'

const querySchema = z.string().trim().max(100).default('')

interface AdminUserRow extends Record<string, unknown> {
  id: string
  email: string | null
  displayName: string | null
  status: string
  safetyHoldAt: number | null
}

export async function GET(request: Request) {
  if (!(await getAdminIdentity())) {
    return NextResponse.json({ error: 'Administrator access is required.' }, { status: 403 })
  }
  const parsed = querySchema.safeParse(new URL(request.url).searchParams.get('q') ?? '')
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Search text must be 100 characters or fewer.' },
      {
        status: 400,
      },
    )
  }
  const query = parsed.data
  const rows = await getAuthDatabase().execute<AdminUserRow>(sql`
    SELECT profile."id"::text AS "id",
           account."email" AS "email",
           profile."display_name" AS "displayName",
           profile."status"::text AS "status",
           (
             SELECT floor(extract(epoch FROM min(report."created_at")))::bigint
             FROM public.reports report
             WHERE report."target_id" = profile."id"
               AND report."reason" = 'underage'
               AND report."status" = 'open'
           ) AS "safetyHoldAt"
    FROM public.profiles profile
    LEFT JOIN auth.users account ON account."id" = profile."id"
    WHERE ${query} = ''
       OR profile."id"::text ILIKE ${`%${query}%`}
       OR profile."display_name" ILIKE ${`%${query}%`}
       OR account."email" ILIKE ${`%${query}%`}
    ORDER BY profile."created_at" DESC
    LIMIT 50
  `)
  return NextResponse.json({
    users: rows.map((row) => ({
      ...row,
      safetyHoldAt: row.safetyHoldAt === null ? null : Number(row.safetyHoldAt),
    })),
  })
}
