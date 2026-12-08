'use client'

import Image from 'next/image'
import { useState } from 'react'
import { z } from 'zod'
import LoadingIndicator from './loading-indicator'

export interface CreatorGalleryPost {
  id: string
  mediaType: 'photo' | 'video'
  url: string
  thumbnailUrl: string | null
  caption: string
  moderationStatus: 'pending' | 'approved' | 'rejected'
  createdAt: number
}

export default function CreatorGallery({
  posts: initialPosts,
  canManage,
  publicId,
  initialCursor,
}: {
  posts: CreatorGalleryPost[]
  canManage: boolean
  publicId: string
  initialCursor: string | null
}) {
  const [posts, setPosts] = useState(initialPosts)
  const [nextCursor, setNextCursor] = useState(initialCursor)
  const [working, setWorking] = useState('')
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const firstVideoId = posts.find((post) => post.mediaType === 'video')?.id

  async function removePost(postId: string) {
    if (!window.confirm('Remove this post from your profile and the Reels feed?')) return
    setWorking(postId)
    setError('')
    try {
      const response = await fetch(`/api/reels/${postId}`, { method: 'DELETE' })
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error ?? 'This post could not be removed.')
      }
      setPosts((current) => current.filter((post) => post.id !== postId))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'This post could not be removed.')
    } finally {
      setWorking('')
    }
  }

  async function loadMore() {
    if (!nextCursor || loadingMore) return
    setLoadingMore(true)
    setError('')
    try {
      const response = await fetch(
        `/api/creators/${publicId}/posts?cursor=${encodeURIComponent(nextCursor)}`,
        { cache: 'no-store' },
      )
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error ?? 'More creator posts could not load.')
      }
      const result = z
        .object({
          posts: z.array(
            z.object({
              id: z.string().uuid(),
              mediaType: z.enum(['photo', 'video']),
              url: z.string().url(),
              thumbnailUrl: z.string().url().nullable(),
              caption: z.string(),
              moderationStatus: z.enum(['pending', 'approved', 'rejected']),
              createdAt: z.number(),
            }),
          ),
          nextCursor: z.string().nullable(),
        })
        .parse(await response.json())
      setPosts((current) => [...current, ...result.posts])
      setNextCursor(result.nextCursor)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'More creator posts could not load.')
    } finally {
      setLoadingMore(false)
    }
  }

  return (
    <section className="creator-gallery" aria-label="Photos and videos">
      {error && (
        <p className="reels-error" role="alert">
          {error}
        </p>
      )}
      {!posts.length ? (
        <p className="creator-gallery-empty">No photos or videos are ready to show yet.</p>
      ) : (
        <>
          <div className="creator-gallery-grid">
            {posts.map((post) => (
              <article
                className={`creator-gallery-post${post.mediaType === 'video' ? ' is-video' : ''}`}
                key={post.id}
              >
                <div className="creator-gallery-media">
                  {post.mediaType === 'video' ? (
                    <>
                      <video
                        aria-label="Creator video"
                        controls
                        playsInline
                        preload={post.id === firstVideoId ? 'auto' : 'metadata'}
                        poster={post.thumbnailUrl ?? undefined}
                        src={post.url}
                      />
                      <span className="creator-video-label">Video</span>
                    </>
                  ) : (
                    <Image
                      src={post.url}
                      alt="Creator photo"
                      fill
                      sizes="(max-width: 700px) 90vw, 32rem"
                      unoptimized
                    />
                  )}
                  {post.moderationStatus === 'pending' && (
                    <span className="creator-post-status">Photo in review</span>
                  )}
                </div>
                {post.caption && <p className="creator-gallery-caption">{post.caption}</p>}
                {canManage && (
                  <div className="creator-gallery-actions">
                    <button
                      className="admin-button is-danger"
                      type="button"
                      disabled={working === post.id}
                      onClick={() => void removePost(post.id)}
                    >
                      {working === post.id ? 'Removing…' : 'Remove post'}
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
          {nextCursor && (
            <button
              className="home-action"
              type="button"
              disabled={loadingMore}
              onClick={() => void loadMore()}
            >
              {loadingMore && <LoadingIndicator label="Loading more posts…" variant="inline" />}
              {loadingMore ? 'Loading…' : 'Load more posts'}
            </button>
          )}
        </>
      )}
    </section>
  )
}
