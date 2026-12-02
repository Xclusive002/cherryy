import { Hono } from 'hono'
import { z } from 'zod'
import type { Env } from './env'
import type { AuthUser, AppContext } from './session'
import { buildCandidatePool, loadMatchUser } from './matching/candidates'
import { matchFeatures } from './matching/features'
import { finalScore } from './matching/score'
import { topReasons } from './matching/explain'
import { rankCandidates } from './matching/rank'
import { normalizeMatchPair } from './matching/pair'
import { matchingConfig } from './matching/config'
import { createUlid } from './auth-helpers'
import {
  ageOnDate,
  serializePhotos,
  serializeProfile,
  type ProfileRecord,
  type ProfilePhotoRecord,
} from './profile-serializer'
import { distanceBand, haversineKm } from '../shared/geo'
import { countryNoticeFor } from './trust-safety'

export const matchingRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser | null } }>()

const swipeSchema = z.object({
  targetId: z.string().min(1).max(64),
  action: z.enum(['like', 'pass', 'super']),
})

function getUser(context: AppContext): AuthUser | null {
  return context.get('user')
}

function localDay(nowSeconds: number, timezone: string | null): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone ?? 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(nowSeconds * 1000))
  } catch {
    return new Date(nowSeconds * 1000).toISOString().slice(0, 10)
  }
}

