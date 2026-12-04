import { Hono } from 'hono'
import { z } from 'zod'
import locationData from './location-catalog.generated.json'
import type { Env } from './env'
import type { AuthUser } from './session'
import { getSafeDatabaseErrorDetails } from './db-error-details'
import { countryNoticeFor } from './trust-safety'
import { haversineKm } from '../shared/geo'
import { PRIORITY_AFRICAN_COUNTRY_CODES } from '../shared/location'

const countryIsoSchema = z.string().regex(/^[A-Z]{2}$/)
const uuidSchema = z.string().uuid()
const cityListQuerySchema = z.object({
  q: z.string().trim().max(80).default(''),
  limit: z.coerce.number().int().min(1).max(10_000).default(10_000),
})
const nearestQuerySchema = z.object({
  lat: z.coerce.number().finite().min(-90).max(90),
  lng: z.coerce.number().finite().min(-180).max(180),
})
const ensureCitySchema = z.object({ cityId: uuidSchema })

const locationCatalogSchema = z.object({
  source: z.string(),
  countries: z.array(
    z.object({
      id: uuidSchema,
      iso2: z.string().length(2),
      name: z.string(),
      phoneCode: z.string().nullable(),
      currency: z.string().nullable(),
      defaultDistanceUnit: z.enum(['km', 'mi']),
    }),
  ),
  states: z.array(
    z.object({
      id: uuidSchema,
      countryId: uuidSchema,
      name: z.string(),
      code: z.string().nullable(),
      lat: z.number().nullable(),
      lng: z.number().nullable(),
    }),
  ),
  cities: z.array(
    z.object({
      id: uuidSchema,
      stateId: uuidSchema.nullable(),
      countryId: uuidSchema,
      name: z.string(),
      lat: z.number().nullable(),
      lng: z.number().nullable(),
      timezone: z.string().nullable(),
      population: z.number().nullable(),
    }),
  ),
})

const locationCatalog = locationCatalogSchema.parse(locationData)
const countriesByIso2 = new Map(locationCatalog.countries.map((country) => [country.iso2, country]))
const countriesById = new Map(locationCatalog.countries.map((country) => [country.id, country]))
const statesById = new Map(locationCatalog.states.map((state) => [state.id, state]))
const citiesById = new Map(locationCatalog.cities.map((city) => [city.id, city]))
const countryPriority = new Map<string, number>(
  PRIORITY_AFRICAN_COUNTRY_CODES.map((code, index) => [code, index]),
)

function cityChoice(city: (typeof locationCatalog.cities)[number], countryId = city.countryId) {
  const country = countriesById.get(city.countryId)
  const state = city.stateId ? statesById.get(city.stateId) : null
  if (!country) throw new Error('The bundled location catalog has a city without a country.')
  return {
    id: city.id,
    name: city.name,
    stateId: city.stateId,
    stateName: state?.name ?? null,
    countryId,
    countryIso2: country.iso2,
    countryName: country.name,
    defaultDistanceUnit: country.defaultDistanceUnit,
    lat: city.lat === null ? null : Math.round(city.lat * 100) / 100,
    lng: city.lng === null ? null : Math.round(city.lng * 100) / 100,
    timezone: city.timezone,
    population: city.population,
  }
}

function listCities(
  query: z.infer<typeof cityListQuerySchema>,
  predicate: (id: string) => boolean,
) {
  const search = query.q.toLocaleLowerCase()
  return locationCatalog.cities
    .filter((city) => predicate(city.id) && city.name.toLocaleLowerCase().startsWith(search))
    .sort(
      (left, right) =>
        (right.population ?? 0) - (left.population ?? 0) || left.name.localeCompare(right.name),
    )
    .slice(0, query.limit)
    .map((city) => cityChoice(city))
}

export const geoRoutes = new Hono<{
  Bindings: Env
  Variables: { user: AuthUser | null }
}>()

