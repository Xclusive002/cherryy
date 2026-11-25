import { Hono } from 'hono'
import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { z } from 'zod'
import { encodeGeohash } from '../shared/geo'
import {
  dobStepSchema,
  intentStepSchema,
  locationStepSchema,
  onboardingDraftSchema,
  onboardingStepSchema,
  preferencesStepSchema,
  reviewStepSchema,
  vibeStepSchema,
  type OnboardingDraft,
  type OnboardingStep,
} from '../shared/onboarding'
import { onboardingDrafts, photos, type ModerationStatus } from './db/schema'
import { isAdultOnDate, isValidDateOfBirth, createUlid } from './auth-helpers'
import type { Env } from './env'
import type { AuthUser, AppContext } from './session'
import { serializeProfile, type ProfilePhotoRecord, type ProfileRecord } from './profile-serializer'
import { TurnstileUnavailableError, verifyTurnstile } from './turnstile'
import { createModerationProvider } from './photo-moderation'
import { countryNoticeFor } from './trust-safety'

type OnboardingEnv = { Bindings: Env; Variables: { user: AuthUser | null } }
export const onboardingRoutes = new Hono<OnboardingEnv>()

const SESSION_COOKIE = 'cherry_session'
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024
const MAX_IMAGE_PIXELS = 40_000_000
const PHOTO_MINIMUM = 2
const PHOTO_MAXIMUM = 6
const steps: OnboardingStep[] = [
  'dob',
  'location',
  'preferences',
  'intent',
  'vibe',
  'photos',
  'review',
]

type CityDetails = {
  id: string
  name: string
  stateId: string | null
  stateName: string | null
  countryId: string
  countryIso2: string
  countryName: string
  defaultDistanceUnit: 'km' | 'mi'
  lat: number | null
  lng: number | null
  timezone: string | null
  population: number | null
}

function getUser(context: AppContext) {
  return context.get('user')
}

