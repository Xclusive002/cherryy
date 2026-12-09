'use client'

import Image from 'next/image'
import Link from 'next/link'
import QRCode from 'qrcode'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { z } from 'zod'
import {
  buildMatchCelebration,
  discoverSectionOrder,
  filterDiscoverProfiles,
  removeDiscoverProfile,
  restoreDiscoverProfile,
  type DiscoverProfile,
} from '../shared/discover-ui'
import type { ReportReason } from '../shared/enums'
import { useDiscoverControls } from './discover-controls'
import DiscoverProfileActions from './discover-profile-actions'

const profileSchema = z.object({
  id: z.string().min(1),
  displayName: z.string(),
  age: z.number().int().min(18),
  bio: z.string().nullable(),
  emailVerified: z.boolean(),
  photoVerified: z.boolean(),
  location: z.object({
    cityName: z.string(),
    stateName: z.string().nullable(),
    countryName: z.string(),
  }),
  distanceBand: z.string(),
  interests: z.array(z.string()),
  sharedInterests: z.array(z.string()),
  intent: z.string().nullable().optional(),
  photos: z.array(
    z.object({
      id: z.string(),
      url: z.string().url(),
      thumbnailUrl: z.string().url(),
    }),
  ),
})

const feedSchema = z.object({ candidates: z.array(profileSchema) })
const likesSchema = z.object({
  likes: z.array(profileSchema),
  count: z.number().int().nonnegative(),
  hasMore: z.boolean(),
})
const swipeResultSchema = z.object({
  matched: z.boolean(),
  matchId: z.string().uuid().optional(),
})
const profileLinkSchema = z.object({ profileUrl: z.string().url() })

export type DiscoverMatch = { profile: DiscoverProfile; matchId: string; chatHref: string }

function responseError(payload: unknown, fallback: string): string {
  const parsed = z.object({ error: z.string() }).safeParse(payload)
  return parsed.success ? parsed.data.error : fallback
}

function getQrColors() {
  const styles = getComputedStyle(document.documentElement)
  const colors = [
    styles.getPropertyValue('--ink').trim(),
    styles.getPropertyValue('--paper').trim(),
  ]
  if (colors.some((color) => !/^#[0-9a-f]{6}$/i.test(color))) {
    throw new Error('The Cherryy code colors are not available.')
  }
  const luminance = (color: string) => {
    const channels = [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16) / 255)
    const [red, green, blue] = channels.map((channel) =>
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    )
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue
  }
  colors.sort((left, right) => luminance(left) - luminance(right))
  return { dark: colors[0], light: colors[1] }
}

function refreshNavigationBadges() {
  window.dispatchEvent(new Event('cherryy:navigation-badges-changed'))
}

async function postSafetyAction(path: string, body: Record<string, unknown>): Promise<void> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) throw new Error(responseError(payload, 'That action could not be completed.'))
}

export function DiscoverProfileImage({
  profile,
  className,
}: {
  profile: DiscoverProfile
  className?: string
}) {
  const photo = profile.photos[0]
  return (
    <div className={className ?? 'discover-card-photo'}>
      {photo ? (
        <Image
          alt={`${profile.displayName}'s profile`}
          fill
          sizes="(max-width: 767px) 46vw, (max-width: 1023px) 31vw, 22vw"
          src={photo.thumbnailUrl || photo.url}
          unoptimized
        />
      ) : (
        <span aria-hidden="true" className="discover-photo-fallback">
          {profile.displayName.slice(0, 1).toLocaleUpperCase()}
        </span>
      )}
      {profile.emailVerified && <span className="discover-verified">Verified</span>}
    </div>
  )
}

export function DiscoverSafetyActions({
  profile,
  onRemove,
  onLike,
  matchedChatId,
  likeLabel,
  onReport,
  onShare,
  children,
}: {
  profile: DiscoverProfile
  onRemove?: () => void
  onLike: () => void
  matchedChatId?: string | null
  likeLabel?: string
  onReport?: (reason: ReportReason, details: string) => Promise<void>
  onShare?: () => Promise<void>
  children?: ReactNode
}) {
  async function block() {
    await postSafetyAction(`/api/users/${encodeURIComponent(profile.id)}/block`, {})
    onRemove?.()
  }

  async function report(reason: ReportReason, details: string) {
    if (onReport) {
      await onReport(reason, details)
    } else {
      await postSafetyAction('/api/reports', {
        targetToken: profile.id,
        reason,
        details,
      })
    }
    onRemove?.()
  }

  async function share() {
    if (onShare) {
      await onShare()
      return
    }
    const url = new URL(`/people/${profile.id}`, window.location.origin).toString()
    if (navigator.share) {
      await navigator.share({ title: `${profile.displayName} on Cherryy`, url })
      return
    }
    if (!navigator.clipboard) throw new Error('Copying links is not available in this browser.')
    await navigator.clipboard.writeText(url)
  }

  return (
    <DiscoverProfileActions
      matchedChatId={matchedChatId}
      onBlock={block}
      onLike={onLike}
      onReport={report}
      onShare={share}
      profile={profile}
      likeLabel={likeLabel}
    >
      {children}
    </DiscoverProfileActions>
  )
}

