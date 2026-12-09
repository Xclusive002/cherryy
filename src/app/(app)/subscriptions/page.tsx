import { redirect } from 'next/navigation'
import AppShell from '../../../components/app-shell'
import SubscriptionConsole from '../../../components/subscription-console'
import { getAuthenticatedUser } from '../../../server/chat-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function SubscriptionsPage() {
  const user = await getAuthenticatedUser()
  if (!user) redirect('/?error=sign-in-required')
  return (
    <AppShell activeTab="membership">
      <SubscriptionConsole />
    </AppShell>
  )
}
