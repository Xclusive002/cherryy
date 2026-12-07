'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { z } from 'zod'
import { createSupabaseBrowserClient } from '../server/supabase/browser'
import LoadingIndicator from './loading-indicator'

const feedSchema = z.object({
  posts: z.array(
    z.object({
      id: z.string().uuid(),
      mediaType: z.enum(['photo', 'video']),
      url: z.string().url(),
      thumbnailUrl: z.string().url().nullable(),
      contentType: z.string(),
      caption: z.string(),
      createdAt: z.number(),
      likesCount: z.number().int().nonnegative(),
      commentsCount: z.number().int().nonnegative(),
      likedByViewer: z.boolean(),
      creator: z.object({
        publicId: z.string().uuid(),
        displayName: z.string(),
        age: z.number().int().min(18),
        location: z.string(),
      }),
    }),
  ),
})

const commentsSchema = z.object({
  comments: z.array(
    z.object({
      id: z.string().uuid(),
      author: z.object({
        publicId: z.string().uuid(),
        displayName: z.string(),
      }),
      body: z.string(),
      createdAt: z.number(),
    }),
  ),
})

type ReelPost = z.infer<typeof feedSchema>['posts'][number]
type ReelComment = z.infer<typeof commentsSchema>['comments'][number]

const reportReasons = [
  ['explicit_content', 'Explicit content'],
  ['underage', 'Underage person'],
  ['harassment', 'Harassment'],
  ['fake_profile', 'Fake profile'],
  ['scam', 'Scam'],
  ['other', 'Other'],
] as const

async function responseError(response: Response, fallback: string): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: string } | null
  return body?.error ?? fallback
}

function formatTime(seconds: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(seconds * 1000)
}

