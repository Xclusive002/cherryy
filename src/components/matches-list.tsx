import Link from 'next/link'
import ChatInbox from './chat-inbox'

export default function MatchesList() {
  return (
    <>
      <main className="matches-page chat-home-main">
        <section className="chat-home-prompt" aria-labelledby="chat-home-title">
          <p className="home-eyebrow">The conversation starts here</p>
          <h1 id="chat-home-title">Keep the good ones close.</h1>
          <p>
            Choose a mutual match to open a conversation. Your chats stay private and consent-first.
          </p>
          <Link className="home-action" href="/app">
            Discover people
          </Link>
        </section>
      </main>
      <ChatInbox variant="mobile" />
    </>
  )
}