async function rebuildQueue(
  env: Env,
  userId: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<void> {
  const actor = await loadMatchUser(env, userId, nowSeconds)
  if (!actor) return
  const candidates = await buildCandidatePool(env, actor, matchingConfig.candidateLimit, nowSeconds)
  const scored = candidates.map((candidate) => {
    const features = matchFeatures(actor, candidate, nowSeconds)
    return {
      candidate,
      features,
      score: finalScore(actor, candidate, features, nowSeconds),
      reasons: [] as string[],
    }
  })
  const ranked = rankCandidates(
    scored.map((entry) => ({
      ...entry,
      reasons: topReasons(actor, entry.candidate, entry.features),
    })),
    `${userId}:${nowSeconds}`,
    matchingConfig.queueSize,
  )
  await env.DB.prepare('DELETE FROM feed_queue WHERE user_id = ?').bind(userId).run()
  for (const entry of ranked) {
    await env.DB.prepare(
      'INSERT INTO feed_queue (user_id, candidate_id, score, reasons, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, candidate_id) DO UPDATE SET score=excluded.score, reasons=excluded.reasons, created_at=excluded.created_at',
    )
      .bind(userId, entry.candidate.id, entry.score, JSON.stringify(entry.reasons), nowSeconds)
      .run()
  }
}

export async function rebuildUserFeed(env: Env, userId: string): Promise<void> {
  await rebuildQueue(env, userId)
}

async function serializedCandidate(env: Env, candidateId: string, viewerId: string) {
  const row = await env.DB.prepare(
    `
    SELECT p.user_id AS userId, p.display_name AS displayName,
           CASE WHEN u.email_verified = 1 THEN TRUE ELSE FALSE END AS emailVerified,
           p.dob, p.gender, p.bio,
           p.country_code AS countryCode, co.name AS countryName, s.name AS stateName,
           c.name AS cityName, p.timezone, p.distance_unit AS distanceUnit
    FROM profiles p
    INNER JOIN countries co ON co.iso2 = p.country_code
    INNER JOIN users u ON u.id = p.user_id AND u.status = 'active' AND u.safety_hold_at IS NULL
    LEFT JOIN states s ON s.id = p.state_id
    LEFT JOIN cities c ON c.id = p.city_id
    WHERE p.user_id = ? LIMIT 1
  `,
  )
    .bind(candidateId)
    .first<ProfileRecord>()
  if (!row) return null
  const photos = await env.DB.prepare(
    `
    SELECT id, storage_key AS storageKey, position, width, height,
           moderation_status AS moderationStatus, created_at AS createdAt
    FROM photos WHERE user_id = ? AND moderation_status = 'approved' ORDER BY position ASC
  `,
  )
    .bind(candidateId)
    .all<ProfilePhotoRecord>()
  return serializeProfile(row, photos.results, new Date(), viewerId)
}

matchingRoutes.get('/feed', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to view your feed.' }, 401)
  if (user.status !== 'active')
    return context.json({ error: 'Finish onboarding before viewing matches.' }, 403)
  const now = Math.floor(Date.now() / 1000)
  const actorForDay = await loadMatchUser(context.env, user.id, now)
  if (!actorForDay)
    return context.json({ error: 'Your profile is hidden during safety review.' }, 403)
  const countryNotice = countryNoticeFor(context.env, actorForDay.countryCode)
  if (countryNotice) return context.json({ error: countryNotice }, 403)
  const count = await context.env.DB.prepare(
    'SELECT COUNT(*) AS count FROM feed_queue WHERE user_id = ?',
  )
    .bind(user.id)
    .first<{ count: number }>()
  if ((count?.count ?? 0) < matchingConfig.rebuildThreshold) {
    await rebuildQueue(context.env, user.id, now)
  }
  const limitSchema = z.coerce.number().int().min(1).max(50)
  const parsedLimit = limitSchema.safeParse(context.req.query('limit') ?? '20')
  if (!parsedLimit.success) return context.json({ error: 'Limit must be between 1 and 50.' }, 400)
  const queue = await context.env.DB.prepare(
    `
    SELECT candidate_id AS candidateId, reasons
    FROM feed_queue WHERE user_id = ?
    ORDER BY score DESC, candidate_id ASC LIMIT ?
  `,
  )
    .bind(user.id, parsedLimit.data)
    .all<{ candidateId: string; reasons: string }>()

  const output = []
  for (const entry of queue.results) {
    const profile = await serializedCandidate(context.env, entry.candidateId, user.id)
    if (!profile) continue
    const candidate = await loadMatchUser(context.env, entry.candidateId, now)
    if (!candidate) continue
    let reasons: string[] = []
    try {
      const parsed = JSON.parse(entry.reasons)
      if (Array.isArray(parsed))
        reasons = parsed.filter((item): item is string => typeof item === 'string')
    } catch {
      reasons = []
    }
    const actorLocation = actorForDay
      ? actorForDay.travel && actorForDay.travel.expiresAt > now
        ? actorForDay.travel
        : { lat: actorForDay.lat, lng: actorForDay.lng }
      : null
    const candidateLocation =
      candidate.travel && candidate.travel.expiresAt > now
        ? candidate.travel
        : { lat: candidate.lat, lng: candidate.lng }
    const distanceKm =
      actorLocation?.lat !== null &&
      actorLocation?.lat !== undefined &&
      actorLocation.lng !== null &&
      actorLocation.lng !== undefined &&
      candidateLocation.lat !== null &&
      candidateLocation.lng !== null
        ? haversineKm(
            actorLocation.lat,
            actorLocation.lng,
            candidateLocation.lat,
            candidateLocation.lng,
          )
        : null
    output.push({
      ...profile,
      reasons,
      intent: candidate.intent,
      intentNote: candidate.intentNote,
      distanceBand:
        distanceKm === null
          ? 'Distance unavailable'
          : distanceBand(distanceKm, actorForDay?.distanceUnit ?? 'km'),
    })
    const exposureDay = localDay(now, candidate.timezone)
    await context.env.DB.prepare(
      `INSERT INTO user_signals (user_id, pref_vector, impressions_today, impressions_day, likes_sent_today, response_rate, updated_at)
      VALUES (?, '[]', 1, ?, 0, 0.5, ?) ON CONFLICT(user_id) DO UPDATE SET
      impressions_today = CASE WHEN impressions_day = ? THEN impressions_today + 1 ELSE 1 END,
      impressions_day = ?, updated_at = ?`,
    )
      .bind(entry.candidateId, exposureDay, now, exposureDay, exposureDay, now)
      .run()
  }
  if ((count?.count ?? 0) < matchingConfig.rebuildThreshold) {
    await context.env.CHERRY_JOBS.send({ type: 'rebuild-feed', userId: user.id })
  }
  return context.json({ candidates: output })
})

