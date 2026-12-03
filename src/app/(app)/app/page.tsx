import { eq } from 'drizzle-orm'
import { cookies } from 'next/headers'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import LogoutButton from '../../../components/logout-button'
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
    <main className="onboarding-screen">
      <a className="wordmark" href="/">
        Cherryy
      </a>
      <section className="onboarding-panel" aria-labelledby="app-title">
        <p className="home-eyebrow">You are signed in</p>
        <h1 id="app-title">Welcome to Cherryy.</h1>
        <p>Your profile is ready.</p>
        <Link className="home-action" href="/matches">
          Open your matches
        </Link>
        <LogoutButton />
        <Link className="home-action" href="/profile">
          Profile and verification
        </Link>
      </section>
    </main>
  )
}
