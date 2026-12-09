import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import AppShell from '../../../components/app-shell'
import DiscoverExperience from '../../../components/discover-experience'
import { requireActiveAppUser } from '../../../server/app-page-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function AppPage() {
  const cookieStore = await cookies()
  if (cookieStore.get('cherryy_age_confirmed')?.value !== '1') {
    redirect('/?next=%2Fapp')
  }

  await requireActiveAppUser()

  return (
    <AppShell activeTab="discover">
      <DiscoverExperience />
    </AppShell>
  )
}
