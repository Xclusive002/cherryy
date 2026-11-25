import { and, eq, gt } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { Hono } from 'hono'
import { z } from 'zod'
import { cities, countries, travelLocations } from './db/schema'
import type { Env } from './env'
import { countryNoticeFor } from './trust-safety'

const travelLocationSchema = z.object({
  cityId: z.string().min(1).max(64),
  expiresAt: z.number().int().positive(),
})

async function getSessionUserId(request: Request, db: D1Database): Promise<string | null> {
  const cookie = request.headers.get('Cookie') ?? ''
  const token = cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('cherry_session='))
    ?.slice('cherry_session='.length)
  if (!token) return null

  const tokenBytes = new TextEncoder().encode(decodeURIComponent(token))
  const digest = await crypto.subtle.digest('SHA-256', tokenBytes)
  const hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  const session = await db
    .prepare('SELECT user_id FROM sessions WHERE id_hash = ? AND expires_at > ? LIMIT 1')
    .bind(hash, Math.floor(Date.now() / 1000))
    .first<{ user_id: string }>()
  return session?.user_id ?? null
}

export const travelRoutes = new Hono<{ Bindings: Env }>()

travelRoutes.get('/travel-location', async (context) => {
  const userId = await getSessionUserId(context.req.raw, context.env.DB)
  if (!userId) return context.json({ error: 'Sign in to view your travel location.' }, 401)

  const now = Math.floor(Date.now() / 1000)
  const db = drizzle(context.env.DB)
  const [location] = await db
    .select({
      cityId: travelLocations.cityId,
      countryId: travelLocations.countryId,
      createdAt: travelLocations.createdAt,
      expiresAt: travelLocations.expiresAt,
    })
    .from(travelLocations)
    .where(and(eq(travelLocations.userId, userId), gt(travelLocations.expiresAt, now)))
    .limit(1)
  if (!location) return context.json({ error: 'No active travel location.' }, 404)
  return context.json(location)
})

travelRoutes.put('/travel-location', async (context) => {
  const userId = await getSessionUserId(context.req.raw, context.env.DB)
  if (!userId) return context.json({ error: 'Sign in to save a travel location.' }, 401)

  let payload: unknown
  try {
    payload = await context.req.json()
  } catch {
    return context.json({ error: 'Send a valid JSON request body.' }, 400)
  }
  const parsed = travelLocationSchema.safeParse(payload)
  if (!parsed.success) return context.json({ error: 'Choose a city and a valid expiry time.' }, 400)

  const now = Math.floor(Date.now() / 1000)
  if (parsed.data.expiresAt <= now || parsed.data.expiresAt > now + 30 * 24 * 60 * 60) {
    return context.json({ error: 'Travel mode must expire within the next 30 days.' }, 400)
  }

  const db = drizzle(context.env.DB)
  const [city] = await db
    .select({ id: cities.id, countryId: cities.countryId, countryIso2: countries.iso2 })
    .from(cities)
    .innerJoin(countries, eq(cities.countryId, countries.id))
    .where(eq(cities.id, parsed.data.cityId))
    .limit(1)
  if (!city) return context.json({ error: 'Choose a city from the location list.' }, 404)
  const notice = countryNoticeFor(context.env, city.countryIso2)
  if (notice) return context.json({ error: notice }, 403)

  await db
    .insert(travelLocations)
    .values({
      userId,
      cityId: city.id,
      countryId: city.countryId,
      createdAt: now,
      expiresAt: parsed.data.expiresAt,
    })
    .onConflictDoUpdate({
      target: travelLocations.userId,
      set: {
        cityId: city.id,
        countryId: city.countryId,
        createdAt: now,
        expiresAt: parsed.data.expiresAt,
      },
    })
  return context.json({ cityId: city.id, expiresAt: parsed.data.expiresAt })
})

travelRoutes.delete('/travel-location', async (context) => {
  const userId = await getSessionUserId(context.req.raw, context.env.DB)
  if (!userId) return context.json({ error: 'Sign in to clear your travel location.' }, 401)
  await drizzle(context.env.DB).delete(travelLocations).where(eq(travelLocations.userId, userId))
  return context.body(null, 204)
})
