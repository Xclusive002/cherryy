import { Hono } from 'hono'
import { z } from 'zod'
import { reportReasonSchema, reportStatusSchema, type ReportReason } from '../shared/enums'
import { createUlid } from './auth-helpers'
import { countryNoticeForCode } from './country-availability'
import type { Env } from './env'
import type { AppContext, AuthUser } from './session'

export const trustSafetyRoutes = new Hono<{
  Bindings: Env
  Variables: { user: AuthUser | null }
}>()

const reportSchema = z.object({
  targetId: z.string().min(1).max(64),
  reason: reportReasonSchema,
  details: z.string().trim().max(2000).optional(),
})
const reportResolutionSchema = z.object({ status: z.enum(['actioned', 'dismissed']) })
const moderationSchema = z.object({ status: z.enum(['approved', 'rejected']) })
const userStatusSchema = z.object({ status: z.enum(['active', 'banned']) })
const userSearchSchema = z.object({ q: z.string().trim().max(100).default('') })
function countryNotices(env: Env): Map<string, string> {
  const blocked = new Set(
    (env.BLOCKED_COUNTRIES ?? '')
      .split(',')
      .map((code) => code.trim().toUpperCase())
      .filter(Boolean),
  )
  try {
    const customNotices = z
      .record(z.string(), z.string())
      .parse(JSON.parse(env.BLOCKED_COUNTRY_NOTICES ?? '{}'))
    return new Map(
      [...blocked].map((code) => [
        code,
        customNotices[code] ??
          'Cherryy is not available in your country. Check back later for updates.',
      ]),
    )
  } catch {
    throw new Error('BLOCKED_COUNTRY_NOTICES must be a JSON object of ISO2 notices.')
  }
}

