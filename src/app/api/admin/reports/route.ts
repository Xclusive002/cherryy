import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAdminIdentity } from '../../../../server/admin-access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'

export const runtime = 'nodejs'

const statusSchema = z.enum(['open', 'actioned', 'dismissed', 'all'])

interface ReportRow extends Record<string, unknown> {
  id: string
  reporterEmail: string | null
  targetEmail: string | null
  targetId: string
  reelPostId: string | null
  reason: string
  details: string | null
  status: string
  createdAt: Date
}

export async function GET(request: Request) {
  if (!(await getAdminIdentity())) {
    return NextResponse.json({ error: 'Administrator access is required.' }, { status: 403 })
  }
  const parsedStatus = statusSchema.safeParse(
    new URL(request.url).searchParams.get('status') ?? 'open',
  )
  if (!parsedStatus.success) {
    return NextResponse.json({ error: 'Choose a valid report status.' }, { status: 400 })
  }

  const rows = await getAuthDatabase().execute<ReportRow>(sql`
    SELECT report."id"::text AS "id",
           reporter."email" AS "reporterEmail",
           target."email" AS "targetEmail",
           report."target_id"::text AS "targetId",
           report."reel_post_id"::text AS "reelPostId",
           report."reason"::text AS "reason",
           report."details" AS "details",
           report."status"::text AS "status",
           report."created_at" AS "createdAt"
    FROM public.reports report
    LEFT JOIN auth.users reporter ON reporter."id" = report."reporter_id"
    LEFT JOIN auth.users target ON target."id" = report."target_id"
    WHERE ${parsedStatus.data} = 'all' OR report."status"::text = ${parsedStatus.data}
    ORDER BY report."created_at" DESC
    LIMIT 100
  `)
  return NextResponse.json({
    reports: rows.map((row) => ({
      ...row,
      createdAt: Math.floor(row.createdAt.getTime() / 1000),
    })),
  })
}
