import AppShell from '../../../../components/app-shell'
import { DiscoverPersonPage } from '../../../../components/discover-experience'
import { requireActiveAppUser } from '../../../../server/app-page-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function DiscoverPersonRoute({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  await requireActiveAppUser()
  const { token } = await params
  return (
    <AppShell activeTab="discover">
      <DiscoverPersonPage token={token} />
    </AppShell>
  )
}
