import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getAdminIdentity } from '../../../../server/admin-access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'

export const runtime = 'nodejs'

interface AuditRow extends Record<string, unknown> {
  id: string
  actorEmail: string | null
  targetEmail: string | null
  action: string
  details: string
  createdAt: Date
}

export async function GET() {
  if (!(await getAdminIdentity())) {
    return NextResponse.json({ error: 'Administrator access is required.' }, { status: 403 })
  }
  const rows = await getAuthDatabase().execute<AuditRow>(sql`
    SELECT audit."id"::text AS "id",
           actor."email" AS "actorEmail",
           target."email" AS "targetEmail",
           audit."action" AS "action",
           audit."details" AS "details",
           audit."created_at" AS "createdAt"
    FROM public.audit_log audit
    LEFT JOIN auth.users actor ON actor."id" = audit."actor_id"
    LEFT JOIN auth.users target ON target."id" = audit."target_id"
    ORDER BY audit."created_at" DESC
    LIMIT 100
  `)
  return NextResponse.json({
    actions: rows.map((row) => ({
      ...row,
      createdAt: Math.floor(row.createdAt.getTime() / 1000),
    })),
  })
}
