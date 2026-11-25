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
