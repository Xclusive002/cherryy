import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import AppShell from '../../../../components/app-shell'
import { getAuthenticatedUser, loadActiveMatch } from '../../../../server/chat-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function CallPreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ type: string }>
  searchParams: Promise<{ match?: string }>
}) {
  const [{ type }, query] = await Promise.all([params, searchParams])
  const callType = z.enum(['voice', 'video']).safeParse(type)
  const matchId = z.string().uuid().safeParse(query.match)
  if (!callType.success || !matchId.success) notFound()

  const user = await getAuthenticatedUser()
  if (!user) redirect('/?error=sign-in-required')
  const match = await loadActiveMatch(matchId.data, user.id)
  if (!match) notFound()

  const label = callType.data === 'voice' ? 'Voice call' : 'Video call'
  return (
    <AppShell activeTab="chats">
      <main className="chat-call-preview">
        <p className="home-eyebrow">Private connection</p>
        <h1>{label}</h1>
        <p>
          Call setup is a preview. Cherryy has not started a call or requested access to your
          microphone or camera.
        </p>
        <a className="home-action" href={`/chat/${match.id}`}>
          Back to conversation
        </a>
      </main>
    </AppShell>
  )
}
