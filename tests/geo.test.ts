import { describe, expect, it } from 'vitest'
import {
  boundingBox,
  defaultDistanceUnit,
  distanceBand,
  encodeGeohash,
  haversineKm,
} from '../src/shared/geo'

describe('geospatial utilities', () => {
  it('calculates the shortest distance across the 180th meridian', () => {
    expect(haversineKm(0, 179.9, 0, -179.9)).toBeCloseTo(22.24, 1)
  })

  it('keeps polar bounding boxes valid and includes every longitude', () => {
    const box = boundingBox(89.9, 12, 50)
    expect(box.north).toBe(90)
    expect(box.longitudeRanges).toEqual([[-180, 180]])
    expect(haversineKm(89.9, 0, 89.9, 180)).toBeLessThan(25)
  })

  it('splits a box crossing the antimeridian', () => {
    const box = boundingBox(0, 179.9, 50)
    expect(box.longitudeRanges).toHaveLength(2)
    expect(box.longitudeRanges[0][0]).toBe(-180)
    expect(box.longitudeRanges[1][1]).toBe(180)
  })

  it('encodes geohashes including polar and meridian points', () => {
    expect(encodeGeohash(42.6, -5.6)).toBe('ezs42e')
    expect(encodeGeohash(90, 180)).toHaveLength(6)
  })

  it('uses the requested country defaults', () => {
    for (const country of ['US', 'GB', 'LR', 'MM']) expect(defaultDistanceUnit(country)).toBe('mi')
    expect(defaultDistanceUnit('NG')).toBe('km')
  })

  it('converts distance bands to the selected unit', () => {
    expect(distanceBand(1)).toBe('under 2 km')
    expect(distanceBand(3)).toBe('2 to 5 km')
    expect(distanceBand(1, 'mi')).toBe('under 1 mi')
    expect(distanceBand(10, 'mi')).toBe('6 to 16 mi')
  })
})
