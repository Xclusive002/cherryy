'use client'

import Image from 'next/image'
import Link from 'next/link'
import type { RealtimeChannel } from '@supabase/supabase-js'
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { z } from 'zod'
import { Button, Toast } from '../client/design/primitives'
import EmailVerifiedBadge from './email-verified-badge'
import LoadingIndicator from './loading-indicator'
import { createSupabaseBrowserClient } from '../server/supabase/browser'
import { chatMessageSchema, type ChatMessage } from '../shared/chat'
import {
  markPendingMessageFailed,
  preparePendingMessageRetry,
  queuePendingMessage,
  removePendingMessage,
  type PendingChatMessage,
} from '../shared/chat-ui'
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

interface MediaMessagePreview {
  id: string
  kind: 'image' | 'video'
  label: string
  revealed: boolean
  viewOnce: boolean
}

type PendingMessage = PendingChatMessage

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

function messageDayLabel(timestamp: number): string {
  const date = new Date(timestamp * 1000)
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return 'Today'
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return date.toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' })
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
        typeof item.createdAt === 'number' &&
        (!('failed' in item) || typeof item.failed === 'boolean'),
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

function CameraIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="M4 8.5h3l1.5-2h7l1.5 2h3v10H4z" />
      <circle cx="12" cy="13.5" r="3.5" />
    </svg>
  )
}

function CallIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="M7 3.5 4.5 5c-.8.5-.8 2.2.2 4.4 2.2 4.7 5.2 7.7 9.9 9.9 2.2 1 3.9 1 4.4.2l1.5-2.5-4-2.2-2 2c-2.8-1.1-4.3-2.6-5.4-5.4l2-2L9 3.5Z" />
    </svg>
  )
}

function MicrophoneIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <rect x="9" y="3" width="6" height="12" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21m-3 0h6" />
    </svg>
  )
}

function GalleryIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="8" cy="9" r="1.5" />
      <path d="m4 18 5-5 3 3 3-4 5 6" />
    </svg>
  )
}

function SmileIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="9" />
      <path d="M8 14.5c1 1.4 2.3 2 4 2s3-.6 4-2M9 9.5h.01M15 9.5h.01" />
    </svg>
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
  const [partnerOnline, setPartnerOnline] = useState(false)
  const [draft, setDraft] = useState('')
  const [notice, setNotice] = useState('')
  const [typing, setTyping] = useState(false)
  const [closed, setClosed] = useState(false)
  const [dialogAction, setDialogAction] = useState<DialogAction>(null)
  const [reportReason, setReportReason] = useState<ReportReason>('scam')
  const [reportDetails, setReportDetails] = useState('')
  const [actionPending, setActionPending] = useState(false)
  const [reactions, setReactions] = useState<Record<string, string>>({})
  const [hiddenMessageIds, setHiddenMessageIds] = useState<Set<string>>(new Set())
  const [replyingTo, setReplyingTo] = useState<string | null>(null)
  const [messageMenuId, setMessageMenuId] = useState<string | null>(null)
  const [muted, setMuted] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false)
  const [mediaPreview, setMediaPreview] = useState<MediaMessagePreview | null>(null)
  const actionPendingRef = useRef(actionPending)
  actionPendingRef.current = actionPending
  const pendingRef = useRef(pending)
  const channelRef = useRef<RealtimeChannel | null>(null)
  const localTypingTimer = useRef<number | null>(null)
  const remoteTypingTimer = useRef<number | null>(null)
  const messageLongPressTimer = useRef<number | null>(null)
  const lastTypingSentAt = useRef(0)
  const threadRef = useRef<HTMLElement | null>(null)
  const wasNearBottom = useRef(true)
  const preservedScroll = useRef<{ height: number; top: number } | null>(null)
  const closedRef = useRef(false)
  const dialogRef = useRef<HTMLElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const messageTouchStart = useRef<{ id: string; x: number; y: number } | null>(null)
  const refreshLatestRef = useRef<() => Promise<void>>(async () => {})
  const sendPendingRef = useRef<(item: PendingMessage) => Promise<void>>(async () => {})
  const markReadRef = useRef<(status?: 'delivered' | 'read', ids?: string[]) => Promise<void>>(
    async () => {},
  )

  useEffect(() => {
    setSupabase(createSupabaseBrowserClient())
    const readIds = (key: string) => {
      try {
        const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
        return new Set(
          Array.isArray(value)
            ? value.filter((item): item is string => typeof item === 'string')
            : [],
        )
      } catch {
        return new Set<string>()
      }
    }
    setMuted(readIds('cherryy-chat-muted').has(matchId))
    setPinned(readIds('cherryy-chat-pinned').has(matchId))
    setHiddenMessageIds(readIds(`cherryy-chat-hidden-messages:${matchId}`))
  }, [matchId])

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
          updatePending((current) => markPendingMessageFailed(current, item.clientId))
          return
        }
        const result = (await response.json()) as { message: ChatMessage }
        const parsed = chatMessageSchema.safeParse(result.message)
        if (!parsed.success) throw new Error('The saved message response was invalid.')
        setMessages((current) => mergeMessages(current, [parsed.data]))
        updatePending((current) => removePendingMessage(current, item.clientId))
      } catch (error) {
        setConnection(navigator.onLine ? 'Reconnecting' : 'Offline')
        updatePending((current) => markPendingMessageFailed(current, item.clientId))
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
    const viewport = window.visualViewport
    if (!viewport) return
    const updateViewportHeight = () => {
      document.documentElement.style.setProperty('--chat-visual-height', `${viewport.height}px`)
    }
    updateViewportHeight()
    viewport.addEventListener('resize', updateViewportHeight)
    viewport.addEventListener('scroll', updateViewportHeight)
    return () => {
      viewport.removeEventListener('resize', updateViewportHeight)
      viewport.removeEventListener('scroll', updateViewportHeight)
      document.documentElement.style.removeProperty('--chat-visual-height')
    }
  }, [])

  useEffect(() => {
    function closePanels(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      setMessageMenuId(null)
      document.querySelectorAll('.app-shell details[open]').forEach((details) => {
        details.removeAttribute('open')
      })
    }
    document.addEventListener('keydown', closePanels)
    return () => document.removeEventListener('keydown', closePanels)
  }, [])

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
      channel.on('presence', { event: 'sync' }, () => {
        setPartnerOnline(Object.keys(channel?.presenceState() ?? {}).some((key) => key !== userId))
      })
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
          const isTyping = Boolean(payload?.isTyping)
          setTyping(isTyping)
          window.dispatchEvent(
            new CustomEvent('cherryy:chat-typing', {
              detail: { matchId, isTyping },
            }),
          )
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
      window.dispatchEvent(
        new CustomEvent('cherryy:chat-typing', { detail: { matchId, isTyping: false } }),
      )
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
    updatePending((current) => queuePendingMessage(current, item))
    setDraft('')
    setReplyingTo(null)
    if (localTypingTimer.current !== null) window.clearTimeout(localTypingTimer.current)
    sendTyping(false)
    void sendPendingRef.current(item)
  }

  function toggleConversationPreference(key: 'cherryy-chat-muted' | 'cherryy-chat-pinned') {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
      const ids = new Set(
        Array.isArray(saved)
          ? saved.filter((value): value is string => typeof value === 'string')
          : [],
      )
      if (ids.has(matchId)) ids.delete(matchId)
      else ids.add(matchId)
      localStorage.setItem(key, JSON.stringify([...ids]))
      if (key === 'cherryy-chat-muted') setMuted(ids.has(matchId))
      else setPinned(ids.has(matchId))
      setNotice(
        key === 'cherryy-chat-muted'
          ? ids.has(matchId)
            ? 'Chat muted on this device.'
            : 'Chat unmuted.'
          : ids.has(matchId)
            ? 'Chat pinned.'
            : 'Chat unpinned.',
      )
    } catch {
      setNotice('This preference could not be saved on this device.')
    }
  }

  function retryMessage(item: PendingMessage) {
    updatePending((current) => preparePendingMessageRetry(current, item.clientId))
    void sendPendingRef.current(item)
  }

  function hideOwnMessage(message: ChatMessage) {
    if (message.senderId !== userId) return
    const next = new Set(hiddenMessageIds).add(message.id)
    setHiddenMessageIds(next)
    try {
      localStorage.setItem(`cherryy-chat-hidden-messages:${matchId}`, JSON.stringify([...next]))
      setNotice('Message hidden on this device. It was not deleted for other people.')
    } catch {
      setNotice('This message could not be hidden on this device.')
    }
  }

  function reportMessage(message: ChatMessage) {
    setReportDetails(`Message: “${message.body.slice(0, 1000)}”`)
    setDialogAction('report')
  }

  function saveMessage(message: ChatMessage) {
    try {
      const key = 'cherryy-saved-chat-messages'
      const current: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
      const saved = Array.isArray(current) ? current : []
      localStorage.setItem(key, JSON.stringify([...saved, { matchId, messageId: message.id }]))
      setNotice('Message saved on this device.')
    } catch {
      setNotice('This message could not be saved on this device.')
    }
  }

  async function copyMessage(message: ChatMessage) {
    try {
      await navigator.clipboard.writeText(message.body)
      setNotice('Message copied.')
    } catch {
      setNotice('Clipboard access is unavailable in this browser.')
    }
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
        <Link className="chat-back" href="/matches" aria-label="Back to chats">
          Back
        </Link>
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
            <p>
              <span
                className={partnerOnline ? 'chat-presence-dot is-online' : 'chat-presence-dot'}
              />
              {closed
                ? 'Conversation ended'
                : `${partnerOnline ? 'Online' : connection}${muted ? ' · Muted' : ''}`}
            </p>
          </div>
        </div>
        <div className="chat-call-actions">
          <Link
            aria-label="Start voice call"
            className="chat-header-icon"
            href={`/call/voice?match=${encodeURIComponent(matchId)}`}
          >
            <CallIcon />
          </Link>
          <Link
            aria-label="Start video call"
            className="chat-header-icon"
            href={`/call/video?match=${encodeURIComponent(matchId)}`}
          >
            <CameraIcon />
          </Link>
        </div>
        <details className="chat-menu">
          <summary aria-label="Conversation safety actions">More</summary>
          <div className="chat-menu-items">
            <button
              type="button"
              onClick={() => toggleConversationPreference('cherryy-chat-pinned')}
            >
              {pinned ? 'Unpin chat' : 'Pin chat'}
            </button>
            <button
              type="button"
              onClick={() => toggleConversationPreference('cherryy-chat-muted')}
            >
              {muted ? 'Unmute chat' : 'Mute chat'}
            </button>
            <button
              type="button"
              onClick={() =>
                setNotice('Clear history is not available yet. Messages remain on the server.')
              }
            >
              Clear chat
            </button>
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
          {messages
            .filter((message) => !hiddenMessageIds.has(message.id))
            .map((message, index, visibleMessages) => {
              const own = message.senderId === userId
              const label = messageDayLabel(message.createdAt)
              const previousLabel =
                index > 0 ? messageDayLabel(visibleMessages[index - 1].createdAt) : null
              return (
                <Fragment key={message.id}>
                  {label !== previousLabel && (
                    <li className="chat-day-divider">
                      <time dateTime={new Date(message.createdAt * 1000).toISOString()}>
                        {label}
                      </time>
                    </li>
                  )}
                  <li
                    className={own ? 'is-own' : 'is-received'}
                    onTouchStart={(event) => {
                      event.stopPropagation()
                      const touch = event.touches[0]
                      messageTouchStart.current = {
                        id: message.id,
                        x: touch.clientX,
                        y: touch.clientY,
                      }
                      messageLongPressTimer.current = window.setTimeout(
                        () => setMessageMenuId(message.id),
                        500,
                      )
                    }}
                    onTouchEnd={(event) => {
                      event.stopPropagation()
                      if (messageLongPressTimer.current !== null) {
                        window.clearTimeout(messageLongPressTimer.current)
                        messageLongPressTimer.current = null
                      }
                      const start = messageTouchStart.current
                      messageTouchStart.current = null
                      if (!start || start.id !== message.id) return
                      const touch = event.changedTouches[0]
                      const deltaX = touch.clientX - start.x
                      const deltaY = touch.clientY - start.y
                      if (Math.abs(deltaX) > 72 && Math.abs(deltaX) > Math.abs(deltaY) * 1.3) {
                        setReplyingTo(message.body)
                        setDraft(`> ${message.body}\n`)
                        window.setTimeout(() => textareaRef.current?.focus(), 0)
                      }
                    }}
                    onTouchMove={() => {
                      if (messageLongPressTimer.current !== null) {
                        window.clearTimeout(messageLongPressTimer.current)
                        messageLongPressTimer.current = null
                      }
                    }}
                    onTouchCancel={() => {
                      if (messageLongPressTimer.current !== null) {
                        window.clearTimeout(messageLongPressTimer.current)
                        messageLongPressTimer.current = null
                      }
                    }}
                    onContextMenu={(event) => {
                      event.preventDefault()
                      setMessageMenuId(message.id)
                    }}
                  >
                    <article
                      className="chat-bubble"
                      onDoubleClick={() =>
                        setReactions((current) => ({
                          ...current,
                          [message.id]: current[message.id] ? '' : '♥',
                        }))
                      }
                    >
                      <span className="chat-sender-accent">{own ? 'You' : match.displayName}</span>
                      <p>{message.body}</p>
                      <div className="chat-message-meta">
                        <time dateTime={new Date(message.createdAt * 1000).toISOString()}>
                          {new Date(message.createdAt * 1000).toLocaleTimeString([], {
                            hour: 'numeric',
                            minute: '2-digit',
                          })}
                        </time>
                        {own && (
                          <span>{message.status === 'read' ? 'Opened' : message.status}</span>
                        )}
                      </div>
                      {reactions[message.id] && (
                        <span
                          aria-label={`Reaction ${reactions[message.id]}`}
                          className="chat-message-reaction"
                        >
                          {reactions[message.id]}
                        </span>
                      )}
                      {messageMenuId === message.id && (
                        <div
                          aria-label="Message actions"
                          className="chat-message-quick-actions"
                          role="group"
                        >
                          <button
                            onClick={() =>
                              setReactions((current) => ({ ...current, [message.id]: '♥' }))
                            }
                            type="button"
                          >
                            React
                          </button>
                          <button onClick={() => void copyMessage(message)} type="button">
                            Copy
                          </button>
                          <button onClick={() => saveMessage(message)} type="button">
                            Save
                          </button>
                          <button onClick={() => reportMessage(message)} type="button">
                            Report
                          </button>
                          <button onClick={() => setDialogAction('block')} type="button">
                            Block
                          </button>
                          {own && (
                            <button onClick={() => hideOwnMessage(message)} type="button">
                              Hide
                            </button>
                          )}
                          <button onClick={() => setMessageMenuId(null)} type="button">
                            Close
                          </button>
                        </div>
                      )}
                      <details className="chat-message-menu">
                        <summary aria-label="Message actions">•••</summary>
                        <div>
                          <button
                            onClick={() =>
                              setReactions((current) => ({
                                ...current,
                                [message.id]: current[message.id] ? '' : '♥',
                              }))
                            }
                            type="button"
                          >
                            React
                          </button>
                          <button onClick={() => void copyMessage(message)} type="button">
                            Copy
                          </button>
                          <button onClick={() => saveMessage(message)} type="button">
                            Save on this device
                          </button>
                          <button onClick={() => reportMessage(message)} type="button">
                            Report message
                          </button>
                          <button onClick={() => setDialogAction('block')} type="button">
                            Block person
                          </button>
                          {own && (
                            <button onClick={() => hideOwnMessage(message)} type="button">
                              Hide on this device
                            </button>
                          )}
                        </div>
                      </details>
                    </article>
                  </li>
                </Fragment>
              )
            })}
          {pending.map((message) => (
            <li key={message.clientId} className="is-own is-pending">
              <article className="chat-bubble">
                <span className="chat-sender-accent">You</span>
                <p>{message.body}</p>
                <div className="chat-message-meta">
                  {message.failed ? (
                    <>
                      <span>Not sent</span>
                      <button
                        aria-label="Retry sending message"
                        className="chat-retry-button"
                        onClick={() => retryMessage(message)}
                        type="button"
                      >
                        Retry
                      </button>
                    </>
                  ) : connection === 'Connected' ? (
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
          {mediaPreview && (
            <li className="is-own chat-media-preview-row" key={mediaPreview.id}>
              <article className="chat-media-message">
                <span className="chat-sender-accent">You · preview</span>
                <button
                  aria-label={
                    mediaPreview.revealed
                      ? 'Hide sensitive media preview'
                      : 'Tap to view sensitive media preview'
                  }
                  aria-pressed={mediaPreview.revealed}
                  className={
                    mediaPreview.revealed
                      ? 'chat-media-frame is-revealed'
                      : 'chat-media-frame is-blurred'
                  }
                  onClick={() =>
                    setMediaPreview((current) =>
                      current
                        ? current.viewOnce && current.revealed
                          ? { ...current, revealed: false }
                          : { ...current, revealed: true }
                        : null,
                    )
                  }
                  type="button"
                >
                  <span className="chat-media-art" aria-hidden="true">
                    {mediaPreview.kind === 'video' ? 'Video preview' : 'Photo preview'}
                  </span>
                  <span className="chat-media-reveal-label">
                    {mediaPreview.revealed ? 'Preview opened' : `Tap to view ${mediaPreview.label}`}
                  </span>
                </button>
                <label className="chat-view-once">
                  <input
                    checked={mediaPreview.viewOnce}
                    onChange={(event) =>
                      setMediaPreview((current) =>
                        current ? { ...current, viewOnce: event.target.checked } : null,
                      )
                    }
                    type="checkbox"
                  />
                  View once
                </label>
                <button
                  className="chat-media-remove"
                  onClick={() => setMediaPreview(null)}
                  type="button"
                >
                  Remove preview
                </button>
              </article>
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
      {replyingTo && (
        <div className="chat-replying">
          <span>Replying to: {replyingTo}</span>
          <button onClick={() => setReplyingTo(null)} type="button">
            Cancel reply
          </button>
        </div>
      )}
      <form className="chat-compose" onSubmit={submitMessage}>
        <button
          aria-label="Attach a photo or video"
          className="chat-compose-icon"
          onClick={() => {
            // TODO: Replace the sample attachment with the private, moderated media upload flow.
            setMediaPreview({
              id: crypto.randomUUID(),
              kind: 'video',
              label: 'sample video',
              revealed: false,
              viewOnce: false,
            })
          }}
          type="button"
        >
          <CameraIcon />
        </button>
        <label className="visually-hidden" htmlFor="chat-message">
          Message {match.displayName}
        </label>
        <textarea
          id="chat-message"
          ref={textareaRef}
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
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }
          }}
        />
        <span className="chat-character-count">{draft.length}/2000</span>
        <button
          aria-label="Open emoji and sticker picker"
          className="chat-compose-icon chat-emoji-button"
          onClick={() => setEmojiPickerOpen((current) => !current)}
          type="button"
        >
          <SmileIcon />
        </button>
        <button
          aria-label="Record a voice note"
          className="chat-compose-icon"
          onClick={() => setNotice('Voice note controls are a preview; no audio was recorded.')}
          onPointerDown={() => setNotice('Hold preview active. No audio is being recorded.')}
          onPointerUp={() => setNotice('Voice note controls are a preview; no audio was recorded.')}
          type="button"
        >
          <MicrophoneIcon />
        </button>
        <button
          aria-label="Choose from gallery"
          className="chat-compose-icon"
          onClick={() => {
            // TODO: Replace the sample attachment with the private, moderated media upload flow.
            setMediaPreview({
              id: crypto.randomUUID(),
              kind: 'image',
              label: 'sample photo',
              revealed: false,
              viewOnce: false,
            })
          }}
          type="button"
        >
          <GalleryIcon />
        </button>
        <Button type="submit" disabled={!draft.trim() || draft.length > 2000 || closed}>
          Send
        </Button>
      </form>
      {emojiPickerOpen && (
        <div aria-label="Emoji and stickers" className="chat-emoji-picker" role="dialog">
          {['😊', '✨', '🌙', '💜'].map((emoji) => (
            <button
              aria-label={`Insert ${emoji}`}
              key={emoji}
              onClick={() => {
                setDraft((current) => `${current}${current ? ' ' : ''}${emoji}`)
                setEmojiPickerOpen(false)
                textareaRef.current?.focus()
              }}
              type="button"
            >
              {emoji}
            </button>
          ))}
          <button onClick={() => setEmojiPickerOpen(false)} type="button">
            Close
          </button>
        </div>
      )}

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
