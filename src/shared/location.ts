import { z } from 'zod'
import { distanceUnitSchema } from './enums'

export const countrySchema = z.object({
  id: z.string(),
  iso2: z.string().length(2),
  name: z.string(),
  phoneCode: z.string().nullable(),
  currency: z.string().nullable(),
  defaultDistanceUnit: distanceUnitSchema,
  available: z.boolean().optional(),
  notice: z.string().nullable().optional(),
})

export const stateSchema = z.object({
  id: z.string(),
  countryId: z.string(),
  name: z.string(),
  code: z.string().nullable(),
})

export const citySchema = z.object({
  id: z.string(),
  name: z.string(),
  stateId: z.string().nullable(),
  stateName: z.string().nullable(),
  countryId: z.string(),
  countryIso2: z.string().length(2),
  countryName: z.string(),
  defaultDistanceUnit: distanceUnitSchema.optional(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  timezone: z.string().nullable(),
  population: z.number().nullable(),
})

export type CountryChoice = z.infer<typeof countrySchema>
export type StateChoice = z.infer<typeof stateSchema>
export type CityChoice = z.infer<typeof citySchema>

export const PRIORITY_AFRICAN_COUNTRY_CODES = [
  'NG',
  'GH',
  'ZA',
  'CM',
  'DZ',
  'AO',
  'BJ',
  'BW',
  'CD',
  'EG',
  'ET',
  'CI',
  'KE',
  'MG',
  'MA',
  'MZ',
  'NA',
  'RW',
  'SN',
  'TZ',
  'TN',
  'UG',
  'ZM',
  'ZW',
] as const

const priorityAfricanCountryCodeSet = new Set<string>(PRIORITY_AFRICAN_COUNTRY_CODES)
const priorityAfricanCountryRank = new Map<string, number>(
  PRIORITY_AFRICAN_COUNTRY_CODES.map((code, index) => [code, index]),
)

export function filterCountryChoices(countries: CountryChoice[], query: string): CountryChoice[] {
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const matches = countries.filter(
    (country) =>
      country.name.toLocaleLowerCase().includes(normalizedQuery) ||
      country.iso2.toLocaleLowerCase().includes(normalizedQuery),
  )

  if (normalizedQuery) return matches

  return matches
    .filter((country) => priorityAfricanCountryCodeSet.has(country.iso2))
    .sort(
      (left, right) =>
        (priorityAfricanCountryRank.get(left.iso2) ?? 0) -
        (priorityAfricanCountryRank.get(right.iso2) ?? 0),
    )
}
