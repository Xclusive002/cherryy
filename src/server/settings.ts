import { Hono } from 'hono'
import { z } from 'zod'
import {
  dealbreakerTags,
  intentStepSchema,
  preferencesStepSchema,
  reviewStepSchema,
  vibeTags,
} from '../shared/onboarding'
import { distanceUnitSchema, visibilitySchema } from '../shared/enums'
import { sha256Hex } from './auth-helpers'
import { isAdultOnDate, isValidDateOfBirth, createUlid } from './auth-helpers'
import type { Env } from './env'
import type { AuthUser } from './session'
import { countryNoticeFor } from './trust-safety'
import { getCurrentPlanCode } from './monetization/entitlements'

export const settingsRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser | null } }>()

const profileSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80),
    bio: reviewStepSchema.shape.bio,
    cityId: z.string().min(1).max(64),
    distanceUnit: distanceUnitSchema,
    gender: preferencesStepSchema.shape.gender,
    genderDescription: z.string().trim().min(1).max(40).optional(),
    seekingGenders: preferencesStepSchema.shape.seekingGenders,
    ageMin: preferencesStepSchema.shape.ageMin,
    ageMax: preferencesStepSchema.shape.ageMax,
    maxDistance: preferencesStepSchema.shape.maxDistance,
    intent: intentStepSchema.shape.intent,
    intentNote: intentStepSchema.shape.intentNote,
    availabilityMask: intentStepSchema.shape.availabilityMask,
    vibeTags: z.array(z.enum(vibeTags)).min(1).max(vibeTags.length),
    dealbreakers: z.array(z.enum(dealbreakerTags)).max(dealbreakerTags.length),
    visibility: visibilitySchema,
  })
  .refine((value) => value.ageMax >= value.ageMin, {
    path: ['ageMax'],
    message: 'Maximum age must be at least the minimum age.',
  })
  .refine(
    (value) =>
      (value.gender === 'self_describe' && Boolean(value.genderDescription?.trim())) ||
      (value.gender !== 'self_describe' && value.genderDescription === undefined),
    { path: ['genderDescription'], message: 'Describe your gender to continue.' },
  )

const settingsSchema = z.object({
  pauseChatAllowed: z.boolean(),
  notifyNewMatches: z.boolean(),
  notifyNewMessages: z.boolean(),
})

const pauseSchema = z.object({
  paused: z.boolean(),
  allowChat: z.boolean(),
})

const updateTravelSchema = z.object({
  cityId: z.string().min(1).max(64),
  expiresAt: z.number().int().positive(),
})

const exportTokenSchema = z
  .string()
  .min(32)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/)

interface CitySettingsRow {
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
}

function getUser(context: { get(name: 'user'): AuthUser | null }) {
  return context.get('user')
}

settingsRoutes.get('/privacy', (context) =>
  context.json({
    title: 'What Cherryy stores',
    items: [
      'Your account uses your email address and a securely stored password.',
      'Your profile includes your display name, age derived from your private date of birth, photos, bio and preferences.',
      'Your selected city and coordinates rounded to about a kilometre are used for discovery. Precise browser coordinates are not stored.',
      'Your messages are stored so you and your match can read the conversation.',
      'You can request a private data export or queue permanent account deletion from Settings.',
    ],
  }),
)

