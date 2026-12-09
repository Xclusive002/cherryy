import AppFeaturePlaceholder from '../../../components/app-feature-placeholder'
import AppShell from '../../../components/app-shell'
import { requireActiveAppUser } from '../../../server/app-page-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function CameraPage() {
  await requireActiveAppUser()
  return (
    <AppShell activeTab="camera">
      <AppFeaturePlaceholder
        actionHref="/app"
        actionLabel="Discover profiles"
        description="The camera and capture tools are part of the next build step. Cherryy will ask for camera access only when capture is ready."
        eyebrow="Camera"
        title="A little moment, your way."
      />
    </AppShell>
  )
}
