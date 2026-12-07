import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import AppShell from '../../../components/app-shell'
import DiscoveryFeed from '../../../components/discovery-feed'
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

  return (
    <AppShell activeTab="discovery">
      <main className="discovery-screen">
        <DiscoveryFeed />
      </main>
    </AppShell>
  )
}
