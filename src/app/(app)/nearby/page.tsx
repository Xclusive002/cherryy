import AppFeaturePlaceholder from '../../../components/app-feature-placeholder'
import AppShell from '../../../components/app-shell'
import { requireActiveAppUser } from '../../../server/app-page-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function NearbyPage() {
  await requireActiveAppUser()
  return (
    <AppShell activeTab="nearby">
      <AppFeaturePlaceholder
        actionHref="/app"
        actionLabel="Browse profiles"
        description="The location-led map is coming in the next build step. You can still browse eligible profiles with Cherryy’s current discovery feed."
        eyebrow="Nearby"
        title="Find your kind of close."
      />
    </AppShell>
  )
}
