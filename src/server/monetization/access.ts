import { sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { getAuthDatabase } from '../db/auth-runtime'
import { createSupabaseServerClient } from '../supabase/server'

export async function getMonetizationUser() {
  const supabase = await createSupabaseServerClient({ writable: true })
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user) {
    return {
      user: null,
      response: NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 }),
    }
  }
  const rows = await getAuthDatabase().execute<{ eligible: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = ${data.user.id}::uuid
        AND status = 'active'
        AND onboarding_done_at IS NOT NULL
        AND date_of_birth <= CURRENT_DATE - INTERVAL '18 years'
    ) AS "eligible"
  `)
  if (!rows[0]?.eligible) {
    return {
      user: null,
      response: NextResponse.json(
        { error: 'Complete verified 18+ onboarding before using monetization.' },
        { status: 403 },
      ),
    }
  }
  return { user: data.user, response: null }
}