matchingRoutes.get('/matches', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to view your matches.' }, 401)
  const held = await context.env.DB.prepare(
    'SELECT safety_hold_at AS safetyHoldAt FROM users WHERE id = ? LIMIT 1',
  )
    .bind(user.id)
    .first<{ safetyHoldAt: number | null }>()
  if (held?.safetyHoldAt !== null && held?.safetyHoldAt !== undefined) {
    return context.json({ error: 'Your profile is hidden during safety review.' }, 403)
  }
  const rows = await context.env.DB.prepare(
    `SELECT m.id, m.created_at AS createdAt,
            p.user_id AS userId, p.display_name AS displayName, p.dob,
            photo.id AS photoId, photo.storage_key AS photoStorageKey,
            photo.position AS photoPosition, photo.width AS photoWidth, photo.height AS photoHeight,
            photo.moderation_status AS photoModerationStatus, photo.created_at AS photoCreatedAt,
            msg.body AS lastMessage, msg.created_at AS lastMessageAt,
            CASE WHEN EXISTS (
              SELECT 1 FROM messages unread
              WHERE unread.match_id = m.id AND unread.sender_id != ? AND unread.read_at IS NULL
            ) THEN 1 ELSE 0 END AS unread
     FROM matches m
     INNER JOIN users other ON other.id = CASE WHEN m.user_a = ? THEN m.user_b ELSE m.user_a END
     INNER JOIN profiles p ON p.user_id = other.id
     LEFT JOIN photos photo ON photo.user_id = other.id
       AND photo.moderation_status = 'approved'
       AND photo.position = (
         SELECT MIN(p2.position) FROM photos p2
         WHERE p2.user_id = other.id AND p2.moderation_status = 'approved'
       )
     LEFT JOIN messages msg ON msg.id = (
       SELECT latest.id FROM messages latest
       WHERE latest.match_id = m.id ORDER BY latest.created_at DESC LIMIT 1
     )
     WHERE (m.user_a = ? OR m.user_b = ?) AND m.unmatched_at IS NULL
       AND other.safety_hold_at IS NULL
       AND other.status = 'active'
       AND (
         other.discovery_paused_at IS NULL
         OR COALESCE(
           (SELECT pause_chat_allowed FROM account_settings WHERE user_id = other.id),
           1
         ) = 1
       )
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = ? AND b.blocked_id = other.id)
            OR (b.blocker_id = other.id AND b.blocked_id = ?)
       )
     ORDER BY m.created_at DESC, msg.created_at DESC`,
  )
    .bind(user.id, user.id, user.id, user.id, user.id, user.id)
    .all<{
      id: string
      createdAt: number
      userId: string
      displayName: string
      dob: string
      photoId: string | null
      photoStorageKey: string | null
      photoPosition: number | null
      photoWidth: number | null
      photoHeight: number | null
      photoModerationStatus: ProfilePhotoRecord['moderationStatus'] | null
      photoCreatedAt: number | null
      lastMessage: string | null
      lastMessageAt: number | null
      unread: number
    }>()

  const matches = await Promise.all(
    rows.results.map(async (row) => {
      const [photo] =
        row.photoId &&
        row.photoStorageKey &&
        row.photoPosition !== null &&
        row.photoWidth !== null &&
        row.photoHeight !== null &&
        row.photoModerationStatus &&
        row.photoCreatedAt !== null
          ? await serializePhotos(
              [
                {
                  id: row.photoId,
                  storageKey: row.photoStorageKey,
                  position: row.photoPosition,
                  width: row.photoWidth,
                  height: row.photoHeight,
                  moderationStatus: row.photoModerationStatus,
                  createdAt: row.photoCreatedAt,
                },
              ],
              row.userId,
              user.id,
            )
          : []
      return {
        id: row.id,
        createdAt: row.createdAt,
        isNew: row.createdAt > Math.floor(Date.now() / 1000) - 60,
        displayName: row.displayName,
        age: ageOnDate(row.dob),
        photoUrl: photo?.thumbnailUrl ?? null,
        lastMessage: row.lastMessage,
        lastMessageAt: row.lastMessageAt,
        unread: row.unread === 1,
      }
    }),
  )
  return context.json({ matches })
})

