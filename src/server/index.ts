import { Hono } from 'hono'
import { healthResponseSchema, type HealthResponse } from '../shared/health'
import { geoRoutes } from './geo'
import type { Env } from './env'
import { csrfMiddleware, sessionMiddleware, type AuthUser } from './session'
import { travelRoutes } from './travel'
import { onboardingRoutes } from './onboarding'
import { matchingRoutes } from './matching'
import { chatRoutes } from './chat'
import { trustSafetyRoutes } from './trust-safety'
import { rateLimit } from './rate-limit'
import { settingsRoutes } from './settings'
import { expireAccountExports } from './account-jobs'
import { processQueueBatch } from './queue-processor'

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
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https: wss:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests",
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
  '/api/geo/ensure-city',
  rateLimit('geo-search', [{ name: 'minute', windowSeconds: 60, limit: 20 }]),
)
app.use(
  '/api/geo/countries/*/cities',
  rateLimit('geo-search', [{ name: 'minute', windowSeconds: 60, limit: 30 }]),
)
app.route('/api/geo', geoRoutes)
app.route('/api/me', travelRoutes)
app.route('/api/onboarding', onboardingRoutes)
app.route('/api', chatRoutes)
app.route('/api', matchingRoutes)
app.route('/api', trustSafetyRoutes)
app.route('/api/settings', settingsRoutes)

app.get('/api/cron/jobs', async (context) => {
  const secret = context.env.CRON_SECRET
  if (!secret) return context.json({ error: 'The scheduled job endpoint is not configured.' }, 503)
  if (context.req.header('Authorization') !== `Bearer ${secret}`) {
    return context.json({ error: 'This scheduled job request is not authorized.' }, 401)
  }

  const queue = await processQueueBatch(context.env)
  await expireAccountExports(context.env)
  return context.json(queue)
})

app.get('/api/health', (context) => {
  const response: HealthResponse = {
    ok: true,
    time: new Date().toISOString(),
  }
  healthResponseSchema.parse(response)
  return context.json(response)
})