function isAdmin(context: AppContext, user: AuthUser): boolean {
  if (user.isAdmin) return true
  const allowed = new Set(
    (context.env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  )
  return allowed.has(user.email.toLowerCase())
}

function adminGuard(context: AppContext): AuthUser | null {
  const user = context.get('user')
  if (!user || !isAdmin(context, user)) return null
  return user
}

function auditStatement(
  env: Env,
  actorId: string,
  action: string,
  options: { targetUserId?: string; reportId?: string; photoId?: string; details?: unknown } = {},
) {
  return env.DB.prepare(
    `INSERT INTO admin_actions (id, actor_id, action, target_user_id, report_id, photo_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    createUlid(),
    actorId,
    action,
    options.targetUserId ?? null,
    options.reportId ?? null,
    options.photoId ?? null,
    JSON.stringify(options.details ?? {}),
    Math.floor(Date.now() / 1000),
  )
}

export async function recordReport(
  env: Env,
  report: {
    reporterId: string
    targetId: string
    matchId?: string
    reason: ReportReason
    details?: string
  },
  now = Math.floor(Date.now() / 1000),
) {
  const statements = [
    env.DB.prepare(
      `INSERT INTO reports (id, reporter_id, target_id, match_id, reason, details, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`,
    ).bind(
      createUlid(),
      report.reporterId,
      report.targetId,
      report.matchId ?? null,
      report.reason,
      report.details ?? null,
      now,
    ),
  ]
  if (report.reason === 'underage') {
    statements.push(
      env.DB.prepare('UPDATE users SET safety_hold_at = ? WHERE id = ?').bind(now, report.targetId),
      env.DB.prepare('DELETE FROM feed_queue WHERE candidate_id = ? OR user_id = ?').bind(
        report.targetId,
        report.targetId,
      ),
    )
  }
  await env.DB.batch(statements)
  if (report.reason !== 'underage') return
  const activeMatches = await env.DB.prepare(
    `SELECT id FROM matches WHERE unmatched_at IS NULL AND (user_a = ? OR user_b = ?)`,
  )
    .bind(report.targetId, report.targetId)
    .all<{ id: string }>()
  for (const match of activeMatches.results) {
    const room = env.REALTIME.forMatch(match.id)
    const response = await room.fetch('https://chat.internal/_internal/close', { method: 'POST' })
    if (!response.ok) throw new Error('An active chat could not be closed for safety review.')
  }
}

trustSafetyRoutes.get('/security-config', (context) =>
  context.json({ turnstileSiteKey: context.env.TURNSTILE_SITE_KEY ?? null }),
)
trustSafetyRoutes.get('/country-availability/:iso2', (context) => {
  const iso2 = z
    .string()
    .regex(/^[A-Za-z]{2}$/)
    .safeParse(context.req.param('iso2'))
  if (!iso2.success) return context.json({ error: 'Use a two-letter country code.' }, 400)
  const notice = countryNotices(context.env).get(iso2.data.toUpperCase()) ?? null
  return context.json({ available: notice === null, notice })
})

trustSafetyRoutes.post('/reports', async (context) => {
  const user = context.get('user')
  if (!user) return context.json({ error: 'Sign in to report this person.' }, 401)
  const parsed = reportSchema.safeParse(await context.req.json().catch(() => null))
  if (!parsed.success) return context.json({ error: 'Choose a valid report reason.' }, 400)
  if (parsed.data.targetId === user.id)
    return context.json({ error: 'You cannot report yourself.' }, 400)

  const permitted = await context.env.DB.prepare(
    `SELECT 1 AS permitted WHERE EXISTS (
       SELECT 1 FROM feed_queue WHERE user_id = ? AND candidate_id = ?
     ) OR EXISTS (
       SELECT 1 FROM matches WHERE unmatched_at IS NULL
         AND ((user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?))
     )`,
  )
    .bind(
      user.id,
      parsed.data.targetId,
      user.id,
      parsed.data.targetId,
      parsed.data.targetId,
      user.id,
    )
    .first()
  if (!permitted) return context.json({ error: 'This profile is not available to report.' }, 404)

  const now = Math.floor(Date.now() / 1000)
  await recordReport(
    context.env,
    {
      reporterId: user.id,
      targetId: parsed.data.targetId,
      reason: parsed.data.reason,
      details: parsed.data.details,
    },
    now,
  )
  return context.json({ ok: true }, 201)
})

trustSafetyRoutes.post('/users/:targetId/block', async (context) => {
  const user = context.get('user')
  if (!user) return context.json({ error: 'Sign in to block this person.' }, 401)
  const targetId = z.string().min(1).max(64).safeParse(context.req.param('targetId'))
  if (!targetId.success || targetId.data === user.id)
    return context.json({ error: 'This profile is not available.' }, 404)
  const permitted = await context.env.DB.prepare(
    `SELECT 1 AS permitted WHERE EXISTS (
       SELECT 1 FROM feed_queue WHERE user_id = ? AND candidate_id = ?
     ) OR EXISTS (
       SELECT 1 FROM matches WHERE unmatched_at IS NULL
         AND ((user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?))
     )`,
  )
    .bind(user.id, targetId.data, user.id, targetId.data, targetId.data, user.id)
    .first()
  if (!permitted) return context.json({ error: 'This profile is not available to block.' }, 404)

  const now = Math.floor(Date.now() / 1000)
  const matches = await context.env.DB.prepare(
    `SELECT id FROM matches WHERE unmatched_at IS NULL
      AND ((user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?))`,
  )
    .bind(user.id, targetId.data, targetId.data, user.id)
    .all<{ id: string }>()
  await context.env.DB.batch([
    context.env.DB.prepare(
      'INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?) ON CONFLICT(blocker_id, blocked_id) DO NOTHING',
    ).bind(user.id, targetId.data, now),
    context.env.DB.prepare(
      `UPDATE matches SET unmatched_at = ? WHERE unmatched_at IS NULL
       AND ((user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?))`,
    ).bind(now, user.id, targetId.data, targetId.data, user.id),
    context.env.DB.prepare(
      'DELETE FROM feed_queue WHERE (user_id = ? AND candidate_id = ?) OR (user_id = ? AND candidate_id = ?)',
    ).bind(user.id, targetId.data, targetId.data, user.id),
  ])
  for (const match of matches.results) {
    const room = context.env.REALTIME.forMatch(match.id)
    const response = await room.fetch('https://chat.internal/_internal/close', { method: 'POST' })
    if (!response.ok) return context.json({ error: 'The conversation could not be closed.' }, 503)
  }
  return context.json({ ok: true })
})

trustSafetyRoutes.get('/admin/reports', async (context) => {
  const user = adminGuard(context)
  if (!user) return context.json({ error: 'Admin access is required.' }, 403)
  const status = reportStatusSchema.safeParse(context.req.query('status') ?? 'open')
  if (!status.success) return context.json({ error: 'Choose a valid report status.' }, 400)
  const rows = await context.env.DB.prepare(
    `SELECT r.id, r.reporter_id AS reporterId, reporter.email AS reporterEmail,
       r.target_id AS targetId, target.email AS targetEmail, r.match_id AS matchId,
       r.reason, r.details, r.status, r.created_at AS createdAt
     FROM reports r
     INNER JOIN users reporter ON reporter.id = r.reporter_id
     INNER JOIN users target ON target.id = r.target_id
     WHERE r.status = ? ORDER BY CASE r.reason WHEN 'underage' THEN 0 ELSE 1 END, r.created_at ASC
     LIMIT 100`,
  )
    .bind(status.data)
    .all()
  return context.json({ reports: rows.results })
})

trustSafetyRoutes.post('/admin/reports/:reportId/resolve', async (context) => {
  const user = adminGuard(context)
  if (!user) return context.json({ error: 'Admin access is required.' }, 403)
  const reportId = z.string().min(1).max(64).safeParse(context.req.param('reportId'))
  const body = reportResolutionSchema.safeParse(await context.req.json().catch(() => null))
  if (!reportId.success || !body.success)
    return context.json({ error: 'Choose a valid report action.' }, 400)
  const report = await context.env.DB.prepare(
    'SELECT target_id AS targetId, reason FROM reports WHERE id = ? AND status = ?',
  )
    .bind(reportId.data, 'open')
    .first<{ targetId: string; reason: string }>()
  if (!report) return context.json({ error: 'This report is no longer open.' }, 404)
  const now = Math.floor(Date.now() / 1000)
  await context.env.DB.batch([
    context.env.DB.prepare('UPDATE reports SET status = ? WHERE id = ? AND status = ?').bind(
      body.data.status,
      reportId.data,
      'open',
    ),
    auditStatement(context.env, user.id, `report.${body.data.status}`, {
      targetUserId: report.targetId,
      reportId: reportId.data,
    }),
  ])
  if (report.reason === 'underage' && body.data.status === 'dismissed') {
    const remaining = await context.env.DB.prepare(
      `SELECT 1 FROM reports WHERE target_id = ? AND reason = 'underage' AND status = 'open' LIMIT 1`,
    )
      .bind(report.targetId)
      .first()
    if (!remaining) {
      await context.env.DB.prepare('UPDATE users SET safety_hold_at = NULL WHERE id = ?')
        .bind(report.targetId)
        .run()
    }
  }
  return context.json({ ok: true, resolvedAt: now })
})

trustSafetyRoutes.get('/admin/photos', async (context) => {
  if (!adminGuard(context)) return context.json({ error: 'Admin access is required.' }, 403)
  const rows = await context.env.DB.prepare(
    `SELECT ph.id, ph.user_id AS userId, u.email, ph.position, ph.width, ph.height,
       ph.created_at AS createdAt
     FROM photos ph INNER JOIN users u ON u.id = ph.user_id
     WHERE ph.moderation_status = 'pending' ORDER BY ph.created_at ASC LIMIT 100`,
  ).all()
  return context.json({
    photos: rows.results.map((row) => ({
      ...row,
      imageUrl: `/api/admin/photos/${encodeURIComponent(String(row.id))}/image`,
    })),
  })
})

trustSafetyRoutes.get('/admin/photos/:photoId/image', async (context) => {
  if (!adminGuard(context)) return context.json({ error: 'Admin access is required.' }, 403)
  const photoId = z.string().min(1).max(64).safeParse(context.req.param('photoId'))
  if (!photoId.success) return context.json({ error: 'Photo not found.' }, 404)
  const row = await context.env.DB.prepare(
    `SELECT ph.storage_key AS storageKey FROM photos ph
     INNER JOIN users u ON u.id = ph.user_id
     WHERE ph.id = ? AND ph.moderation_status = 'pending'`,
  )
    .bind(photoId.data)
    .first<{ storageKey: string }>()
  if (!row) return context.json({ error: 'Photo not found.' }, 404)
  const object = await context.env.STORAGE.get(row.storageKey)
  if (!object) return context.json({ error: 'Photo file is unavailable.' }, 404)
  return new Response(object.body, {
    headers: {
      'Content-Type': object.httpMetadata?.contentType ?? 'application/octet-stream',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
})

trustSafetyRoutes.post('/admin/photos/:photoId/moderate', async (context) => {
  const user = adminGuard(context)
  if (!user) return context.json({ error: 'Admin access is required.' }, 403)
  const photoId = z.string().min(1).max(64).safeParse(context.req.param('photoId'))
  const body = moderationSchema.safeParse(await context.req.json().catch(() => null))
  if (!photoId.success || !body.success)
    return context.json({ error: 'Choose a valid moderation action.' }, 400)
  const photo = await context.env.DB.prepare(
    `SELECT user_id AS userId FROM photos WHERE id = ? AND moderation_status = 'pending'`,
  )
    .bind(photoId.data)
    .first<{ userId: string }>()
  if (!photo) return context.json({ error: 'This photo is no longer pending review.' }, 404)
  await context.env.DB.batch([
    context.env.DB.prepare('UPDATE photos SET moderation_status = ? WHERE id = ?').bind(
      body.data.status,
      photoId.data,
    ),
    auditStatement(context.env, user.id, `photo.${body.data.status}`, {
      targetUserId: photo.userId,
      photoId: photoId.data,
    }),
  ])
  return context.json({ ok: true })
})

trustSafetyRoutes.get('/admin/users', async (context) => {
  if (!adminGuard(context)) return context.json({ error: 'Admin access is required.' }, 403)
  const query = userSearchSchema.safeParse(context.req.query())
  if (!query.success) return context.json({ error: 'Search text is too long.' }, 400)
  const term = `%${query.data.q}%`
  const rows = await context.env.DB.prepare(
    `SELECT u.id, u.email, u.status, u.created_at AS createdAt,
       u.safety_hold_at AS safetyHoldAt, p.display_name AS displayName
     FROM users u LEFT JOIN profiles p ON p.user_id = u.id
     WHERE (? = '%%' OR u.id LIKE ? OR u.email LIKE ? OR p.display_name LIKE ?)
     ORDER BY u.created_at DESC LIMIT 50`,
  )
    .bind(term, term, term, term)
    .all()
  return context.json({ users: rows.results })
})

trustSafetyRoutes.post('/admin/users/:userId/status', async (context) => {
  const user = adminGuard(context)
  if (!user) return context.json({ error: 'Admin access is required.' }, 403)
  const userId = z.string().min(1).max(64).safeParse(context.req.param('userId'))
  const body = userStatusSchema.safeParse(await context.req.json().catch(() => null))
  if (!userId.success || !body.success || userId.data === user.id)
    return context.json({ error: 'Choose a valid user action.' }, 400)
  const existingUser = await context.env.DB.prepare('SELECT id FROM users WHERE id = ? LIMIT 1')
    .bind(userId.data)
    .first<{ id: string }>()
  if (!existingUser) return context.json({ error: 'User not found.' }, 404)
  const statements = [
    context.env.DB.prepare(
      `UPDATE users SET status = ?, safety_hold_at = CASE
       WHEN ? = 'banned' THEN safety_hold_at
       WHEN EXISTS (SELECT 1 FROM reports WHERE target_id = ? AND reason = 'underage' AND status = 'open')
         THEN safety_hold_at ELSE NULL END
     WHERE id = ?`,
    ).bind(body.data.status, body.data.status, userId.data, userId.data),
  ]
  if (body.data.status === 'banned') {
    statements.push(
      context.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId.data),
    )
  }
  statements.push(
    auditStatement(context.env, user.id, `user.${body.data.status}`, {
      targetUserId: userId.data,
    }),
  )
  await context.env.DB.batch(statements)
  return context.json({ ok: true })
})

trustSafetyRoutes.get('/admin/audit', async (context) => {
  if (!adminGuard(context)) return context.json({ error: 'Admin access is required.' }, 403)
  const rows = await context.env.DB.prepare(
    `SELECT a.id, a.action, a.actor_id AS actorId, actor.email AS actorEmail,
       a.target_user_id AS targetUserId, target.email AS targetEmail,
       a.report_id AS reportId, a.photo_id AS photoId, a.details, a.created_at AS createdAt
     FROM admin_actions a INNER JOIN users actor ON actor.id = a.actor_id
     LEFT JOIN users target ON target.id = a.target_user_id
     ORDER BY a.created_at DESC LIMIT 100`,
  ).all()
  return context.json({ actions: rows.results })
})

export function countryNoticeFor(env: Env, code: string): string | null {
  return countryNoticeForCode(code, env.BLOCKED_COUNTRIES, env.BLOCKED_COUNTRY_NOTICES)
}