function DiscoverCard({
  profile,
  onLike,
  onPreview,
  disabled,
}: {
  profile: DiscoverProfile
  onLike: () => void
  onPreview: (profile: DiscoverProfile) => void
  disabled: boolean
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longPressed = useRef(false)

  function clearTimer() {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }

  useEffect(() => clearTimer, [])

  return (
    <article className="discover-card">
      <Link
        aria-label={`View ${profile.displayName}, age ${profile.age}`}
        className="discover-card-image-link"
        href={`/people/${profile.id}`}
        onClick={(event) => {
          if (longPressed.current) {
            event.preventDefault()
            longPressed.current = false
          } else if (window.matchMedia('(min-width: 1024px)').matches) {
            event.preventDefault()
            onPreview(profile)
          }
        }}
        onPointerCancel={clearTimer}
        onPointerDown={(event) => {
          if (event.pointerType === 'mouse' && event.button !== 0) return
          longPressed.current = false
          timer.current = setTimeout(() => {
            longPressed.current = true
            onPreview(profile)
          }, 550)
        }}
        onPointerLeave={clearTimer}
        onPointerUp={clearTimer}
      >
        <DiscoverProfileImage profile={profile} />
      </Link>
      <div className="discover-card-copy">
        <Link
          className="discover-card-name"
          href={`/people/${profile.id}`}
          onClick={(event) => {
            if (window.matchMedia('(min-width: 1024px)').matches) {
              event.preventDefault()
              onPreview(profile)
            }
          }}
        >
          <span>
            {profile.displayName}, {profile.age}
          </span>
          {profile.photoVerified && <span className="discover-photo-verified">Photo checked</span>}
        </Link>
        <p>
          {profile.distanceBand} | {profile.location.cityName}
        </p>
        {profile.sharedInterests.length > 0 && (
          <div aria-label="Shared interests" className="discover-interest-chips">
            {profile.sharedInterests.slice(0, 2).map((interest) => (
              <span key={interest}>{interest}</span>
            ))}
          </div>
        )}
        <div className="discover-card-actions">
          <button className="home-action" disabled={disabled} onClick={onLike} type="button">
            Like
          </button>
          <button
            aria-label={`More actions for ${profile.displayName}`}
            className="discover-card-more"
            onClick={() => onPreview(profile)}
            type="button"
          >
            More
          </button>
        </div>
      </div>
    </article>
  )
}

function LikeCard({
  profile,
  onAccept,
  onIgnore,
  onPreview,
}: {
  profile: DiscoverProfile
  onAccept: () => void
  onIgnore: () => void
  onPreview: (profile: DiscoverProfile) => void
}) {
  return (
    <article className="discover-like-card">
      <button
        aria-label={`Preview ${profile.displayName}'s profile`}
        className="discover-like-avatar-button"
        onClick={() => onPreview(profile)}
        type="button"
      >
        <DiscoverProfileImage className="discover-like-avatar" profile={profile} />
      </button>
      <h3>
        {profile.displayName}, {profile.age}
      </h3>
      <p>{profile.distanceBand}</p>
      <div className="discover-like-actions">
        <button className="home-action" onClick={onAccept} type="button">
          Accept
        </button>
        <button className="home-action-secondary" onClick={onIgnore} type="button">
          Ignore
        </button>
      </div>
    </article>
  )
}

function ProfilePreview({
  profile,
  onClose,
  onLike,
  onSafetyRemove,
  matchedChatId,
}: {
  profile: DiscoverProfile
  onClose: () => void
  onLike: () => void
  onSafetyRemove: (profile: DiscoverProfile) => void
  matchedChatId?: string | null
}) {
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.querySelector<HTMLButtonElement>('.discover-preview-close')?.focus()
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.key === 'Escape' &&
        event.target instanceof Element &&
        event.target.closest('.discover-report-dialog')
      ) {
        return
      }
      if (event.key === 'Escape') onClose()
      if (event.key !== 'Tab' || !dialogRef.current) return
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), select:not([disabled]), textarea:not([disabled])',
        ),
      )
      if (!focusable.length) return
      if (event.shiftKey && document.activeElement === focusable[0]) {
        event.preventDefault()
        focusable[focusable.length - 1].focus()
      } else if (!event.shiftKey && document.activeElement === focusable[focusable.length - 1]) {
        event.preventDefault()
        focusable[0].focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      previouslyFocused?.focus()
    }
  }, [onClose])

  return (
    <div
      className="discover-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        aria-label={`${profile.displayName}'s profile preview`}
        aria-modal="true"
        className="discover-preview-sheet"
        ref={dialogRef}
        role="dialog"
      >
        <button
          aria-label="Close profile preview"
          className="discover-preview-close"
          onClick={onClose}
          type="button"
        >
          Close
        </button>
        <DiscoverProfileImage className="discover-preview-photo" profile={profile} />
        <div className="discover-preview-copy">
          <p className="home-eyebrow">{profile.distanceBand}</p>
          <h2>
            {profile.displayName}, {profile.age}
          </h2>
          <p>
            {[profile.location.cityName, profile.location.stateName, profile.location.countryName]
              .filter(Boolean)
              .join(', ')}
          </p>
          {profile.bio && <p>{profile.bio}</p>}
          {profile.interests.length > 0 && (
            <div className="discover-interest-chips">
              {profile.interests.map((interest) => (
                <span key={interest}>{interest}</span>
              ))}
            </div>
          )}
          <Link className="home-action-secondary" href={`/people/${profile.id}`} onClick={onClose}>
            View full profile
          </Link>
          <DiscoverSafetyActions
            matchedChatId={matchedChatId}
            onLike={onLike}
            onRemove={() => onSafetyRemove(profile)}
            profile={profile}
          />
        </div>
      </section>
    </div>
  )
}