settingsRoutes.get('/', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to manage your settings.' }, 401)

  const [profile, preferences, settings, travel, blocked] = await Promise.all([
    context.env.DB.prepare(
      `SELECT p.display_name AS displayName, p.dob, p.gender, p.bio,
        p.distance_unit AS distanceUnit, p.city_id AS cityId, p.country_code AS countryCode,
        p.state_id AS stateId, p.timezone, p.onboarding_done_at AS onboardingDoneAt,
        c.name AS cityName, c.country_id AS countryId, c.lat, c.lng,
        s.name AS stateName, co.name AS countryName,
        co.default_distance_unit AS defaultDistanceUnit
       FROM profiles p
       LEFT JOIN cities c ON c.id = p.city_id
       LEFT JOIN states s ON s.id = p.state_id
       LEFT JOIN countries co ON co.iso2 = p.country_code
       WHERE p.user_id = ? LIMIT 1`,
    )
      .bind(user.id)
      .first<Record<string, unknown> & { countryCode: string }>(),
    context.env.DB.prepare(
      `SELECT pr.seeking_genders AS seekingGenders, pr.age_min AS ageMin, pr.age_max AS ageMax,
        pr.max_distance_km AS maxDistanceKm, pr.same_country_only AS sameCountryOnly,
        pr.intent, pr.intent_note AS intentNote, pr.availability_mask AS availabilityMask,
        pr.vibe_tags AS vibeTags, pr.dealbreakers, pr.visibility,
        pr.can_host AS canHost
       FROM preferences pr WHERE pr.user_id = ? LIMIT 1`,
    )
      .bind(user.id)
      .first<Record<string, unknown>>(),
    context.env.DB.prepare(
      `SELECT pause_chat_allowed AS pauseChatAllowed, notify_new_matches AS notifyNewMatches,
        notify_new_messages AS notifyNewMessages
       FROM account_settings WHERE user_id = ? LIMIT 1`,
    )
      .bind(user.id)
      .first<Record<string, unknown>>(),
    context.env.DB.prepare(
      `SELECT tl.city_id AS cityId, tl.expires_at AS expiresAt, c.name AS cityName,
        c.state_id AS stateId, s.name AS stateName, tl.country_id AS countryId,
        co.iso2 AS countryIso2, co.name AS countryName, co.default_distance_unit AS defaultDistanceUnit,
        c.lat, c.lng, c.timezone, c.population
       FROM travel_locations tl
       INNER JOIN cities c ON c.id = tl.city_id
       INNER JOIN countries co ON co.id = tl.country_id
       LEFT JOIN states s ON s.id = c.state_id
       WHERE tl.user_id = ? AND tl.expires_at > ? LIMIT 1`,
    )
      .bind(user.id, Math.floor(Date.now() / 1000))
      .first<Record<string, unknown>>(),
    context.env.DB.prepare(
      `SELECT b.blocked_id AS userId, p.display_name AS displayName,
        c.name AS cityName, co.name AS countryName
       FROM blocks b
       LEFT JOIN profiles p ON p.user_id = b.blocked_id
       LEFT JOIN cities c ON c.id = p.city_id
       LEFT JOIN countries co ON co.iso2 = p.country_code
       WHERE b.blocker_id = ? ORDER BY b.created_at DESC LIMIT 200`,
    )
      .bind(user.id)
      .all(),
  ])
  const parsedPreferences = parseJsonFields(preferences, [
    'seekingGenders',
    'vibeTags',
    'dealbreakers',
  ])
  const activeTravel = travel
    ? {
        id: String(travel.cityId),
        name: String(travel.cityName),
        stateId: travel.stateId ? String(travel.stateId) : null,
        stateName: travel.stateName ? String(travel.stateName) : null,
        countryId: String(travel.countryId),
        countryIso2: String(travel.countryIso2),
        countryName: String(travel.countryName),
        defaultDistanceUnit:
          travel.defaultDistanceUnit === 'mi' ? ('mi' as const) : ('km' as const),
        lat: null,
        lng: null,
        timezone: typeof travel.timezone === 'string' ? travel.timezone : null,
        population: null,
        expiresAt: Number(travel.expiresAt),
      }
    : null
  return context.json({
    profile: profile
      ? {
          displayName: profile.displayName,
          gender: profile.gender,
          bio: profile.bio,
          distanceUnit: profile.distanceUnit,
          cityId: profile.cityId,
          countryCode: profile.countryCode,
          stateId: profile.stateId,
          timezone: profile.timezone,
          age: ageFromDob(String(profile.dob)),
          city: profile.cityId
            ? {
                id: profile.cityId,
                name: profile.cityName,
                stateId: profile.stateId,
                stateName: profile.stateName,
                countryId: profile.countryId,
                countryIso2: profile.countryCode,
                countryName: profile.countryName,
                defaultDistanceUnit: profile.defaultDistanceUnit === 'mi' ? 'mi' : 'km',
                lat: null,
                lng: null,
                timezone: profile.timezone,
                population: null,
              }
            : null,
          countryNotice: countryNoticeFor(context.env, profile.countryCode),
        }
      : null,
    preferences: parsedPreferences,
    account: {
      ...settingsDefaults(settings),
      status: user.status,
      paused: Boolean(
        await context.env.DB.prepare('SELECT discovery_paused_at FROM users WHERE id = ?')
          .bind(user.id)
          .first<{ discovery_paused_at: number | null }>()
          .then((row) => row?.discovery_paused_at),
      ),
    },
    travel: activeTravel,
    blockedUsers: blocked.results,
  })
})