function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`
}

function readDraft(json: string): OnboardingDraft {
  const parsed = onboardingDraftSchema.safeParse(JSON.parse(json) as unknown)
  if (!parsed.success) throw new Error('The saved onboarding draft is invalid.')
  return parsed.data
}

async function loadDraft(userId: string, env: Env) {
  const draft = await drizzle(env.DB)
    .select()
    .from(onboardingDrafts)
    .where(eq(onboardingDrafts.userId, userId))
    .limit(1)
  return draft[0]
}

async function ensureDraft(userId: string, env: Env) {
  const now = Math.floor(Date.now() / 1000)
  await drizzle(env.DB)
    .insert(onboardingDrafts)
    .values({ userId, currentStep: 'dob', draftJson: '{}', updatedAt: now })
    .onConflictDoNothing()
    .run()
  const draft = await loadDraft(userId, env)
  if (!draft) throw new Error('The onboarding draft could not be created.')
  return draft
}

function jsonBodySchema<T extends z.ZodType>(schema: T) {
  return async (request: Request): Promise<z.infer<T> | null> => {
    let payload: unknown
    try {
      payload = await request.json()
    } catch {
      return null
    }
    const parsed = schema.safeParse(payload)
    return parsed.success ? parsed.data : null
  }
}

async function getCityDetails(cityId: string, env: Env): Promise<CityDetails | undefined> {
  const rows = await env.DB.prepare(
    `SELECT c.id, c.name, c.state_id AS stateId, s.name AS stateName,
            c.country_id AS countryId, co.iso2 AS countryIso2, co.name AS countryName,
            co.default_distance_unit AS defaultDistanceUnit,
            c.lat, c.lng, c.timezone, c.population
     FROM cities c
     INNER JOIN countries co ON co.id = c.country_id
     LEFT JOIN states s ON s.id = c.state_id
     WHERE c.id = ? LIMIT 1`,
  )
    .bind(cityId)
    .first<CityDetails>()
  return rows ?? undefined
}

function getNextStep(step: OnboardingStep): string {
  return steps[steps.indexOf(step) + 1] ?? 'complete'
}

function hasRequiredDraft(
  step: OnboardingStep,
  data: OnboardingDraft,
  photoCount: number,
): boolean {
  if (step === 'dob') return Boolean(data.dob)
  if (step === 'location') return Boolean(data.dob && data.cityId && data.distanceUnit)
  if (step === 'preferences') {
    return Boolean(
      data.cityId &&
      data.displayName &&
      data.gender &&
      data.seekingGenders?.length &&
      data.ageMin &&
      data.ageMax &&
      data.maxDistanceKm,
    )
  }
  if (step === 'intent') return Boolean(data.intent && Number.isInteger(data.availabilityMask))
  if (step === 'vibe') return Boolean(data.vibeTags?.length)
  if (step === 'photos') return photoCount >= PHOTO_MINIMUM
  return Boolean(data.bio && data.cityId && data.dob && photoCount >= PHOTO_MINIMUM)
}

function magicBytesMatch(bytes: Uint8Array, mime: string): boolean {
  if (mime === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  }
  if (mime === 'image/png') {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    )
  }
  if (mime === 'image/webp') {
    return (
      bytes.length >= 12 &&
      String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
    )
  }
  return false
}

function imageStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new Blob([bytes.slice().buffer]).stream()
}

async function profileForUser(userId: string, env: Env) {
  const record = await env.DB.prepare(
    `SELECT p.user_id AS userId, p.display_name AS displayName, p.dob, p.gender, p.bio,
            p.country_code AS countryCode, co.name AS countryName, s.name AS stateName,
            c.name AS cityName, p.timezone, p.distance_unit AS distanceUnit
     FROM profiles p
     INNER JOIN countries co ON co.iso2 = p.country_code
     LEFT JOIN states s ON s.id = p.state_id
     LEFT JOIN cities c ON c.id = p.city_id
     WHERE p.user_id = ? LIMIT 1`,
  )
    .bind(userId)
    .first<ProfileRecord>()
  if (!record) return null
  const { results } = await env.DB.prepare(
    `SELECT id, position, width, height, moderation_status AS moderationStatus, created_at AS createdAt
     FROM photos WHERE user_id = ? ORDER BY position ASC`,
  )
    .bind(userId)
    .all<ProfilePhotoRecord>()
  return serializeProfile(record, results)
}

onboardingRoutes.get('/', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to continue onboarding.' }, 401)
  const row = await ensureDraft(user.id, context.env)
  const data = readDraft(row.draftJson)
  const photoCount = await context.env.DB.prepare(
    'SELECT COUNT(*) AS count FROM photos WHERE user_id = ?',
  )
    .bind(user.id)
    .first<{ count: number }>()
  const photoRows = await context.env.DB.prepare(
    `SELECT id, position, width, height, moderation_status AS moderationStatus, created_at AS createdAt
     FROM photos WHERE user_id = ? ORDER BY position ASC`,
  )
    .bind(user.id)
    .all<ProfilePhotoRecord>()
  const city = data.cityId ? await getCityDetails(data.cityId, context.env) : null
  return context.json({
    currentStep: row.currentStep,
    data,
    photoCount: photoCount?.count ?? 0,
    photos: photoRows.results.map((photo) => ({
      ...photo,
      url: `/api/onboarding/photos/${encodeURIComponent(photo.id)}`,
      thumbnailUrl: `/api/onboarding/photos/${encodeURIComponent(photo.id)}?size=thumbnail`,
    })),
    city: city ?? null,
  })
})

onboardingRoutes.put('/:step', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to continue onboarding.' }, 401)
  if (user.status !== 'pending')
    return context.json({ error: 'This profile is not editable.' }, 409)

  const parsedStep = onboardingStepSchema.safeParse(context.req.param('step'))
  if (!parsedStep.success)
    return context.json({ error: 'That onboarding step does not exist.' }, 404)
  const step = parsedStep.data
  const row = await ensureDraft(user.id, context.env)
  let data = readDraft(row.draftJson)
  const db = drizzle(context.env.DB)

  if (step === 'dob') {
    const body = await jsonBodySchema(dobStepSchema)(context.req.raw)
    if (!body || !isValidDateOfBirth(body.dob)) {
      return context.json({ error: 'Enter a real date of birth that is not in the future.' }, 400)
    }
    if (!isAdultOnDate(body.dob)) {
      await context.env.DB.prepare('DELETE FROM users WHERE id = ? AND status = ?')
        .bind(user.id, 'pending')
        .run()
      context.header('Set-Cookie', clearSessionCookie())
      return context.json(
        { error: 'Cherry is only for adults 18 and older. This pending account was removed.' },
        403,
      )
    }
    data = { ...data, dob: body.dob }
  } else {
    if (
      !hasRequiredDraft(
        steps[steps.indexOf(step) - 1]!,
        data,
        await getPhotoCount(user.id, context.env),
      )
    ) {
      return context.json({ error: 'Finish the previous onboarding step first.' }, 409)
    }
    if (step === 'location') {
      const body = await jsonBodySchema(locationStepSchema)(context.req.raw)
      if (!body) return context.json({ error: 'Choose a city and distance unit.' }, 400)
      const city = await getCityDetails(body.cityId, context.env)
      if (!city) return context.json({ error: 'Choose a city from the location list.' }, 400)
      const countryNotice = countryNoticeFor(context.env, city.countryIso2)
      if (countryNotice) return context.json({ error: countryNotice }, 403)
      data = {
        ...data,
        cityId: city.id,
        countryIso2: city.countryIso2,
        stateId: city.stateId,
        cityName: city.name,
        countryName: city.countryName,
        stateName: city.stateName,
        distanceUnit: body.distanceUnit,
      }
    } else if (step === 'preferences') {
      const schema = preferencesStepSchema.extend({
        displayName: z.string().trim().min(1).max(80),
      })
      const body = await jsonBodySchema(schema)(context.req.raw)
      if (!body) return context.json({ error: 'Check your name and matching preferences.' }, 400)
      const maxDistanceKm =
        body.maxDistance === 'anywhere'
          ? 20000
          : body.maxDistance === 'same_country'
            ? 5000
            : body.maxDistance
      data = {
        ...data,
        displayName: body.displayName,
        genderChoice: body.gender,
        gender:
          body.gender === 'self_describe' ? `self_describe:${body.genderDescription}` : body.gender,
        genderDescription: body.genderDescription,
        seekingGenders: body.seekingGenders,
        ageMin: body.ageMin,
        ageMax: body.ageMax,
        maxDistanceKm,
        maxDistanceOption: body.maxDistance,
        sameCountryOnly: body.maxDistance === 'same_country',
      }
    } else if (step === 'intent') {
      const body = await jsonBodySchema(intentStepSchema)(context.req.raw)
      if (!body) return context.json({ error: 'Choose an intention and availability.' }, 400)
      data = { ...data, ...body }
    } else if (step === 'vibe') {
      const body = await jsonBodySchema(vibeStepSchema)(context.req.raw)
      if (!body)
        return context.json({ error: 'Choose at least one vibe and check your boundaries.' }, 400)
      data = { ...data, ...body }
    } else if (step === 'photos') {
      const count = await getPhotoCount(user.id, context.env)
      if (count < PHOTO_MINIMUM || count > PHOTO_MAXIMUM) {
        return context.json({ error: 'Add 2 to 6 photos to continue.' }, 400)
      }
    } else {
      const body = await jsonBodySchema(
        reviewStepSchema.extend({ turnstileToken: z.string().min(1).max(4096) }),
      )(context.req.raw)
      if (!body) return context.json({ error: 'Write a short bio of up to 300 characters.' }, 400)
      let verified: boolean
      try {
        verified = await verifyTurnstile(
          context.env,
          body.turnstileToken,
          context.req.header('cf-connecting-ip'),
        )
      } catch (error) {
        if (error instanceof TurnstileUnavailableError) {
          return context.json({ error: error.message }, 503)
        }
        throw error
      }
      if (!verified)
        return context.json({ error: 'Complete the security check to finish setup.' }, 403)
      data = { ...data, bio: body.bio }
      const count = await getPhotoCount(user.id, context.env)
      if (!isComplete(data, count)) {
        return context.json(
          { error: 'Complete every required field and add at least 2 photos.' },
          400,
        )
      }
      await finalizeProfile(user.id, data, context.env)
      context.header('Set-Cookie', 'onboarding_complete=; Max-Age=0; Path=/; Secure; SameSite=Lax')
      return context.json({
        profileComplete: true,
        profile: await profileForUser(user.id, context.env),
      })
    }
  }

  onboardingDraftSchema.parse(data)
  const nextStep = getNextStep(step)
  await db
    .update(onboardingDrafts)
    .set({
      draftJson: JSON.stringify(data),
      currentStep: nextStep,
      updatedAt: Math.floor(Date.now() / 1000),
    })
    .where(eq(onboardingDrafts.userId, user.id))
  return context.json({ currentStep: nextStep, data })
})

onboardingRoutes.post('/photos', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to upload photos.' }, 401)
  if (user.status !== 'pending')
    return context.json({ error: 'Photos cannot be changed for this profile.' }, 409)
  const count = await getPhotoCount(user.id, context.env)
  if (count >= PHOTO_MAXIMUM) return context.json({ error: 'You can add up to 6 photos.' }, 400)
  const contentLength = Number(context.req.header('Content-Length') ?? 0)
  if (contentLength > MAX_UPLOAD_BYTES + 1024 * 1024) {
    return context.json({ error: 'Choose a photo under 8 MB.' }, 413)
  }
  let formData: FormData
  try {
    formData = await context.req.formData()
  } catch {
    return context.json({ error: 'Choose a valid photo file to upload.' }, 400)
  }
  const file = formData.get('photo')
  if (!(file instanceof File)) return context.json({ error: 'Choose a photo file to upload.' }, 400)
  if (file.size < 1 || file.size > MAX_UPLOAD_BYTES) {
    return context.json({ error: 'Choose a photo under 8 MB.' }, 413)
  }
  const mime = file.type.toLowerCase()
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
    return context.json({ error: 'Use a JPEG, PNG, or WebP photo.' }, 415)
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!magicBytesMatch(bytes, mime)) {
    return context.json({ error: 'The file contents do not match its image type.' }, 415)
  }

  let info: Awaited<ReturnType<ImagesBinding['info']>>
  try {
    info = await context.env.IMAGES.info(imageStream(bytes))
  } catch {
    return context.json({ error: 'This photo could not be decoded. Choose another image.' }, 400)
  }
  if (
    !('width' in info) ||
    !('height' in info) ||
    !info.width ||
    !info.height ||
    info.width * info.height > MAX_IMAGE_PIXELS
  ) {
    return context.json({ error: 'This image has unsupported dimensions.' }, 400)
  }
  const reportedMime = info.format.toLowerCase()
  const compatibleFormat =
    (mime === 'image/jpeg' && ['image/jpeg', 'jpeg', 'jpg'].includes(reportedMime)) ||
    (mime === 'image/png' && ['image/png', 'png'].includes(reportedMime)) ||
    (mime === 'image/webp' && ['image/webp', 'webp'].includes(reportedMime))
  if (!compatibleFormat)
    return context.json({ error: 'The file contents do not match its image type.' }, 415)

  const scale = Math.min(1, 1080 / Math.max(info.width, info.height))
  const width = Math.max(1, Math.round(info.width * scale))
  const height = Math.max(1, Math.round(info.height * scale))
  const photoId = createUlid()
  const key = `users/${user.id}/photos/${photoId}.webp`
  const thumbnailKey = `users/${user.id}/photos/${photoId}.thumb.webp`
  const normalized = await context.env.IMAGES.input(imageStream(bytes))
    .transform({ width: 1080, height: 1080, fit: 'scale-down' })
    .output({ format: 'image/webp', quality: 82 })
  const thumbnail = await context.env.IMAGES.input(imageStream(bytes))
    .transform({ width: 320, height: 400, fit: 'cover' })
    .output({ format: 'image/webp', quality: 78 })
  const normalizedBytes = await new Response(normalized.image()).arrayBuffer()
  const thumbnailBytes = await new Response(thumbnail.image()).arrayBuffer()
  const now = Math.floor(Date.now() / 1000)
  let moderationStatus: ModerationStatus

  try {
    await context.env.MEDIA.put(key, normalizedBytes, {
      httpMetadata: { contentType: 'image/webp', cacheControl: 'private, max-age=300' },
    })
    await context.env.MEDIA.put(thumbnailKey, thumbnailBytes, {
      httpMetadata: { contentType: 'image/webp', cacheControl: 'private, max-age=300' },
    })
    moderationStatus = await createModerationProvider().review(new Uint8Array(normalizedBytes))
    await context.env.DB.prepare(
      `INSERT INTO photos (id, user_id, r2_key, position, width, height, moderation_status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(photoId, user.id, key, count, width, height, moderationStatus, now)
      .run()
  } catch (error) {
    await Promise.all([context.env.MEDIA.delete(key), context.env.MEDIA.delete(thumbnailKey)])
    throw error
  }
  return context.json(
    {
      photo: {
        id: photoId,
        position: count,
        width,
        height,
        moderationStatus,
        url: `/api/onboarding/photos/${encodeURIComponent(photoId)}`,
        thumbnailUrl: `/api/onboarding/photos/${encodeURIComponent(photoId)}?size=thumbnail`,
      },
      photoCount: count + 1,
    },
    201,
  )
})

