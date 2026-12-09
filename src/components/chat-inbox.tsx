'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, MouseEvent, TouchEvent } from 'react'
import EmailVerifiedBadge from './email-verified-badge'
import LoadingIndicator from './loading-indicator'
import {
  chatLayoutForWidth,
  handleDemoRequestAction,
  orderConversations,
  type ChatResponsiveLayout,
  type ConversationStatus,
  type DemoRequestAction,
} from '../shared/chat-ui'

interface MatchItem {
  id: string
  displayName: string
  emailVerified: boolean
  photoUrl: string | null
  lastMessage: string | null
  lastMessageAt: number
  lastMessageStatus: ConversationStatus
  unread: boolean
}

function FriendsIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <circle cx="9" cy="8" r="3" />
      <path d="M3 19a6 6 0 0 1 12 0m3-13v6m-3-3h6" />
    </svg>
  )
}

interface StoryPreview {
  id: string
  label: string
  viewed: boolean
}

interface DemoGroup {
  id: string
  name: string
  participantNames: string[]
}

interface DemoMessageRequest {
  id: string
  name: string
  note: string
}

// TODO: Replace story previews with story rows returned by the viewer-aware Stories API.
const demoStories: StoryPreview[] = [
  { id: 'preview-1', label: 'Story preview', viewed: false },
  { id: 'preview-2', label: 'Another preview', viewed: false },
  { id: 'preview-3', label: 'Seen preview', viewed: true },
]

// TODO: Replace this sample request with rate-limited message-request API data and actions.
const emptyRequest: DemoMessageRequest = {
  id: 'demo-request',
  name: 'Avery',
  note: 'A sample message request',
}

function readStoredIds(key: string): Set<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return new Set(
      Array.isArray(stored)
        ? stored.filter((item): item is string => typeof item === 'string')
        : [],
    )
  } catch {
    return new Set()
  }
}

