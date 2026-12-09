import { eq } from 'drizzle-orm'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import OnboardingWizard from '../../../components/onboarding-wizard'
import { PENDING_SIGNUP_COOKIE, readPendingSignupUserId } from '../../../server/auth/pending-signup'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { profiles } from '../../../server/db/schema'
import { createSupabaseServerClient } from '../../../server/supabase/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function OnboardingPage() {
  const cookieStore = await cookies()
  if (cookieStore.get('cherryy_age_confirmed')?.value !== '1') {
    redirect('/?next=%2Fonboarding')
  }

  const supabase = await createSupabaseServerClient()
  const { data } = await supabase.auth.getUser()
  const pendingSignupUserId = readPendingSignupUserId(cookieStore.get(PENDING_SIGNUP_COOKIE)?.value)
  const hasSession = Boolean(data.user)
  if (pendingSignupUserId && data.user && data.user.id !== pendingSignupUserId) {
    redirect('/?error=sign-in-required')
  }
  if (!hasSession && !pendingSignupUserId) {
    redirect('/?error=sign-in-required')
  }
  const userId = data.user?.id ?? pendingSignupUserId
  if (userId) {
    const [profile] = await getAuthDatabase()
      .select({ onboardingDoneAt: profiles.onboardingDoneAt })
      .from(profiles)
      .where(eq(profiles.id, userId))
      .limit(1)
    if (profile?.onboardingDoneAt) redirect('/camera')
  }

  return (
    <main className="onboarding-screen">
      <a className="wordmark" href="/">
        Cherryy
      </a>
      <section className="onboarding-panel onboarding-wizard-panel" aria-label="Profile setup">
        <OnboardingWizard />
      </section>
    </main>
  )
}
