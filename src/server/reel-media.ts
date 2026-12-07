export const MAX_REEL_VIDEO_BYTES = 50 * 1024 * 1024
export const MAX_REEL_PHOTO_BYTES = 8 * 1024 * 1024
export const MAX_REEL_DURATION_MS = 40_000

export class ReelMediaError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'ReelMediaError'
  }
}

function boxType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  )
}

function mp4BoxBounds(bytes: Uint8Array, offset: number, end: number) {
  if (offset + 8 > end) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const size32 = view.getUint32(offset)
  const type = boxType(bytes, offset + 4)
  let headerSize = 8
  let size = BigInt(size32)
  if (size32 === 1) {
    if (offset + 16 > end) return null
    size = view.getBigUint64(offset + 8)
    headerSize = 16
  } else if (size32 === 0) {
    size = BigInt(end - offset)
  }
  if (size < BigInt(headerSize) || size > BigInt(Number.MAX_SAFE_INTEGER)) return null
  const boxEnd = offset + Number(size)
  if (boxEnd > end) return null
  return { type, dataStart: offset + headerSize, end: boxEnd }
}

function mp4DurationMs(bytes: Uint8Array): number | null {
  if (bytes.length < 16 || boxType(bytes, 4) !== 'ftyp') return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 0
  while (offset + 8 <= bytes.length) {
    const box = mp4BoxBounds(bytes, offset, bytes.length)
    if (!box) return null
    if (box.type === 'moov') {
      let childOffset = box.dataStart
      while (childOffset + 8 <= box.end) {
        const child = mp4BoxBounds(bytes, childOffset, box.end)
        if (!child) return null
        if (child.type === 'mvhd') {
          const version = bytes[child.dataStart]
          const timescaleOffset = child.dataStart + (version === 1 ? 20 : 12)
          const durationOffset = child.dataStart + (version === 1 ? 24 : 16)
          const durationLength = version === 1 ? 8 : 4
          if ((version !== 0 && version !== 1) || durationOffset + durationLength > child.end) {
            return null
          }
          const timescale = view.getUint32(timescaleOffset)
          const duration =
            version === 1
              ? view.getBigUint64(durationOffset)
              : BigInt(view.getUint32(durationOffset))
          if (!timescale || duration === 0n) return null
          const durationMs = Number((duration * 1000n + BigInt(timescale) - 1n) / BigInt(timescale))
          return Number.isSafeInteger(durationMs) ? durationMs : null
        }
        childOffset = child.end
      }
      return null
    }
    offset = box.end
  }
  return null
}

interface EbmlVint {
  length: number
  value: bigint
  unknown: boolean
}

function readEbmlVint(bytes: Uint8Array, offset: number, keepMarker: boolean): EbmlVint | null {
  const first = bytes[offset]
  if (first === undefined || first === 0) return null
  let mask = 0x80
  let length = 1
  while ((first & mask) === 0 && length <= 8) {
    mask >>= 1
    length += 1
  }
  if (length > 8 || offset + length > bytes.length) return null
  let value = BigInt(keepMarker ? first : first & (mask - 1))
  for (let index = 1; index < length; index += 1) {
    value = (value << 8n) | BigInt(bytes[offset + index] ?? 0)
  }
  const unknown = !keepMarker && value === (1n << BigInt(7 * length)) - 1n
  return { length, value, unknown }
}

interface EbmlElement {
  id: bigint
  dataStart: number
  end: number
}

function nextEbmlElement(bytes: Uint8Array, offset: number, end: number): EbmlElement | null {
  const id = readEbmlVint(bytes, offset, true)
  if (!id || id.length > 4) return null
  const size = readEbmlVint(bytes, offset + id.length, false)
  if (!size) return null
  const dataStart = offset + id.length + size.length
  const elementEnd = size.unknown ? end : dataStart + Number(size.value)
  if (!Number.isSafeInteger(elementEnd) || elementEnd < dataStart || elementEnd > end) return null
  return { id: id.value, dataStart, end: elementEnd }
}

function webmDurationMs(bytes: Uint8Array): number | null {
  if (
    bytes.length < 8 ||
    bytes[0] !== 0x1a ||
    bytes[1] !== 0x45 ||
    bytes[2] !== 0xdf ||
    bytes[3] !== 0xa3
  ) {
    return null
  }
  const segmentId = 0x18538067n
  const infoId = 0x1549a966n
  const scaleId = 0x2ad7b1n
  const durationId = 0x4489n
  let offset = 0
  let segment: EbmlElement | null = null
  while (offset < bytes.length) {
    const element = nextEbmlElement(bytes, offset, bytes.length)
    if (!element) return null
    if (element.id === segmentId) {
      segment = element
      break
    }
    offset = element.end
  }
  if (!segment) return null

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let timecodeScale = 1_000_000
  let elementOffset = segment.dataStart
  while (elementOffset < segment.end) {
    const element = nextEbmlElement(bytes, elementOffset, segment.end)
    if (!element) return null
    if (element.id === infoId) {
      let durationTicks: number | null = null
      let infoOffset = element.dataStart
      while (infoOffset < element.end) {
        const child = nextEbmlElement(bytes, infoOffset, element.end)
        if (!child) return null
        const length = child.end - child.dataStart
        if (child.id === scaleId && length > 0 && length <= 4) {
          timecodeScale = 0
          for (let index = child.dataStart; index < child.end; index += 1) {
            timecodeScale = timecodeScale * 256 + (bytes[index] ?? 0)
          }
        } else if (child.id === durationId && length === 4) {
          durationTicks = view.getFloat32(child.dataStart)
        } else if (child.id === durationId && length === 8) {
          durationTicks = view.getFloat64(child.dataStart)
        }
        infoOffset = child.end
      }
      if (!durationTicks || !Number.isFinite(durationTicks) || !timecodeScale) return null
      const durationMs = Math.ceil((durationTicks * timecodeScale) / 1_000_000)
      return Number.isSafeInteger(durationMs) ? durationMs : null
    }
    elementOffset = element.end
  }
  return null
}

export function videoMagicBytesMatch(bytes: Uint8Array, contentType: string): boolean {
  if (contentType === 'video/mp4') return boxType(bytes, 4) === 'ftyp'
  if (contentType === 'video/webm')
    return (
      bytes.length >= 4 &&
      bytes[0] === 0x1a &&
      bytes[1] === 0x45 &&
      bytes[2] === 0xdf &&
      bytes[3] === 0xa3
    )
  return false
}

export function parseVideoDurationMs(bytes: Uint8Array, contentType: string): number {
  if (!videoMagicBytesMatch(bytes, contentType)) {
    throw new ReelMediaError('Choose a valid MP4 or WebM video.', 415)
  }
  const duration = contentType === 'video/mp4' ? mp4DurationMs(bytes) : webmDurationMs(bytes)
  if (duration === null || duration < 1) {
    throw new ReelMediaError(
      'The video duration could not be verified. Export it as MP4 or WebM and try again.',
      415,
    )
  }
  if (duration > MAX_REEL_DURATION_MS) {
    throw new ReelMediaError('Choose a video that is 40 seconds or shorter.', 413)
  }
  return duration
}