matchingRoutes.post('/me/discovery/widen-radius', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to change your discovery distance.' }, 401)
  if (user.status !== 'active')
    return context.json(
      { error: 'Finish onboarding before changing your discovery distance.' },
      403,
    )
  const current = await context.env.DB.prepare(
    'SELECT max_distance_km AS maxDistanceKm FROM preferences WHERE user_id = ? LIMIT 1',
  )
    .bind(user.id)
    .first<{ maxDistanceKm: number }>()
  if (!current)
    return context.json({ error: 'Your discovery preferences could not be found.' }, 404)
  if (current.maxDistanceKm >= 5000)
    return context.json({ error: 'Your distance is already at its maximum.' }, 409)
  const maxDistanceKm = Math.min(
    5000,
    Math.max(current.maxDistanceKm + 10, current.maxDistanceKm * 2),
  )
  await context.env.DB.batch([
    context.env.DB.prepare('UPDATE preferences SET max_distance_km = ? WHERE user_id = ?').bind(
      maxDistanceKm,
      user.id,
    ),
    context.env.DB.prepare('DELETE FROM feed_queue WHERE user_id = ?').bind(user.id),
  ])
  return context.json({ maxDistanceKm })
})

matchingRoutes.delete('/swipes/:targetId', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to undo a pass.' }, 401)
  const targetId = z.string().min(1).max(64).safeParse(context.req.param('targetId'))
  if (!targetId.success) return context.json({ error: 'That pass cannot be undone.' }, 400)
  const result = await context.env.DB.prepare(
    "DELETE FROM swipes WHERE actor_id = ? AND target_id = ? AND action = 'pass'",
  )
    .bind(user.id, targetId.data)
    .run()
  if (!result.meta.changes)
    return context.json({ error: 'That pass is no longer available to undo.' }, 404)
  await rebuildQueue(context.env, user.id)
  return context.json({ ok: true })
})

