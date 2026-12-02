import { eq } from 'drizzle-orm'
import { redirect } from 'next/navigation'
import MatchesList from '../../../components/matches-list'
import { getAuthenticatedUser } from '../../../server/chat-access'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { profiles } from '../../../server/db/schema'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function MatchesPage() {
  const user = await getAuthenticatedUser()
  if (!user) redirect('/?error=sign-in-required')

  const [profile] = await getAuthDatabase()
    .select({ status: profiles.status, onboardingDoneAt: profiles.onboardingDoneAt })
    .from(profiles)
    .where(eq(profiles.id, user.id))
    .limit(1)
  if (!profile || !profile.onboardingDoneAt) redirect('/onboarding')
  if (profile.status !== 'active') redirect('/app?error=account-unavailable')

  return <MatchesList />
}
