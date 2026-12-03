import { and, eq, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../../server/auth/access'
import { hasAgeConfirmation, getOnboardingUser } from '../../../../../server/auth/onboarding-user'
import { isAdultOnDate } from '../../../../../server/auth-helpers'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'
import { photos, profiles } from '../../../../../server/db/schema'
import { serializePhotos, type ProfilePhotoRecord } from '../../../../../server/profile-serializer'
import { createSupabaseAdminClient } from '../../../../../server/supabase/admin'
import { createSupabaseServerClient } from '../../../../../server/supabase/server'

export const runtime = 'nodejs'
type RouteContext = { params: Promise<{ photoId: string }> }

interface VisiblePhotoRow extends ProfilePhotoRecord, Record<string, unknown> {
  ownerId: string
}

export async function GET(request: Request, context: RouteContext) {
  const { photoId } = await context.params
  if (!z.string().uuid().safeParse(photoId).success) {
    return NextResponse.json({ error: 'That photo is not available.' }, { status: 404 })
  }
  const supabase = await createSupabaseServerClient({ writable: true })
  const { data, error } = await supabase.auth.getUser()
  const user = data.user
  if (error || !user) {
    return NextResponse.json({ error: 'Sign in to view this photo.' }, { status: 401 })
  }

  const rows = await getAuthDatabase().execute<VisiblePhotoRow>(sql`
    SELECT photo."id"::text AS "id",
           photo."storage_key" AS "storageKey",
           photo."position",
           photo."width",
           photo."height",
           photo."moderation_status" AS "moderationStatus",
           photo."created_at" AS "createdAt",
           owner."id"::text AS "ownerId"
    FROM public.photos photo
    INNER JOIN public.profiles owner ON owner."id" = photo."user_id"
    LEFT JOIN public.preferences pref ON pref."profile_id" = owner."id"
    WHERE photo."id" = ${photoId}::uuid
      AND (
        owner."id" = ${user.id}::uuid
        OR (
          photo."moderation_status" = 'approved'
          AND owner."status" = 'active'
          AND owner."onboarding_done_at" IS NOT NULL
          AND pref."visibility" <> 'hidden'
          AND (
            EXISTS (
              SELECT 1 FROM public.feed_queue queue
              WHERE queue."user_id" = ${user.id}::uuid
                AND queue."candidate_id" = owner."id"
            )
            OR EXISTS (
              SELECT 1 FROM public.matches match
              WHERE match."unmatched_at" IS NULL
                AND (
                  (match."user_a" = ${user.id}::uuid AND match."user_b" = owner."id")
                  OR (match."user_b" = ${user.id}::uuid AND match."user_a" = owner."id")
                )
            )
          )
          AND (
            pref."visibility" = 'everyone'
            OR EXISTS (
              SELECT 1 FROM public.swipes liked
              WHERE liked."actor_id" = owner."id"
                AND liked."target_id" = ${user.id}::uuid
                AND liked."action" IN ('like', 'super')
            )
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.blocks block
            WHERE (block."blocker_id" = ${user.id}::uuid AND block."blocked_id" = owner."id")
               OR (block."blocker_id" = owner."id" AND block."blocked_id" = ${user.id}::uuid)
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.reports report
            WHERE report."target_id" = owner."id"
              AND report."status" = 'open' AND report."reason" = 'underage'
          )
        )
      )
    LIMIT 1
  `)
  const photo = rows[0]
  if (!photo) return NextResponse.json({ error: 'That photo is not available.' }, { status: 404 })

  const [serialized] = await serializePhotos([photo], photo.ownerId, user.id)
  if (!serialized)
    return NextResponse.json({ error: 'That photo is not available.' }, { status: 404 })
  const url =
    new URL(request.url).searchParams.get('size') === 'thumbnail'
      ? serialized.thumbnailUrl
      : serialized.url
  return NextResponse.redirect(url, { status: 302 })
}

export async function DELETE(request: Request, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  if (!hasAgeConfirmation(request)) {
    return NextResponse.json(
      { error: 'Confirm that you are 18 or older before removing photos.' },
      { status: 403 },
    )
  }
  const { photoId } = await context.params
  if (!z.string().uuid().safeParse(photoId).success) {
    return NextResponse.json({ error: 'That photo is not available.' }, { status: 404 })
  }
  const auth = await getOnboardingUser(request)
  if (auth.response) return auth.response
  const userId = auth.userId
  if (!userId) {
    return NextResponse.json({ error: 'Sign in to remove photos.' }, { status: 401 })
  }

  const db = getAuthDatabase()
  const [profile] = await db
    .select({
      status: profiles.status,
      dateOfBirth: profiles.dateOfBirth,
      onboardingDoneAt: profiles.onboardingDoneAt,
    })
    .from(profiles)
    .where(eq(profiles.id, userId))
    .limit(1)
  const canEditCompletedProfile =
    profile?.status === 'active' && Boolean(profile.onboardingDoneAt) && Boolean(auth.signedInUser)
  if (!profile || (profile.status !== 'pending' && !canEditCompletedProfile)) {
    return NextResponse.json(
      { error: 'Photos can only be removed while setting up or editing your profile.' },
      { status: 409 },
    )
  }
  if (!profile.dateOfBirth || !isAdultOnDate(profile.dateOfBirth)) {
    return NextResponse.json(
      { error: 'Confirm that you are 18 or older before removing photos.' },
      { status: 403 },
    )
  }
  let minimumPhotoCountExceeded = false
  const photo = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT "id" FROM public.profiles WHERE "id" = ${userId}::uuid FOR UPDATE`)
    const [lockedProfile] = await tx
      .select({ status: profiles.status, onboardingDoneAt: profiles.onboardingDoneAt })
      .from(profiles)
      .where(eq(profiles.id, userId))
      .limit(1)
    const canEditLockedProfile =
      lockedProfile?.status === 'active' &&
      Boolean(lockedProfile.onboardingDoneAt) &&
      Boolean(auth.signedInUser)
    if (!lockedProfile || (lockedProfile.status !== 'pending' && !canEditLockedProfile)) {
      return null
    }
    const [existing] = await tx
      .select({
        id: photos.id,
        storageKey: photos.storageKey,
        position: photos.position,
      })
      .from(photos)
      .innerJoin(profiles, eq(profiles.id, photos.userId))
      .where(and(eq(photos.id, photoId), eq(photos.userId, userId)))
      .limit(1)
    if (!existing) return null

    const [{ count = 0 } = {}] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(photos)
      .where(eq(photos.userId, userId))
    if (canEditLockedProfile && Number(count) <= 2) {
      minimumPhotoCountExceeded = true
      return null
    }

    await tx.delete(photos).where(eq(photos.id, photoId))
    await tx
      .update(photos)
      .set({ position: sql`-${photos.position} - 1` })
      .where(and(eq(photos.userId, userId), sql`${photos.position} > ${existing.position}`))
    await tx
      .update(photos)
      .set({ position: sql`-${photos.position} - 2` })
      .where(and(eq(photos.userId, userId), sql`${photos.position} < 0`))
    return existing
  })

  if (minimumPhotoCountExceeded) {
    return NextResponse.json(
      { error: 'Keep at least two photos on your completed profile.' },
      { status: 409 },
    )
  }
  if (!photo) return NextResponse.json({ error: 'That photo is not available.' }, { status: 404 })
  const thumbnailKey = photo.storageKey.replace(/\.webp$/, '-thumb.webp')
  const { error: storageError } = await createSupabaseAdminClient()
    .storage.from('photos')
    .remove([photo.storageKey, thumbnailKey])
  if (storageError) {
    return NextResponse.json(
      {
        error:
          'The photo was removed from your profile, but its stored files could not be deleted.',
      },
      { status: 500 },
    )
  }
  const [{ count = 0 } = {}] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(photos)
    .where(eq(photos.userId, userId))
  return NextResponse.json({ ok: true, photoCount: Number(count) })
}