matchingRoutes.post('/swipes', async (context) => {
  const user = getUser(context)
  if (!user) return context.json({ error: 'Sign in to send a response.' }, 401)
  if (user.status !== 'active')
    return context.json({ error: 'Finish onboarding before swiping.' }, 403)
  const parsed = swipeSchema.safeParse(await context.req.json().catch(() => null))
  if (!parsed.success) return context.json({ error: 'Choose a valid profile and response.' }, 400)
  if (parsed.data.targetId === user.id)
    return context.json({ error: 'A user cannot swipe themselves.' }, 400)

  const now = Math.floor(Date.now() / 1000)
  const existing = await context.env.DB.prepare(
    'SELECT action FROM swipes WHERE actor_id = ? AND target_id = ? LIMIT 1',
  )
    .bind(user.id, parsed.data.targetId)
    .first<{ action: string }>()
  if (existing) return context.json({ matched: false, idempotent: true })

  const actorForLimit = await loadMatchUser(context.env, user.id, now)
  const swipeDayKey = localDay(now, actorForLimit?.timezone ?? null)
  if (parsed.data.action !== 'pass') {
    const signals = await context.env.DB.prepare(
      'SELECT likes_sent_today, impressions_day FROM user_signals WHERE user_id = ? LIMIT 1',
    )
      .bind(user.id)
      .first<{ likes_sent_today: number; impressions_day: string }>()
    const likes = signals?.impressions_day === swipeDayKey ? signals.likes_sent_today : 0
    if (likes >= matchingConfig.dailyLikeLimit)
      return context.json({ error: 'Daily like limit reached. Try again tomorrow.' }, 429)
  }

  const swipeId = createUlid()
  let reciprocalMatch: { userA: string; userB: string; matchId: string } | null = null
  let matchExisted = false
  if (parsed.data.action !== 'pass') {
    const reciprocal = await context.env.DB.prepare(
      'SELECT 1 AS liked FROM swipes WHERE actor_id = ? AND target_id = ? AND action != ? LIMIT 1',
    )
      .bind(parsed.data.targetId, user.id, 'pass')
      .first<{ liked: number }>()
    if (reciprocal) {
      const [userA, userB] = normalizeMatchPair(user.id, parsed.data.targetId)
      matchExisted = Boolean(
        await context.env.DB.prepare(
          'SELECT 1 AS matchExists FROM matches WHERE user_a = ? AND user_b = ? LIMIT 1',
        )
          .bind(userA, userB)
          .first(),
      )
      reciprocalMatch = { userA, userB, matchId: createUlid() }
    }
  }

  const swipeStatement = context.env.DB.prepare(
    'INSERT INTO swipes (id, actor_id, target_id, action, created_at) VALUES (?, ?, ?, ?, ?)',
  ).bind(swipeId, user.id, parsed.data.targetId, parsed.data.action, now)
  if (reciprocalMatch) {
    const matchStatement = context.env.DB.prepare(
      'INSERT INTO matches (id, user_a, user_b, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_a, user_b) DO NOTHING',
    ).bind(reciprocalMatch.matchId, reciprocalMatch.userA, reciprocalMatch.userB, now)
    await context.env.DB.batch([swipeStatement, matchStatement])
  } else {
    await swipeStatement.run()
  }

  if (parsed.data.action !== 'pass') {
    await context.env.DB.prepare(
      `INSERT INTO user_signals (user_id, pref_vector, impressions_today, impressions_day, likes_sent_today, response_rate, updated_at)
      VALUES (?, '[]', 0, ?, 1, 0.5, ?) ON CONFLICT(user_id) DO UPDATE SET likes_sent_today = CASE WHEN impressions_day = ? THEN likes_sent_today + 1 ELSE 1 END,
      impressions_day = ?, updated_at = ?`,
    )
      .bind(user.id, swipeDayKey, now, swipeDayKey, swipeDayKey, now)
      .run()
  }

  const actorForAffinity = await loadMatchUser(context.env, user.id, now)
  const candidateForAffinity = await loadMatchUser(context.env, parsed.data.targetId, now)
  if (actorForAffinity && candidateForAffinity) {
    const { updateAffinity } = await import('./matching/affinity')
    const actorWeights = updateAffinity(
      actorForAffinity.prefVector,
      actorForAffinity,
      candidateForAffinity,
      parsed.data.action !== 'pass',
    )
    const candidateWeights = updateAffinity(
      candidateForAffinity.prefVector,
      candidateForAffinity,
      actorForAffinity,
      parsed.data.action !== 'pass',
    )
    await context.env.DB.prepare(
      `INSERT INTO user_signals (user_id, pref_vector, impressions_today, impressions_day, likes_sent_today, response_rate, updated_at)
      VALUES (?, ?, 0, ?, 0, 0.5, ?) ON CONFLICT(user_id) DO UPDATE SET pref_vector=excluded.pref_vector, updated_at=excluded.updated_at`,
    )
      .bind(user.id, JSON.stringify(actorWeights), swipeDayKey, now)
      .run()
    await context.env.DB.prepare(
      `INSERT INTO user_signals (user_id, pref_vector, impressions_today, impressions_day, likes_sent_today, response_rate, updated_at)
      VALUES (?, ?, 0, ?, 0, 0.5, ?) ON CONFLICT(user_id) DO UPDATE SET pref_vector=excluded.pref_vector, updated_at=excluded.updated_at`,
    )
      .bind(parsed.data.targetId, JSON.stringify(candidateWeights), swipeDayKey, now)
      .run()
  }

  const matched = reciprocalMatch !== null
  let matchId: string | undefined
  if (reciprocalMatch) {
    const row = await context.env.DB.prepare(
      'SELECT id FROM matches WHERE user_a = ? AND user_b = ? LIMIT 1',
    )
      .bind(reciprocalMatch.userA, reciprocalMatch.userB)
      .first<{ id: string }>()
    matchId = row?.id ?? reciprocalMatch.matchId
  }

  if (reciprocalMatch && matchId && !matchExisted) {
    await Promise.all([
      context.env.CHERRY_JOBS.send({
        type: 'new-match',
        matchId,
        userId: reciprocalMatch.userA,
      }),
      context.env.CHERRY_JOBS.send({
        type: 'new-match',
        matchId,
        userId: reciprocalMatch.userB,
      }),
    ])
  }

  await context.env.DB.prepare('DELETE FROM feed_queue WHERE user_id = ? AND candidate_id = ?')
    .bind(user.id, parsed.data.targetId)
    .run()
  return context.json({ matched, matchId: matched ? matchId : undefined })
})

export async function rebuildMatchingQueues(
  env: Env,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<void> {
  const active = await env.DB.prepare(
    "SELECT u.id FROM users u INNER JOIN profiles p ON p.user_id = u.id WHERE u.status = 'active' AND p.onboarding_done_at IS NOT NULL",
  ).all<{ id: string }>()
  for (const row of active.results) await rebuildQueue(env, row.id, nowSeconds)
}
