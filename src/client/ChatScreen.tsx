import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Button, Toast } from './design/primitives'
import { useAuth } from './AuthProvider'
import { reportReasonSchema, type ReportReason } from '../shared/enums'
import { chatServerEventSchema, type ChatMessage, type ChatServerEvent } from '../shared/chat'

interface PendingMessage {
  clientId: string
  body: string
  createdAt: number
}

interface MessagesResponse {
  messages: ChatMessage[]
  nextCursor: string | null
}

interface MatchHeader {
  id: string
  displayName: string
  photoUrl: string | null
}

interface MatchesResponse {
  matches: MatchHeader[]
}

type DialogAction = 'unmatch' | 'block' | 'report' | null

const reportReasons: ReadonlyArray<readonly [ReportReason, string]> = [
  ['scam', 'Scam'],
  ['harassment', 'Harassment'],
  ['fake_profile', 'Fake profile'],
  ['explicit_content', 'Explicit content'],
  ['underage', 'Underage'],
  ['other', 'Something else'],
] as const

function pendingStorageKey(matchId: string) {
  return `cherry-chat-pending:${matchId}`
}

function readPending(matchId: string): PendingMessage[] {
  try {
    const raw = localStorage.getItem(pendingStorageKey(matchId))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is PendingMessage =>
        Boolean(item) &&
        typeof item === 'object' &&
        'clientId' in item &&
        'body' in item &&
        'createdAt' in item &&
        typeof item.clientId === 'string' &&
        typeof item.body === 'string' &&
        typeof item.createdAt === 'number',
    )
  } catch {
    return []
  }
}

async function responseError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string }
    return body.error ?? fallback
  } catch {
    return fallback
  }
}

