import { Hono } from 'hono'
import { healthResponseSchema, type HealthResponse } from '../shared/health'
import { authRoutes, meRoutes } from './auth'
import { geoRoutes } from './geo'
import type { Env } from './env'
import { csrfMiddleware, sessionMiddleware, type AuthUser } from './session'
import { travelRoutes } from './travel'
import { onboardingRoutes } from './onboarding'
import { matchingRoutes, rebuildMatchingQueues, rebuildUserFeed } from './matching'
import { chatRoutes } from './chat'
import { ChatRoom } from './chat-room'
import { handleChatEmailJob } from './email-notifications'
import { z } from 'zod'
import { trustSafetyRoutes } from './trust-safety'
import { rateLimit } from './rate-limit'
import { settingsRoutes } from './settings'
import { expireAccountExports, processAccountJob } from './account-jobs'

export const app = new Hono<{ Bindings: Env; Variables: { user: AuthUser | null } }>()

app.use('*', async (context, next) => {
  const origin = context.req.header('Origin')
  const configuredOrigin = context.env?.APP_URL ? new URL(context.env.APP_URL).origin : null
  const requestOrigin = new URL(context.req.url).origin
  const localOrigins = new Set(['http://localhost:5173', 'http://localhost:8787'])
  const allowed =
    origin === undefined ||
    origin === configuredOrigin ||
    (configuredOrigin === null && origin === requestOrigin) ||
    (configuredOrigin !== null &&
      new URL(configuredOrigin).hostname === 'localhost' &&
      localOrigins.has(origin))
  if (!allowed) return context.json({ error: 'This origin is not allowed.' }, 403)
  if (origin && allowed) {
    context.header('Access-Control-Allow-Origin', origin)
    context.header('Access-Control-Allow-Credentials', 'true')
    context.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
    context.header('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With')
    context.header('Vary', 'Origin')
  }
  if (context.req.method === 'OPTIONS') return context.body(null, 204)
  context.header(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https: wss:; frame-src https://challenges.cloudflare.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests",
  )
  if (context.req.url.startsWith('https://'))
    context.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  context.header('X-Content-Type-Options', 'nosniff')
  context.header('Referrer-Policy', 'strict-origin-when-cross-origin')
  await next()
})
app.use('*', csrfMiddleware)
app.use('*', sessionMiddleware)
app.use('/api/auth/*', rateLimit('auth', [{ name: 'minute', windowSeconds: 60, limit: 12 }]))
app.use(
  '/api/swipes',
  rateLimit('swipes', [
    { name: 'burst', windowSeconds: 10, limit: 12 },
    { name: 'daily', windowSeconds: 86400, limit: 500 },
  ]),
)
app.use(
  '/api/onboarding/photos',
  rateLimit('uploads', [
    { name: 'minute', windowSeconds: 60, limit: 6 },
    { name: 'hour', windowSeconds: 3600, limit: 30 },
  ]),
)
app.use('/api/reports', rateLimit('reports', [{ name: 'hour', windowSeconds: 3600, limit: 5 }]))
app.use(
  '/api/matches/*/report',
  rateLimit('reports', [{ name: 'hour', windowSeconds: 3600, limit: 5 }]),
)
app.use(
  '/api/geo/states/*/cities',
  rateLimit('geo-search', [{ name: 'minute', windowSeconds: 60, limit: 30 }]),
)
app.use(
  '/api/geo/countries/*/cities',
  rateLimit('geo-search', [{ name: 'minute', windowSeconds: 60, limit: 30 }]),
)
app.route('/api/geo', geoRoutes)
app.route('/api/me', travelRoutes)
app.route('/api/auth', authRoutes)
app.route('/api/me', meRoutes)
app.route('/api/onboarding', onboardingRoutes)
app.route('/api', chatRoutes)
app.route('/api', matchingRoutes)
app.route('/api', trustSafetyRoutes)
app.route('/api/settings', settingsRoutes)

app.get('/api/health', (context) => {
  const response: HealthResponse = {
    ok: true,
    time: new Date().toISOString(),
  }
  healthResponseSchema.parse(response)
  return context.json(response)
})

export { ChatRoom }

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(rebuildMatchingQueues(env, Math.floor(Date.now() / 1000)))
    ctx.waitUntil(expireAccountExports(env))
  },
  async queue(batch: MessageBatch, env: Env): Promise<void> {
    for (const message of batch.messages) {
      const body = z
        .object({
          type: z.enum(['rebuild-feed', 'account-export', 'account-delete']),
          userId: z.string().min(1).optional(),
          jobId: z.string().min(1).optional(),
        })
        .safeParse(message.body)
      if (!body.success) {
        await handleChatEmailJob(env, message.body)
        message.ack()
        continue
      }
      if (body.data.type === 'rebuild-feed' && body.data.userId) {
        await rebuildUserFeed(env, body.data.userId)
      } else {
        await processAccountJob(env, message.body)
      }
      message.ack()
    }
  },
}
