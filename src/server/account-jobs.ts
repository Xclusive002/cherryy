import { createSessionToken, createUlid, sha256Hex } from './auth-helpers'
import type { Env } from './env'
import { SendlyEmailProvider } from './email-notifications'
import type { ExportZipEntry } from './zip'
import { createZip } from './zip'

interface AccountJob {
  type: 'account-export' | 'account-delete'
  jobId: string
  userId: string
}

interface StorageListResult {
  objects: Array<{ key: string }>
  truncated: boolean
  cursor?: string
}

async function deleteObjectsWithPrefix(env: Env, prefix: string): Promise<void> {
  let cursor: string | undefined
  do {
    const page = (await env.STORAGE.list({
      prefix,
      cursor,
      limit: 1000,
    })) as StorageListResult
    if (page.objects.length) {
      await env.STORAGE.delete(page.objects.map((object) => object.key))
    }
    if (page.truncated && !page.cursor) {
      throw new Error(`Storage listing for ${prefix} did not return a continuation cursor.`)
    }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
}

function isAccountJob(value: unknown): value is AccountJob {
  if (!value || typeof value !== 'object') return false
  const job = value as Record<string, unknown>
  return (
    (job.type === 'account-export' || job.type === 'account-delete') &&
    typeof job.jobId === 'string' &&
    typeof job.userId === 'string'
  )
}

async function setJobStatus(
  env: Env,
  jobId: string,
  status: 'processing' | 'completed' | 'failed',
  error?: string,
) {
  await env.DB.prepare(
    'UPDATE account_jobs SET status = ?, completed_at = ?, error = ? WHERE id = ?',
  )
    .bind(
      status,
      status === 'processing' ? null : Math.floor(Date.now() / 1000),
      error ?? null,
      jobId,
    )
    .run()
}

async function userData(env: Env, userId: string): Promise<Record<string, unknown>> {
  const user = await env.DB.prepare(
    `SELECT id, email, email_verified AS emailVerified, created_at AS createdAt,
      last_active_at AS lastActiveAt, status FROM users WHERE id = ? LIMIT 1`,
  )
    .bind(userId)
    .first()
  if (!user) throw new Error('The account no longer exists.')

  const [
    profile,
    preferences,
    settings,
    travel,
    photos,
    blocks,
    reports,
    swipes,
    matches,
    messages,
  ] = await Promise.all([
    env.DB.prepare(
      `SELECT display_name AS displayName, dob, gender, bio, language_codes AS languageCodes,
          country_code AS countryCode, state_id AS stateId, city_id AS cityId,
          lat_coarse AS latCoarse, lng_coarse AS lngCoarse, geohash6, timezone,
          distance_unit AS distanceUnit, onboarding_done_at AS onboardingDoneAt
         FROM profiles WHERE user_id = ? LIMIT 1`,
    )
      .bind(userId)
      .first(),
    env.DB.prepare(
      `SELECT seeking_genders AS seekingGenders, age_min AS ageMin, age_max AS ageMax,
          max_distance_km AS maxDistanceKm, same_country_only AS sameCountryOnly, intent,
          intent_note AS intentNote, availability_mask AS availabilityMask, can_host AS canHost,
          vibe_tags AS vibeTags, dealbreakers, visibility
         FROM preferences WHERE user_id = ? LIMIT 1`,
    )
      .bind(userId)
      .first(),
    env.DB.prepare(
      `SELECT pause_chat_allowed AS pauseChatAllowed, notify_new_matches AS notifyNewMatches,
          notify_new_messages AS notifyNewMessages FROM account_settings WHERE user_id = ? LIMIT 1`,
    )
      .bind(userId)
      .first(),
    env.DB.prepare(
      `SELECT city_id AS cityId, country_id AS countryId, created_at AS createdAt,
          expires_at AS expiresAt FROM travel_locations WHERE user_id = ? LIMIT 1`,
    )
      .bind(userId)
      .first(),
    env.DB.prepare(
      `SELECT id, position, width, height, moderation_status AS moderationStatus, created_at AS createdAt
         FROM photos WHERE user_id = ? ORDER BY position`,
    )
      .bind(userId)
      .all(),
    env.DB.prepare(
      `SELECT blocker_id AS blockerId, blocked_id AS blockedId, created_at AS createdAt
         FROM blocks WHERE blocker_id = ? OR blocked_id = ?`,
    )
      .bind(userId, userId)
      .all(),
    env.DB.prepare(
      `SELECT id, reporter_id AS reporterId, target_id AS targetId, match_id AS matchId,
          reason, details, status, created_at AS createdAt
         FROM reports WHERE reporter_id = ? OR target_id = ?`,
    )
      .bind(userId, userId)
      .all(),
    env.DB.prepare(
      `SELECT id, actor_id AS actorId, target_id AS targetId, action, created_at AS createdAt
         FROM swipes WHERE actor_id = ? OR target_id = ?`,
    )
      .bind(userId, userId)
      .all(),
    env.DB.prepare(
      `SELECT id, user_a AS userA, user_b AS userB, created_at AS createdAt, unmatched_at AS unmatchedAt
         FROM matches WHERE user_a = ? OR user_b = ?`,
    )
      .bind(userId, userId)
      .all(),
    env.DB.prepare(
      `SELECT m.id, m.match_id AS matchId, m.sender_id AS senderId, m.body,
          m.created_at AS createdAt, m.read_at AS readAt
         FROM messages m INNER JOIN matches mt ON mt.id = m.match_id
         WHERE mt.user_a = ? OR mt.user_b = ? ORDER BY m.created_at`,
    )
      .bind(userId, userId)
      .all(),
  ])
  return {
    exportedAt: new Date().toISOString(),
    account: user,
    profile,
    preferences,
    settings,
    travelLocation: travel,
    photos: photos.results,
    blocks: blocks.results,
    reports: reports.results,
    swipes: swipes.results,
    matches: matches.results,
    messages: messages.results,
  }
}

async function createExport(env: Env, job: AccountJob) {
  if (!env.APP_URL) throw new Error('APP_URL is required to send a secure export link.')
  const activeUser = await env.DB.prepare(
    "SELECT id FROM users WHERE id = ? AND status = 'active' LIMIT 1",
  )
    .bind(job.userId)
    .first()
  if (!activeUser) throw new Error('The export was canceled because the account is unavailable.')
  const data = await userData(env, job.userId)
  const entries: ExportZipEntry[] = [
    { name: 'cherry-export.json', data: new TextEncoder().encode(JSON.stringify(data, null, 2)) },
  ]
  const photos = await env.DB.prepare(
    'SELECT id, storage_key AS storageKey FROM photos WHERE user_id = ? ORDER BY position',
  )
    .bind(job.userId)
    .all<{ id: string; storageKey: string }>()
  for (const photo of photos.results) {
    const object = await env.STORAGE.get(photo.storageKey)
    if (!object) throw new Error(`Photo ${photo.id} could not be included in the export.`)
    entries.push({
      name: `photos/${photo.id}.webp`,
      data: new Uint8Array(await object.arrayBuffer()),
    })
  }

  const token = createSessionToken()
  const expiresAt = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60
  const exportId = createUlid()
  const objectKey = `exports/${job.userId}/${exportId}.zip`
  await env.STORAGE.put(objectKey, createZip(entries), {
    httpMetadata: { contentType: 'application/zip', cacheControl: 'private, no-store' },
  })

  const user = await env.DB.prepare(
    "SELECT email FROM users WHERE id = ? AND status = 'active' LIMIT 1",
  )
    .bind(job.userId)
    .first<{ email: string }>()
  if (!user) {
    await env.STORAGE.delete(objectKey)
    throw new Error('The account no longer exists.')
  }
  await env.DB.prepare(
    `INSERT INTO account_exports (id, user_id, object_key, token_hash, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      exportId,
      job.userId,
      objectKey,
      await sha256Hex(token),
      Math.floor(Date.now() / 1000),
      expiresAt,
    )
    .run()
  if (!env.SENDLY_API_KEY || !env.EMAIL_FROM) {
    await env.DB.prepare('DELETE FROM account_exports WHERE id = ?').bind(exportId).run()
    await env.STORAGE.delete(objectKey)
    throw new Error('Data export email delivery is not configured.')
  }
  const downloadUrl = new URL(
    `/api/settings/export/${encodeURIComponent(token)}`,
    env.APP_URL,
  ).toString()
  try {
    await new SendlyEmailProvider(env.SENDLY_API_KEY, env.EMAIL_FROM).send({
      to: user.email,
      subject: 'Your Cherryy data export is ready',
      text: `Your data export is ready. Download it from this private link within seven days:\n${downloadUrl}\n\nIf you did not request this export, you can ignore this message.`,
    })
  } catch (error) {
    await env.DB.prepare('DELETE FROM account_exports WHERE id = ?').bind(exportId).run()
    await env.STORAGE.delete(objectKey)
    throw error
  }
}

export async function deleteUserAccount(env: Env, userId: string): Promise<void> {
  const matches = await env.DB.prepare('SELECT id FROM matches WHERE user_a = ? OR user_b = ?')
    .bind(userId, userId)
    .all<{ id: string }>()

  for (const match of matches.results) {
    const room = env.REALTIME.forMatch(match.id)
    const response = await room.fetch('https://chat.internal/_internal/purge', {
      method: 'POST',
    })
    if (!response.ok) throw new Error('Chat history could not be removed from its room.')
  }

  await deleteObjectsWithPrefix(env, `users/${userId}/photos/`)
  await deleteObjectsWithPrefix(env, `exports/${userId}/`)
  await env.DB.prepare('UPDATE admin_actions SET actor_id = ? WHERE actor_id = ?')
    .bind(`deleted:${createUlid()}`, userId)
    .run()
  await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId).run()
}

export async function processAccountJob(env: Env, input: unknown): Promise<boolean> {
  if (!isAccountJob(input)) return false
  await setJobStatus(env, input.jobId, 'processing')
  try {
    if (input.type === 'account-export') {
      await createExport(env, input)
    } else {
      await deleteUserAccount(env, input.userId)
    }
    await env.DB.prepare('UPDATE account_jobs SET user_id = NULL WHERE id = ?')
      .bind(input.jobId)
      .run()
    await setJobStatus(env, input.jobId, 'completed')
  } catch (error) {
    await setJobStatus(
      env,
      input.jobId,
      'failed',
      error instanceof Error ? error.message.slice(0, 500) : 'The account job failed.',
    )
    throw error
  }
  return true
}

export async function expireAccountExports(env: Env, now = Math.floor(Date.now() / 1000)) {
  const expired = await env.DB.prepare(
    'SELECT id, object_key AS objectKey FROM account_exports WHERE expires_at <= ? LIMIT 500',
  )
    .bind(now)
    .all<{ id: string; objectKey: string }>()
  for (const record of expired.results) {
    await env.STORAGE.delete(record.objectKey)
    await env.DB.prepare('DELETE FROM account_exports WHERE id = ?').bind(record.id).run()
  }
}
