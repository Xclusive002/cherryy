import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import AppShell from '../../../../components/app-shell'
import ChatConversation from '../../../../components/chat-conversation'
import { getAuthenticatedUser, loadActiveMatch } from '../../../../server/chat-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const matchId = z.string().uuid().safeParse(id)
  if (!matchId.success) notFound()

  const user = await getAuthenticatedUser()
  if (!user) redirect('/?error=sign-in-required')
  const match = await loadActiveMatch(matchId.data, user.id)
  if (!match) notFound()

  return (
    <AppShell activeTab="chats">
      <ChatConversation matchId={match.id} userId={user.id} />
    </AppShell>
  )
}