export function DiscoverMatchCelebration({
  match,
  onClose,
}: {
  match: DiscoverMatch
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.querySelector<HTMLAnchorElement>('.home-action')?.focus()
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
      if (event.key !== 'Tab' || !dialogRef.current) return
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled])'),
      )
      if (!focusable.length) return
      if (event.shiftKey && document.activeElement === focusable[0]) {
        event.preventDefault()
        focusable[focusable.length - 1].focus()
      } else if (!event.shiftKey && document.activeElement === focusable[focusable.length - 1]) {
        event.preventDefault()
        focusable[0].focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      previousFocus?.focus()
    }
  }, [onClose])

  return (
    <div className="discover-dialog-backdrop">
      <section
        aria-labelledby="discover-match-title"
        aria-modal="true"
        className="discover-match-dialog"
        ref={dialogRef}
        role="dialog"
      >
        <button
          aria-label="Close match message"
          className="discover-match-close"
          onClick={onClose}
          type="button"
        >
          Close
        </button>
        <p className="home-eyebrow">The feeling is mutual</p>
        <div className="discover-match-photos">
          <DiscoverProfileImage className="discover-match-photo" profile={match.profile} />
          <span aria-hidden="true">+</span>
          <span className="discover-match-you" aria-label="You">
            You
          </span>
        </div>
        <h2 id="discover-match-title">You matched with {match.profile.displayName}.</h2>
        <p>Say what you're up for, then see where the conversation goes.</p>
        <div className="discover-dialog-actions">
          <Link className="home-action" href={match.chatHref}>
            Send a message
          </Link>
          <button className="home-action-secondary" onClick={onClose} type="button">
            Keep browsing
          </button>
        </div>
      </section>
    </div>
  )
}

