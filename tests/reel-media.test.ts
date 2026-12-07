import { describe, expect, it } from 'vitest'
import {
  parseVideoDurationMs,
  ReelMediaError,
  videoMagicBytesMatch,
} from '../src/server/reel-media'

function textBytes(value: string): number[] {
  return [...value].map((character) => character.charCodeAt(0))
}

function makeMp4(durationMs: number): Uint8Array {
  const bytes = new Uint8Array(52)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 16)
  bytes.set(textBytes('ftyp'), 4)
  bytes.set(textBytes('isom'), 8)
  view.setUint32(16, 36)
  bytes.set(textBytes('moov'), 20)
  view.setUint32(24, 28)
  bytes.set(textBytes('mvhd'), 28)
  view.setUint32(44, 1000)
  view.setUint32(48, durationMs)
  return bytes
}

function makeWebm(durationMs: number): Uint8Array {
  const durationBytes = new Uint8Array(8)
  new DataView(durationBytes.buffer).setFloat64(0, durationMs)
  const infoPayload = [0x44, 0x89, 0x88, ...durationBytes]
  return new Uint8Array([
    0x1a,
    0x45,
    0xdf,
    0xa3,
    0x80,
    0x18,
    0x53,
    0x80,
    0x67,
    0xff,
    0x15,
    0x49,
    0xa9,
    0x66,
    0x80 | infoPayload.length,
    ...infoPayload,
  ])
}

describe('Reel video validation', () => {
  it('accepts a valid MP4 at the 40-second limit', () => {
    const bytes = makeMp4(40_000)
    expect(videoMagicBytesMatch(bytes, 'video/mp4')).toBe(true)
    expect(parseVideoDurationMs(bytes, 'video/mp4')).toBe(40_000)
  })

  it('rejects MP4 files over 40 seconds', () => {
    expect(() => parseVideoDurationMs(makeMp4(40_001), 'video/mp4')).toThrowError(
      expect.objectContaining({ name: ReelMediaError.name, status: 413 }),
    )
  })

  it('reads WebM duration from the container and rejects mismatched signatures', () => {
    expect(parseVideoDurationMs(makeWebm(12_500), 'video/webm')).toBe(12_500)
    expect(videoMagicBytesMatch(new Uint8Array([0, 1, 2]), 'video/mp4')).toBe(false)
    expect(() => parseVideoDurationMs(new Uint8Array([0, 1, 2]), 'video/mp4')).toThrowError(
      expect.objectContaining({ name: ReelMediaError.name, status: 415 }),
    )
  })
})
