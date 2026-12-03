'use client'

import Image from 'next/image'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { z } from 'zod'
import { Button, Toast } from '../client/design/primitives'
import EmailVerifiedBadge from './email-verified-badge'
import LoadingIndicator from './loading-indicator'
import { createSupabaseBrowserClient } from '../server/supabase/browser'
import { chatMessageSchema, type ChatMessage } from '../shared/chat'
import { reportReasonSchema, type ReportReason } from '../shared/enums'

interface MatchHeader {
  id: string
  displayName: string
  emailVerified: boolean
  photoUrl: string | null
}

interface MessagePage {
  messages: ChatMessage[]
  nextCursor: string | null
}

interface PendingMessage {
  clientId: string
  body: string
  createdAt: number
}

type DialogAction = 'unmatch' | 'block' | 'report' | null

const reportReasons: ReadonlyArray<readonly [ReportReason, string]> = [
  ['scam', 'Scam'],
  ['harassment', 'Harassment'],
  ['fake_profile', 'Fake profile'],
  ['explicit_content', 'Explicit content'],
  ['underage', 'Underage'],
  ['other', 'Something else'],
]

const realtimeMessageSchema = z.object({
  id: z.string().uuid(),
  client_id: z.string().uuid().nullable(),
  match_id: z.string().uuid(),
  sender_id: z.string().uuid(),
  body: z.string(),
  created_at: z.string(),
  delivered_at: z.string().nullable(),
  read_at: z.string().nullable(),
})

function pendingStorageKey(matchId: string) {
  return `cherryy-chat-pending:${matchId}`
}

function readPending(matchId: string): PendingMessage[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(pendingStorageKey(matchId)) ?? '[]')
    if (!Array.isArray(value)) return []
    return value.filter(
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

function normalizeRealtimeMessage(value: unknown): ChatMessage | null {
  const parsed = realtimeMessageSchema.safeParse(value)
  if (!parsed.success) return null
  const createdAt = Date.parse(parsed.data.created_at)
  const deliveredAt = parsed.data.delivered_at ? Date.parse(parsed.data.delivered_at) : null
  const readAt = parsed.data.read_at ? Date.parse(parsed.data.read_at) : null
  if (
    !Number.isFinite(createdAt) ||
    (deliveredAt !== null && !Number.isFinite(deliveredAt)) ||
    (readAt !== null && !Number.isFinite(readAt))
  ) {
    return null
  }
  return chatMessageSchema.parse({
    id: parsed.data.id,
    clientId: parsed.data.client_id,
    matchId: parsed.data.match_id,
    senderId: parsed.data.sender_id,
    body: parsed.data.body,
    createdAt: Math.floor(createdAt / 1000),
    deliveredAt: deliveredAt === null ? null : Math.floor(deliveredAt / 1000),
    readAt: readAt === null ? null : Math.floor(readAt / 1000),
    status: readAt ? 'read' : deliveredAt ? 'delivered' : 'sent',
  })
}

function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const incomingClientIds = new Set(
    incoming.map((message) => message.clientId).filter((value): value is string => Boolean(value)),
  )
  const byId = new Map(
    current
      .filter((message) => !message.clientId || !incomingClientIds.has(message.clientId))
      .map((message) => [message.id, message]),
  )
  for (const message of incoming) byId.set(message.id, message)
  return [...byId.values()].sort(
    (left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id),
  )
}