onboardingRoutes.get('/photos/:photoId', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to view this photo.' }, 401)
  const photo = await context.env.DB.prepare(
    `SELECT ph.r2_key AS r2Key, ph.user_id AS ownerId, ph.moderation_status AS moderationStatus
     FROM photos ph
     INNER JOIN users owner ON owner.id = ph.user_id
     LEFT JOIN preferences pref ON pref.user_id = owner.id
     WHERE ph.id = ? AND (
       ph.user_id = ? OR (
         ph.moderation_status = 'approved'
         AND owner.status = 'active' AND owner.safety_hold_at IS NULL
         AND EXISTS (
           SELECT 1 FROM profiles completed
           WHERE completed.user_id = owner.id AND completed.onboarding_done_at IS NOT NULL
         )
         AND (
           EXISTS (
             SELECT 1 FROM feed_queue fq
             WHERE fq.user_id = ? AND fq.candidate_id = owner.id
           )
           OR EXISTS (
             SELECT 1 FROM matches m
             WHERE m.unmatched_at IS NULL
               AND ((m.user_a = ? AND m.user_b = owner.id) OR (m.user_b = ? AND m.user_a = owner.id))
           )
         )
         AND NOT EXISTS (
           SELECT 1 FROM blocks b
           WHERE (b.blocker_id = ? AND b.blocked_id = owner.id)
              OR (b.blocker_id = owner.id AND b.blocked_id = ?)
         )
         AND (pref.visibility != 'hidden')
         AND (pref.visibility != 'liked_only' OR EXISTS (
           SELECT 1 FROM swipes liked
           WHERE liked.actor_id = owner.id AND liked.target_id = ? AND liked.action IN ('like', 'super')
         ))
       )
     )
     LIMIT 1`,
  )
    .bind(
      context.req.param('photoId'),
      user.id,
      user.id,
      user.id,
      user.id,
      user.id,
      user.id,
      user.id,
    )
    .first<{ r2Key: string; ownerId: string; moderationStatus: string }>()
  if (!photo) return context.json({ error: 'That photo is not available.' }, 404)
  const thumbnail = context.req.query('size') === 'thumbnail'
  const object = await context.env.MEDIA.get(
    thumbnail ? photo.r2Key.replace(/\.webp$/, '.thumb.webp') : photo.r2Key,
  )
  if (!object) throw new Error('The photo record exists but its private image is missing.')
  return new Response(object.body, {
    headers: {
      'Content-Type': object.httpMetadata?.contentType ?? 'image/webp',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
    },
  })
})

