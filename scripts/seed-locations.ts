import postgres from 'postgres'
import { z } from 'zod'
import { SUPPORTED_AFRICAN_COUNTRY_CODES } from '../src/shared/location'

const DATASET_URL =
  'https://raw.githubusercontent.com/dr5hn/countries-states-cities-database/master/json/countries+states+cities.json'
const miCountries = new Set(['US', 'GB', 'LR', 'MM'])
const supportedCountries = new Set<string>(SUPPORTED_AFRICAN_COUNTRY_CODES)
const ulidAlphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const databaseUrl = z
  .string()
  .url()
  .parse(process.env.DIRECT_URL ?? process.env.DATABASE_URL)
const maxCountriesArg = process.argv
  .slice(2)
  .find((argument) => argument.startsWith('--limit-countries='))
const maxCountries = maxCountriesArg
  ? z.coerce.number().int().positive().parse(maxCountriesArg.slice('--limit-countries='.length))
  : Number.POSITIVE_INFINITY
const db = postgres(databaseUrl, { max: 1, prepare: false })
type SqlValue = string | number | null
const tableColumns = {
  countries: ['id', 'iso2', 'name', 'phone_code', 'default_distance_unit', 'currency'],
  states: ['id', 'country_id', 'name', 'code', 'lat', 'lng'],
  cities: ['id', 'state_id', 'country_id', 'name', 'lat', 'lng', 'timezone', 'population'],
} as const
let countryCount = 0
let stateCount = 0
let cityCount = 0

function stableUlid(sourceId: string | number): string {
  let numericId = BigInt(sourceId)
  if (numericId < 0n || numericId >= 1n << 80n) {
    throw new Error(`Dataset ID is outside the ULID range: ${sourceId}`)
  }
  let output = ''
  for (let index = 0; index < 26; index += 1) {
    output = ulidAlphabet[Number(numericId & 31n)] + output
    numericId >>= 5n
  }
  return output
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Location dataset record is missing ${label}.`)
  }
  return value
}

function coordinate(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function population(value: unknown): number | null {
  const parsed = coordinate(value)
  return parsed === null ? null : Math.trunc(parsed)
}

function datasetObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Location dataset contains an invalid object.')
  }
  return value as Record<string, unknown>
}

function datasetId(value: unknown): string | number {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new Error('Location dataset contains a record without a valid ID.')
  }
  return value
}

function datasetObjects(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return []
  return value.map(datasetObject)
}

async function appendRows(table: keyof typeof tableColumns, rows: SqlValue[][]): Promise<void> {
  const columns = tableColumns[table]
  const rowsPerStatement = 100
  for (let offset = 0; offset < rows.length; offset += rowsPerStatement) {
    const chunk = rows.slice(offset, offset + rowsPerStatement)
    let placeholder = 0
    const values = chunk.map((row) => `(${row.map(() => `$${++placeholder}`).join(',')})`)
    const updates = columns
      .filter((column) => column !== 'id')
      .map((column) => `"${column}" = EXCLUDED."${column}"`)
      .join(', ')
    const query = `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(', ')}) VALUES ${values.join(', ')} ON CONFLICT ("id") DO UPDATE SET ${updates}`
    await db.unsafe(query, chunk.flat())
    if (table === 'cities') {
      for (const row of chunk) {
        const id = row[0]
        const lat = row[4]
        const lng = row[5]
        if (typeof lat === 'number' && typeof lng === 'number') {
          await db.unsafe(
            'UPDATE "cities" SET "geog" = ST_SetSRID(ST_MakePoint($2, $3), 4326)::extensions.geography WHERE "id" = $1',
            [id, lng, lat],
          )
        }
      }
    }
  }
}

async function* readTopLevelObjects(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let objectText = ''
  let depth = 0
  let inString = false
  let escaped = false

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const text = decoder.decode(value, { stream: true })
      for (const character of text) {
        if (depth === 0) {
          if (character !== '{') continue
          depth = 1
          objectText = '{'
          inString = false
          escaped = false
          continue
        }

        objectText += character
        if (inString) {
          if (escaped) escaped = false
          else if (character === '\\') escaped = true
          else if (character === '"') inString = false
          continue
        }
        if (character === '"') inString = true
        else if (character === '{') depth += 1
        else if (character === '}') {
          depth -= 1
          if (depth === 0) {
            yield JSON.parse(objectText) as unknown
            objectText = ''
          }
        }
      }
    }

    const tail = decoder.decode()
    if (depth !== 0 || tail.trim()) {
      throw new Error('Dataset ended with an incomplete JSON object.')
    }
  } finally {
    reader.releaseLock()
  }
}

async function importCountry(value: unknown): Promise<void> {
  const country = datasetObject(value)
  const countryId = stableUlid(datasetId(country.id))
  const iso2 = String(country.iso2 ?? '').toUpperCase()
  if (!/^[A-Z]{2}$/.test(iso2) || typeof country.name !== 'string' || !country.name) {
    throw new Error(`Dataset country is missing a valid ISO2 code or name: ${country.id}`)
  }
  if (!supportedCountries.has(iso2)) return

  await appendRows('countries', [
    [
      countryId,
      iso2,
      country.name,
      country.phonecode ? `+${String(country.phonecode).replace(/^\+/, '')}` : null,
      miCountries.has(iso2) ? 'mi' : 'km',
      optionalText(country.currency),
    ],
  ])
  countryCount += 1

  const states = datasetObjects(country.states)
  const stateRows: SqlValue[][] = []
  const cityRows: SqlValue[][] = []
  for (const state of states) {
    const stateId = stableUlid(datasetId(state.id))
    const stateName = requiredText(state.name, 'a state name')
    stateRows.push([
      stateId,
      countryId,
      stateName,
      optionalText(state.iso3166_2) ?? optionalText(state.iso2),
      coordinate(state.latitude),
      coordinate(state.longitude),
    ])
    stateCount += 1

    const stateCities = datasetObjects(state.cities)
    for (const city of stateCities) {
      const cityName = requiredText(city.name, 'a city name')
      cityRows.push([
        stableUlid(datasetId(city.id)),
        stateId,
        countryId,
        cityName,
        coordinate(city.latitude),
        coordinate(city.longitude),
        optionalText(city.timezone) ?? optionalText(state.timezone),
        population(city.population),
      ])
      cityCount += 1
    }
  }

  await appendRows('states', stateRows)

  const countryCities = datasetObjects(country.cities)
  for (const city of countryCities) {
    const cityName = requiredText(city.name, 'a city name')
    const cityStateId =
      city.state_id === undefined || city.state_id === null || city.state_id === ''
        ? null
        : stableUlid(datasetId(city.state_id))
    cityRows.push([
      stableUlid(datasetId(city.id)),
      cityStateId,
      countryId,
      cityName,
      coordinate(city.latitude),
      coordinate(city.longitude),
      optionalText(city.timezone),
      population(city.population),
    ])
    cityCount += 1
  }
  await appendRows('cities', cityRows)
}

async function main(): Promise<void> {
  const response = await fetch(DATASET_URL)
  if (!response.ok || !response.body) {
    throw new Error(`Could not download location dataset: HTTP ${response.status}`)
  }

  try {
    for await (const country of readTopLevelObjects(response.body)) {
      await importCountry(country)
      if (countryCount % 10 === 0) {
        console.log(`Prepared ${countryCount} countries, ${stateCount} states, ${cityCount} cities`)
      }
      if (countryCount >= maxCountries) break
    }
    console.log(`Imported ${countryCount} countries, ${stateCount} states, ${cityCount} cities.`)
  } finally {
    await db.end()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