export default function ChatConversation({ matchId, userId }: { matchId: string; userId: string }) {
  const [supabase, setSupabase] = useState<ReturnType<typeof createSupabaseBrowserClient> | null>(
    null,
  )
  const [match, setMatch] = useState<MatchHeader | null>(null)
  const [matchLoading, setMatchLoading] = useState(true)
  const [matchError, setMatchError] = useState('')
  const [matchReloadKey, setMatchReloadKey] = useState(0)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [pending, setPending] = useState<PendingMessage[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [connection, setConnection] = useState('Connecting')
  const [draft, setDraft] = useState('')
  const [notice, setNotice] = useState('')
  const [typing, setTyping] = useState(false)
  const [closed, setClosed] = useState(false)
  const [dialogAction, setDialogAction] = useState<DialogAction>(null)
  const [reportReason, setReportReason] = useState<ReportReason>('scam')
  const [reportDetails, setReportDetails] = useState('')
  const [actionPending, setActionPending] = useState(false)
  const actionPendingRef = useRef(actionPending)
  actionPendingRef.current = actionPending
  const pendingRef = useRef(pending)
  const channelRef = useRef<RealtimeChannel | null>(null)
  const localTypingTimer = useRef<number | null>(null)
  const remoteTypingTimer = useRef<number | null>(null)
  const lastTypingSentAt = useRef(0)
  const threadRef = useRef<HTMLElement | null>(null)
  const wasNearBottom = useRef(true)
  const preservedScroll = useRef<{ height: number; top: number } | null>(null)
  const closedRef = useRef(false)
  const dialogRef = useRef<HTMLElement | null>(null)
  const refreshLatestRef = useRef<() => Promise<void>>(async () => {})
  const sendPendingRef = useRef<(item: PendingMessage) => Promise<void>>(async () => {})
  const markReadRef = useRef<(status?: 'delivered' | 'read', ids?: string[]) => Promise<void>>(
    async () => {},
  )

  useEffect(() => {
    setSupabase(createSupabaseBrowserClient())
  }, [])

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

  const markDelivery = useCallback(
    async (status: 'delivered' | 'read' = 'read', messageIds?: string[]) => {
      const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/read`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, messageIds }),
      })
      if (!response.ok)
        throw new Error(await responseError(response, 'Message status could not update.'))
    },
    [matchId],
  )
  markReadRef.current = markDelivery

  const refreshLatest = useCallback(async () => {
    const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/messages`, {
      cache: 'no-store',
    })
    if (!response.ok) throw new Error(await responseError(response, 'Messages could not load.'))
    const page = (await response.json()) as MessagePage
    setMessages((current) => mergeMessages(current, page.messages))
    setNextCursor(page.nextCursor)
    if (document.visibilityState === 'visible') await markDelivery('read')
  }, [markDelivery, matchId])
  refreshLatestRef.current = refreshLatest

  const sendPending = useCallback(
    async (item: PendingMessage) => {
      try {
        const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientId: item.clientId, body: item.body }),
        })
        if (!response.ok) {
          const errorMessage = await responseError(response, 'Your message could not be sent.')
          if (response.status === 404) {
            closedRef.current = true
            setClosed(true)
            setConnection('Unavailable')
            updatePending(() => [])
            if (channelRef.current) {
              void (supabase ?? createSupabaseBrowserClient()).removeChannel(channelRef.current)
              channelRef.current = null
            }
            return
          }
          setNotice(errorMessage)
          updatePending((current) => current.filter((entry) => entry.clientId !== item.clientId))
          return
        }
        const result = (await response.json()) as { message: ChatMessage }
        const parsed = chatMessageSchema.safeParse(result.message)
        if (!parsed.success) throw new Error('The saved message response was invalid.')
        setMessages((current) => mergeMessages(current, [parsed.data]))
        updatePending((current) => current.filter((entry) => entry.clientId !== item.clientId))
      } catch (error) {
        setConnection(navigator.onLine ? 'Reconnecting' : 'Offline')
        setNotice(
          error instanceof Error
            ? `${error.message} It will retry when the connection returns.`
            : 'Your message will retry when the connection returns.',
        )
      }
    },
    [matchId, supabase, updatePending],
  )
  sendPendingRef.current = sendPending

  useEffect(() => {
    closedRef.current = false
    setClosed(false)
    const restored = readPending(matchId)
    setPending(restored)
    pendingRef.current = restored
  }, [matchId])

  useEffect(() => {
    let active = true
    setMatch(null)
    setMatchLoading(true)
    setMatchError('')
    void fetch('/api/matches', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok)
          throw new Error(await responseError(response, 'Match details could not load.'))
        return (await response.json()) as { matches: MatchHeader[] }
      })
      .then((result) => {
        const current = result.matches.find((item) => item.id === matchId)
        if (!current) throw new Error('This conversation has ended or is no longer available.')
        if (active) setMatch(current)
      })
      .catch((error: unknown) => {
        if (active) {
          setMatchError(error instanceof Error ? error.message : 'Match details could not load.')
        }
      })
      .finally(() => {
        if (active) setMatchLoading(false)
      })
    return () => {
      active = false
    }
  }, [matchId, matchReloadKey])

  useEffect(() => {
    let active = true
    void refreshLatestRef
      .current()
      .catch((error: unknown) => {
        if (active) setNotice(error instanceof Error ? error.message : 'Messages could not load.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [matchId])

  useEffect(() => {
    if (!match) return
    let active = true
    let retryTimer: number | null = null
    let retryDelay = 500
    let channelGeneration = 0
    let channel: RealtimeChannel | null = null
    const realtime = supabase ?? createSupabaseBrowserClient()

    function scheduleReconnect() {
      if (!active || closedRef.current || retryTimer !== null) return
      setConnection(navigator.onLine ? 'Reconnecting' : 'Offline')
      const jitter = Math.floor(Math.random() * Math.min(retryDelay / 3, 1000))
      retryTimer = window.setTimeout(() => {
        retryTimer = null
        channelGeneration += 1
        const previousChannel = channel
        channel = null
        channelRef.current = null
        if (previousChannel) void realtime.removeChannel(previousChannel)
        connect()
      }, retryDelay + jitter)
      retryDelay = Math.min(retryDelay * 2, 30_000)
    }

    function connect() {
      if (!active || closedRef.current) return
      const currentGeneration = ++channelGeneration
      channel = realtime.channel(`match:${matchId}`, {
        config: { private: true, presence: { key: userId } },
      })
      channelRef.current = channel
      channel
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'messages',
            filter: `match_id=eq.${matchId}`,
          },
          (payload) => {
            const received = normalizeRealtimeMessage(payload.new)
            if (!received || received.matchId !== matchId) return
            setMessages((current) => mergeMessages(current, [received]))
            if (received.clientId) {
              updatePending((current) =>
                current.filter((item) => item.clientId !== received.clientId),
              )
            }
            if (received.senderId !== userId) {
              const status =
                document.visibilityState === 'visible' && document.hasFocus() ? 'read' : 'delivered'
              void markReadRef
                .current(status, [received.id])
                .catch((error: unknown) =>
                  setNotice(
                    error instanceof Error ? error.message : 'Message status could not update.',
                  ),
                )
            }
          },
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'messages',
            filter: `match_id=eq.${matchId}`,
          },
          (payload) => {
            const updated = normalizeRealtimeMessage(payload.new)
            if (!updated || updated.matchId !== matchId) return
            setMessages((current) => mergeMessages(current, [updated]))
          },
        )
        .on('broadcast', { event: 'typing' }, ({ payload }) => {
          if (payload?.userId === userId) return
          setTyping(Boolean(payload?.isTyping))
          if (remoteTypingTimer.current !== null) window.clearTimeout(remoteTypingTimer.current)
          if (payload?.isTyping) {
            remoteTypingTimer.current = window.setTimeout(() => setTyping(false), 2500)
          }
        })
        .on('broadcast', { event: 'conversation_closed' }, () => {
          closedRef.current = true
          setClosed(true)
          setConnection('Unavailable')
          setTyping(false)
          updatePending(() => [])
          if (localTypingTimer.current !== null) window.clearTimeout(localTypingTimer.current)
          if (channel) void realtime.removeChannel(channel)
          channelRef.current = null
        })
        .subscribe((status) => {
          if (currentGeneration !== channelGeneration) return
          if (status === 'SUBSCRIBED') {
            retryDelay = 500
            setConnection('Connected')
            void channel?.track({ userId }).then((result) => {
              if (result === 'error') setNotice('Chat presence could not be updated.')
            })
            void refreshLatestRef
              .current()
              .catch((error: unknown) =>
                setNotice(error instanceof Error ? error.message : 'Messages could not load.'),
              )
            for (const item of pendingRef.current) {
              void sendPendingRef.current(item)
            }
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            scheduleReconnect()
          } else if (status === 'CLOSED' && active) {
            scheduleReconnect()
          }
        })
    }

    connect()
    const onOnline = () => {
      if (closedRef.current) return
      setConnection('Reconnecting')
      void refreshLatestRef
        .current()
        .catch((error: unknown) =>
          setNotice(error instanceof Error ? error.message : 'Messages could not load.'),
        )
      if (channel?.state === 'closed') scheduleReconnect()
      for (const item of pendingRef.current) void sendPendingRef.current(item)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void markReadRef
          .current()
          .catch((error: unknown) =>
            setNotice(error instanceof Error ? error.message : 'Message status could not update.'),
          )
      }
    }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      active = false
      channelGeneration += 1
      if (retryTimer !== null) window.clearTimeout(retryTimer)
      if (localTypingTimer.current !== null) window.clearTimeout(localTypingTimer.current)
      if (remoteTypingTimer.current !== null) window.clearTimeout(remoteTypingTimer.current)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      if (channel) void realtime.removeChannel(channel)
      channelRef.current = null
    }
  }, [match, matchId, supabase, updatePending, userId])

  useLayoutEffect(() => {
    const thread = threadRef.current
    if (!thread) return
    if (preservedScroll.current) {
      const { height, top } = preservedScroll.current
      thread.scrollTop = top + thread.scrollHeight - height
      preservedScroll.current = null
      return
    }
    if (wasNearBottom.current) thread.scrollTop = thread.scrollHeight
  }, [messages.length, pending.length, typing])

  useEffect(() => {
    if (!dialogAction) return
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const dialog = dialogRef.current
    const getFocusable = () =>
      dialog?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), select:not([disabled]), textarea:not([disabled]), input:not([disabled])',
      ) ?? []
    getFocusable()[0]?.focus()

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        if (!actionPendingRef.current) setDialogAction(null)
        return
      }
      if (event.key !== 'Tab' || !dialog) return
      const focusable = getFocusable()
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!first || !last) {
        event.preventDefault()
        dialog.focus()
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previousFocus?.focus()
    }
  }, [dialogAction])

  function sendTyping(isTyping: boolean) {
    const channel = channelRef.current
    if (!channel || connection !== 'Connected') return
    const now = Date.now()
    if (isTyping && now - lastTypingSentAt.current < 1000) return
    lastTypingSentAt.current = isTyping ? now : 0
    void channel.send({
      type: 'broadcast',
      event: 'typing',
      payload: { userId, isTyping },
    })
  }

  function submitMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = draft.trim()
    if (!body || body.length > 2000 || closed) return
    const item = { clientId: crypto.randomUUID(), body, createdAt: Math.floor(Date.now() / 1000) }
    updatePending((current) => [...current, item])
    setDraft('')
    if (localTypingTimer.current !== null) window.clearTimeout(localTypingTimer.current)
    sendTyping(false)
    void sendPendingRef.current(item)
  }

  async function loadOlder() {
    if (!nextCursor || loadingOlder) return
    setLoadingOlder(true)
    try {
      const response = await fetch(
        `/api/matches/${encodeURIComponent(matchId)}/messages?before=${encodeURIComponent(nextCursor)}`,
        { cache: 'no-store' },
      )
      if (!response.ok)
        throw new Error(await responseError(response, 'Earlier messages could not load.'))
      const page = (await response.json()) as MessagePage
      wasNearBottom.current = false
      if (threadRef.current) {
        preservedScroll.current = {
          height: threadRef.current.scrollHeight,
          top: threadRef.current.scrollTop,
        }
      }
      setMessages((current) => mergeMessages(page.messages, current))
      setNextCursor(page.nextCursor)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Earlier messages could not load.')
    } finally {
      setLoadingOlder(false)
    }
  }

  async function performAction() {
    if (!dialogAction || actionPending) return
    setActionPending(true)
    const path =
      dialogAction === 'report'
        ? `/api/matches/${encodeURIComponent(matchId)}/report`
        : `/api/matches/${encodeURIComponent(matchId)}/${dialogAction}`
    try {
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
        closedRef.current = true
        setClosed(true)
        updatePending(() => [])
        if (channelRef.current) {
          await supabase?.removeChannel(channelRef.current)
          channelRef.current = null
        }
        window.location.assign('/matches')
        return
      }
      setDialogAction(null)
      setReportDetails('')
      setNotice('Your report was sent to our safety team.')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'That action could not be completed.')
    } finally {
      setActionPending(false)
    }
  }

  if (loading || matchLoading) {
    return (
      <main className="chat-page">
        <LoadingIndicator label="Opening your conversation…" variant="conversation" />
      </main>
    )
  }

  if (!match) {
    return (
      <main className="chat-page">
        <section className="chat-unavailable" role="alert">
          <h1>This conversation is unavailable</h1>
          <p>{matchError || 'The match could not be loaded.'}</p>
          <Button onClick={() => setMatchReloadKey((current) => current + 1)}>Try again</Button>
          <a href="/matches">Back to matches</a>
        </section>
      </main>
    )
  }

  return (
    <main className="chat-page">
      <header className="chat-header">
        <a className="chat-back" href="/matches" aria-label="Back to matches">
          Back
        </a>
        <div className="chat-person">
          {match.photoUrl ? (
            <Image src={match.photoUrl} alt="" width={320} height={320} unoptimized />
          ) : (
            <span aria-hidden="true" />
          )}
          <div>
            <h1>
              {match.displayName}
              {match.emailVerified && <EmailVerifiedBadge />}
            </h1>
            <p>{closed ? 'Conversation ended' : connection}</p>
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
        onScroll={(event) => {
          const element = event.currentTarget
          wasNearBottom.current =
            element.scrollHeight - element.scrollTop - element.clientHeight < 120
        }}
      >
        {nextCursor && (
          <Button
            aria-busy={loadingOlder}
            variant="quiet"
            disabled={loadingOlder}
            onClick={() => void loadOlder()}
          >
            {loadingOlder && (
              <LoadingIndicator label="Loading earlier messages…" variant="inline" />
            )}
            {loadingOlder ? 'Loading earlier messages…' : 'Load earlier messages'}
          </Button>
        )}
        {messages.length === 0 && pending.length === 0 && (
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
          {messages.map((message) => {
            const own = message.senderId === userId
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
                  {connection === 'Connected' ? (
                    <>
                      <LoadingIndicator label="Sending message…" variant="inline" />
                      <span>Sending</span>
                    </>
                  ) : (
                    <span>Waiting to send</span>
                  )}
                </div>
              </article>
            </li>
          ))}
          {typing && (
            <li className="chat-typing" role="status">
              {match.displayName} is typing
            </li>
          )}
          {closed && (
            <li className="chat-typing" role="status">
              This conversation has ended.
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
        Links and phone numbers are blocked in your first three messages in this chat.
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
          disabled={closed}
          placeholder="Say what you’re up for…"
          onChange={(event) => {
            setDraft(event.target.value)
            sendTyping(Boolean(event.target.value))
            if (localTypingTimer.current !== null) window.clearTimeout(localTypingTimer.current)
            if (event.target.value) {
              localTypingTimer.current = window.setTimeout(() => sendTyping(false), 1400)
            }
          }}
          onBlur={() => sendTyping(false)}
        />
        <span className="chat-character-count">{draft.length}/2000</span>
        <Button type="submit" disabled={!draft.trim() || draft.length > 2000 || closed}>
          Send
        </Button>
      </form>

      {dialogAction && (
        <div className="chat-dialog-backdrop" role="presentation">
          <section
            ref={dialogRef}
            className="chat-action-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-action-heading"
            tabIndex={-1}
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
              <Button
                variant="quiet"
                disabled={actionPending}
                onClick={() => setDialogAction(null)}
              >
                Keep chatting
              </Button>
              <Button
                aria-busy={actionPending}
                variant={dialogAction === 'report' ? 'primary' : 'destructive'}
                disabled={actionPending}
                onClick={() => void performAction()}
              >
                {actionPending && (
                  <LoadingIndicator label="Sending your request…" variant="inline" />
                )}
                {actionPending
                  ? 'Sending…'
                  : dialogAction === 'report'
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
