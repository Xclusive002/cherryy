import { desc, sql } from 'drizzle-orm'
import { cookies } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { z } from 'zod'
import AppShell from '../../../../components/app-shell'
import CreatorGallery, { type CreatorGalleryPost } from '../../../../components/creator-gallery'
import { ageOnDate } from '../../../../server/profile-serializer'
import { isAdultOnDate } from '../../../../server/auth-helpers'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { reelPosts } from '../../../../server/db/schema'
import { createSupabaseAdminClient } from '../../../../server/supabase/admin'
import { createSupabaseServerClient } from '../../../../server/supabase/server'
import { toEpochSeconds, toIsoTimestamp } from '../../../../server/timestamps'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type PageProps = { params: Promise<{ publicId: string }> }

export default async function CreatorPage({ params }: PageProps) {
  const { publicId } = await params
  const validPublicId = zodUuid(publicId)
  if (!validPublicId) notFound()

  const cookieStore = await cookies()
  if (cookieStore.get('cherryy_age_confirmed')?.value !== '1') {
    redirect(`/?next=${encodeURIComponent(`/creators/${publicId}`)}`)
  }
  const supabase = await createSupabaseServerClient()
  const { data } = await supabase.auth.getUser()
  if (!data.user) redirect('/?error=sign-in-required')

  const db = getAuthDatabase()
  const viewerRows = await db.execute<{
    status: string
    dateOfBirth: string | null
    onboardingDoneAt: Date | null
    safetyHold: boolean
  }>(sql`
    SELECT viewer."status"::text AS "status",
           viewer."date_of_birth"::text AS "dateOfBirth",
           viewer."onboarding_done_at" AS "onboardingDoneAt",
           EXISTS (
             SELECT 1 FROM public.reports
             WHERE "target_id" = viewer."id"
               AND "reason" = 'underage' AND "status" = 'open'
           ) AS "safetyHold"
    FROM public.profiles viewer
    WHERE viewer."id" = ${data.user.id}::uuid
    LIMIT 1
  `)
  const viewer = viewerRows[0]
  if (
    !viewer ||
    !viewer.onboardingDoneAt ||
    !viewer.dateOfBirth ||
    !isAdultOnDate(viewer.dateOfBirth)
  )
    redirect('/onboarding')
  if (viewer.status !== 'active') redirect('/?error=account-unavailable')
  if (viewer.safetyHold) redirect('/?error=account-unavailable')

  const creatorRows = await db.execute<{
    id: string
    displayName: string | null
    dateOfBirth: string
    bio: string | null
    city: string | null
    state: string | null
    country: string | null
  }>(sql`
    SELECT profile."id"::text AS "id",
           profile."display_name" AS "displayName",
           profile."date_of_birth"::text AS "dateOfBirth",
           profile."bio" AS "bio",
           city."name" AS "city",
           state."name" AS "state",
           country."name" AS "country"
    FROM public.profiles profile
    LEFT JOIN public.cities city ON city."id" = profile."city_id"
    LEFT JOIN public.states state ON state."id" = profile."state_id"
    LEFT JOIN public.countries country ON country."iso2" = profile."country_code"
    WHERE profile."public_id" = ${validPublicId}::uuid
      AND profile."status" = 'active'
      AND profile."onboarding_done_at" IS NOT NULL
      AND profile."date_of_birth" <= CURRENT_DATE - INTERVAL '18 years'
      AND NOT EXISTS (
        SELECT 1 FROM public.reports report
        WHERE report."target_id" = profile."id"
          AND report."reason" = 'underage' AND report."status" = 'open'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE (block."blocker_id" = ${data.user.id}::uuid
               AND block."blocked_id" = profile."id")
           OR (block."blocker_id" = profile."id"
               AND block."blocked_id" = ${data.user.id}::uuid)
      )
    LIMIT 1
  `)
  const creator = creatorRows[0]
  if (!creator || !isAdultOnDate(creator.dateOfBirth)) notFound()

  const canManage = creator.id === data.user.id
  const postRows = await db
    .select({
      id: reelPosts.id,
      mediaType: reelPosts.mediaType,
      storageKey: reelPosts.storageKey,
      thumbnailStorageKey: reelPosts.thumbnailStorageKey,
      caption: reelPosts.caption,
      moderationStatus: reelPosts.moderationStatus,
      createdAt: reelPosts.createdAt,
    })
    .from(reelPosts)
    .where(
      canManage
        ? sql`${reelPosts.creatorId} = ${creator.id}::uuid
            AND ${reelPosts.removedAt} IS NULL
            AND ${reelPosts.moderationStatus} IN ('pending', 'approved')`
        : sql`${reelPosts.creatorId} = ${creator.id}::uuid
            AND ${reelPosts.removedAt} IS NULL
            AND ${reelPosts.moderationStatus} = 'approved'`,
    )
    .orderBy(desc(reelPosts.createdAt), desc(reelPosts.id))
    .limit(26)

  const hasMorePosts = postRows.length > 25
  const visiblePosts = postRows.slice(0, 25)
  const lastPost = visiblePosts[visiblePosts.length - 1]
  const nextCursor =
    hasMorePosts && lastPost ? `${toIsoTimestamp(lastPost.createdAt)}|${lastPost.id}` : null

  const storage = createSupabaseAdminClient().storage.from('reels')
  const galleryPosts: CreatorGalleryPost[] = await Promise.all(
    visiblePosts.map(async (post) => {
      const { data: media, error: mediaError } = await storage.createSignedUrl(
        post.storageKey,
        15 * 60,
      )
      if (mediaError || !media?.signedUrl) {
        throw new Error('A creator post URL could not be created.', { cause: mediaError })
      }
      let thumbnailUrl: string | null = null
      if (post.thumbnailStorageKey) {
        const { data: thumbnail, error: thumbnailError } = await storage.createSignedUrl(
          post.thumbnailStorageKey,
          15 * 60,
        )
        if (thumbnailError || !thumbnail?.signedUrl) {
          throw new Error('A creator post preview URL could not be created.', {
            cause: thumbnailError,
          })
        }
        thumbnailUrl = thumbnail.signedUrl
      }
      return {
        id: post.id,
        mediaType: post.mediaType,
        url: media.signedUrl,
        thumbnailUrl,
        caption: post.caption,
        moderationStatus: post.moderationStatus,
        createdAt: toEpochSeconds(post.createdAt),
      }
    }),
  )

  return (
    <AppShell activeTab="profile">
      <main className="creator-screen">
        <header className="creator-heading">
          <div>
            <p className="home-eyebrow">From the Cherryy camera roll</p>
            <h1>
              {creator.displayName ?? 'Cherryy member'}, {ageOnDate(creator.dateOfBirth)}
            </h1>
            <p>{[creator.city, creator.state, creator.country].filter(Boolean).join(', ')}</p>
            {creator.bio && <p>{creator.bio}</p>}
          </div>
          <Link className="profile-back" href="/reels">
            Back to Reels
          </Link>
        </header>
        <CreatorGallery
          posts={galleryPosts}
          canManage={canManage}
          publicId={validPublicId}
          initialCursor={nextCursor}
        />
      </main>
    </AppShell>
  )
}

function zodUuid(value: string): string | null {
  const parsed = z.string().uuid().safeParse(value)
  return parsed.success ? parsed.data : null
}
