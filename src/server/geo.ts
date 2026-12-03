import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { cities, countries, states } from './db/schema'
import type { Env } from './env'
import { countryNoticeFor } from './trust-safety'
import { PRIORITY_AFRICAN_COUNTRY_CODES } from '../shared/location'

const countryIsoSchema = z.string().regex(/^[A-Z]{2}$/)
const uuidSchema = z.string().uuid()
const cityListQuerySchema = z.object({
  q: z.string().trim().max(80).default(''),
  limit: z.coerce.number().int().min(1).max(5000).default(5000),
})
const nearestQuerySchema = z.object({
  lat: z.coerce.number().finite().min(-90).max(90),
  lng: z.coerce.number().finite().min(-180).max(180),
})
const cityRadiusMeters = 100_000

const countriesCacheSchema = z.array(
  z.object({
    id: z.string().uuid(),
    iso2: z.string(),
    name: z.string(),
    phoneCode: z.string().nullable(),
    currency: z.string().nullable(),
    defaultDistanceUnit: z.enum(['km', 'mi']),
  }),
)
const statesCacheSchema = z.array(
  z.object({
    id: z.string().uuid(),
    countryId: z.string().uuid(),
    name: z.string(),
    code: z.string().nullable(),
  }),
)

async function getCached<T>(
  cache: Env['CACHE'],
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

async function putCached(cache: Env['CACHE'], key: string, value: unknown, ttl: number) {
  await cache.put(key, JSON.stringify(value), { expirationTtl: ttl })
}

function escapeLikePrefix(value: string): string {
  return `${value.replace(/[\\%_]/g, '\\$&')}%`
}

export const geoRoutes = new Hono<{ Bindings: Env }>()

geoRoutes.get('/countries', async (context) => {
  const cached = await getCached(context.env.CACHE, 'geo:countries:global:v6', countriesCacheSchema)
  let rows = cached
  if (!rows) {
    rows = await context.env.DRIZZLE.select({
      id: countries.id,
      iso2: countries.iso2,
      name: countries.name,
      phoneCode: countries.phoneCode,
      currency: countries.currency,
      defaultDistanceUnit: countries.defaultDistanceUnit,
    })
      .from(countries)
      .orderBy(
        sql`CASE ${countries.iso2} ${sql.join(
          PRIORITY_AFRICAN_COUNTRY_CODES.map((code, index) => sql`WHEN ${code} THEN ${index}`),
          sql` `,
        )} ELSE ${PRIORITY_AFRICAN_COUNTRY_CODES.length} END`,
        asc(countries.name),
      )
    await putCached(context.env.CACHE, 'geo:countries:global:v6', rows, 86_400)
  }
  context.header('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800')
  return context.json(
    rows.map((row) => {
      const notice = countryNoticeFor(context.env, row.iso2)
      return { ...row, available: notice === null, notice }
    }),
  )
})

geoRoutes.get('/countries/:iso2/states', async (context) => {
  const parsedIso = countryIsoSchema.safeParse(context.req.param('iso2').toUpperCase())
  if (!parsedIso.success)
    return context.json({ error: 'That country is not available in Cherryy.' }, 404)

  const cacheKey = `geo:states:${parsedIso.data}:v6`
  const cached = await getCached(context.env.CACHE, cacheKey, statesCacheSchema)
  if (cached) {
    context.header('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=86400')
    return context.json(cached)
  }

  const [country] = await context.env.DRIZZLE.select({ id: countries.id })
    .from(countries)
    .where(eq(countries.iso2, parsedIso.data))
    .limit(1)
  if (!country) return context.json({ error: 'Location data is not seeded yet.' }, 503)

  const rows = await context.env.DRIZZLE.select({
    id: states.id,
    countryId: states.countryId,
    name: states.name,
    code: states.code,
  })
    .from(states)
    .where(eq(states.countryId, country.id))
    .orderBy(asc(states.name))
  await putCached(context.env.CACHE, cacheKey, rows, 21_600)
  context.header('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=86400')
  return context.json(rows)
})

async function listCities(
  env: Env,
  query: z.infer<typeof cityListQuerySchema>,
  where: SQL | undefined,
) {
  return env.DRIZZLE.select({
    id: cities.id,
    name: cities.name,
    stateId: cities.stateId,
    stateName: states.name,
    countryId: cities.countryId,
    countryIso2: countries.iso2,
    countryName: countries.name,
    defaultDistanceUnit: countries.defaultDistanceUnit,
    lat: sql<number | null>`round(${cities.lat}::numeric, 2)::float8`,
    lng: sql<number | null>`round(${cities.lng}::numeric, 2)::float8`,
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
  const stateId = uuidSchema.safeParse(context.req.param('id'))
  if (!query.success || !stateId.success) {
    return context.json({ error: 'Choose a valid state and city search.' }, 400)
  }
  const search = query.data.q
    ? sql`${cities.name} ILIKE ${escapeLikePrefix(query.data.q)}`
    : undefined
  const where = and(eq(cities.stateId, stateId.data), search)
  return context.json(await listCities(context.env, query.data, where))
})

geoRoutes.get('/countries/:iso2/cities', async (context) => {
  const parsedIso = countryIsoSchema.safeParse(context.req.param('iso2').toUpperCase())
  const query = cityListQuerySchema.safeParse(context.req.query())
  if (!parsedIso.success || !query.success) {
    return context.json({ error: 'That country is not available in Cherryy.' }, 404)
  }
  const [country] = await context.env.DRIZZLE.select({ id: countries.id })
    .from(countries)
    .where(eq(countries.iso2, parsedIso.data))
    .limit(1)
  if (!country) return context.json({ error: 'Location data is not seeded yet.' }, 503)
  const search = query.data.q
    ? sql`${cities.name} ILIKE ${escapeLikePrefix(query.data.q)}`
    : undefined
  return context.json(
    await listCities(context.env, query.data, and(eq(cities.countryId, country.id), search)),
  )
})

geoRoutes.get('/cities/:id', async (context) => {
  const id = uuidSchema.safeParse(context.req.param('id'))
  if (!id.success) return context.json({ error: 'Invalid city ID.' }, 400)
  const [city] = await context.env.DRIZZLE.select({
    id: cities.id,
    name: cities.name,
    stateId: cities.stateId,
    stateName: states.name,
    countryId: cities.countryId,
    countryIso2: countries.iso2,
    countryName: countries.name,
    defaultDistanceUnit: countries.defaultDistanceUnit,
    lat: sql<number | null>`round(${cities.lat}::numeric, 2)::float8`,
    lng: sql<number | null>`round(${cities.lng}::numeric, 2)::float8`,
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

geoRoutes.get('/nearest-city', async (context) => {
  const query = nearestQuerySchema.safeParse(context.req.query())
  if (!query.success) {
    return context.json({ error: 'Provide valid latitude and longitude.' }, 400)
  }
  const { lat, lng } = query.data
  const point = sql`ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::extensions.geography`
  const distance = sql<number>`ST_Distance(${cities.geog}, ${point})`
  const [nearest] = await context.env.DRIZZLE.select({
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
    distanceMeters: distance,
  })
    .from(cities)
    .innerJoin(countries, eq(cities.countryId, countries.id))
    .leftJoin(states, eq(cities.stateId, states.id))
    .where(
      and(
        sql`${cities.geog} IS NOT NULL`,
        sql`ST_DWithin(${cities.geog}, ${point}, ${cityRadiusMeters})`,
      ),
    )
    .orderBy(distance)
    .limit(1)
  if (!nearest) return context.json({ error: 'No city found within 100 km.' }, 404)
  const notice = countryNoticeFor(context.env, nearest.countryIso2)
  if (notice) return context.json({ error: notice }, 403)
  return context.json({
    ...nearest,
    lat: nearest.lat === null ? null : Math.round(nearest.lat * 100) / 100,
    lng: nearest.lng === null ? null : Math.round(nearest.lng * 100) / 100,
  })
})

geoRoutes.get('/nearest', (context) => context.redirect('/api/geo/nearest-city', 308))
