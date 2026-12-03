import { eq } from 'drizzle-orm'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import AppShell from '../../../components/app-shell'
import DiscoveryFeed from '../../../components/discovery-feed'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { profiles } from '../../../server/db/schema'
import { createSupabaseServerClient } from '../../../server/supabase/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function AppPage() {
  const cookieStore = await cookies()
  if (cookieStore.get('cherryy_age_confirmed')?.value !== '1') {
    redirect('/?next=%2Fapp')
  }

  const supabase = await createSupabaseServerClient()
  const { data } = await supabase.auth.getUser()
  if (!data.user) redirect('/?error=sign-in-required')

  const [profile] = await getAuthDatabase()
    .select({
      status: profiles.status,
      dateOfBirth: profiles.dateOfBirth,
      onboardingDoneAt: profiles.onboardingDoneAt,
      emailVerifiedAt: profiles.emailVerifiedAt,
    })
    .from(profiles)
    .where(eq(profiles.id, data.user.id))
    .limit(1)
  if (!profile) redirect('/?error=profile-unavailable')
  if (profile.status === 'banned') redirect('/?error=account-unavailable')
  if (profile.status === 'inactive') redirect('/?error=account-unavailable')
  if (!profile.dateOfBirth || !profile.onboardingDoneAt || profile.status === 'pending') {
    redirect('/onboarding')
  }
  if (profile.status !== 'active') redirect('/?error=account-unavailable')

  return (
    <AppShell activeTab="discovery">
      <main className="discovery-screen">
        <DiscoveryFeed />
      </main>
    </AppShell>
  )
}
