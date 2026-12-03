import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const seedFiles = [
  'supabase-location-seed.sql',
  'supabase-location-seed-regions-02.sql',
  'supabase-location-seed-regions-03.sql',
  'supabase-location-seed-cities-01.sql',
  'supabase-location-seed-cities-02.sql',
  'supabase-location-seed-cities-03.sql',
  'supabase-location-seed-cities-04.sql',
]

type TableName = 'countries' | 'states' | 'cities'

function parseValue(value: string): string | number | null {
  const trimmed = value.trim()
  if (trimmed.toUpperCase() === 'NULL') return null
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replaceAll("''", "'")
  }
  const number = Number(trimmed)
  if (!Number.isFinite(number)) throw new Error(`Unsupported SQL seed value: ${trimmed}`)
  return number
}

function parseRows(input: string): Array<Array<string | number | null>> {
  const rows: Array<Array<string | number | null>> = []
  let index = 0

  while (index < input.length) {
    while (/\s/.test(input[index] ?? '')) index += 1
    if (input[index] === ',') {
      index += 1
      while (/\s/.test(input[index] ?? '')) index += 1
    }
    if (input[index] !== '(') break
    index += 1

    const row: Array<string | number | null> = []
    let value = ''
    let inString = false
    while (index < input.length) {
      const character = input[index]
      if (character === "'") {
        value += character
        if (inString && input[index + 1] === "'") {
          value += input[index + 1]
          index += 2
          continue
        }
        inString = !inString
      } else if (!inString && character === ',') {
        row.push(parseValue(value))
        value = ''
      } else if (!inString && character === ')') {
        row.push(parseValue(value))
        rows.push(row)
        index += 1
        break
      } else {
        value += character
      }
      index += 1
    }
  }

  return rows
}

function objectsFromInsert(table: TableName, sql: string): Array<Record<string, unknown>> {
  const insertPattern = new RegExp(
    `INSERT INTO public\\.${table}\\s*\\(([^)]*)\\)\\s*VALUES([\\s\\S]*?);`,
    'gi',
  )
  const records: Array<Record<string, unknown>> = []
  for (const match of sql.matchAll(insertPattern)) {
    const columns = match[1].split(',').map((column) => column.trim())
    for (const values of parseRows(match[2])) {
      if (values.length !== columns.length) {
        throw new Error(
          `${table} seed row has ${values.length} values for ${columns.length} columns.`,
        )
      }
      records.push(Object.fromEntries(columns.map((column, index) => [column, values[index]])))
    }
  }
  return records
}

async function main() {
  const root = process.cwd()
  const records: Record<TableName, Map<string, Record<string, unknown>>> = {
    countries: new Map(),
    states: new Map(),
    cities: new Map(),
  }

  for (const file of seedFiles) {
    const sql = await readFile(path.join(root, 'drizzle', file), 'utf8')
    for (const table of Object.keys(records) as TableName[]) {
      for (const record of objectsFromInsert(table, sql)) {
        records[table].set(String(record.id), record)
      }
    }
  }

  const catalog = {
    source: 'dr5hn/countries-states-cities-database',
    countries: [...records.countries.values()].map((record) => ({
      id: record.id,
      iso2: record.iso2,
      name: record.name,
      phoneCode: record.phone_code,
      currency: record.currency,
      defaultDistanceUnit: record.default_distance_unit,
    })),
    states: [...records.states.values()].map((record) => ({
      id: record.id,
      countryId: record.country_id,
      name: record.name,
      code: record.code,
      lat: record.lat,
      lng: record.lng,
    })),
    cities: [...records.cities.values()].map((record) => ({
      id: record.id,
      stateId: record.state_id,
      countryId: record.country_id,
      name: record.name,
      lat: record.lat,
      lng: record.lng,
      timezone: record.timezone,
      population: record.population,
    })),
  }

  const output = path.join(root, 'src', 'server', 'location-catalog.generated.json')
  await writeFile(output, `${JSON.stringify(catalog)}\n`, 'utf8')
  console.log(
    `Generated ${catalog.countries.length} countries, ${catalog.states.length} regions, and ${catalog.cities.length} cities.`,
  )
}

await main()
