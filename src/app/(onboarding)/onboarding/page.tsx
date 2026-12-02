import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import DateOfBirthForm from '../../../components/date-of-birth-form'
import { PENDING_SIGNUP_COOKIE, readPendingSignupUserId } from '../../../server/auth/pending-signup'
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

  return (
    <main className="onboarding-screen">
      <a className="wordmark" href="/">
        Cherryy
      </a>
      <section className="onboarding-panel" aria-labelledby="onboarding-title">
        <p className="home-eyebrow">First, a quick check</p>
        <h1 id="onboarding-title">How old are you?</h1>
        <p>Cherryy is for adults 18 and older. Your date of birth is private.</p>
        <p>You can verify your email later from your profile to add the purple verified check.</p>
        <DateOfBirthForm />
      </section>
    </main>
  )
}