onboardingRoutes.delete('/photos/:photoId', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to remove this photo.' }, 401)
  if (user.status !== 'pending')
    return context.json({ error: 'Photos cannot be changed for this profile.' }, 409)
  const [photo] = await drizzle(context.env.DB)
    .select()
    .from(photos)
    .where(and(eq(photos.id, context.req.param('photoId')), eq(photos.userId, user.id)))
    .limit(1)
  if (!photo) return context.json({ error: 'That photo is not available.' }, 404)
  await context.env.DB.prepare('DELETE FROM photos WHERE id = ? AND user_id = ?')
    .bind(photo.id, user.id)
    .run()
  await Promise.all([
    context.env.MEDIA.delete(photo.r2Key),
    context.env.MEDIA.delete(photo.r2Key.replace(/\.webp$/, '.thumb.webp')),
  ])
  await context.env.DB.prepare(
    `UPDATE photos SET position = position - 1 WHERE user_id = ? AND position > ?`,
  )
    .bind(user.id, photo.position)
    .run()
  return context.json({ ok: true, photoCount: await getPhotoCount(user.id, context.env) })
})

onboardingRoutes.get('/profile', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to view your profile.' }, 401)
  const profile = await profileForUser(user.id, context.env)
  if (!profile) return context.json({ error: 'Finish onboarding to preview your profile.' }, 404)
  return context.json({ profile })
})

