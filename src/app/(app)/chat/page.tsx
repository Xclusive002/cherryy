import AppShell from '../../../components/app-shell'
import MatchesList from '../../../components/matches-list'
import { requireActiveAppUser } from '../../../server/app-page-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function ChatHomePage() {
  await requireActiveAppUser()
  return (
    <AppShell activeTab="chats">
      <MatchesList />
    </AppShell>
  )
}
