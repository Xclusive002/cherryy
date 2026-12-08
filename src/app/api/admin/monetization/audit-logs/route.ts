import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getMonetizationAdmin } from '../../../../../server/admin-access'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'

export const runtime = 'nodejs'

export async function GET() {
  const { response } = await getMonetizationAdmin()
  if (response) return response
  const actions = await getAuthDatabase().execute(sql`
    SELECT audit.id::text AS "id",
           audit.action,
           audit.reason,
           audit.previous_value AS "previousValue",
           audit.new_value AS "newValue",
           audit.transaction_reference AS "transactionReference",
           actor.email AS "actorEmail",
           target.email AS "targetEmail",
           audit.created_at::text AS "createdAt"
    FROM public.monetization_admin_audit_log audit
    LEFT JOIN auth.users actor ON actor.id = audit.actor_id
    LEFT JOIN auth.users target ON target.id = audit.target_user_id
    ORDER BY audit.created_at DESC
    LIMIT 200
  `)
  return NextResponse.json({ actions })
}
