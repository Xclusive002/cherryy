import { and, asc, desc, eq, gte, lte, or, sql, type SQL } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { Hono } from 'hono'
import { z } from 'zod'
import { boundingBox, coordinatesSchema, haversineKm } from '../shared/geo'
import { cities, countries, states } from './db/schema'
import type { Env } from './env'
import { countryNoticeFor } from './trust-safety'

const countryIsoSchema = z.string().regex(/^[A-Za-z]{2}$/)
const cityListQuerySchema = z.object({
  q: z.string().trim().max(80).default(''),
  limit: z.coerce.number().int().min(1).max(100).default(30),
})
const nearestQuerySchema = coordinatesSchema.extend({
  lat: z.coerce.number().finite().min(-90).max(90),
  lng: z.coerce.number().finite().min(-180).max(180),
})
const cityRadiusKm = 100

const countriesCacheSchema = z.array(
  z.object({
    id: z.string(),
    iso2: z.string(),
    name: z.string(),
    phoneCode: z.string().nullable(),
    currency: z.string().nullable(),
    defaultDistanceUnit: z.enum(['km', 'mi']),
    available: z.boolean().optional(),
    notice: z.string().nullable().optional(),
  }),
)
const statesCacheSchema = z.array(
  z.object({
    id: z.string(),
    countryId: z.string(),
    name: z.string(),
    code: z.string().nullable(),
  }),
)

async function getCached<T>(
  cache: KVNamespace,
  key: string,
  schema: z.ZodType<T>,
): Promise<T | null> {
  const cached = await cache.get(key)
  if (cached === null) return null
  try {
    return schema.parse(JSON.parse(cached))
  } catch {
    await cache.delete(key)
    return null
  }
}

async function putCached(cache: KVNamespace, key: string, value: unknown, ttl: number) {
  await cache.put(key, JSON.stringify(value), { expirationTtl: ttl })
}

export const geoRoutes = new Hono<{ Bindings: Env }>()

geoRoutes.get('/countries', async (context) => {
  const cached = await getCached(context.env.CACHE, 'geo:countries:v1', countriesCacheSchema)
  if (cached) {
    context.header('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800')
    return context.json(
      cached.map((row) => {
        const notice = countryNoticeFor(context.env, row.iso2)
        return { ...row, available: notice === null, notice }
      }),
    )
  }

  const db = drizzle(context.env.DB)
  const rows = await db
    .select({
      id: countries.id,
      iso2: countries.iso2,
      name: countries.name,
      phoneCode: countries.phoneCode,
      currency: countries.currency,
      defaultDistanceUnit: countries.defaultDistanceUnit,
    })
    .from(countries)
    .orderBy(asc(countries.name))

  await putCached(context.env.CACHE, 'geo:countries:v1', rows, 86400)
  context.header('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800')
  return context.json(
    rows.map((row) => {
      const notice = countryNoticeFor(context.env, row.iso2)
      return { ...row, available: notice === null, notice }
    }),
  )
})

geoRoutes.get('/countries/:iso2/states', async (context) => {
  const parsedIso = countryIsoSchema.safeParse(context.req.param('iso2'))
  if (!parsedIso.success) return context.json({ error: 'Use a two-letter country code.' }, 400)
  const iso2 = parsedIso.data.toUpperCase()
  const cacheKey = `geo:states:${iso2}:v1`
  const cached = await getCached(context.env.CACHE, cacheKey, statesCacheSchema)
  if (cached) {
    context.header('Cache-Control', 'public, max-age=21600, stale-while-revalidate=86400')
    return context.json(cached)
  }

  const db = drizzle(context.env.DB)
  const [country] = await db
    .select({ id: countries.id })
    .from(countries)
    .where(eq(countries.iso2, iso2))
    .limit(1)
  if (!country) return context.json({ error: 'Country not found.' }, 404)

  const rows = await db
    .select({ id: states.id, countryId: states.countryId, name: states.name, code: states.code })
    .from(states)
    .where(eq(states.countryId, country.id))
    .orderBy(asc(states.name))

  await putCached(context.env.CACHE, cacheKey, rows, 21600)
  context.header('Cache-Control', 'public, max-age=21600, stale-while-revalidate=86400')
  return context.json(rows)
})

async function listCities(
  env: Env,
  query: z.infer<typeof cityListQuerySchema>,
  where: SQL | undefined,
) {
  const db = drizzle(env.DB)
  return db
    .select({
      id: cities.id,
      name: cities.name,
      stateId: cities.stateId,
      stateName: states.name,
      countryId: cities.countryId,
      countryIso2: countries.iso2,
      countryName: countries.name,
      defaultDistanceUnit: countries.defaultDistanceUnit,
      lat: cities.lat,
      lng: cities.lng,
      timezone: cities.timezone,
      population: cities.population,
    })
    .from(cities)
    .innerJoin(countries, eq(cities.countryId, countries.id))
    .leftJoin(states, eq(cities.stateId, states.id))
    .where(where)
    .orderBy(desc(sql`coalesce(${cities.population}, 0)`), asc(cities.name))
    .limit(query.limit)
}