settingsRoutes.put('/profile', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to edit your profile.' }, 401)
  const body = profileSchema.safeParse(await context.req.json().catch(() => null))
  if (!body.success)
    return context.json(
      { error: 'Check the profile fields and try again.', issues: body.error.issues },
      400,
    )
  const profile = await context.env.DB.prepare('SELECT dob FROM profiles WHERE user_id = ? LIMIT 1')
    .bind(user.id)
    .first<{ dob: string }>()
  if (!profile || !isValidDateOfBirth(profile.dob) || !isAdultOnDate(profile.dob)) {
    return context.json({ error: 'A verified adult profile is required to make edits.' }, 403)
  }
  if (body.data.visibility === 'hidden' && (await getCurrentPlanCode(user.id)) === 'free') {
    return context.json(
      { error: 'Incognito visibility is a Plus feature. Upgrade to hide your profile.' },
      403,
    )
  }
  const city = await context.env.DB.prepare(
    `SELECT c.id, c.name, c.state_id AS stateId, s.name AS stateName,
      c.country_id AS countryId, co.iso2 AS countryIso2, co.name AS countryName,
      co.default_distance_unit AS defaultDistanceUnit, c.lat, c.lng, c.timezone
     FROM cities c
     INNER JOIN countries co ON co.id = c.country_id
     LEFT JOIN states s ON s.id = c.state_id
     WHERE c.id = ? LIMIT 1`,
  )
    .bind(body.data.cityId)
    .first<CitySettingsRow>()
  if (!city) return context.json({ error: 'Choose a city from the location list.' }, 400)
  const notice = countryNoticeFor(context.env, city.countryIso2)
  if (notice) return context.json({ error: notice }, 403)

  const lat = city.lat === null ? null : Math.round(city.lat * 100) / 100
  const lng = city.lng === null ? null : Math.round(city.lng * 100) / 100
  const maxDistanceKm =
    body.data.maxDistance === 'anywhere'
      ? 20000
      : body.data.maxDistance === 'same_country'
        ? 5000
        : body.data.maxDistance
  const gender =
    body.data.gender === 'self_describe'
      ? `self_describe:${body.data.genderDescription}`
      : body.data.gender

  const profileUpdate = context.env.DB.prepare(
    `UPDATE profiles SET display_name = ?, bio = ?, gender = ?, country_code = ?,
      state_id = ?, city_id = ?, lat_coarse = ?, lng_coarse = ?, geohash6 = ?,
      timezone = ?, distance_unit = ? WHERE user_id = ? AND onboarding_done_at IS NOT NULL`,
  ).bind(
    body.data.displayName,
    body.data.bio,
    gender,
    city.countryIso2,
    city.stateId,
    city.id,
    lat,
    lng,
    geohash6(lat, lng),
    city.timezone,
    body.data.distanceUnit,
    user.id,
  )
  const preferencesUpdate = context.env.DB.prepare(
    `UPDATE preferences SET seeking_genders = ?, age_min = ?, age_max = ?,
      max_distance_km = ?, same_country_only = ?, intent = ?, intent_note = ?,
      availability_mask = ?, vibe_tags = ?, dealbreakers = ?, visibility = ?
     WHERE user_id = ?`,
  ).bind(
    JSON.stringify(body.data.seekingGenders),
    body.data.ageMin,
    body.data.ageMax,
    maxDistanceKm,
    body.data.maxDistance === 'same_country' ? 1 : 0,
    body.data.intent,
    body.data.intentNote ?? '',
    body.data.availabilityMask,
    JSON.stringify(body.data.vibeTags),
    JSON.stringify(body.data.dealbreakers),
    body.data.visibility,
    user.id,
  )
  const [profileResult, preferenceResult] = await context.env.DB.batch([
    profileUpdate,
    preferencesUpdate,
  ])
  if (!profileResult?.meta.changes || !preferenceResult?.meta.changes) {
    return context.json({ error: 'Your profile could not be updated. Refresh and try again.' }, 409)
  }
  await context.env.DB.prepare('DELETE FROM feed_queue WHERE user_id = ? OR candidate_id = ?')
    .bind(user.id, user.id)
    .run()
  return context.json({ ok: true })
})

