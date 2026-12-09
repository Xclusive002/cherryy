import { eq } from 'drizzle-orm'
import { redirect } from 'next/navigation'
import { getAuthenticatedUser } from './chat-access'
import { getAuthDatabase } from './db/auth-runtime'
import { profiles } from './db/schema'

export async function requireActiveAppUser() {
  const user = await getAuthenticatedUser()
  if (!user) redirect('/?error=sign-in-required')

  const [profile] = await getAuthDatabase()
    .select({ status: profiles.status, onboardingDoneAt: profiles.onboardingDoneAt })
    .from(profiles)
    .where(eq(profiles.id, user.id))
    .limit(1)

  if (!profile?.onboardingDoneAt) redirect('/onboarding')
  if (profile.status !== 'active') redirect('/app?error=account-unavailable')
  return user
}
