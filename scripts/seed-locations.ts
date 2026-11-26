import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DATASET_URL =
  'https://raw.githubusercontent.com/dr5hn/countries-states-cities-database/master/json/countries+states+cities.json'
const miCountries = new Set(['US', 'GB', 'LR', 'MM'])
const ulidAlphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const args = process.argv.slice(2)
const remote = args.includes('--remote')
const local = args.includes('--local')
const maxCountriesArg = args.find((argument) => argument.startsWith('--limit-countries='))
const environmentArg = args.find((argument) => argument.startsWith('--env='))
const databaseArg = args.find((argument) => argument.startsWith('--database='))
const maxCountries = maxCountriesArg
  ? Number(maxCountriesArg.split('=')[1])
  : Number.POSITIVE_INFINITY
const environment = environmentArg?.slice('--env='.length)
const databaseName =
  databaseArg?.slice('--database='.length) ??
  (environment === 'staging'
    ? 'cherry-db-staging'
    : environment === 'production'
      ? 'cherry-db-production'
      : 'cherry-db')
const chunkByteLimit = 750_000
const databaseMode = remote ? '--remote' : '--local'
let sqlBuffer = ''
let statementCount = 0
let countryCount = 0
let stateCount = 0
let cityCount = 0
let sequence = 0
let temporaryDirectory = ''

if (remote === local) {
  throw new Error('Choose exactly one mode: --local or --remote.')
}
if (environment && environment !== 'staging' && environment !== 'production') {
  throw new Error('Choose --env=staging or --env=production.')
}
if (!databaseName.trim()) throw new Error('--database must name a D1 database.')
if (remote && !environment && !databaseArg) {
  throw new Error('Remote seeding requires --env=staging|production or --database=NAME.')
}
if (!(maxCountries > 0)) throw new Error('--limit-countries must be greater than zero.')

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

function quote(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'NULL'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL'
  return `'${String(value).replaceAll("'", "''")}'`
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

function insertStatement(table: string, columns: string[], rows: unknown[][]): string {
  const values = rows.map((row) => `(${row.map(quote).join(',')})`).join(',')
  const updates = columns
    .filter((column) => column !== 'id')
    .map((column) => `\`${column}\`=excluded.\`${column}\``)
    .join(',')
  return `INSERT INTO \`${table}\` (${columns.map((column) => `\`${column}\``).join(',')}) VALUES ${values} ON CONFLICT(\`id\`) DO UPDATE SET ${updates};\n`
}

async function executePendingSql(): Promise<void> {
  if (!sqlBuffer) return
  sequence += 1
  const sqlPath = join(temporaryDirectory, `locations-${sequence}.sql`)
  await writeFile(sqlPath, sqlBuffer, 'utf8')
  const wranglerPath = fileURLToPath(
    new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url),
  )
  const commandArgs = [wranglerPath, 'd1', 'execute', databaseName, databaseMode, '--file', sqlPath]
  if (environment) commandArgs.push('--env', environment)
  const result = spawnSync(process.execPath, commandArgs, {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  })
  if (result.stdout) process.stdout.write(result.stdout)
  if (result.stderr) process.stderr.write(result.stderr)
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`wrangler d1 execute failed for SQL batch ${sequence}.`)
  sqlBuffer = ''
  statementCount = 0
}

async function appendStatement(statement: string): Promise<void> {
  if (sqlBuffer.length + statement.length > chunkByteLimit || statementCount >= 100) {
    await executePendingSql()
  }
  sqlBuffer += statement
  statementCount += 1
}

async function appendRows(table: string, columns: string[], rows: unknown[][]): Promise<void> {
  const rowsPerStatement = 50
  for (let offset = 0; offset < rows.length; offset += rowsPerStatement) {
    await appendStatement(
      insertStatement(table, columns, rows.slice(offset, offset + rowsPerStatement)),
    )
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

  await appendRows(
    'countries',
    ['id', 'iso2', 'name', 'phone_code', 'default_distance_unit', 'currency'],
    [
      [
        countryId,
        iso2,
        country.name,
        country.phonecode ? `+${String(country.phonecode).replace(/^\+/, '')}` : null,
        miCountries.has(iso2) ? 'mi' : 'km',
        country.currency ?? null,
      ],
    ],
  )
  countryCount += 1

  const states = datasetObjects(country.states)
  const stateRows: unknown[][] = []
  const cityRows: unknown[][] = []
  for (const state of states) {
    const stateId = stableUlid(datasetId(state.id))
    stateRows.push([
      stateId,
      countryId,
      state.name,
      state.iso3166_2 ?? state.iso2 ?? null,
      coordinate(state.latitude),
      coordinate(state.longitude),
    ])
    stateCount += 1

    const stateCities = datasetObjects(state.cities)
    for (const city of stateCities) {
      cityRows.push([
        stableUlid(datasetId(city.id)),
        stateId,
        countryId,
        city.name,
        coordinate(city.latitude),
        coordinate(city.longitude),
        city.timezone ?? state.timezone ?? null,
        population(city.population),
      ])
      cityCount += 1
    }
  }

  await appendRows('states', ['id', 'country_id', 'name', 'code', 'lat', 'lng'], stateRows)

  const countryCities = datasetObjects(country.cities)
  for (const city of countryCities) {
    const cityStateId = city.state_id ? stableUlid(datasetId(city.state_id)) : null
    cityRows.push([
      stableUlid(datasetId(city.id)),
      cityStateId,
      countryId,
      city.name,
      coordinate(city.latitude),
      coordinate(city.longitude),
      city.timezone ?? null,
      population(city.population),
    ])
    cityCount += 1
  }
  await appendRows(
    'cities',
    ['id', 'state_id', 'country_id', 'name', 'lat', 'lng', 'timezone', 'population'],
    cityRows,
  )
}

async function main(): Promise<void> {
  const response = await fetch(DATASET_URL)
  if (!response.ok || !response.body) {
    throw new Error(`Could not download location dataset: HTTP ${response.status}`)
  }

  temporaryDirectory = await mkdtemp(join(tmpdir(), 'cherry-locations-'))
  try {
    for await (const country of readTopLevelObjects(response.body)) {
      await importCountry(country)
      if (countryCount % 10 === 0) {
        console.log(`Prepared ${countryCount} countries, ${stateCount} states, ${cityCount} cities`)
      }
      if (countryCount >= maxCountries) break
    }
    await executePendingSql()
    console.log(`Imported ${countryCount} countries, ${stateCount} states, ${cityCount} cities.`)
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true })
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
