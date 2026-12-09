import AppFeaturePlaceholder from '../../../components/app-feature-placeholder'
import AppShell from '../../../components/app-shell'
import { requireActiveAppUser } from '../../../server/app-page-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function StoriesPage() {
  await requireActiveAppUser()
  return (
    <AppShell activeTab="stories">
      <AppFeaturePlaceholder
        actionHref="/matches"
        actionLabel="Open chats"
        description="Stories and their viewer are planned for a later step. Your existing mutual-match chats are ready now."
        eyebrow="Stories"
        title="A small window into someone’s day."
      />
    </AppShell>
  )
}