export default function DiscoverExperience() {
  const { filters } = useDiscoverControls()
  const [candidates, setCandidates] = useState<DiscoverProfile[]>([])
  const [nearbyProfiles, setNearbyProfiles] = useState<DiscoverProfile[]>([])
  const [nearbyLoading, setNearbyLoading] = useState(true)
  const [nearbyError, setNearbyError] = useState('')
  const [likes, setLikes] = useState<DiscoverProfile[]>([])
  const [likesCount, setLikesCount] = useState(0)
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [profileUrl, setProfileUrl] = useState('')
  const [preview, setPreview] = useState<DiscoverProfile | null>(null)
  const [celebration, setCelebration] = useState<DiscoverMatch | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingLikes, setIsLoadingLikes] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [isSendingLike, setIsSendingLike] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [shareError, setShareError] = useState('')
  const [qrError, setQrError] = useState('')
  const offset = useRef(0)
  const sentinel = useRef<HTMLDivElement>(null)
  const requestSequence = useRef(0)
  const loadingMoreRef = useRef(false)
  const hasMoreRef = useRef(true)
  const closePreview = useCallback(() => setPreview(null), [])
  const closeCelebration = useCallback(() => setCelebration(null), [])

  const fetchFeed = useCallback(
    async (reset: boolean) => {
      if (!reset && (loadingMoreRef.current || !hasMoreRef.current)) return
      const requestId = reset ? ++requestSequence.current : requestSequence.current
      if (reset) {
        hasMoreRef.current = true
        loadingMoreRef.current = false
        setIsLoading(true)
        setIsLoadingMore(false)
        setError('')
      } else {
        loadingMoreRef.current = true
        setIsLoadingMore(true)
      }
      const pageOffset = reset ? 0 : offset.current
      try {
        const params = new URLSearchParams({
          limit: '20',
          offset: String(pageOffset),
          maxDistanceKm: String(filters.maxDistanceKm),
        })
        const response = await fetch(`/api/feed?${params}`, { cache: 'no-store' })
        const payload: unknown = await response.json().catch(() => null)
        if (!response.ok) throw new Error(responseError(payload, 'Profiles could not be loaded.'))
        const parsed = feedSchema.safeParse(payload)
        if (!parsed.success) throw new Error('The discovery feed returned an unexpected response.')
        if (requestId !== requestSequence.current) return
        const page = parsed.data.candidates
        offset.current = pageOffset + page.length
        setCandidates((current) =>
          reset
            ? page
            : [
                ...current,
                ...page.filter((profile) => !current.some((item) => item.id === profile.id)),
              ],
        )
        hasMoreRef.current = page.length === 20
        setHasMore(hasMoreRef.current)
      } catch (caught) {
        if (requestId === requestSequence.current) {
          setError(caught instanceof Error ? caught.message : 'Profiles could not be loaded.')
        }
      } finally {
        if (requestId === requestSequence.current) {
          setIsLoading(false)
          setIsLoadingMore(false)
          loadingMoreRef.current = false
        }
      }
    },
    [filters.maxDistanceKm],
  )

  const fetchLikes = useCallback(async () => {
    setIsLoadingLikes(true)
    try {
      const response = await fetch('/api/discover/likes?limit=10&offset=0', { cache: 'no-store' })
      const payload: unknown = await response.json().catch(() => null)
      if (!response.ok) throw new Error(responseError(payload, 'Likes could not be loaded.'))
      const parsed = likesSchema.safeParse(payload)
      if (!parsed.success) throw new Error('Likes returned an unexpected response.')
      setLikes(parsed.data.likes)
      setLikesCount(parsed.data.count)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Likes could not be loaded.')
    } finally {
      setIsLoadingLikes(false)
    }
  }, [])

  const fetchNearby = useCallback(async () => {
    setNearbyLoading(true)
    setNearbyError('')
    try {
      const params = new URLSearchParams({
        limit: '6',
        offset: '0',
        maxDistanceKm: String(filters.maxDistanceKm),
        sort: 'nearby',
      })
      const response = await fetch(`/api/feed?${params}`, { cache: 'no-store' })
      const payload: unknown = await response.json().catch(() => null)
      if (!response.ok)
        throw new Error(responseError(payload, 'Nearby profiles could not be loaded.'))
      const parsed = feedSchema.safeParse(payload)
      if (!parsed.success) throw new Error('Nearby profiles returned an unexpected response.')
      setNearbyProfiles(parsed.data.candidates)
    } catch (caught) {
      setNearbyError(
        caught instanceof Error ? caught.message : 'Nearby profiles could not be loaded.',
      )
    } finally {
      setNearbyLoading(false)
    }
  }, [filters.maxDistanceKm])

  useEffect(() => {
    void fetchFeed(true)
  }, [fetchFeed])

  useEffect(() => {
    void fetchLikes()
  }, [fetchLikes])

  useEffect(() => {
    void fetchNearby()
  }, [fetchNearby])

  useEffect(() => {
    function moveBetweenCards(event: KeyboardEvent) {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
      if (
        event.target instanceof Element &&
        event.target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')
      ) {
        return
      }
      const grid = document.querySelector<HTMLElement>('.discover-grid')
      const focused = document.activeElement
      if (!grid || !(focused instanceof HTMLElement) || !grid.contains(focused)) return
      const cards = Array.from(
        grid.querySelectorAll<HTMLAnchorElement>('.discover-card-image-link'),
      )
      const index = cards.findIndex((card) => card.closest('.discover-card')?.contains(focused))
      if (index < 0) return
      const columns = window.innerWidth >= 1024 ? 4 : window.innerWidth >= 560 ? 3 : 2
      const step =
        event.key === 'ArrowLeft'
          ? -1
          : event.key === 'ArrowRight'
            ? 1
            : event.key === 'ArrowUp'
              ? -columns
              : columns
      const next = cards[index + step]
      if (!next) return
      event.preventDefault()
      next.focus()
    }
    window.addEventListener('keydown', moveBetweenCards)
    return () => window.removeEventListener('keydown', moveBetweenCards)
  }, [])

  useEffect(() => {
    let active = true
    async function loadProfileCode() {
      try {
        const response = await fetch('/api/me/profile-link', { cache: 'no-store' })
        const payload: unknown = await response.json().catch(() => null)
        if (!response.ok)
          throw new Error(responseError(payload, 'Your Cherryy code is not available yet.'))
        const parsed = profileLinkSchema.safeParse(payload)
        if (!parsed.success) throw new Error('Your Cherryy code returned an unexpected response.')
        const code = await QRCode.toDataURL(parsed.data.profileUrl, {
          errorCorrectionLevel: 'M',
          margin: 1,
          width: 180,
          color: getQrColors(),
        })
        if (!active) return
        setProfileUrl(parsed.data.profileUrl)
        setQrDataUrl(code)
      } catch (caught) {
        if (active)
          setQrError(
            caught instanceof Error ? caught.message : 'Your Cherryy code could not be loaded.',
          )
      }
    }
    void loadProfileCode()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!sentinel.current || !hasMore || isLoading || isLoadingMore) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void fetchFeed(false)
      },
      { rootMargin: '360px' },
    )
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [fetchFeed, hasMore, isLoading, isLoadingMore])

  const visibleCandidates = useMemo(
    () => filterDiscoverProfiles(candidates, filters),
    [candidates, filters],
  )
  const visibleNearby = useMemo(
    () => filterDiscoverProfiles(nearbyProfiles, filters),
    [nearbyProfiles, filters],
  )
  const quickAdd = visibleCandidates.slice(0, 8)

  async function shareInvite() {
    setShareError('')
    if (!profileUrl) {
      setShareError('Your profile link is still loading.')
      return
    }
    try {
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Find me on Cherryy', url: profileUrl })
          return
        } catch (caught) {
          if (caught instanceof DOMException && caught.name === 'AbortError') return
          if (!navigator.clipboard) throw caught
        }
      }
      if (!navigator.clipboard)
        throw new Error('Sharing and copying are not available in this browser.')
      await navigator.clipboard.writeText(profileUrl)
      setNotice('Your profile link was copied.')
    } catch (caught) {
      setShareError(
        caught instanceof Error ? caught.message : 'Your profile link could not be shared.',
      )
    }
  }

  async function copyProfileLink() {
    setShareError('')
    if (!profileUrl) {
      setShareError('Your profile link is still loading.')
      return
    }
    if (!navigator.clipboard) {
      setShareError('Copying links is not available in this browser.')
      return
    }
    try {
      await navigator.clipboard.writeText(profileUrl)
      setNotice('Your profile link was copied.')
    } catch (caught) {
      setShareError(
        caught instanceof Error ? caught.message : 'Your profile link could not be copied.',
      )
    }
  }

  async function sendSwipe(profile: DiscoverProfile, action: 'like' | 'pass', fromLikes = false) {
    if (isSendingLike) return
    setIsSendingLike(true)
    setError('')
    setNotice('')
    const previousFeed = candidates
    const previousNearby = nearbyProfiles
    const previousLikes = likes
    const previousCount = likesCount
    const removed = removeDiscoverProfile(candidates, profile.id).removed
    if (fromLikes) {
      setLikes((current) => current.filter((item) => item.id !== profile.id))
      setLikesCount((current) => Math.max(0, current - 1))
    } else {
      setCandidates((current) => current.filter((item) => item.id !== profile.id))
      setNearbyProfiles((current) => current.filter((item) => item.id !== profile.id))
    }
    try {
      const response = await fetch('/api/swipes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targetToken: profile.id, action }),
      })
      const payload: unknown = await response.json().catch(() => null)
      if (!response.ok) throw new Error(responseError(payload, 'Your response could not be sent.'))
      const result = swipeResultSchema.safeParse(payload)
      if (!result.success) throw new Error('Your response returned an unexpected result.')
      refreshNavigationBadges()
      if (result.data.matched && result.data.matchId) {
        setCelebration(buildMatchCelebration(profile, result.data.matchId))
        void fetchLikes()
      } else if (action === 'like') {
        setNotice(`Your like was sent to ${profile.displayName}.`)
      } else {
        setNotice(`${profile.displayName} was removed from Likes You.`)
      }
    } catch (caught) {
      setCandidates(previousFeed)
      setNearbyProfiles(previousNearby)
      setLikes(previousLikes)
      setLikesCount(previousCount)
      setError(caught instanceof Error ? caught.message : 'Your response could not be sent.')
      if (removed) setCandidates((current) => restoreDiscoverProfile(current, removed))
    } finally {
      setIsSendingLike(false)
    }
  }

  function removeAfterSafety(profile: DiscoverProfile) {
    refreshNavigationBadges()
    setCandidates((current) => current.filter((candidate) => candidate.id !== profile.id))
    setNearbyProfiles((current) => current.filter((candidate) => candidate.id !== profile.id))
    setLikes((current) => current.filter((candidate) => candidate.id !== profile.id))
    void fetchLikes()
    if (preview?.id === profile.id) setPreview(null)
    setNotice('The profile is hidden from your discovery list.')
  }

  const sections = {
    'likes-you': (
      <section
        aria-labelledby="discover-likes-title"
        className="discover-section discover-likes-section"
      >
        <div className="discover-section-heading">
          <div>
            <p className="home-eyebrow">A little attention</p>
            <h2 id="discover-likes-title">
              Likes You <span>{likesCount}</span>
            </h2>
          </div>
          {likesCount > 0 && <Link href="/likes">See all</Link>}
        </div>
        {isLoadingLikes ? (
          <div aria-label="Loading likes" className="discover-quick-skeletons" role="status">
            {[0, 1, 2].map((item) => (
              <span className="discover-skeleton" key={item} />
            ))}
          </div>
        ) : likes.length ? (
          <div className="discover-horizontal-row">
            {likes.map((profile) => (
              <LikeCard
                key={profile.id}
                onAccept={() => void sendSwipe(profile, 'like', true)}
                onIgnore={() => void sendSwipe(profile, 'pass', true)}
                onPreview={setPreview}
                profile={profile}
              />
            ))}
          </div>
        ) : (
          <div className="discover-inline-empty">
            <p>No pending likes yet.</p>
            <span>When someone likes you, they will show up here.</span>
          </div>
        )}
      </section>
    ),
    'quick-add': (
      <section aria-labelledby="discover-quick-title" className="discover-section">
        <div className="discover-section-heading">
          <div>
            <p className="home-eyebrow">A good place to start</p>
            <h2 id="discover-quick-title">Quick Add</h2>
          </div>
        </div>
        {isLoading && !quickAdd.length ? (
          <div aria-label="Loading suggestions" className="discover-quick-skeletons" role="status">
            {[0, 1, 2, 3].map((item) => (
              <span className="discover-skeleton" key={item} />
            ))}
          </div>
        ) : quickAdd.length ? (
          <div className="discover-quick-row">
            {quickAdd.map((profile) => (
              <DiscoverCard
                disabled={isSendingLike}
                key={profile.id}
                onLike={() => void sendSwipe(profile, 'like')}
                onPreview={setPreview}
                profile={profile}
              />
            ))}
          </div>
        ) : (
          <div className="discover-inline-empty">
            <p>No suggestions match these filters.</p>
            <span>Widen your age, distance or interest filters to see more people.</span>
          </div>
        )}
      </section>
    ),
    nearby: (
      <section
        aria-labelledby="discover-nearby-title"
        className="discover-section discover-nearby-section"
      >
        <div className="discover-section-heading">
          <div>
            <p className="home-eyebrow">Closer to your side of the map</p>
            <h2 id="discover-nearby-title">Nearby</h2>
          </div>
          <Link href="/nearby">See all</Link>
        </div>
        {nearbyLoading && !visibleNearby.length ? (
          <div
            aria-label="Loading nearby profiles"
            className="discover-quick-skeletons"
            role="status"
          >
            {[0, 1, 2].map((item) => (
              <span className="discover-skeleton" key={item} />
            ))}
          </div>
        ) : visibleNearby.length ? (
          <div className="discover-nearby-row">
            {visibleNearby.map((profile) => (
              <Link
                className="discover-nearby-person"
                href={`/people/${profile.id}`}
                key={profile.id}
              >
                <DiscoverProfileImage className="discover-nearby-photo" profile={profile} />
                <span>{profile.displayName}</span>
                <small>{profile.distanceBand}</small>
              </Link>
            ))}
          </div>
        ) : (
          <div className="discover-inline-empty">
            <p>{nearbyError || 'Nearby suggestions will appear here.'}</p>
            <span>Your exact location is never shared.</span>
          </div>
        )}
      </section>
    ),
    'discover-grid': (
      <section aria-labelledby="discover-grid-title" className="discover-section">
        <div className="discover-section-heading">
          <div>
            <p className="home-eyebrow">Profiles picked for you</p>
            <h2 id="discover-grid-title">Discover</h2>
          </div>
          <button
            aria-label="Refresh profiles"
            className="discover-refresh-button"
            disabled={isLoading || isLoadingMore}
            onClick={() => {
              offset.current = 0
              setHasMore(true)
              void fetchFeed(true)
              void fetchLikes()
            }}
            type="button"
          >
            Refresh
          </button>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="discover-success" role="status">
            {notice}
          </p>
        )}
        {visibleCandidates.length ? (
          <div className="discover-grid">
            {visibleCandidates.map((profile) => (
              <DiscoverCard
                disabled={isSendingLike}
                key={profile.id}
                onLike={() => void sendSwipe(profile, 'like')}
                onPreview={setPreview}
                profile={profile}
              />
            ))}
          </div>
        ) : !isLoading ? (
          <div className="discover-grid-empty">
            <h3>Nothing in this frame yet.</h3>
            <p>Change your filters or refresh to see more profiles.</p>
          </div>
        ) : (
          <div aria-label="Loading profiles" className="discover-grid-skeletons" role="status">
            {[0, 1, 2, 3, 4, 5].map((item) => (
              <span className="discover-skeleton" key={item} />
            ))}
          </div>
        )}
        <div className="discover-load-more" ref={sentinel}>
          {isLoadingMore && <span role="status">Finding more profiles...</span>}
          {!hasMore && visibleCandidates.length > 0 && <span>You're all caught up.</span>}
        </div>
      </section>
    ),
    'invite-code': (
      <section aria-label="Invite and share" className="discover-invite-section">
        <div className="discover-invite-copy">
          <p className="home-eyebrow">Bring someone you know</p>
          <h2>Good connections travel.</h2>
          <p>Invite a friend to make their own Cherryy account.</p>
          <button className="home-action" onClick={() => void shareInvite()} type="button">
            Invite friends
          </button>
          <button
            className="home-action-secondary discover-invite-copy-link"
            onClick={() => void copyProfileLink()}
            type="button"
          >
            Copy invite link
          </button>
          {shareError && (
            <p className="form-error" role="alert">
              {shareError}
            </p>
          )}
        </div>
        <div className="discover-code-card">
          {qrDataUrl ? (
            <Image
              alt="QR code for your public Cherryy profile"
              height={180}
              src={qrDataUrl}
              unoptimized
              width={180}
            />
          ) : qrError ? (
            <p role="status">{qrError}</p>
          ) : (
            <span aria-label="Loading Cherryy code" className="discover-skeleton" role="status" />
          )}
          <div>
            <h3>My Cherryy code</h3>
            <p>Scan to open your profile.</p>
            {profileUrl && (
              <button
                className="home-action-secondary"
                onClick={() => void copyProfileLink()}
                type="button"
              >
                Copy link
              </button>
            )}
          </div>
        </div>
      </section>
    ),
  }

  return (
    <main className="discover-page">
      <div className="discover-page-heading">
        <div>
          <p className="home-eyebrow">Meet people on your wavelength</p>
          <h1>Discover</h1>
        </div>
        <button
          className="discover-refresh-button"
          disabled={isLoading || isLoadingMore}
          onClick={() => {
            offset.current = 0
            setHasMore(true)
            void fetchFeed(true)
            void fetchLikes()
          }}
          type="button"
        >
          Refresh
        </button>
      </div>
      {likesCount > 10 && (
        <p className="visually-hidden" role="status">
          {likesCount} people like you.
        </p>
      )}
      {discoverSectionOrder.map((section) => (
        <div key={section}>{sections[section]}</div>
      ))}
      {preview && (
        <ProfilePreview
          matchedChatId={preview.matchedChatId}
          onClose={closePreview}
          onLike={() => void sendSwipe(preview, 'like')}
          onSafetyRemove={removeAfterSafety}
          profile={preview}
        />
      )}
      {celebration && <DiscoverMatchCelebration match={celebration} onClose={closeCelebration} />}
    </main>
  )
}