async function getPhotoCount(userId: string, env: Env): Promise<number> {
  const count = await env.DB.prepare('SELECT COUNT(*) AS count FROM photos WHERE user_id = ?')
    .bind(userId)
    .first<{ count: number }>()
  return count?.count ?? 0
}

function isComplete(data: OnboardingDraft, photoCount: number): boolean {
  return Boolean(
    data.displayName?.trim() &&
    data.dob &&
    isValidDateOfBirth(data.dob) &&
    isAdultOnDate(data.dob) &&
    data.cityId &&
    data.distanceUnit &&
    data.gender &&
    data.seekingGenders?.length &&
    Number.isInteger(data.ageMin) &&
    Number.isInteger(data.ageMax) &&
    Number.isInteger(data.maxDistanceKm) &&
    data.intent &&
    Number.isInteger(data.availabilityMask) &&
    data.vibeTags?.length &&
    data.bio?.trim() &&
    photoCount >= PHOTO_MINIMUM,
  )
}

async function finalizeProfile(userId: string, data: OnboardingDraft, env: Env) {
  if (!data.cityId || !data.dob || !data.gender || !data.displayName) {
    throw new Error('The completed onboarding draft is missing required profile data.')
  }
  const city = await getCityDetails(data.cityId, env)
  if (!city) throw new Error('The selected city is no longer available.')
  const now = Math.floor(Date.now() / 1000)
  const latCoarse = city.lat === null ? null : Math.round(city.lat * 100) / 100
  const lngCoarse = city.lng === null ? null : Math.round(city.lng * 100) / 100
  const distanceUnit = data.distanceUnit ?? city.defaultDistanceUnit
  const finalLat = latCoarse
  const finalLng = lngCoarse
  const geohash6 = finalLat === null || finalLng === null ? null : encodeGeohash(finalLat, finalLng)
  const maxDistanceKm = data.maxDistanceKm ?? 20000
  const batch = [
    env.DB.prepare(
      `INSERT INTO profiles
       (user_id, display_name, dob, gender, bio, language_codes, country_code, state_id, city_id,
        lat_coarse, lng_coarse, geohash6, timezone, distance_unit, onboarding_step, onboarding_done_at)
       VALUES (?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?, ?, 7, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         display_name = excluded.display_name, dob = excluded.dob, gender = excluded.gender,
         bio = excluded.bio, country_code = excluded.country_code, state_id = excluded.state_id,
         city_id = excluded.city_id, lat_coarse = excluded.lat_coarse, lng_coarse = excluded.lng_coarse,
         geohash6 = excluded.geohash6, timezone = excluded.timezone, distance_unit = excluded.distance_unit,
         onboarding_step = excluded.onboarding_step, onboarding_done_at = excluded.onboarding_done_at`,
    ).bind(
      userId,
      data.displayName,
      data.dob,
      data.gender,
      data.bio ?? '',
      city.countryIso2,
      city.stateId,
      city.id,
      finalLat,
      finalLng,
      geohash6,
      city.timezone,
      distanceUnit,
      now,
    ),
    env.DB.prepare(
      `INSERT INTO preferences
       (user_id, seeking_genders, age_min, age_max, max_distance_km, same_country_only, intent,
        intent_note, availability_mask, vibe_tags, dealbreakers)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         seeking_genders = excluded.seeking_genders, age_min = excluded.age_min, age_max = excluded.age_max,
         max_distance_km = excluded.max_distance_km, same_country_only = excluded.same_country_only,
         intent = excluded.intent, intent_note = excluded.intent_note,
         availability_mask = excluded.availability_mask, vibe_tags = excluded.vibe_tags,
         dealbreakers = excluded.dealbreakers`,
    ).bind(
      userId,
      JSON.stringify(data.seekingGenders ?? []),
      data.ageMin ?? 18,
      data.ageMax ?? 99,
      maxDistanceKm,
      data.sameCountryOnly ? 1 : 0,
      data.intent ?? 'flexible',
      data.intentNote ?? '',
      data.availabilityMask ?? 0,
      JSON.stringify(data.vibeTags ?? []),
      JSON.stringify(data.dealbreakers ?? []),
    ),
    env.DB.prepare(
      "UPDATE users SET status = 'active', last_active_at = ? WHERE id = ? AND status = 'pending'",
    ).bind(now, userId),
    env.DB.prepare(
      "UPDATE onboarding_drafts SET current_step = 'complete', draft_json = ?, updated_at = ? WHERE user_id = ?",
    ).bind(JSON.stringify(data), now, userId),
  ]
  await env.DB.batch(batch)
}
