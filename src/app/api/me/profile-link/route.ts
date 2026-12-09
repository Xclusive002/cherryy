import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getPublicEnv } from '../../../../env'
import { getAuthenticatedUser } from '../../../../server/chat-access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { createProfileToken } from '../../../../server/discovery-tokens'

export const runtime = 'nodejs'

export async function GET() {
  const user = await getAuthenticatedUser()
  if (!user) {
    return NextResponse.json({ error: 'Sign in to get your Cherryy code.' }, { status: 401 })
  }

  const rows = await getAuthDatabase().execute<{ id: string }>(sql`
    SELECT profile."id"::text AS "id"
    FROM public.profiles profile
    WHERE profile."id" = ${user.id}::uuid
      AND profile."status" = 'active'
      AND profile."onboarding_done_at" IS NOT NULL
      AND profile."date_of_birth" <= current_date - interval '18 years'
      AND NOT EXISTS (
        SELECT 1 FROM public.reports safety_report
        WHERE safety_report."target_id" = profile."id"
          AND safety_report."reason" = 'underage'
          AND safety_report."status" = 'open'
      )
    LIMIT 1
  `)
  if (!rows.length) {
    return NextResponse.json(
      { error: 'Finish onboarding to get your Cherryy code.' },
      { status: 403 },
    )
  }

  const token = createProfileToken(user.id)
  const profileUrl = new URL(`/people/${token}`, getPublicEnv().NEXT_PUBLIC_APP_URL).toString()
  return NextResponse.json({ profileUrl })
}
