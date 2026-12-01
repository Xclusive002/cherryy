import { useParams } from 'react-router-dom'
import ChatConversation from '../components/chat-conversation'
import { useAuth } from './AuthProvider'

export default function ChatScreen() {
  const { matchId = '' } = useParams()
  const { user } = useAuth()
  if (!user || !matchId) {
    return (
      <main className="chat-page">
        <p role="status">Sign in to open this conversation.</p>
      </main>
    )
  }
  return <ChatConversation key={matchId} matchId={matchId} userId={user.id} />
}
