import { z } from 'zod'
import { distanceUnitSchema } from './enums'

const EARTH_RADIUS_KM = 6371.0088
const KM_PER_MILE = 1.609344
const GEOHASH_ALPHABET = '0123456789bcdefghjkmnpqrstuvwxyz'

export const coordinatesSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
})

export type LongitudeRange = readonly [west: number, east: number]
export interface GeoBoundingBox {
  south: number
  north: number
  longitudeRanges: LongitudeRange[]
}

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const coordinates = coordinatesSchema
    .extend({
      lat2: z.number().finite().min(-90).max(90),
      lng2: z.number().finite().min(-180).max(180),
    })
    .parse({ lat: lat1, lng: lng1, lat2, lng2 })
  const latitudeDelta = radians(coordinates.lat2 - coordinates.lat)
  let longitudeDifference = coordinates.lng2 - coordinates.lng
  longitudeDifference = ((longitudeDifference + 540) % 360) - 180
  const longitudeDelta = radians(longitudeDifference)
  const startLatitude = radians(coordinates.lat)
  const endLatitude = radians(coordinates.lat2)
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(startLatitude) * Math.cos(endLatitude) * Math.sin(longitudeDelta / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, Math.max(0, haversine))))
}

export function boundingBox(lat: number, lng: number, radiusKm: number): GeoBoundingBox {
  coordinatesSchema.parse({ lat, lng })
  z.number()
    .finite()
    .min(0)
    .max(Math.PI * EARTH_RADIUS_KM)
    .parse(radiusKm)

  const angularRadius = radiusKm / EARTH_RADIUS_KM
  const latitude = radians(lat)
  const south = Math.max(-Math.PI / 2, latitude - angularRadius)
  const north = Math.min(Math.PI / 2, latitude + angularRadius)
  const reachesPole = south <= -Math.PI / 2 || north >= Math.PI / 2

  if (reachesPole) {
    return {
      south: (south * 180) / Math.PI,
      north: (north * 180) / Math.PI,
      longitudeRanges: [[-180, 180]],
    }
  }

  const longitudeRadius = Math.asin(Math.min(1, Math.sin(angularRadius) / Math.cos(latitude)))
  const west = lng - (longitudeRadius * 180) / Math.PI
  const east = lng + (longitudeRadius * 180) / Math.PI
  let longitudeRanges: LongitudeRange[]

  if (west < -180)
    longitudeRanges = [
      [-180, east],
      [west + 360, 180],
    ]
  else if (east > 180)
    longitudeRanges = [
      [-180, east - 360],
      [west, 180],
    ]
  else longitudeRanges = [[west, east]]

  return {
    south: (south * 180) / Math.PI,
    north: (north * 180) / Math.PI,
    longitudeRanges,
  }
}

export function encodeGeohash(lat: number, lng: number, precision = 6): string {
  coordinatesSchema.parse({ lat, lng })
  z.number().int().min(1).max(12).parse(precision)
  let south = -90
  let north = 90
  let west = -180
  let east = 180
  let even = true
  let bit = 0
  let value = 0
  let hash = ''

  while (hash.length < precision) {
    if (even) {
      const midpoint = (west + east) / 2
      if (lng >= midpoint) {
        value |= 1 << (4 - bit)
        west = midpoint
      } else {
        east = midpoint
      }
    } else {
      const midpoint = (south + north) / 2
      if (lat >= midpoint) {
        value |= 1 << (4 - bit)
        south = midpoint
      } else {
        north = midpoint
      }
    }
    even = !even
    if (bit < 4) bit += 1
    else {
      hash += GEOHASH_ALPHABET[value]
      bit = 0
      value = 0
    }
  }
  return hash
}

export function defaultDistanceUnit(countryIso2: string): z.infer<typeof distanceUnitSchema> {
  return ['US', 'GB', 'LR', 'MM'].includes(countryIso2.toUpperCase()) ? 'mi' : 'km'
}

const KM_BANDS = [2, 5, 10, 25, 50]

export function distanceBand(
  distanceKm: number,
  unit: z.infer<typeof distanceUnitSchema> = 'km',
): string {
  z.number().finite().min(0).parse(distanceKm)
  distanceUnitSchema.parse(unit)
  const distance = unit === 'mi' ? distanceKm / KM_PER_MILE : distanceKm
  const suffix = unit === 'mi' ? 'mi' : 'km'
  const bands = unit === 'mi' ? KM_BANDS.map((km) => Math.round(km / KM_PER_MILE)) : KM_BANDS

  if (distance < bands[0]) return `under ${bands[0]} ${suffix}`
  for (let index = 1; index < bands.length; index += 1) {
    if (distance < bands[index]) return `${bands[index - 1]} to ${bands[index]} ${suffix}`
  }
  return `${bands[bands.length - 1]}+ ${suffix}`
}