geoRoutes.get('/states/:id/cities', async (context) => {
  const query = cityListQuerySchema.safeParse(context.req.query())
  if (!query.success) return context.json({ error: 'Invalid city search options.' }, 400)
  const stateId = z.string().min(1).max(64).safeParse(context.req.param('id'))
  if (!stateId.success) return context.json({ error: 'Invalid state ID.' }, 400)
  const where = query.data.q
    ? and(eq(cities.stateId, stateId.data), sql`${cities.name} LIKE ${`${query.data.q}%`}`)
    : eq(cities.stateId, stateId.data)
  return context.json(await listCities(context.env, query.data, where))
})

geoRoutes.get('/countries/:iso2/cities', async (context) => {
  const parsedIso = countryIsoSchema.safeParse(context.req.param('iso2'))
  const query = cityListQuerySchema.safeParse(context.req.query())
  if (!parsedIso.success || !query.success) {
    return context.json({ error: 'Invalid country or city search options.' }, 400)
  }

  const db = drizzle(context.env.DB)
  const iso2 = parsedIso.data.toUpperCase()
  const [country] = await db
    .select({ id: countries.id })
    .from(countries)
    .where(eq(countries.iso2, iso2))
    .limit(1)
  if (!country) return context.json({ error: 'Country not found.' }, 404)
  const where = query.data.q
    ? and(eq(cities.countryId, country.id), sql`${cities.name} LIKE ${`${query.data.q}%`}`)
    : eq(cities.countryId, country.id)
  return context.json(await listCities(context.env, query.data, where))
})

geoRoutes.get('/cities/:id', async (context) => {
  const id = z.string().min(1).max(64).safeParse(context.req.param('id'))
  if (!id.success) return context.json({ error: 'Invalid city ID.' }, 400)
  const db = drizzle(context.env.DB)
  const [city] = await db
    .select({
      id: cities.id,
      name: cities.name,
      stateId: cities.stateId,
      stateName: states.name,
      countryId: cities.countryId,
      countryIso2: countries.iso2,
      countryName: countries.name,
      defaultDistanceUnit: countries.defaultDistanceUnit,
      lat: cities.lat,
      lng: cities.lng,
      timezone: cities.timezone,
      population: cities.population,
    })
    .from(cities)
    .innerJoin(countries, eq(cities.countryId, countries.id))
    .leftJoin(states, eq(cities.stateId, states.id))
    .where(eq(cities.id, id.data))
    .limit(1)
  if (!city) return context.json({ error: 'City not found.' }, 404)
  return context.json(city)
})

geoRoutes.get('/nearest', async (context) => {
  const query = nearestQuerySchema.safeParse(context.req.query())
  if (!query.success) return context.json({ error: 'Provide valid latitude and longitude.' }, 400)

  const { lat, lng } = query.data
  const box = boundingBox(lat, lng, cityRadiusKm)
  const longitudeConditions = box.longitudeRanges.map(([west, east]) =>
    and(gte(cities.lng, west), lte(cities.lng, east)),
  )
  const db = drizzle(context.env.DB)
  const candidates = await db
    .select({
      id: cities.id,
      name: cities.name,
      stateId: cities.stateId,
      stateName: states.name,
      countryId: cities.countryId,
      countryIso2: countries.iso2,
      countryName: countries.name,
      defaultDistanceUnit: countries.defaultDistanceUnit,
      lat: cities.lat,
      lng: cities.lng,
      timezone: cities.timezone,
      population: cities.population,
    })
    .from(cities)
    .innerJoin(countries, eq(cities.countryId, countries.id))
    .leftJoin(states, eq(cities.stateId, states.id))
    .where(
      and(
        gte(cities.lat, box.south),
        lte(cities.lat, box.north),
        or(...longitudeConditions),
        sql`${cities.lat} IS NOT NULL AND ${cities.lng} IS NOT NULL`,
      ),
    )
    .limit(1000)

  const nearest = candidates
    .map((city) => ({
      ...city,
      distanceKm: haversineKm(lat, lng, city.lat ?? 0, city.lng ?? 0),
    }))
    .filter((city) => city.distanceKm <= cityRadiusKm)
    .sort((left, right) => left.distanceKm - right.distanceKm)[0]
  if (!nearest) return context.json({ error: 'No city found within 100 km.' }, 404)

  return context.json({
    ...nearest,
    lat: nearest.lat === null ? null : Math.round(nearest.lat * 100) / 100,
    lng: nearest.lng === null ? null : Math.round(nearest.lng * 100) / 100,
  })
})