settingsRoutes.put('/account', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to change account settings.' }, 401)
  const body = settingsSchema.safeParse(await context.req.json().catch(() => null))
  if (!body.success) return context.json({ error: 'Choose valid account settings.' }, 400)
  const now = Math.floor(Date.now() / 1000)
  await context.env.DB.prepare(
    `INSERT INTO account_settings
       (user_id, pause_chat_allowed, notify_new_matches, notify_new_messages, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       pause_chat_allowed = excluded.pause_chat_allowed,
       notify_new_matches = excluded.notify_new_matches,
       notify_new_messages = excluded.notify_new_messages,
       updated_at = excluded.updated_at`,
  )
    .bind(
      user.id,
      Number(body.data.pauseChatAllowed),
      Number(body.data.notifyNewMatches),
      Number(body.data.notifyNewMessages),
      now,
    )
    .run()
  return context.json({ ok: true })
})

settingsRoutes.put('/pause', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to change visibility.' }, 401)
  const body = pauseSchema.safeParse(await context.req.json().catch(() => null))
  if (!body.success) return context.json({ error: 'Choose how pausing should work.' }, 400)
  const now = Math.floor(Date.now() / 1000)
  await context.env.DB.batch([
    context.env.DB.prepare('UPDATE users SET discovery_paused_at = ? WHERE id = ?').bind(
      body.data.paused ? now : null,
      user.id,
    ),
    context.env.DB.prepare(
      `INSERT INTO account_settings (user_id, pause_chat_allowed, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         pause_chat_allowed = excluded.pause_chat_allowed, updated_at = excluded.updated_at`,
    ).bind(user.id, Number(body.data.allowChat), now),
    context.env.DB.prepare('DELETE FROM feed_queue WHERE user_id = ? OR candidate_id = ?').bind(
      user.id,
      user.id,
    ),
  ])
  if (body.data.paused && !body.data.allowChat) {
    const activeMatches = await context.env.DB.prepare(
      'SELECT id FROM matches WHERE unmatched_at IS NULL AND (user_a = ? OR user_b = ?)',
    )
      .bind(user.id, user.id)
      .all<{ id: string }>()
    for (const match of activeMatches.results) {
      const room = context.env.REALTIME.forMatch(match.id)
      const response = await room.fetch('https://chat.internal/_internal/close', {
        method: 'POST',
      })
      if (!response.ok)
        return context.json({ error: 'Your active chats could not be paused.' }, 503)
    }
  }
  return context.json({ ok: true, paused: body.data.paused, allowChat: body.data.allowChat })
})