export function DiscoverPersonPage({ token }: { token: string }) {
  const [profile, setProfile] = useState<DiscoverProfile | null>(null)
  const [matchedChatId, setMatchedChatId] = useState<string | null>(null)
  const [photoIndex, setPhotoIndex] = useState(0)
  const [photoRevealed, setPhotoRevealed] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [isSendingLike, setIsSendingLike] = useState(false)
  const [isHidden, setIsHidden] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [celebration, setCelebration] = useState<DiscoverMatch | null>(null)
  const closeCelebration = useCallback(() => setCelebration(null), [])

  useEffect(() => {
    let active = true
    async function loadProfile() {
      try {
        const response = await fetch(`/api/discover/profiles/${encodeURIComponent(token)}`, {
          cache: 'no-store',
        })
        const payload: unknown = await response.json().catch(() => null)
        if (!response.ok) throw new Error(responseError(payload, 'This profile is not available.'))
        const parsed = z
          .object({
            profile: profileSchema,
            matchedChatId: z.string().uuid().nullable(),
          })
          .safeParse(payload)
        if (!parsed.success) throw new Error('The profile returned an unexpected response.')
        if (active) {
          setProfile(parsed.data.profile)
          setMatchedChatId(parsed.data.matchedChatId)
        }
      } catch (caught) {
        if (active)
          setError(caught instanceof Error ? caught.message : 'This profile is not available.')
      } finally {
        if (active) setIsLoading(false)
      }
    }
    void loadProfile()
    return () => {
      active = false
    }
  }, [token])

  async function sendLike() {
    if (!profile || isSendingLike) return
    setIsSendingLike(true)
    setError('')
    setNotice('')
    try {
      const response = await fetch('/api/swipes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targetToken: profile.id, action: 'like' }),
      })
      const payload: unknown = await response.json().catch(() => null)
      if (!response.ok) throw new Error(responseError(payload, 'Your like could not be sent.'))
      const result = swipeResultSchema.safeParse(payload)
      if (!result.success) throw new Error('Your like returned an unexpected result.')
      refreshNavigationBadges()
      if (result.data.matched && result.data.matchId) {
        setMatchedChatId(result.data.matchId)
        setCelebration(buildMatchCelebration(profile, result.data.matchId))
      } else {
        setNotice(`Your like was sent to ${profile.displayName}.`)
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Your like could not be sent.')
    } finally {
      setIsSendingLike(false)
    }
  }

  async function shareProfile() {
    if (!profile) return
    const url = window.location.href
    if (navigator.share) {
      await navigator.share({ title: `${profile.displayName} on Cherryy`, url })
      return
    }
    if (!navigator.clipboard) throw new Error('Copying links is not available in this browser.')
    await navigator.clipboard.writeText(url)
    setNotice('The profile link was copied.')
  }

  const photo = profile?.photos[photoIndex]

  return (
    <main className="discover-person-page">
      <Link className="discover-back-link" href="/app">
        Back to Discover
      </Link>
      {isLoading ? (
        <div aria-label="Loading profile" className="discover-profile-loading" role="status">
          <span className="discover-skeleton" />
          <span className="discover-skeleton" />
        </div>
      ) : error && !profile ? (
        <section className="discover-grid-empty" role="alert">
          <h1>Profile unavailable</h1>
          <p>{error}</p>
          <Link className="home-action" href="/app">
            Return to Discover
          </Link>
        </section>
      ) : isHidden ? (
        <section className="discover-grid-empty" role="status">
          <h1>This profile is hidden.</h1>
          <p>You won't see this person in your discovery list.</p>
          <Link className="home-action" href="/app">
            Return to Discover
          </Link>
        </section>
      ) : profile ? (
        <>
          <div className="discover-person-layout">
            <section
              aria-label={`${profile.displayName}'s photos`}
              className="discover-person-gallery"
            >
              <button
                aria-label={photoRevealed ? 'Hide photo' : 'Tap to reveal photo'}
                aria-pressed={photoRevealed}
                className={
                  photoRevealed ? 'discover-person-photo is-revealed' : 'discover-person-photo'
                }
                onClick={() => setPhotoRevealed((value) => !value)}
                type="button"
              >
                {photo ? (
                  <Image
                    alt={`${profile.displayName}'s approved profile photo`}
                    fill
                    priority
                    sizes="(max-width: 767px) 100vw, 55vw"
                    src={photo.url}
                    unoptimized
                  />
                ) : (
                  <span className="discover-photo-fallback">
                    {profile.displayName.slice(0, 1).toLocaleUpperCase()}
                  </span>
                )}
                {!photoRevealed && photo && (
                  <span className="discover-reveal-prompt">Tap to reveal photo</span>
                )}
              </button>
              {profile.photos.length > 1 && (
                <div aria-label="Photo carousel controls" className="discover-gallery-controls">
                  <button
                    aria-label="Previous photo"
                    onClick={() => {
                      setPhotoIndex(
                        (current) => (current - 1 + profile.photos.length) % profile.photos.length,
                      )
                      setPhotoRevealed(false)
                    }}
                    type="button"
                  >
                    Previous
                  </button>
                  <span>
                    {photoIndex + 1} of {profile.photos.length}
                  </span>
                  <button
                    aria-label="Next photo"
                    onClick={() => {
                      setPhotoIndex((current) => (current + 1) % profile.photos.length)
                      setPhotoRevealed(false)
                    }}
                    type="button"
                  >
                    Next
                  </button>
                </div>
              )}
            </section>
            <section className="discover-person-details">
              <p className="home-eyebrow">{profile.distanceBand}</p>
              <h1>
                {profile.displayName}, {profile.age}
              </h1>
              <p className="discover-person-location">
                {[
                  profile.location.cityName,
                  profile.location.stateName,
                  profile.location.countryName,
                ]
                  .filter(Boolean)
                  .join(', ')}
              </p>
              <div className="discover-person-badges">
                {profile.emailVerified && <span>Verified account</span>}
                {profile.photoVerified && <span>Photo checked</span>}
              </div>
              {profile.bio && <p className="discover-person-bio">{profile.bio}</p>}
              {profile.intent && (
                <p className="discover-person-intent">{profile.intent.replaceAll('_', ' ')}</p>
              )}
              {profile.interests.length > 0 && (
                <section aria-label="Interests">
                  <h2>Interests</h2>
                  <div className="discover-interest-chips">
                    {profile.interests.map((interest) => (
                      <span key={interest}>{interest}</span>
                    ))}
                  </div>
                </section>
              )}
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              {notice && (
                <p className="discover-success" role="status">
                  {notice}
                </p>
              )}
              <DiscoverSafetyActions
                matchedChatId={matchedChatId}
                onLike={() => void sendLike()}
                onRemove={() => setIsHidden(true)}
                onReport={async (reason, details) => {
                  await postSafetyAction('/api/reports', {
                    targetToken: profile.id,
                    reason,
                    details,
                  })
                  setIsHidden(true)
                }}
                onShare={shareProfile}
                profile={profile}
              />
            </section>
          </div>
          {celebration && (
            <DiscoverMatchCelebration match={celebration} onClose={closeCelebration} />
          )}
        </>
      ) : null}
    </main>
  )
}

