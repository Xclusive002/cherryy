import { eq } from 'drizzle-orm'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import AppShell from '../../../../components/app-shell'
import OnboardingWizard from '../../../../components/onboarding-wizard'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { profiles } from '../../../../server/db/schema'
import { createSupabaseServerClient } from '../../../../server/supabase/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function EditProfilePage() {
  const cookieStore = await cookies()
  if (cookieStore.get('cherryy_age_confirmed')?.value !== '1') {
    redirect('/?next=%2Fprofile%2Fedit')
  }

  const supabase = await createSupabaseServerClient()
  const { data } = await supabase.auth.getUser()
  if (!data.user) redirect('/?error=sign-in-required')

  const [profile] = await getAuthDatabase()
    .select({
      status: profiles.status,
      onboardingDoneAt: profiles.onboardingDoneAt,
    })
    .from(profiles)
    .where(eq(profiles.id, data.user.id))
    .limit(1)
  if (!profile || !profile.onboardingDoneAt) redirect('/onboarding')
  if (profile.status !== 'active') redirect('/?error=account-unavailable')

  return (
    <AppShell activeTab="profile">
      <main className="onboarding-screen">
        <section
          className="onboarding-panel onboarding-wizard-panel"
          aria-label="Edit your profile"
        >
          <OnboardingWizard mode="edit" />
        </section>
      </main>
    </AppShell>
  )
}