settingsRoutes.put('/travel-location', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to set travel mode.' }, 401)
  const body = updateTravelSchema.safeParse(await context.req.json().catch(() => null))
  if (!body.success) return context.json({ error: 'Choose a city and end date.' }, 400)
  const now = Math.floor(Date.now() / 1000)
  const maxExpiry = now + 30 * 24 * 60 * 60
  if (body.data.expiresAt <= now || body.data.expiresAt > maxExpiry)
    return context.json({ error: 'Choose an end date within the next 30 days.' }, 400)
  const city = await context.env.DB.prepare(
    `SELECT id, country_id AS countryId, (SELECT iso2 FROM countries WHERE id = cities.country_id) AS countryIso2
     FROM cities WHERE id = ? LIMIT 1`,
  )
    .bind(body.data.cityId)
    .first<{ id: string; countryId: string; countryIso2: string }>()
  if (!city) return context.json({ error: 'Choose a city from the location list.' }, 400)
  const notice = countryNoticeFor(context.env, city.countryIso2)
  if (notice) return context.json({ error: notice }, 403)
  await context.env.DB.prepare(
    `INSERT INTO travel_locations (user_id, city_id, country_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       city_id = excluded.city_id, country_id = excluded.country_id,
       created_at = excluded.created_at, expires_at = excluded.expires_at`,
  )
    .bind(user.id, city.id, city.countryId, now, body.data.expiresAt)
    .run()
  await context.env.DB.prepare('DELETE FROM feed_queue WHERE user_id = ?').bind(user.id).run()
  return context.json({ ok: true, expiresAt: body.data.expiresAt })
})

settingsRoutes.delete('/travel-location', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to turn off travel mode.' }, 401)
  await context.env.DB.prepare('DELETE FROM travel_locations WHERE user_id = ?').bind(user.id).run()
  await context.env.DB.prepare('DELETE FROM feed_queue WHERE user_id = ?').bind(user.id).run()
  return context.json({ ok: true })
})

settingsRoutes.delete('/blocked-users/:userId', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to manage blocked people.' }, 401)
  const targetId = z.string().min(1).max(64).safeParse(context.req.param('userId'))
  if (!targetId.success) return context.json({ error: 'This profile is not available.' }, 404)
  await context.env.DB.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?')
    .bind(user.id, targetId.data)
    .run()
  return context.json({ ok: true })
})

settingsRoutes.post('/logout-all', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to sign out everywhere.' }, 401)
  await context.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id).run()
  context.header('Set-Cookie', 'cherry_session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax')
  return context.json({ ok: true })
})

settingsRoutes.post('/export', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to request your data.' }, 401)
  const active = await context.env.DB.prepare(
    "SELECT id FROM account_jobs WHERE user_id = ? AND type = 'export' AND status IN ('queued','processing') LIMIT 1",
  )
    .bind(user.id)
    .first()
  if (active) return context.json({ error: 'A data export is already being prepared.' }, 409)
  const jobId = createUlid()
  await context.env.DB.prepare(
    `INSERT INTO account_jobs (id, user_id, type, status, created_at)
     VALUES (?, ?, 'export', 'queued', ?)`,
  )
    .bind(jobId, user.id, Math.floor(Date.now() / 1000))
    .run()
  await context.env.CHERRY_JOBS.send({ type: 'account-export', jobId, userId: user.id })
  return context.json({ ok: true, jobId }, 202)
})