export default function ReelsFeed() {
  const [posts, setPosts] = useState<ReelPost[]>([])
  const [loading, setLoading] = useState(true)
  const [working, setWorking] = useState(false)
  const [workingPost, setWorkingPost] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [online, setOnline] = useState(true)
  const [composerOpen, setComposerOpen] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [caption, setCaption] = useState('')
  const [policyAccepted, setPolicyAccepted] = useState(false)
  const [commentsFor, setCommentsFor] = useState('')
  const [commentsByPost, setCommentsByPost] = useState<Record<string, ReelComment[]>>({})
  const [commentText, setCommentText] = useState('')
  const [reportFor, setReportFor] = useState('')
  const [reportReason, setReportReason] = useState<(typeof reportReasons)[number][0]>('other')

  const loadFeed = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const postId = new URLSearchParams(window.location.search).get('post')
      const feedUrl = postId ? `/api/reels?post=${encodeURIComponent(postId)}` : '/api/reels'
      const response = await fetch(feedUrl, { cache: 'no-store' })
      if (!response.ok)
        throw new Error(await responseError(response, 'The Reels feed could not load.'))
      setPosts(feedSchema.parse(await response.json()).posts)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The Reels feed could not load.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadFeed()
    const updateOnline = () => setOnline(navigator.onLine)
    updateOnline()
    window.addEventListener('online', updateOnline)
    window.addEventListener('offline', updateOnline)
    return () => {
      window.removeEventListener('online', updateOnline)
      window.removeEventListener('offline', updateOnline)
    }
  }, [loadFeed])

  useEffect(() => {
    if (loading || !posts.length) return
    const postId = new URLSearchParams(window.location.search).get('post')
    if (!postId) return
    document.getElementById(`reel-${postId}`)?.scrollIntoView({
      block: 'start',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    })
  }, [loading, posts])

  async function toggleLike(post: ReelPost) {
    if (workingPost || !online) return
    setWorkingPost(post.id)
    setError('')
    try {
      const response = await fetch(`/api/reels/${post.id}/like`, { method: 'POST' })
      if (!response.ok)
        throw new Error(await responseError(response, 'Your like could not be saved.'))
      const result = z.object({ liked: z.boolean() }).parse(await response.json())
      setPosts((current) =>
        current.map((item) =>
          item.id === post.id
            ? {
                ...item,
                likedByViewer: result.liked,
                likesCount: Math.max(0, item.likesCount + (result.liked ? 1 : -1)),
              }
            : item,
        ),
      )
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Your like could not be saved.')
    } finally {
      setWorkingPost('')
    }
  }

  async function loadComments(postId: string) {
    setError('')
    try {
      const response = await fetch(`/api/reels/${postId}/comments`, { cache: 'no-store' })
      if (!response.ok) throw new Error(await responseError(response, 'Comments could not load.'))
      const comments = commentsSchema.parse(await response.json()).comments
      setCommentsByPost((current) => ({ ...current, [postId]: comments }))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Comments could not load.')
    }
  }

  async function submitComment(postId: string) {
    if (!commentText.trim() || working || !online) return
    setWorking(true)
    setError('')
    try {
      const response = await fetch(`/api/reels/${postId}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: commentText }),
      })
      if (!response.ok)
        throw new Error(await responseError(response, 'Your comment could not be posted.'))
      setCommentText('')
      await loadComments(postId)
      setPosts((current) =>
        current.map((post) =>
          post.id === postId ? { ...post, commentsCount: post.commentsCount + 1 } : post,
        ),
      )
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Your comment could not be posted.')
    } finally {
      setWorking(false)
    }
  }

  async function submitReport(postId: string) {
    if (!online) return
    setWorkingPost(postId)
    setError('')
    setNotice('')
    try {
      const response = await fetch(`/api/reels/${postId}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reportReason }),
      })
      if (!response.ok)
        throw new Error(await responseError(response, 'This post could not be reported.'))
      setNotice('Report sent to the safety team.')
      setReportFor('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'This post could not be reported.')
    } finally {
      setWorkingPost('')
    }
  }

  async function submitPost(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!file || working || !online) return
    setWorking(true)
    setError('')
    setNotice('')
    try {
      const isVideo = file.type === 'video/mp4' || file.type === 'video/webm'
      const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm']
      if (!allowedTypes.includes(file.type)) {
        throw new Error('Choose a JPG, PNG, WebP, MP4, or WebM file.')
      }
      if (file.size > (isVideo ? 50 : 8) * 1024 * 1024) {
        throw new Error(isVideo ? 'Choose a video under 50 MB.' : 'Choose a photo under 8 MB.')
      }

      const uploadResponse = await fetch('/api/reels/uploads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mediaType: isVideo ? 'video' : 'photo',
          contentType: file.type,
          sizeBytes: file.size,
        }),
      })
      if (!uploadResponse.ok) {
        throw new Error(
          await responseError(uploadResponse, 'A secure upload link could not be created.'),
        )
      }
      const upload = z
        .object({
          uploadId: z.string().uuid(),
          path: z.string(),
          token: z.string(),
        })
        .parse(await uploadResponse.json())
      const { error: storageError } = await createSupabaseBrowserClient()
        .storage.from('reels')
        .uploadToSignedUrl(upload.path, upload.token, file, { contentType: file.type })
      if (storageError) throw new Error('The file could not be uploaded. Choose it again.')

      const postResponse = await fetch('/api/reels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId: upload.uploadId, caption, policyAccepted }),
      })
      if (!postResponse.ok) {
        throw new Error(await responseError(postResponse, 'The post could not be created.'))
      }
      const result = z
        .object({ moderationStatus: z.enum(['pending', 'approved']) })
        .parse(await postResponse.json())
      setNotice(
        result.moderationStatus === 'pending'
          ? 'Your photo is in review and will appear after approval.'
          : 'Your video is live. You can remove it from your creator profile.',
      )
      setFile(null)
      setCaption('')
      setPolicyAccepted(false)
      setComposerOpen(false)
      await loadFeed()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The post could not be created.')
    } finally {
      setWorking(false)
    }
  }

  return (
    <section className="reels-screen" aria-labelledby="reels-title">
      <header className="reels-heading">
        <div>
          <p className="home-eyebrow">A little more of the real you</p>
          <h1 id="reels-title">Reels</h1>
          <p>Short videos and photos from Cherryy members.</p>
        </div>
        <button
          className="home-action"
          type="button"
          onClick={() => {
            setComposerOpen((open) => !open)
            setError('')
          }}
        >
          {composerOpen ? 'Close' : 'Post'}
        </button>
      </header>

      <p className="reels-safety-note">
        Posting, likes, and comments need a verified email. Keep posts non-explicit. Photos appear
        after review; videos may be reported and removed.
      </p>
      {!online && (
        <p className="reels-message" role="status">
          You’re offline. Reconnect to use Reels.
        </p>
      )}
      {notice && (
        <p className="reels-message" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="reels-error" role="alert">
          {error}
        </p>
      )}

      {composerOpen && (
        <form className="reel-composer" onSubmit={(event) => void submitPost(event)}>
          <h2>Share a moment</h2>
          <label htmlFor="reel-file">Photo or video</label>
          <input
            id="reel-file"
            type="file"
            accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
            onChange={(event) => setFile(event.currentTarget.files?.[0] ?? null)}
            required
          />
          <p>Photos up to 8 MB. MP4 or WebM videos up to 50 MB and 40 seconds.</p>
          <label htmlFor="reel-caption">Caption</label>
          <textarea
            id="reel-caption"
            value={caption}
            maxLength={300}
            onChange={(event) => setCaption(event.currentTarget.value)}
            rows={3}
          />
          <label className="reel-policy-check">
            <input
              type="checkbox"
              checked={policyAccepted}
              onChange={(event) => setPolicyAccepted(event.currentTarget.checked)}
              required
            />
            I confirm this post is non-explicit, does not show nudity or sexual activity, and is
            shared with consent.
          </label>
          <button
            className="home-action"
            type="submit"
            disabled={!file || !policyAccepted || working || !online}
          >
            {working && <LoadingIndicator label="Uploading your post…" variant="inline" />}
            {working ? 'Uploading…' : 'Share post'}
          </button>
        </form>
      )}

      {loading && <LoadingIndicator label="Loading Reels…" variant="feed" />}
      {!loading && error && (
        <div className="reels-empty">
          <h2>The feed couldn’t load.</h2>
          <button className="home-action" type="button" onClick={() => void loadFeed()}>
            Try again
          </button>
        </div>
      )}
      {!loading && !error && !posts.length && (
        <div className="reels-empty">
          <h2>Your next moment goes here.</h2>
          <p>No posts are ready yet. Share a photo or short video to start the feed.</p>
          <button className="home-action" type="button" onClick={() => setComposerOpen(true)}>
            Create a post
          </button>
        </div>
      )}

      <div className="reel-list" aria-live="polite">
        {posts.map((post) => (
          <article className="reel-frame" id={`reel-${post.id}`} key={post.id}>
            <div className="reel-media">
              {post.mediaType === 'video' ? (
                <video
                  aria-label={`Video by ${post.creator.displayName}`}
                  autoPlay
                  controls
                  loop
                  muted
                  playsInline
                  preload="metadata"
                  poster={post.thumbnailUrl ?? undefined}
                  src={post.url}
                />
              ) : (
                <Image
                  src={post.url}
                  alt={`Photo by ${post.creator.displayName}`}
                  fill
                  sizes="(max-width: 700px) 100vw, 34rem"
                  unoptimized
                />
              )}
              <div className="reel-caption">
                <Link className="reel-creator-strip" href={`/creators/${post.creator.publicId}`}>
                  {post.creator.displayName}, {post.creator.age}
                </Link>
                <p>{post.caption}</p>
                <span>{post.creator.location}</span>
              </div>
              <div className="reel-actions" aria-label="Post actions">
                <button
                  aria-label={post.likedByViewer ? 'Unlike post' : 'Like post'}
                  aria-pressed={post.likedByViewer}
                  disabled={workingPost === post.id || !online}
                  onClick={() => void toggleLike(post)}
                  type="button"
                >
                  <span aria-hidden="true">{post.likedByViewer ? '♥' : '♡'}</span>
                  <span>{post.likesCount}</span>
                </button>
                <button
                  aria-expanded={commentsFor === post.id}
                  aria-label={`Comments, ${post.commentsCount}`}
                  onClick={() => {
                    if (commentsFor === post.id) {
                      setCommentsFor('')
                    } else {
                      setCommentsFor(post.id)
                      void loadComments(post.id)
                    }
                  }}
                  type="button"
                >
                  <span aria-hidden="true">◌</span>
                  <span>{post.commentsCount}</span>
                </button>
                <button
                  aria-expanded={reportFor === post.id}
                  aria-label="Report post"
                  onClick={() => setReportFor(reportFor === post.id ? '' : post.id)}
                  type="button"
                >
                  <span aria-hidden="true">!</span>
                  <span>Report</span>
                </button>
              </div>
            </div>

            {reportFor === post.id && (
              <form
                className="reel-report-form"
                onSubmit={(event) => {
                  event.preventDefault()
                  void submitReport(post.id)
                }}
              >
                <label htmlFor={`report-reason-${post.id}`}>Why are you reporting this?</label>
                <select
                  id={`report-reason-${post.id}`}
                  value={reportReason}
                  onChange={(event) =>
                    setReportReason(event.currentTarget.value as (typeof reportReasons)[number][0])
                  }
                >
                  {reportReasons.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <button
                  className="admin-button is-danger"
                  disabled={workingPost === post.id}
                  type="submit"
                >
                  Send report
                </button>
              </form>
            )}

            {commentsFor === post.id && (
              <section
                className="reel-comments"
                aria-label={`Comments for ${post.creator.displayName}'s post`}
              >
                <header>
                  <h2>Comments</h2>
                  <button type="button" onClick={() => setCommentsFor('')}>
                    Close
                  </button>
                </header>
                <div className="reel-comment-list">
                  {(commentsByPost[post.id] ?? []).map((comment) => (
                    <p key={comment.id}>
                      <Link href={`/creators/${comment.author.publicId}`}>
                        {comment.author.displayName}
                      </Link>{' '}
                      {comment.body}
                    </p>
                  ))}
                  {commentsByPost[post.id]?.length === 0 && <p>No comments yet. Start kindly.</p>}
                </div>
                <form
                  onSubmit={(event) => {
                    event.preventDefault()
                    void submitComment(post.id)
                  }}
                >
                  <label className="sr-only" htmlFor={`comment-${post.id}`}>
                    Write a comment
                  </label>
                  <input
                    id={`comment-${post.id}`}
                    value={commentText}
                    maxLength={500}
                    onChange={(event) => setCommentText(event.currentTarget.value)}
                    placeholder="Write a comment"
                  />
                  <button
                    className="home-action"
                    disabled={!commentText.trim() || working || !online}
                    type="submit"
                  >
                    Send
                  </button>
                </form>
              </section>
            )}
            <time
              className="reel-created-at"
              dateTime={new Date(post.createdAt * 1000).toISOString()}
            >
              {formatTime(post.createdAt)}
            </time>
          </article>
        ))}
      </div>
    </section>
  )
}
