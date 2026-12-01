import { and, eq, gt } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { cities, countries, travelLocations } from './db/schema'
import type { Env } from './env'
import type { AuthUser } from './session'
import { countryNoticeFor } from './trust-safety'

const travelLocationSchema = z.object({
  cityId: z.string().min(1).max(64),
  expiresAt: z.number().int().positive(),
})

export const travelRoutes = new Hono<{
  Bindings: Env
  Variables: { user: AuthUser | null }
}>()

travelRoutes.get('/travel-location', async (context) => {
  const userId = context.get('user')?.id
  if (!userId) return context.json({ error: 'Sign in to view your travel location.' }, 401)

  const now = new Date()
  const db = context.env.DRIZZLE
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
  const userId = context.get('user')?.id
  if (!userId) return context.json({ error: 'Sign in to save a travel location.' }, 401)

  let payload: unknown
  try {
    payload = await context.req.json()
  } catch {
    return context.json({ error: 'Send a valid JSON request body.' }, 400)
  }
  const parsed = travelLocationSchema.safeParse(payload)
  if (!parsed.success) return context.json({ error: 'Choose a city and a valid expiry time.' }, 400)

  const nowSeconds = Math.floor(Date.now() / 1000)
  const now = new Date(nowSeconds * 1000)
  const expiresAt = new Date(parsed.data.expiresAt * 1000)
  if (
    parsed.data.expiresAt <= nowSeconds ||
    parsed.data.expiresAt > nowSeconds + 30 * 24 * 60 * 60
  ) {
    return context.json({ error: 'Travel mode must expire within the next 30 days.' }, 400)
  }

  const db = context.env.DRIZZLE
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
      expiresAt,
    })
    .onConflictDoUpdate({
      target: travelLocations.userId,
      set: {
        cityId: city.id,
        countryId: city.countryId,
        createdAt: now,
        expiresAt,
      },
    })
  return context.json({ cityId: city.id, expiresAt: parsed.data.expiresAt })
})

travelRoutes.delete('/travel-location', async (context) => {
  const userId = context.get('user')?.id
  if (!userId) return context.json({ error: 'Sign in to clear your travel location.' }, 401)
  await context.env.DRIZZLE.delete(travelLocations).where(eq(travelLocations.userId, userId))
  return context.body(null, 204)
})
