import { eq } from 'drizzle-orm'
import { cookies } from 'next/headers'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import EmailVerifiedBadge from '../../../components/email-verified-badge'
import ResendVerification from '../../../components/resend-verification'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { profiles } from '../../../server/db/schema'
import { createSupabaseServerClient } from '../../../server/supabase/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function ProfilePage() {
  const cookieStore = await cookies()
  if (cookieStore.get('cherryy_age_confirmed')?.value !== '1') {
    redirect('/?next=%2Fprofile')
  }

  const supabase = await createSupabaseServerClient()
  const { data } = await supabase.auth.getUser()
  if (!data.user) redirect('/?error=sign-in-required')

  const [profile] = await getAuthDatabase()
    .select({
      displayName: profiles.displayName,
      emailVerifiedAt: profiles.emailVerifiedAt,
      onboardingDoneAt: profiles.onboardingDoneAt,
      status: profiles.status,
    })
    .from(profiles)
    .where(eq(profiles.id, data.user.id))
    .limit(1)
  if (!profile || !profile.onboardingDoneAt) redirect('/onboarding')
  if (profile.status === 'banned') redirect('/?error=account-unavailable')

  return (
    <main className="profile-screen">
      <header className="profile-header">
        <Link aria-label="Cherryy home" className="wordmark" href="/app">
          Cherryy
        </Link>
        <Link className="profile-back" href="/app">
          Back to discovery
        </Link>
      </header>
      <section aria-labelledby="profile-title" className="profile-content">
        <p className="home-eyebrow">Your corner of Cherryy</p>
        <div className="profile-sheet">
          <div className="profile-heading">
            <h1 id="profile-title">{profile.displayName ?? 'My profile'}</h1>
            {profile.emailVerifiedAt && <EmailVerifiedBadge />}
          </div>
          <p className="profile-email">{data.user.email}</p>
          <section aria-labelledby="email-verification-title" className="profile-verification">
            <p className="home-eyebrow">A little extra trust</p>
            <h2 id="email-verification-title">
              {profile.emailVerifiedAt ? 'Your email is verified.' : 'Add your purple check.'}
            </h2>
            <p>
              {profile.emailVerifiedAt
                ? 'Your profile now shows that you control this email address.'
                : 'Email verification is optional. Your account works without it; verifying adds a purple check to your profile.'}
            </p>
            {profile.emailVerifiedAt ? <EmailVerifiedBadge label /> : <ResendVerification />}
          </section>
        </div>
      </section>
    </main>
  )
}