export function DiscoverLikesPage() {
  const [likes, setLikes] = useState<DiscoverProfile[]>([])
  const [count, setCount] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [isMutating, setIsMutating] = useState(false)
  const [error, setError] = useState('')
  const [celebration, setCelebration] = useState<DiscoverMatch | null>(null)
  const closeCelebration = useCallback(() => setCelebration(null), [])
  const [notice, setNotice] = useState('')
  const offset = useRef(0)
  const sentinel = useRef<HTMLDivElement>(null)
  const loadingRef = useRef(false)

  const loadLikes = useCallback(async (reset: boolean) => {
    if (loadingRef.current) return
    loadingRef.current = true
    if (reset) {
      setIsLoading(true)
      setError('')
      offset.current = 0
    } else {
      setIsLoadingMore(true)
    }
    try {
      const response = await fetch(`/api/discover/likes?limit=30&offset=${offset.current}`, {
        cache: 'no-store',
      })
      const payload: unknown = await response.json().catch(() => null)
      if (!response.ok) throw new Error(responseError(payload, 'Likes could not be loaded.'))
      const parsed = likesSchema.safeParse(payload)
      if (!parsed.success) throw new Error('Likes returned an unexpected response.')
      const page = parsed.data.likes
      offset.current += page.length
      setLikes((current) =>
        reset
          ? page
          : [
              ...current,
              ...page.filter((profile) => !current.some((item) => item.id === profile.id)),
            ],
      )
      setCount(parsed.data.count)
      setHasMore(parsed.data.hasMore)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Likes could not be loaded.')
    } finally {
      loadingRef.current = false
      setIsLoading(false)
      setIsLoadingMore(false)
    }
  }, [])

  useEffect(() => {
    void loadLikes(true)
  }, [loadLikes])

  useEffect(() => {
    if (!sentinel.current || !hasMore || isLoading || isLoadingMore) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadLikes(false)
      },
      { rootMargin: '320px' },
    )
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [hasMore, isLoading, isLoadingMore, loadLikes])

  async function respond(profile: DiscoverProfile, action: 'like' | 'pass') {
    if (isMutating) return
    setIsMutating(true)
    setError('')
    const previous = likes
    const previousCount = count
    setLikes((current) => current.filter((item) => item.id !== profile.id))
    setCount((current) => Math.max(0, current - 1))
    try {
      const response = await fetch('/api/swipes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targetToken: profile.id, action }),
      })
      const payload: unknown = await response.json().catch(() => null)
      if (!response.ok) throw new Error(responseError(payload, 'Your response could not be sent.'))
      const result = swipeResultSchema.safeParse(payload)
      if (!result.success) throw new Error('Your response returned an unexpected result.')
      refreshNavigationBadges()
      if (result.data.matched && result.data.matchId) {
        setCelebration(buildMatchCelebration(profile, result.data.matchId))
      } else {
        setNotice(
          action === 'like'
            ? `Your like was sent to ${profile.displayName}.`
            : 'The like was ignored.',
        )
      }
    } catch (caught) {
      setLikes(previous)
      setCount(previousCount)
      setError(caught instanceof Error ? caught.message : 'Your response could not be sent.')
    } finally {
      setIsMutating(false)
    }
  }

  function removeProfile(profile: DiscoverProfile) {
    setLikes((current) => current.filter((item) => item.id !== profile.id))
    setCount((current) => Math.max(0, current - 1))
  }

  return (
    <main className="discover-likes-page">
      <Link className="discover-back-link" href="/app">
        Back to Discover
      </Link>
      <div className="discover-page-heading">
        <div>
          <p className="home-eyebrow">People who are interested</p>
          <h1>
            Likes You <span>{count}</span>
          </h1>
        </div>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="discover-success" role="status">
          {notice}
        </p>
      )}
      {isLoading ? (
        <div aria-label="Loading likes" className="discover-grid-skeletons" role="status">
          {[0, 1, 2, 3].map((item) => (
            <span className="discover-skeleton" key={item} />
          ))}
        </div>
      ) : likes.length ? (
        <div className="discover-likes-grid">
          {likes.map((profile) => (
            <article className="discover-likes-list-card" key={profile.id}>
              <Link className="discover-likes-list-photo" href={`/people/${profile.id}`}>
                <DiscoverProfileImage className="discover-card-photo" profile={profile} />
              </Link>
              <div className="discover-likes-list-copy">
                <h2>
                  {profile.displayName}, {profile.age}
                </h2>
                <p>
                  {profile.distanceBand} | {profile.location.cityName}
                </p>
                <DiscoverSafetyActions
                  likeLabel="Accept"
                  onLike={() => void respond(profile, 'like')}
                  onRemove={() => removeProfile(profile)}
                  onReport={async (reason, details) => {
                    await postSafetyAction('/api/reports', {
                      targetToken: profile.id,
                      reason,
                      details,
                    })
                  }}
                  onShare={async () => {
                    const url = new URL(`/people/${profile.id}`, window.location.origin).toString()
                    if (navigator.share)
                      await navigator.share({ title: `${profile.displayName} on Cherryy`, url })
                    else if (navigator.clipboard) await navigator.clipboard.writeText(url)
                    else throw new Error('Sharing and copying are not available in this browser.')
                  }}
                  profile={profile}
                >
                  <button
                    className="home-action-secondary"
                    disabled={isMutating}
                    onClick={() => void respond(profile, 'pass')}
                    type="button"
                  >
                    Ignore
                  </button>
                </DiscoverSafetyActions>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <section className="discover-grid-empty">
          <h2>No pending likes</h2>
          <p>When someone likes you, their profile will appear here.</p>
          <Link className="home-action" href="/app">
            Discover people
          </Link>
        </section>
      )}
      <div className="discover-load-more" ref={sentinel}>
        {isLoadingMore && <span role="status">Loading more likes...</span>}
      </div>
      {celebration && <DiscoverMatchCelebration match={celebration} onClose={closeCelebration} />}
    </main>
  )
}