geoRoutes.get('/countries', (context) => {
  context.header('Cache-Control', 'no-store')
  const rows = [...locationCatalog.countries].sort(
    (left, right) =>
      (countryPriority.get(left.iso2) ?? Number.MAX_SAFE_INTEGER) -
        (countryPriority.get(right.iso2) ?? Number.MAX_SAFE_INTEGER) ||
      left.name.localeCompare(right.name),
  )
  return context.json(
    rows.map((row) => {
      const notice = countryNoticeFor(context.env, row.iso2)
      return { ...row, available: notice === null, notice }
    }),
  )
})

geoRoutes.get('/countries/:iso2/states', (context) => {
  const parsedIso = countryIsoSchema.safeParse(context.req.param('iso2').toUpperCase())
  if (!parsedIso.success)
    return context.json({ error: 'That country is not available in Cherryy.' }, 404)
  const country = countriesByIso2.get(parsedIso.data)
  if (!country) return context.json({ error: 'That country is not in the location catalog.' }, 404)

  context.header('Cache-Control', 'no-store')
  return context.json(
    locationCatalog.states
      .filter((state) => state.countryId === country.id)
      .sort((left, right) => left.name.localeCompare(right.name))
      .map(({ id, countryId, name, code }) => ({ id, countryId, name, code })),
  )
})

geoRoutes.get('/states/:id/cities', (context) => {
  const query = cityListQuerySchema.safeParse(context.req.query())
  const stateId = uuidSchema.safeParse(context.req.param('id'))
  if (!query.success || !stateId.success || !statesById.has(stateId.data)) {
    return context.json({ error: 'Choose a valid state and city search.' }, 400)
  }
  context.header('Cache-Control', 'no-store')
  return context.json(
    listCities(query.data, (cityId) => citiesById.get(cityId)?.stateId === stateId.data),
  )
})

geoRoutes.get('/countries/:iso2/cities', (context) => {
  const parsedIso = countryIsoSchema.safeParse(context.req.param('iso2').toUpperCase())
  const query = cityListQuerySchema.safeParse(context.req.query())
  if (!parsedIso.success || !query.success) {
    return context.json({ error: 'That country is not available in Cherryy.' }, 404)
  }
  const country = countriesByIso2.get(parsedIso.data)
  if (!country) return context.json({ error: 'That country is not in the location catalog.' }, 404)

  context.header('Cache-Control', 'no-store')
  return context.json(
    listCities(query.data, (cityId) => citiesById.get(cityId)?.countryId === country.id),
  )
})

geoRoutes.get('/cities/:id', (context) => {
  const id = uuidSchema.safeParse(context.req.param('id'))
  if (!id.success) return context.json({ error: 'Invalid city ID.' }, 400)
  const city = citiesById.get(id.data)
  if (!city) return context.json({ error: 'City not found.' }, 404)
  context.header('Cache-Control', 'no-store')
  return context.json(cityChoice(city))
})

