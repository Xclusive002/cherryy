import sharp, { type Metadata } from 'sharp'

export class PhotoInputError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 413 | 415,
  ) {
    super(message)
    this.name = 'PhotoInputError'
  }
}

export interface ProcessedPhoto {
  full: Buffer
  thumbnail: Buffer
  width: number
  height: number
}

export function photoMagicBytesMatch(bytes: Uint8Array, mime: string): boolean {
  if (mime === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  }
  if (mime === 'image/png') {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    )
  }
  if (mime === 'image/webp') {
    return (
      bytes.length >= 12 &&
      String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
    )
  }
  return false
}

function mimeMatchesFormat(mime: string, format: string | undefined): boolean {
  return (
    (mime === 'image/jpeg' && format === 'jpeg') ||
    (mime === 'image/png' && format === 'png') ||
    (mime === 'image/webp' && format === 'webp')
  )
}

export async function processPhoto(bytes: Uint8Array, mime: string): Promise<ProcessedPhoto> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
    throw new PhotoInputError('Use a JPEG, PNG, or WebP photo.', 415)
  }
  if (!photoMagicBytesMatch(bytes, mime)) {
    throw new PhotoInputError('The file contents do not match its image type.', 415)
  }

  const input = Buffer.from(bytes)
  const pipeline = sharp(input, { failOn: 'error', limitInputPixels: 40_000_000 })
  let metadata: Metadata
  try {
    metadata = await pipeline.metadata()
  } catch {
    throw new PhotoInputError('This photo could not be decoded. Choose another image.', 400)
  }

  if (
    !metadata.width ||
    !metadata.height ||
    metadata.width * metadata.height > 40_000_000 ||
    !mimeMatchesFormat(mime, metadata.format)
  ) {
    throw new PhotoInputError('This image has unsupported dimensions or format.', 400)
  }

  try {
    const [full, thumbnail] = await Promise.all([
      sharp(input, { failOn: 'error', limitInputPixels: 40_000_000 })
        .rotate()
        .resize({ width: 1080, height: 1080, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer({ resolveWithObject: true }),
      sharp(input, { failOn: 'error', limitInputPixels: 40_000_000 })
        .rotate()
        .resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer({ resolveWithObject: true }),
    ])

    return {
      full: full.data,
      thumbnail: thumbnail.data,
      width: full.info.width,
      height: full.info.height,
    }
  } catch {
    throw new PhotoInputError('This photo could not be processed. Choose another image.', 400)
  }
}