async function fetchMessages(matchId: string): Promise<MessagesResponse> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/messages`)
  if (!response.ok)
    throw new Error(await responseError(response, 'This conversation could not load.'))
  return response.json() as Promise<MessagesResponse>
}

async function fetchMatches(): Promise<MatchesResponse> {
  const response = await fetch('/api/matches')
  if (!response.ok) throw new Error(await responseError(response, 'Match details could not load.'))
  return response.json() as Promise<MatchesResponse>
}

function updateMessage(
  queryClient: ReturnType<typeof useQueryClient>,
  matchId: string,
  messageId: string,
  status: ChatMessage['status'],
) {
  queryClient.setQueryData<MessagesResponse>(['chat', matchId], (current) =>
    current
      ? {
          ...current,
          messages: current.messages.map((message) =>
            message.id === messageId ? { ...message, status } : message,
          ),
        }
      : current,
  )
}

export default function ChatScreen() {
  const { matchId = '' } = useParams()
  return <ChatConversation key={matchId} matchId={matchId} />
}

function ChatConversation({ matchId }: { matchId: string }) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [pending, setPending] = useState<PendingMessage[]>(() =>
    matchId ? readPending(matchId) : [],
  )
  const [olderMessages, setOlderMessages] = useState<ChatMessage[]>([])
  const [nextCursorOverride, setNextCursorOverride] = useState<string | null | undefined>(undefined)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [draft, setDraft] = useState('')
  const [connection, setConnection] = useState('Connecting')
  const [notice, setNotice] = useState('')
  const [typing, setTyping] = useState(false)
  const [dialogAction, setDialogAction] = useState<DialogAction>(null)
  const [reportReason, setReportReason] = useState<ReportReason>('scam')
  const [reportDetails, setReportDetails] = useState('')
  const socketRef = useRef<WebSocket | null>(null)
  const pendingRef = useRef(pending)
  const typingTimer = useRef<number | null>(null)
  const threadRef = useRef<HTMLElement | null>(null)
  const actionDialogRef = useRef<HTMLElement | null>(null)
  const initialScrollDone = useRef(false)
  const query = useQuery({
    queryKey: ['chat', matchId],
    queryFn: () => fetchMessages(matchId),
    enabled: Boolean(matchId),
  })
  const matches = useQuery({
    queryKey: ['matches'],
    queryFn: fetchMatches,
    staleTime: 15_000,
  })
  const match = matches.data?.matches.find((item) => item.id === matchId)
  const canConnect = Boolean(match && !query.isError)
  const nextCursor =
    nextCursorOverride !== undefined ? nextCursorOverride : (query.data?.nextCursor ?? null)
  const messageRows = useMemo(() => {
    const merged = new Map<string, ChatMessage>()
    for (const message of [...olderMessages, ...(query.data?.messages ?? [])]) {
      merged.set(message.id, message)
    }
    return [...merged.values()].sort(
      (left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id),
    )
  }, [olderMessages, query.data?.messages])

  useEffect(() => {
    const thread = threadRef.current
    if (!thread) return
    if (query.data && !initialScrollDone.current) {
      thread.scrollTop = thread.scrollHeight
      initialScrollDone.current = true
      return
    }
    const nearBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 120
    if (nearBottom) thread.scrollTop = thread.scrollHeight
  }, [messageRows.length, pending.length, query.data, typing])

  useEffect(() => {
    if (!dialogAction) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const dialog = actionDialogRef.current
    const focusable = () =>
      dialog?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), select:not([disabled]), textarea:not([disabled])',
      )
    focusable()?.[0]?.focus()
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setDialogAction(null)
        return
      }
      if (event.key !== 'Tab') return
      const items = focusable()
      if (!items?.length) return
      if (event.shiftKey && document.activeElement === items[0]) {
        event.preventDefault()
        items[items.length - 1]?.focus()
      } else if (!event.shiftKey && document.activeElement === items[items.length - 1]) {
        event.preventDefault()
        items[0]?.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previous?.focus()
    }
  }, [dialogAction])

  const updatePending = useCallback(
    (update: (current: PendingMessage[]) => PendingMessage[]) => {
      const next = update(pendingRef.current)
      pendingRef.current = next
      setPending(next)
      try {
        localStorage.setItem(pendingStorageKey(matchId), JSON.stringify(next))
      } catch {
        setNotice('Your unsent messages could not be saved on this device.')
      }
    },
    [matchId],
  )

  const markRead = useCallback(async () => {
    if (!matchId || !user) return
    const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/read`, {
      method: 'POST',
    })
    if (!response.ok)
      throw new Error(await responseError(response, 'Read status could not update.'))
    void queryClient.invalidateQueries({ queryKey: ['matches'] })
  }, [matchId, queryClient, user])

  const handleServerEvent = useCallback(
    (event: ChatServerEvent) => {
      if (event.type === 'connected') {
        setConnection('Connected')
        return
      }
      if (event.type === 'message') {
        const received = event.message
        queryClient.setQueryData<MessagesResponse>(['chat', matchId], (current) => {
          const messages = current?.messages ?? []
          const filtered = messages.filter(
            (item) =>
              item.id !== received.id &&
              (!received.clientId || item.clientId !== received.clientId),
          )
          return {
            messages: [...filtered, received].sort(
              (left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id),
            ),
            nextCursor: current?.nextCursor ?? null,
          }
        })
        if (received.clientId) {
          updatePending((current) => current.filter((item) => item.clientId !== received.clientId))
        }
        void queryClient.invalidateQueries({ queryKey: ['matches'] })
        if (received.senderId !== user?.id) {
          void markRead().catch((error: unknown) =>
            setNotice(error instanceof Error ? error.message : 'Read status could not update.'),
          )
        }
        return
      }
      if (event.type === 'typing') {
        setTyping(event.isTyping)
        if (typingTimer.current !== null) window.clearTimeout(typingTimer.current)
        if (event.isTyping) {
          typingTimer.current = window.setTimeout(() => setTyping(false), 2500)
        }
        return
      }
      if (event.type === 'delivery') {
        updateMessage(queryClient, matchId, event.messageId, event.status)
        return
      }
      if (event.type === 'delivery-sync') {
        void queryClient.invalidateQueries({ queryKey: ['chat', matchId] })
        return
      }
      if (event.type === 'blocked' || event.type === 'rate_limited') {
        updatePending((current) => current.filter((item) => item.clientId !== event.clientId))
        setNotice(event.message)
        return
      }
      if (event.type === 'error') {
        if (event.clientId) {
          updatePending((current) => current.filter((item) => item.clientId !== event.clientId))
        }
        setNotice(event.message)
      }
    },
    [markRead, matchId, queryClient, updatePending, user?.id],
  )

  useEffect(() => {
    if (!matchId || !canConnect) return
    let stopped = false
    let retryTimer: number | null = null
    let delay = 500
    let socket: WebSocket | null = null

    function connect() {
      if (stopped) return
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer)
        retryTimer = null
      }
      if (
        socket &&
        (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN)
      )
        return
      setConnection(navigator.onLine ? 'Connecting' : 'Offline')
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      const currentSocket = new WebSocket(
        `${protocol}//${window.location.host}/api/chat/${encodeURIComponent(matchId)}/ws`,
      )
      socket = currentSocket
      socketRef.current = socket
      currentSocket.onopen = () => {
        delay = 500
        setConnection('Connected')
        for (const item of readPending(matchId)) {
          currentSocket.send(
            JSON.stringify({ type: 'send', clientId: item.clientId, body: item.body }),
          )
        }
        void markRead().catch((error: unknown) =>
          setNotice(error instanceof Error ? error.message : 'Read status could not update.'),
        )
      }
      currentSocket.onmessage = (raw) => {
        try {
          const parsed = chatServerEventSchema.safeParse(JSON.parse(String(raw.data)))
          if (parsed.success) handleServerEvent(parsed.data)
        } catch {
          setNotice('A chat update could not be read. Refresh the conversation to try again.')
        }
      }
      currentSocket.onerror = () => setConnection('Reconnecting')
      currentSocket.onclose = (event) => {
        if (stopped || socketRef.current !== currentSocket) return
        if (event.code === 4003) {
          setNotice('This conversation has ended.')
          setConnection('Unavailable')
          return
        }
        setConnection(navigator.onLine ? 'Reconnecting' : 'Offline')
        const jitter = Math.floor(Math.random() * Math.min(delay / 3, 1000))
        retryTimer = window.setTimeout(connect, delay + jitter)
        delay = Math.min(delay * 2, 30_000)
      }
    }

    connect()
    const online = () => {
      if (!socket || socket.readyState === WebSocket.CLOSED) {
        if (retryTimer !== null) {
          window.clearTimeout(retryTimer)
          retryTimer = null
        }
        connect()
      }
    }
    window.addEventListener('online', online)
    return () => {
      stopped = true
      if (retryTimer !== null) window.clearTimeout(retryTimer)
      if (typingTimer.current !== null) window.clearTimeout(typingTimer.current)
      window.removeEventListener('online', online)
      socket?.close(1000, 'Leaving conversation.')
      socketRef.current = null
    }
  }, [canConnect, handleServerEvent, markRead, matchId])

  useEffect(() => {
    if (!query.data) return
    void markRead().catch((error: unknown) =>
      setNotice(error instanceof Error ? error.message : 'Read status could not update.'),
    )
  }, [markRead, query.data])

  function sendPending(item: PendingMessage) {
    const socket = socketRef.current
    if (!socket || socket.readyState !== WebSocket.OPEN) return
    socket.send(JSON.stringify({ type: 'send', clientId: item.clientId, body: item.body }))
  }

  function submitMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = draft.trim()
    if (!body || body.length > 2000) return
    const item = { clientId: crypto.randomUUID(), body, createdAt: Math.floor(Date.now() / 1000) }
    updatePending((current) => [...current, item])
    setDraft('')
    sendPending(item)
  }

  function sendTyping(isTyping: boolean) {
    const socket = socketRef.current
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'typing', isTyping }))
    }
  }

  async function loadOlder() {
    if (!nextCursor || loadingOlder) return
    setLoadingOlder(true)
    try {
      const response = await fetch(
        `/api/matches/${encodeURIComponent(matchId)}/messages?before=${encodeURIComponent(nextCursor)}`,
      )
      if (!response.ok)
        throw new Error(await responseError(response, 'Earlier messages could not load.'))
      const page = (await response.json()) as MessagesResponse
      setOlderMessages((current) => [...page.messages, ...current])
      setNextCursorOverride(page.nextCursor)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Earlier messages could not load.')
    } finally {
      setLoadingOlder(false)
    }
  }

  async function performAction() {
    if (!dialogAction) return
    const path =
      dialogAction === 'report'
        ? `/api/matches/${encodeURIComponent(matchId)}/report`
        : `/api/matches/${encodeURIComponent(matchId)}/${dialogAction}`
    const response = await fetch(path, {
      method: 'POST',
      headers: dialogAction === 'report' ? { 'Content-Type': 'application/json' } : undefined,
      body:
        dialogAction === 'report'
          ? JSON.stringify({ reason: reportReason, details: reportDetails })
          : undefined,
    })
    if (!response.ok)
      throw new Error(await responseError(response, 'That action could not be completed.'))
    if (dialogAction !== 'report') {
      socketRef.current?.close(4003, 'This conversation has ended.')
      await queryClient.invalidateQueries({ queryKey: ['matches'] })
      navigate('/matches', { replace: true })
      return
    }
    setDialogAction(null)
    setReportDetails('')
    setNotice('Your report was sent to our safety team.')
  }

  if (query.isLoading || matches.isLoading) {
    return (
      <main className="chat-page">
        <p role="status">Opening your conversation…</p>
      </main>
    )
  }
  if (query.isError || matches.isError || !match) {
    return (
      <main className="chat-page">
        <header className="chat-header">
          <Link to="/matches">Back to matches</Link>
        </header>
        <section className="chat-error" role="alert">
          <h1>This conversation could not load.</h1>
          <p>
            {query.error?.message ??
              (matches.error instanceof Error
                ? matches.error.message
                : 'It may have ended or is no longer available.')}
          </p>
          <Button onClick={() => void query.refetch()}>Try again</Button>
        </section>
      </main>
    )
  }

  return (
    <main className="chat-page">
      <header className="chat-header">
        <Link className="chat-back" to="/matches" aria-label="Back to matches">
          Back
        </Link>
        <div className="chat-person">
          {match.photoUrl ? <img src={match.photoUrl} alt="" /> : <span aria-hidden="true" />}
          <div>
            <h1>{match.displayName}</h1>
            <p>{connection}</p>
          </div>
        </div>
        <details className="chat-menu">
          <summary aria-label="Conversation safety actions">More</summary>
          <div className="chat-menu-items">
            <button type="button" onClick={() => setDialogAction('report')}>
              Report person
            </button>
            <button type="button" onClick={() => setDialogAction('block')}>
              Block person
            </button>
            <button type="button" onClick={() => setDialogAction('unmatch')}>
              Unmatch
            </button>
          </div>
        </details>
      </header>

      <section
        ref={threadRef}
        className="chat-thread"
        aria-label={`Conversation with ${match.displayName}`}
      >
        <div className="chat-thread-marker">A mutual yes</div>
        {nextCursor && (
          <Button variant="quiet" disabled={loadingOlder} onClick={() => void loadOlder()}>
            {loadingOlder ? 'Loading earlier messages…' : 'Load earlier messages'}
          </Button>
        )}
        {messageRows.length === 0 && pending.length === 0 && (
          <div className="chat-openers">
            <h2>Say what you’re up for.</h2>
            <p>A clear, kind first message makes it easier to meet on the same page.</p>
            <div>
              {[
                'What kind of evening sounds good to you?',
                'I’m up for a relaxed drink and good conversation.',
                'What are you hoping to find this week?',
              ].map((suggestion) => (
                <button key={suggestion} type="button" onClick={() => setDraft(suggestion)}>
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        )}
        <ol className="chat-messages" aria-live="polite">
          {messageRows.map((message) => {
            const own = message.senderId === user?.id
            return (
              <li key={message.id} className={own ? 'is-own' : 'is-received'}>
                <article className="chat-bubble">
                  <p>{message.body}</p>
                  <div className="chat-message-meta">
                    <time dateTime={new Date(message.createdAt * 1000).toISOString()}>
                      {new Date(message.createdAt * 1000).toLocaleTimeString([], {
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </time>
                    {own && <span>{message.status}</span>}
                  </div>
                </article>
              </li>
            )
          })}
          {pending.map((message) => (
            <li key={message.clientId} className="is-own is-pending">
              <article className="chat-bubble">
                <p>{message.body}</p>
                <div className="chat-message-meta">
                  <span>{connection === 'Connected' ? 'Sending' : 'Waiting to send'}</span>
                </div>
              </article>
            </li>
          ))}
          {typing && (
            <li className="chat-typing" role="status">
              {match.displayName} is typing
            </li>
          )}
        </ol>
      </section>

      {notice && (
        <div className="chat-notice">
          <Toast tone="error">{notice}</Toast>
          <Button variant="quiet" onClick={() => setNotice('')}>
            Dismiss
          </Button>
        </div>
      )}
      <p className="chat-link-warning">
        For safety, links and phone numbers are blocked in your first three messages in this chat.
      </p>
      <form className="chat-compose" onSubmit={submitMessage}>
        <label className="visually-hidden" htmlFor="chat-message">
          Message {match.displayName}
        </label>
        <textarea
          id="chat-message"
          value={draft}
          maxLength={2000}
          rows={1}
          placeholder="Say what you’re up for…"
          onChange={(event) => {
            setDraft(event.target.value)
            sendTyping(Boolean(event.target.value))
          }}
          onBlur={() => sendTyping(false)}
        />
        <span className="chat-character-count">{draft.length}/2000</span>
        <Button type="submit" disabled={!draft.trim() || draft.length > 2000}>
          Send
        </Button>
      </form>

      {dialogAction && (
        <div className="chat-dialog-backdrop" role="presentation">
          <section
            className="chat-action-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-action-heading"
            ref={actionDialogRef}
          >
            <h2 id="chat-action-heading">
              {dialogAction === 'report'
                ? 'Report this person'
                : dialogAction === 'block'
                  ? 'Block this person?'
                  : 'Unmatch this person?'}
            </h2>
            {dialogAction === 'report' ? (
              <>
                <label htmlFor="chat-report-reason">What happened?</label>
                <select
                  id="chat-report-reason"
                  value={reportReason}
                  onChange={(event) =>
                    setReportReason(reportReasonSchema.parse(event.target.value))
                  }
                >
                  {reportReasons.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <label htmlFor="chat-report-details">Add details (optional)</label>
                <textarea
                  id="chat-report-details"
                  maxLength={2000}
                  value={reportDetails}
                  onChange={(event) => setReportDetails(event.target.value)}
                />
              </>
            ) : (
              <p>
                {dialogAction === 'block'
                  ? 'They will no longer see you or contact you. This also ends the match.'
                  : 'You will no longer be able to message each other.'}
              </p>
            )}
            <div className="chat-dialog-actions">
              <Button variant="quiet" onClick={() => setDialogAction(null)}>
                Keep chatting
              </Button>
              <Button
                variant={dialogAction === 'report' ? 'primary' : 'destructive'}
                onClick={() =>
                  void performAction().catch((error: unknown) =>
                    setNotice(
                      error instanceof Error
                        ? error.message
                        : 'That action could not be completed.',
                    ),
                  )
                }
              >
                {dialogAction === 'report'
                  ? 'Send report'
                  : dialogAction === 'block'
                    ? 'Block person'
                    : 'Unmatch'}
              </Button>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}