geoRoutes.post('/ensure-city', async (context) => {
  const accessToken = /^Bearer ([^\s]+)$/i.exec(context.req.header('Authorization') ?? '')?.[1]
  if (!accessToken) return context.json({ error: 'Sign in to save a location.' }, 401)

  try {
    const { data, error } = await context.env.SUPABASE.auth.getUser(accessToken)
    if (error || !data.user) return context.json({ error: 'Sign in to save a location.' }, 401)
  } catch (error) {
    console.error('Location session validation failed.', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    })
    return context.json({ error: 'Your sign-in could not be verified. Try again shortly.' }, 503)
  }

  const body = ensureCitySchema.safeParse(await context.req.json().catch(() => null))
  if (!body.success) return context.json({ error: 'Choose a valid city.' }, 400)

  const city = citiesById.get(body.data.cityId)
  if (!city) return context.json({ error: 'Choose a city from the location list.' }, 404)
  const country = countriesById.get(city.countryId)
  const state = city.stateId ? statesById.get(city.stateId) : null
  if (!country || (city.stateId && !state)) {
    return context.json({ error: 'This city is missing required location details.' }, 500)
  }
  const notice = countryNoticeFor(context.env, country.iso2)
  if (notice) return context.json({ error: notice }, 403)

  let stage = 'country'
  try {
    const countryId = await context.env.PG.begin(async (transaction) => {
      const [countryRow] = await transaction`
        INSERT INTO public.countries
          (id, iso2, name, phone_code, default_distance_unit, currency)
        VALUES
          (${country.id}::uuid, ${country.iso2}, ${country.name}, ${country.phoneCode},
           ${country.defaultDistanceUnit}, ${country.currency})
        ON CONFLICT (iso2) DO UPDATE SET
          name = EXCLUDED.name,
          phone_code = EXCLUDED.phone_code,
          default_distance_unit = EXCLUDED.default_distance_unit,
          currency = EXCLUDED.currency
        RETURNING id::text AS id
      `
      if (!countryRow || typeof countryRow.id !== 'string') {
        throw new Error('The location country could not be stored.')
      }

      if (state) {
        stage = 'state'
        await transaction`
          INSERT INTO public.states (id, country_id, name, code, lat, lng)
          VALUES
            (${state.id}::uuid, ${countryRow.id}::uuid, ${state.name}, ${state.code}, ${state.lat}, ${state.lng})
          ON CONFLICT (id) DO UPDATE SET
            country_id = EXCLUDED.country_id,
            name = EXCLUDED.name,
            code = EXCLUDED.code,
            lat = EXCLUDED.lat,
            lng = EXCLUDED.lng
        `
      }

      stage = 'city'
      await transaction`
        INSERT INTO public.cities
          (id, state_id, country_id, name, lat, lng, geog, timezone, population)
        VALUES
          (${city.id}::uuid, ${city.stateId}::uuid, ${countryRow.id}::uuid, ${city.name},
           ${city.lat}, ${city.lng},
           CASE WHEN ${city.lat}::double precision IS NULL
                   OR ${city.lng}::double precision IS NULL THEN NULL
             ELSE ST_SetSRID(
               ST_MakePoint(${city.lng}::double precision, ${city.lat}::double precision),
               4326
             )::extensions.geography
           END,
           ${city.timezone}, ${city.population})
        ON CONFLICT (id) DO UPDATE SET
          state_id = EXCLUDED.state_id,
          country_id = EXCLUDED.country_id,
          name = EXCLUDED.name,
          lat = EXCLUDED.lat,
          lng = EXCLUDED.lng,
          geog = EXCLUDED.geog,
          timezone = EXCLUDED.timezone,
          population = EXCLUDED.population
      `
      return countryRow.id
    })
    return context.json(cityChoice(city, countryId))
  } catch (error) {
    console.error('Location catalog sync failed.', {
      stage,
      errorName: error instanceof Error ? error.name : 'UnknownError',
      ...getSafeDatabaseErrorDetails(error),
    })
    return context.json({ error: 'This location could not be saved. Try again shortly.' }, 503)
  }
})

geoRoutes.get('/nearest-city', (context) => {
  const query = nearestQuerySchema.safeParse(context.req.query())
  if (!query.success) {
    return context.json({ error: 'Provide valid latitude and longitude.' }, 400)
  }
  const nearest = locationCatalog.cities
    .filter((city) => city.lat !== null && city.lng !== null)
    .map((city) => {
      if (city.lat === null || city.lng === null) {
        throw new Error('The location catalog changed while resolving a city.')
      }
      return {
        city,
        distanceMeters: haversineKm(query.data.lat, query.data.lng, city.lat, city.lng) * 1000,
      }
    })
    .filter((result) => result.distanceMeters <= 100_000)
    .sort((left, right) => left.distanceMeters - right.distanceMeters)[0]
  if (!nearest) return context.json({ error: 'No city found within 100 km.' }, 404)

  const country = countriesById.get(nearest.city.countryId)
  if (!country)
    return context.json({ error: 'The nearest city is not in the location catalog.' }, 500)
  const notice = countryNoticeFor(context.env, country.iso2)
  if (notice) return context.json({ error: notice }, 403)
  return context.json({
    ...cityChoice(nearest.city),
    distanceMeters: Math.round(nearest.distanceMeters),
  })
})

geoRoutes.get('/nearest', (context) => context.redirect('/api/geo/nearest-city', 308))
