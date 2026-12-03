import { and, eq, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { isSameOriginRequest } from '../../../../server/auth/access'
import { hasAgeConfirmation, getOnboardingUser } from '../../../../server/auth/onboarding-user'
import { isAdultOnDate } from '../../../../server/auth-helpers'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { photos, profiles } from '../../../../server/db/schema'
import { PhotoInputError, processPhoto } from '../../../../server/photo-processing'
import { createModerationProvider } from '../../../../server/photo-moderation'
import { serializePhotos, type ProfilePhotoRecord } from '../../../../server/profile-serializer'
import { createSupabaseAdminClient } from '../../../../server/supabase/admin'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'
const MAX_FILE_BYTES = 8 * 1024 * 1024
const MAX_FORM_BYTES = MAX_FILE_BYTES + 256 * 1024
const MAX_PHOTOS = 6

class UploadRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

async function boundedFormData(request: Request): Promise<FormData> {
  const declaredLength = Number(request.headers.get('content-length'))
  if (Number.isFinite(declaredLength) && declaredLength > MAX_FORM_BYTES) {
    throw new UploadRequestError('Choose a photo under 8 MB.', 413)
  }
  if (!request.body) throw new UploadRequestError('Choose a photo file to upload.', 400)

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_FORM_BYTES) {
      await reader.cancel()
      throw new UploadRequestError('Choose a photo under 8 MB.', 413)
    }
    chunks.push(value)
  }

  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }

  const contentType = request.headers.get('content-type')
  if (!contentType?.toLowerCase().startsWith('multipart/form-data;')) {
    throw new UploadRequestError('Choose a valid photo file to upload.', 400)
  }
  try {
    return await new Request(request.url, {
      method: 'POST',
      headers: { 'content-type': contentType },
      body,
    }).formData()
  } catch {
    throw new UploadRequestError('Choose a valid photo file to upload.', 400)
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  if (!hasAgeConfirmation(request)) {
    return NextResponse.json(
      { error: 'Confirm that you are 18 or older before uploading photos.' },
      { status: 403 },
    )
  }
  const auth = await getOnboardingUser(request)
  if (auth.response) return auth.response
  const userId = auth.userId
  if (!userId) {
    return NextResponse.json({ error: 'Sign in to upload photos.' }, { status: 401 })
  }

  const rateLimitResponse = await enforceRateLimit(
    request,
    'uploads',
    [
      { name: 'minute', limit: 6, windowSeconds: 60 },
      { name: 'hour', limit: 30, windowSeconds: 3600 },
    ],
    userId,
  )
  if (rateLimitResponse) return rateLimitResponse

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
      { error: 'Photos can only be uploaded while setting up or editing your profile.' },
      { status: 409 },
    )
  }
  if (!profile.dateOfBirth || !isAdultOnDate(profile.dateOfBirth)) {
    return NextResponse.json(
      { error: 'Confirm that you are 18 or older before uploading photos.' },
      { status: 403 },
    )
  }

  let formData: FormData
  try {
    formData = await boundedFormData(request)
  } catch (error) {
    if (error instanceof UploadRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    throw error
  }
  const file = formData.get('photo')
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'Choose a photo file to upload.' }, { status: 400 })
  }
  if (file.size < 1 || file.size > MAX_FILE_BYTES) {
    return NextResponse.json({ error: 'Choose a photo under 8 MB.' }, { status: 413 })
  }

  let processed
  try {
    processed = await processPhoto(
      new Uint8Array(await file.arrayBuffer()),
      file.type.toLowerCase(),
    )
  } catch (error) {
    if (error instanceof PhotoInputError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    throw error
  }
  const moderationStatus = await createModerationProvider().review(processed.full)

  const photoId = crypto.randomUUID()
  const storageKey = `${userId}/${photoId}.webp`
  const thumbnailKey = `${userId}/${photoId}-thumb.webp`
  const storage = createSupabaseAdminClient().storage.from('photos')
  const uploadedKeys: string[] = []
  let photoInserted = false
  let insertedPosition: number | null = null

  try {
    const { error: fullUploadError } = await storage.upload(storageKey, processed.full, {
      contentType: 'image/webp',
      cacheControl: '3600',
      upsert: false,
    })
    if (fullUploadError)
      throw new Error('The photo could not be stored.', { cause: fullUploadError })
    uploadedKeys.push(storageKey)

    const { error: thumbnailUploadError } = await storage.upload(
      thumbnailKey,
      processed.thumbnail,
      { contentType: 'image/webp', cacheControl: '3600', upsert: false },
    )
    if (thumbnailUploadError) {
      throw new Error('The photo thumbnail could not be stored.', { cause: thumbnailUploadError })
    }
    uploadedKeys.push(thumbnailKey)

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT "id" FROM "public"."profiles" WHERE "id" = ${userId} FOR UPDATE`)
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
        throw new UploadRequestError(
          'Photos can only be uploaded while setting up or editing your profile.',
          409,
        )
      }

      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(photos)
        .where(eq(photos.userId, userId))
      const position = Number(countRow?.count ?? 0)
      if (position >= MAX_PHOTOS) {
        throw new UploadRequestError('You can add up to 6 photos.', 400)
      }

      const [photo] = await tx
        .insert(photos)
        .values({
          id: photoId,
          userId,
          storageKey,
          position,
          width: processed.width,
          height: processed.height,
          moderationStatus,
        })
        .returning({
          id: photos.id,
          storageKey: photos.storageKey,
          position: photos.position,
          width: photos.width,
          height: photos.height,
          moderationStatus: photos.moderationStatus,
          createdAt: photos.createdAt,
        })
      return { photo, photoCount: position + 1 }
    })

    const { photo, photoCount } = result
    if (!photo) throw new Error('The uploaded photo record could not be created.')
    photoInserted = true
    insertedPosition = photo.position
    const photoRecord: ProfilePhotoRecord = photo
    const [serializedPhoto] = await serializePhotos([photoRecord], userId, userId)
    return NextResponse.json({ photo: serializedPhoto, photoCount }, { status: 201 })
  } catch (error) {
    if (photoInserted && insertedPosition !== null) {
      await db.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT "id" FROM "public"."profiles" WHERE "id" = ${userId} FOR UPDATE`,
        )
        await tx.delete(photos).where(and(eq(photos.id, photoId), eq(photos.userId, userId)))
        await tx
          .update(photos)
          .set({ position: sql`-${photos.position} - 1` })
          .where(and(eq(photos.userId, userId), sql`${photos.position} > ${insertedPosition}`))
        await tx
          .update(photos)
          .set({ position: sql`-${photos.position} - 2` })
          .where(and(eq(photos.userId, userId), sql`${photos.position} < 0`))
      })
    }
    if (uploadedKeys.length) {
      const { error: cleanupError } = await storage.remove(uploadedKeys)
      if (cleanupError) {
        throw new AggregateError(
          [cleanupError],
          'The failed photo upload could not be cleaned up.',
          { cause: error },
        )
      }
    }
    if (error instanceof UploadRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    throw error
  }
}