settingsRoutes.post('/delete', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to delete your account.' }, 401)
  const body = z
    .object({ confirmation: z.literal('DELETE') })
    .safeParse(await context.req.json().catch(() => null))
  if (!body.success) return context.json({ error: 'Type DELETE to confirm account removal.' }, 400)
  const active = await context.env.DB.prepare(
    "SELECT id FROM account_jobs WHERE user_id = ? AND type = 'delete' AND status IN ('queued','processing') LIMIT 1",
  )
    .bind(user.id)
    .first()
  if (active) return context.json({ ok: true, queued: true }, 202)
  const jobId = createUlid()
  const now = Math.floor(Date.now() / 1000)
  await context.env.DB.batch([
    context.env.DB.prepare(
      `INSERT INTO account_jobs (id, user_id, type, status, created_at)
       VALUES (?, ?, 'delete', 'queued', ?)`,
    ).bind(jobId, user.id, now),
    context.env.DB.prepare(
      "UPDATE users SET status = 'deleted', discovery_paused_at = ? WHERE id = ?",
    ).bind(now, user.id),
    context.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
  ])
  await context.env.CHERRY_JOBS.send({ type: 'account-delete', jobId, userId: user.id })
  context.header('Set-Cookie', 'cherry_session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax')
  return context.json({ ok: true, queued: true }, 202)
})

settingsRoutes.get('/export/:token', async (context) => {
  const token = exportTokenSchema.safeParse(context.req.param('token'))
  if (!token.success) return context.json({ error: 'This export link is invalid or expired.' }, 404)
  const record = await context.env.DB.prepare(
    'SELECT object_key AS objectKey, expires_at AS expiresAt FROM account_exports WHERE token_hash = ? LIMIT 1',
  )
    .bind(await sha256Hex(token.data))
    .first<{ objectKey: string; expiresAt: number }>()
  if (!record || record.expiresAt <= Math.floor(Date.now() / 1000))
    return context.json({ error: 'This export link is invalid or expired.' }, 404)
  const file = await context.env.STORAGE.get(record.objectKey)
  if (!file) return context.json({ error: 'This export is no longer available.' }, 404)
  context.header('Content-Type', 'application/zip')
  context.header('Content-Disposition', 'attachment; filename="cherry-data-export.zip"')
  context.header('Cache-Control', 'private, no-store')
  context.header('X-Content-Type-Options', 'nosniff')
  return context.body(file.body)
})

function settingsDefaults(settings: Record<string, unknown> | null) {
  return {
    pauseChatAllowed:
      settings?.pauseChatAllowed === undefined ? true : Boolean(settings.pauseChatAllowed),
    notifyNewMatches:
      settings?.notifyNewMatches === undefined ? true : Boolean(settings.notifyNewMatches),
    notifyNewMessages:
      settings?.notifyNewMessages === undefined ? true : Boolean(settings.notifyNewMessages),
  }
}

function parseJsonFields(
  value: Record<string, unknown> | null,
  keys: readonly string[],
): Record<string, unknown> | null {
  if (!value) return null
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      keys.includes(key) && typeof item === 'string' ? parseJsonArray(item) : item,
    ]),
  )
}

function parseJsonArray(value: string): unknown[] {
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function ageFromDob(dob: string): number {
  const today = new Date()
  const date = new Date(`${dob}T00:00:00Z`)
  let age = today.getUTCFullYear() - date.getUTCFullYear()
  if (
    today.getUTCMonth() < date.getUTCMonth() ||
    (today.getUTCMonth() === date.getUTCMonth() && today.getUTCDate() < date.getUTCDate())
  ) {
    age -= 1
  }
  return age
}

function geohash6(lat: number | null, lng: number | null): string | null {
  if (lat === null || lng === null) return null
  const alphabet = '0123456789bcdefghjkmnpqrstuvwxyz'
  const latRange: [number, number] = [-90, 90]
  const lngRange: [number, number] = [-180, 180]
  let even = true
  let bits = 0
  let value = 0
  let hash = ''
  while (hash.length < 6) {
    const range = even ? lngRange : latRange
    const coordinate = even ? lng : lat
    const middle = (range[0] + range[1]) / 2
    value <<= 1
    if (coordinate >= middle) {
      value |= 1
      range[0] = middle
    } else {
      range[1] = middle
    }
    even = !even
    bits += 1
    if (bits === 5) {
      hash += alphabet[value]!
      bits = 0
      value = 0
    }
  }
  return hash
}
