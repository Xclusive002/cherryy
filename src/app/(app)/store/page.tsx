import { redirect } from 'next/navigation'
import AppShell from '../../../components/app-shell'
import WalletConsole from '../../../components/wallet-console'
import { getAuthenticatedUser } from '../../../server/chat-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function StorePage() {
  const user = await getAuthenticatedUser()
  if (!user) redirect('/?error=sign-in-required')
  return (
    <AppShell activeTab="profile">
      <WalletConsole mode="store" />
    </AppShell>
  )
}
