import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import type { Env } from '../src/server/env'
import { geoRoutes } from '../src/server/geo'
import type { AuthUser } from '../src/server/session'

const env = {} as Env
const authenticatedUser: AuthUser = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'member@example.com',
  emailVerified: true,
  status: 'active',
  isAdmin: false,
  profileComplete: true,
}

describe('bundled location catalog routes', () => {
  it('returns all 37 Nigerian states and more than the first three Lagos cities', async () => {
    const statesResponse = await geoRoutes.request('/countries/NG/states', {}, env)
    expect(statesResponse.status).toBe(200)
    const states = (await statesResponse.json()) as Array<{
      id: string
      name: string
    }>
    expect(states).toHaveLength(37)

    const lagos = states.find((state) => state.name === 'Lagos')
    expect(lagos).toBeDefined()
    const citiesResponse = await geoRoutes.request(
      `/states/${lagos?.id}/cities?limit=10000`,
      {},
      env,
    )
    expect(citiesResponse.status).toBe(200)
    const cities = (await citiesResponse.json()) as Array<{ name: string }>
    expect(cities.length).toBeGreaterThan(3)
  })

  it('requires an authenticated user to synchronize a selected city', async () => {
    const response = await geoRoutes.request(
      '/ensure-city',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cityId: '00000000-0000-4000-8000-000000000000' }),
      },
      env,
    )
    expect(response.status).toBe(401)
  })

  it('creates location rows transactionally when an authenticated member selects a city', async () => {
    const writes: string[] = []
    const pg = {
      async begin<T>(callback: (transaction: unknown) => Promise<T>) {
        const transaction = async (strings: TemplateStringsArray) => {
          writes.push(strings.join(' '))
          return writes.length === 1 ? [{ id: '00000000-0000-4000-8000-000000000002' }] : []
        }
        return callback(transaction)
      },
    } as unknown as Env['PG']
    const authenticatedRoutes = new Hono<{
      Bindings: Env
      Variables: { user: AuthUser | null }
    }>()
    authenticatedRoutes.use('*', async (context, next) => {
      context.set('user', authenticatedUser)
      await next()
    })
    authenticatedRoutes.route('/api/geo', geoRoutes)

    const countriesResponse = await geoRoutes.request('/countries/NG/states', {}, env)
    const states = (await countriesResponse.json()) as Array<{ id: string; name: string }>
    const lagos = states.find((state) => state.name === 'Lagos')
    expect(lagos).toBeDefined()
    const lagosCitiesResponse = await geoRoutes.request(
      `/states/${lagos?.id}/cities?limit=1`,
      {},
      env,
    )
    const cityId = ((await lagosCitiesResponse.json()) as Array<{ id: string }>)[0]?.id
    if (!cityId) throw new Error('The location catalog has no Lagos cities.')
    const response = await authenticatedRoutes.request(
      'https://cherry.example/api/geo/ensure-city',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cityId }),
      },
      { PG: pg } as Env,
    )

    expect(response.status).toBe(200)
    expect(writes).toHaveLength(3)
    expect(writes[0]).toContain('INSERT INTO public.countries')
    expect(writes[1]).toContain('INSERT INTO public.states')
    expect(writes[2]).toContain('INSERT INTO public.cities')
  })
})