function relativeTime(timestamp: number): string {
  const minutes = Math.max(0, Math.floor((Date.now() / 1000 - timestamp) / 60))
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  return days < 7
    ? `${days}d`
    : new Date(timestamp * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' })
}

function requestActionMessage(action: DemoRequestAction): string {
  return handleDemoRequestAction(action).message
}

export default function ChatInbox({ variant }: { variant: 'mobile' | 'sidebar' }) {
  const [matches, setMatches] = useState<MatchItem[]>([])
  const [pinnedIds, setPinnedIds] = useState<Set<string>>(new Set())
  const [mutedIds, setMutedIds] = useState<Set<string>>(new Set())
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set())
  const [typingIds, setTypingIds] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [responsiveLayout, setResponsiveLayout] = useState<ChatResponsiveLayout>('mobile')
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [requestVisible, setRequestVisible] = useState(true)
  const [notice, setNotice] = useState('')
  const [activeActions, setActiveActions] = useState<string | null>(null)
  const [groupDialogOpen, setGroupDialogOpen] = useState(false)
  const [groupName, setGroupName] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [demoGroups, setDemoGroups] = useState<DemoGroup[]>([])
  const groupTriggerRef = useRef<HTMLElement | null>(null)
  const touchStart = useRef<{ x: number; y: number; scrollTop: number } | null>(null)
  const longPressTimer = useRef<number | null>(null)
  const groupNameRef = useRef<HTMLInputElement | null>(null)

  const loadMatches = useCallback(async (refresh = false) => {
    if (refresh) setRefreshing(true)
    else setLoading(true)
    setError('')
    try {
      const response = await fetch('/api/matches', { cache: 'no-store' })
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error ?? 'Chats could not load.')
      }
      const result = (await response.json()) as { matches: MatchItem[] }
      setMatches(result.matches)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Chats could not load.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void loadMatches()
    setPinnedIds(readStoredIds('cherryy-chat-pinned'))
    setMutedIds(readStoredIds('cherryy-chat-muted'))
    setHiddenIds(readStoredIds('cherryy-chat-hidden'))
  }, [loadMatches])

  useEffect(() => {
    function receiveSearch(event: Event) {
      const customEvent = event as CustomEvent<string>
      setQuery(customEvent.detail)
    }
    function updateLayout() {
      setResponsiveLayout(chatLayoutForWidth(window.innerWidth))
    }
    function receiveTyping(event: Event) {
      const { matchId, isTyping } = (event as CustomEvent<{ matchId: string; isTyping: boolean }>)
        .detail
      setTypingIds((current) => {
        const next = new Set(current)
        if (isTyping) next.add(matchId)
        else next.delete(matchId)
        return next
      })
    }
    window.addEventListener('cherryy:chat-search', receiveSearch)
    window.addEventListener('cherryy:chat-typing', receiveTyping)
    updateLayout()
    window.addEventListener('resize', updateLayout)
    return () => {
      window.removeEventListener('cherryy:chat-search', receiveSearch)
      window.removeEventListener('cherryy:chat-typing', receiveTyping)
      window.removeEventListener('resize', updateLayout)
    }
  }, [])

  useEffect(() => {
    function closePanels(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      setActiveActions(null)
      setGroupDialogOpen(false)
      document.querySelectorAll('.app-shell details[open]').forEach((details) => {
        details.removeAttribute('open')
      })
    }
    document.addEventListener('keydown', closePanels)
    return () => document.removeEventListener('keydown', closePanels)
  }, [])

  useEffect(() => {
    if (!groupDialogOpen) return
    groupNameRef.current?.focus()
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setGroupDialogOpen(false)
        return
      }
      if (event.key !== 'Tab') return
      const dialog = document.querySelector<HTMLElement>('.chat-group-dialog')
      const focusable = dialog?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled])',
      )
      if (!focusable?.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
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
      groupTriggerRef.current?.focus()
    }
  }, [groupDialogOpen])

  const visibleMatches = useMemo(() => {
    const filtered = matches.filter(
      (match) =>
        !hiddenIds.has(match.id) && match.displayName.toLowerCase().includes(query.toLowerCase()),
    )
    return orderConversations(filtered, pinnedIds)
  }, [hiddenIds, matches, pinnedIds, query])

  function storeIds(key: string, ids: Set<string>) {
    try {
      localStorage.setItem(key, JSON.stringify([...ids]))
    } catch {
      setNotice('This preference could not be saved on this device.')
    }
  }

  function toggleId(
    key: string,
    ids: Set<string>,
    setIds: (value: Set<string>) => void,
    id: string,
  ) {
    const next = new Set(ids)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setIds(next)
    storeIds(key, next)
  }

  function hideConversation(id: string) {
    const next = new Set(hiddenIds).add(id)
    setHiddenIds(next)
    storeIds('cherryy-chat-hidden', next)
    setActiveActions(null)
    setNotice('Conversation hidden on this device. The other person was not notified.')
  }

  function touchStartHandler(event: TouchEvent<HTMLElement>) {
    event.stopPropagation()
    const touch = event.touches[0]
    touchStart.current = {
      x: touch.clientX,
      y: touch.clientY,
      scrollTop:
        variant === 'sidebar'
          ? event.currentTarget.scrollTop
          : (document.scrollingElement?.scrollTop ?? 0),
    }
    const row = (event.target as Element).closest<HTMLElement>('[data-conversation-id]')
    if (row) {
      const id = row.dataset.conversationId
      longPressTimer.current = window.setTimeout(() => {
        if (id) setActiveActions(id)
      }, 550)
    }
  }

  function touchEndHandler(event: TouchEvent<HTMLElement>) {
    event.stopPropagation()
    if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current)
    const start = touchStart.current
    touchStart.current = null
    if (!start) return
    const touch = event.changedTouches[0]
    const deltaX = touch.clientX - start.x
    const deltaY = touch.clientY - start.y
    if (start.scrollTop === 0 && deltaY > 72 && Math.abs(deltaY) > Math.abs(deltaX) * 1.3) {
      void loadMatches(true)
      return
    }
    if (Math.abs(deltaX) < 70 || Math.abs(deltaX) < Math.abs(deltaY) * 1.3) return
    const row = (event.target as Element).closest<HTMLElement>('[data-conversation-id]')
    if (row?.dataset.conversationId) {
      setActiveActions(`${deltaX > 0 ? 'right' : 'left'}:${row.dataset.conversationId}`)
    }
  }

  function cancelLongPress() {
    if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current)
    longPressTimer.current = null
  }

  function handleRequest(action: DemoRequestAction) {
    const result = handleDemoRequestAction(action)
    if (result.dismissed) setRequestVisible(false)
    setNotice(requestActionMessage(action))
  }

  function createDemoGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!groupName.trim() || selectedIds.length < 2) return
    // TODO: Persist membership and route group messages through an authorized group API.
    setDemoGroups((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        name: groupName.trim(),
        participantNames: matches
          .filter((match) => selectedIds.includes(match.id))
          .map((match) => match.displayName),
      },
    ])
    setGroupDialogOpen(false)
    setNotice(`“${groupName.trim()}” is a group-chat preview. Group messages are not saved yet.`)
    setGroupName('')
    setSelectedIds([])
  }

  function openGroupDialog(event: MouseEvent<HTMLButtonElement>) {
    groupTriggerRef.current = event.currentTarget
    setGroupDialogOpen(true)
  }

  const isMobile = variant === 'mobile'

  return (
    <section
      aria-label={isMobile ? 'Chats and stories' : 'Conversation list'}
      className={`chat-inbox ${isMobile ? 'chat-inbox-mobile' : 'chat-inbox-sidebar'}`}
      data-responsive-layout={responsiveLayout}
      onTouchCancel={cancelLongPress}
      onTouchEnd={touchEndHandler}
      onTouchMove={cancelLongPress}
      onTouchStart={touchStartHandler}
    >
      <header className="chat-inbox-heading">
        <div>
          <p className="home-eyebrow">Your people</p>
          <h1>{isMobile ? 'Chat' : 'Conversations'}</h1>
        </div>
        <button
          aria-label="Create a group chat"
          className="chat-inbox-icon-button"
          onClick={openGroupDialog}
          type="button"
        >
          +
        </button>
      </header>

      <label className="chat-inbox-search">
        <span className="visually-hidden">Search conversations</span>
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <circle cx="10.8" cy="10.8" r="6.8" />
          <path d="m16 16 4.5 4.5" />
        </svg>
        <input
          id={isMobile ? 'chat-search' : undefined}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search chats"
          type="search"
          value={query}
        />
        <Link aria-label="Add friends" className="chat-inbox-icon-button" href="/app">
          <FriendsIcon />
        </Link>
      </label>

      <section aria-label="Stories" className="chat-stories">
        <div className="chat-section-heading">
          <h2>Stories</h2>
          <Link href="/stories/preview-1">View all</Link>
        </div>
        <div className="chat-stories-row">
          <Link className="chat-story chat-story-own" href="/stories/my-story">
            <span className="chat-story-ring">
              <span aria-hidden="true">+</span>
            </span>
            <span>My Story</span>
          </Link>
          {demoStories.map((story) => (
            <Link
              aria-label={`${story.label}, ${story.viewed ? 'viewed' : 'unviewed'} preview`}
              className={`chat-story ${story.viewed ? 'is-viewed' : 'is-unviewed'}`}
              href={`/stories/${story.id}`}
              key={story.id}
            >
              <span className="chat-story-ring">
                <span aria-hidden="true">C</span>
              </span>
              <span>{story.label}</span>
            </Link>
          ))}
        </div>
        <p className="chat-demo-note">Story previews only. Stories are not connected yet.</p>
      </section>

      {demoGroups.length > 0 && (
        <section aria-label="Group chat previews" className="chat-demo-groups">
          <div className="chat-section-heading">
            <h2>Groups</h2>
            <span>Preview</span>
          </div>
          {demoGroups.map((group) => (
            <div className="chat-demo-group-row" key={group.id}>
              <span aria-hidden="true" className="chat-demo-group-avatar">
                {group.name.slice(0, 1).toUpperCase()}
              </span>
              <span>
                <strong>{group.name}</strong>
                <small>{group.participantNames.join(', ')}</small>
              </span>
              <button
                onClick={() =>
                  setNotice(`“${group.name}” is a local preview; messages are not saved.`)
                }
                type="button"
              >
                Open
              </button>
            </div>
          ))}
        </section>
      )}

      <section aria-label="Quick Chat" className="chat-quick">
        <div className="chat-section-heading">
          <h2>Quick Chat</h2>
          <span>Recent matches</span>
        </div>
        {loading ? (
          <LoadingIndicator label="Loading quick chats…" variant="list" />
        ) : visibleMatches.length ? (
          <div className="chat-quick-row">
            {visibleMatches.slice(0, 6).map((match) => (
              <Link className="chat-quick-person" href={`/chat/${match.id}`} key={match.id}>
                <Avatar match={match} />
                <span>{match.displayName}</span>
              </Link>
            ))}
          </div>
        ) : (
          <p className="chat-inbox-muted">Your mutual matches will appear here.</p>
        )}
      </section>

      {requestVisible && (
        <section aria-label="Message requests" className="chat-request">
          <div>
            <p className="chat-request-label">Message request · preview</p>
            <strong>{emptyRequest.name}</strong>
            <span>{emptyRequest.note}</span>
          </div>
          <div className="chat-request-actions">
            <button onClick={() => handleRequest('accept')} type="button">
              Accept
            </button>
            <button onClick={() => handleRequest('decline')} type="button">
              Decline
            </button>
            <details>
              <summary aria-label="More request actions">More</summary>
              <div>
                <button onClick={() => handleRequest('block')} type="button">
                  Block
                </button>
                <button onClick={() => handleRequest('report')} type="button">
                  Report
                </button>
              </div>
            </details>
          </div>
        </section>
      )}

      <div className="chat-conversation-heading">
        <div className="chat-section-heading">
          <h2>Conversations</h2>
          <button
            aria-busy={refreshing}
            className="chat-inbox-refresh"
            disabled={refreshing}
            onClick={() => void loadMatches(true)}
            type="button"
          >
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
        {refreshing && <p role="status">Refreshing conversations…</p>}
      </div>
      <div
        aria-label="Conversation list"
        className="chat-conversation-list"
        onKeyDown={(event) => {
          if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
          const links = [
            ...event.currentTarget.querySelectorAll<HTMLAnchorElement>('.chat-contact-link'),
          ]
          const currentIndex = links.indexOf(document.activeElement as HTMLAnchorElement)
          const nextIndex = event.key === 'ArrowDown' ? currentIndex + 1 : currentIndex - 1
          if (links[nextIndex]) {
            event.preventDefault()
            links[nextIndex].focus()
          }
        }}
        role="list"
      >
        {loading && <LoadingIndicator label="Loading your conversations…" variant="list" />}
        {error && (
          <div className="chat-inbox-error" role="alert">
            <p>{error}</p>
            <button onClick={() => void loadMatches()} type="button">
              Try again
            </button>
          </div>
        )}
        {!loading && !error && visibleMatches.length === 0 && (
          <div className="chat-inbox-empty">
            <h2>No conversations yet.</h2>
            <p>When you both like each other, your conversation starts here.</p>
            <Link href="/app">Discover people</Link>
          </div>
        )}
        {visibleMatches.map((match) => {
          const status: ConversationStatus = typingIds.has(match.id)
            ? 'Typing'
            : match.lastMessageStatus
          return (
            <div
              className={`chat-contact-row ${match.unread ? 'is-unread' : ''} ${pinnedIds.has(match.id) ? 'is-pinned' : ''}`}
              data-conversation-id={match.id}
              key={match.id}
              role="listitem"
              onContextMenu={(event) => {
                event.preventDefault()
                setActiveActions(match.id)
              }}
            >
              <Link
                aria-label={`View ${match.displayName}'s story preview`}
                className="chat-contact-story-link"
                href={`/stories/${demoStories[0].id}`}
              >
                <Avatar match={match} />
              </Link>
              <Link className="chat-contact-link" href={`/chat/${match.id}`}>
                <span className="chat-contact-name">
                  {match.displayName}
                  {match.emailVerified && <EmailVerifiedBadge />}
                  {pinnedIds.has(match.id) && (
                    <span aria-label="Pinned" className="chat-pin">
                      Pin
                    </span>
                  )}
                </span>
                <span
                  className={`chat-contact-status status-${status.toLowerCase().replace(/ /g, '-')}`}
                >
                  <MessageStatusIcon status={status} />
                  {status}
                  {mutedIds.has(match.id) && <span className="chat-muted-label">Muted</span>}
                </span>
                <span
                  className={
                    match.unread ? 'chat-contact-preview is-unread' : 'chat-contact-preview'
                  }
                >
                  {match.lastMessage ?? 'Say what you’re up for.'}
                </span>
              </Link>
              <div className="chat-contact-trailing">
                <time dateTime={new Date(match.lastMessageAt * 1000).toISOString()}>
                  {relativeTime(match.lastMessageAt)}
                </time>
                <Link
                  aria-label={`Open camera to reply to ${match.displayName}`}
                  className="chat-camera-shortcut"
                  href="/camera"
                >
                  <CameraIcon />
                </Link>
                <details className="chat-contact-menu">
                  <summary aria-label={`Actions for ${match.displayName}`}>•••</summary>
                  <div>
                    <button
                      onClick={() =>
                        toggleId('cherryy-chat-pinned', pinnedIds, setPinnedIds, match.id)
                      }
                      type="button"
                    >
                      {pinnedIds.has(match.id) ? 'Unpin chat' : 'Pin chat'}
                    </button>
                    <button
                      onClick={() =>
                        toggleId('cherryy-chat-muted', mutedIds, setMutedIds, match.id)
                      }
                      type="button"
                    >
                      {mutedIds.has(match.id) ? 'Unmute chat' : 'Mute chat'}
                    </button>
                    <button onClick={() => setActiveActions(match.id)} type="button">
                      Quick actions
                    </button>
                    <button onClick={() => hideConversation(match.id)} type="button">
                      Delete on this device
                    </button>
                  </div>
                </details>
              </div>
              {(activeActions === match.id ||
                activeActions === `left:${match.id}` ||
                activeActions === `right:${match.id}`) && (
                <div
                  className="chat-row-actions"
                  aria-label={`Quick actions for ${match.displayName}`}
                >
                  {activeActions === match.id && (
                    <div className="chat-row-mini-profile">
                      <Avatar match={match} />
                      <span>{match.displayName}</span>
                    </div>
                  )}
                  {activeActions !== `right:${match.id}` && (
                    <>
                      <Link href={`/chat/${match.id}`}>Chat</Link>
                      <button
                        onClick={() =>
                          toggleId('cherryy-chat-muted', mutedIds, setMutedIds, match.id)
                        }
                        type="button"
                      >
                        {mutedIds.has(match.id) ? 'Unmute' : 'Mute'}
                      </button>
                      <button onClick={() => hideConversation(match.id)} type="button">
                        Hide
                      </button>
                    </>
                  )}
                  {activeActions !== `left:${match.id}` && (
                    <>
                      <button
                        onClick={() =>
                          toggleId('cherryy-chat-pinned', pinnedIds, setPinnedIds, match.id)
                        }
                        type="button"
                      >
                        {pinnedIds.has(match.id) ? 'Unpin' : 'Pin'}
                      </button>
                      <Link href="/camera">Camera</Link>
                    </>
                  )}
                  <button
                    aria-label="Close quick actions"
                    onClick={() => setActiveActions(null)}
                    type="button"
                  >
                    Close
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>
      {notice && (
        <div aria-live="polite" className="chat-inbox-notice">
          <span>{notice}</span>
          <button aria-label="Dismiss message" onClick={() => setNotice('')} type="button">
            ×
          </button>
        </div>
      )}

      <button className="chat-new-button" onClick={openGroupDialog} type="button">
        <span aria-hidden="true">+</span> New chat
      </button>

      {groupDialogOpen && (
        <div className="chat-dialog-backdrop" role="presentation">
          <form
            aria-labelledby="chat-group-title"
            aria-modal="true"
            className="chat-action-dialog chat-group-dialog"
            onSubmit={createDemoGroup}
            role="dialog"
          >
            <h2 id="chat-group-title">Create a group chat</h2>
            <p>
              Choose at least two mutual matches. Group chat is a preview until group messaging is
              built.
            </p>
            <label htmlFor="chat-group-name">Group name</label>
            <input
              id="chat-group-name"
              maxLength={60}
              onChange={(event) => setGroupName(event.target.value)}
              ref={groupNameRef}
              required
              value={groupName}
            />
            <fieldset>
              <legend>Choose people</legend>
              {matches.map((match) => (
                <label key={match.id}>
                  <input
                    checked={selectedIds.includes(match.id)}
                    onChange={(event) =>
                      setSelectedIds((current) =>
                        event.target.checked
                          ? [...current, match.id]
                          : current.filter((id) => id !== match.id),
                      )
                    }
                    type="checkbox"
                    value={match.id}
                  />
                  {match.displayName}
                </label>
              ))}
            </fieldset>
            <div className="chat-dialog-actions">
              <button onClick={() => setGroupDialogOpen(false)} type="button">
                Cancel
              </button>
              <button disabled={selectedIds.length < 2 || !groupName.trim()} type="submit">
                Create group
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  )
}

function Avatar({ match }: { match: MatchItem }) {
  return match.photoUrl ? (
    <Image
      alt=""
      className="chat-inbox-avatar"
      height={144}
      src={match.photoUrl}
      unoptimized
      width={144}
    />
  ) : (
    <span aria-hidden="true" className="chat-inbox-avatar chat-inbox-avatar-empty">
      {match.displayName.slice(0, 1).toUpperCase()}
    </span>
  )
}

function MessageStatusIcon({ status }: { status: string }) {
  const opened = status === 'Opened' || status === 'Delivered'
  return (
    <svg
      aria-hidden="true"
      className={opened ? 'chat-status-icon is-opened' : 'chat-status-icon'}
      viewBox="0 0 20 20"
    >
      <path d={opened ? 'M3 10.5 7.2 14 17 5' : 'M3 10.5 7.2 14 17 5'} />
      {status === 'Received' && <circle cx="15" cy="5" r="2" />}
    </svg>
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
