import AppFeaturePlaceholder from '../../../../components/app-feature-placeholder'
import AppShell from '../../../../components/app-shell'
import { requireActiveAppUser } from '../../../../server/app-page-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function StoryViewerPage({ params }: { params: Promise<{ id: string }> }) {
  await requireActiveAppUser()
  const { id } = await params
  const isOwnStory = id === 'my-story'

  return (
    <AppShell activeTab="stories">
      <AppFeaturePlaceholder
        actionHref="/matches"
        actionLabel="Back to chats"
        description={
          isOwnStory
            ? 'Story creation is not connected yet. Your camera and audience controls will be part of the Stories step.'
            : 'This is a story-viewer preview. Real stories will appear only after the sharing and privacy controls are ready.'
        }
        eyebrow={isOwnStory ? 'My Story' : 'Story preview'}
        title={isOwnStory ? 'Your story starts with you.' : 'A moment, shared on purpose.'}
      />
    </AppShell>
  )
}
