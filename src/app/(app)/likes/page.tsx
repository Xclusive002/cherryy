import AppShell from '../../../components/app-shell'
import { DiscoverLikesPage } from '../../../components/discover-experience'
import { requireActiveAppUser } from '../../../server/app-page-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function LikesPage() {
  await requireActiveAppUser()
  return (
    <AppShell activeTab="discover">
      <DiscoverLikesPage />
    </AppShell>
  )
}
