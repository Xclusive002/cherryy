import { eq, sql } from 'drizzle-orm'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import AppShell from '../../../components/app-shell'
import NotificationsFeed from '../../../components/notifications-feed'
import { isAdultOnDate } from '../../../server/auth-helpers'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { profiles } from '../../../server/db/schema'
import { createSupabaseServerClient } from '../../../server/supabase/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function NotificationsPage() {
  const cookieStore = await cookies()
  if (cookieStore.get('cherryy_age_confirmed')?.value !== '1') {
    redirect('/?next=%2Fnotifications')
  }
  const supabase = await createSupabaseServerClient()
  const { data } = await supabase.auth.getUser()
  if (!data.user) redirect('/?error=sign-in-required')

  const [profile] = await getAuthDatabase()
    .select({
      status: profiles.status,
      dateOfBirth: profiles.dateOfBirth,
      onboardingDoneAt: profiles.onboardingDoneAt,
      safetyHold: sql<boolean>`EXISTS (
        SELECT 1 FROM public.reports
        WHERE "target_id" = ${profiles.id}
          AND "reason" = 'underage' AND "status" = 'open'
      )`,
    })
    .from(profiles)
    .where(eq(profiles.id, data.user.id))
    .limit(1)
  if (!profile || !profile.onboardingDoneAt || !profile.dateOfBirth) redirect('/onboarding')
  if (profile.status !== 'active') redirect('/?error=account-unavailable')
  if (!isAdultOnDate(profile.dateOfBirth)) redirect('/onboarding?error=adult-check-required')
  if (profile.safetyHold) redirect('/?error=account-unavailable')

  return (
    <AppShell activeTab="activity">
      <main className="activity-page">
        <NotificationsFeed />
      </main>
    </AppShell>
  )
}
