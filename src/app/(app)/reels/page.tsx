import AppFeaturePlaceholder from '../../../components/app-feature-placeholder'
import AppShell from '../../../components/app-shell'
import { requireActiveAppUser } from '../../../server/app-page-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function ReelsPage() {
  await requireActiveAppUser()
  return (
    <AppShell activeTab="reels">
      <AppFeaturePlaceholder
        actionHref="/app"
        actionLabel="Discover profiles"
        description="Short video and photo discovery will return after its creation, consent, reporting, and moderation flows are ready."
        eyebrow="Reels"
        title="Stories in motion."
      />
    </AppShell>
  )
}
