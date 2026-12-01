import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { PhotoInputError, photoMagicBytesMatch, processPhoto } from '../src/server/photo-processing'
import { serializePhotos, type ProfilePhotoRecord } from '../src/server/profile-serializer'

const pendingPhoto: ProfilePhotoRecord = {
  id: 'photo-pending',
  storageKey: 'owner-id/photo-pending.webp',
  position: 0,
  width: 540,
  height: 1080,
  moderationStatus: 'pending',
  createdAt: 1_700_000_000,
}

const approvedPhoto: ProfilePhotoRecord = {
  ...pendingPhoto,
  id: 'photo-approved',
  storageKey: 'owner-id/photo-approved.webp',
  moderationStatus: 'approved',
}

const rejectedPhoto: ProfilePhotoRecord = {
  ...pendingPhoto,
  id: 'photo-rejected',
  storageKey: 'owner-id/photo-rejected.webp',
  moderationStatus: 'rejected',
}

describe('private photo serialization', () => {
  it('signs only approved photos for other viewers and includes pending photos for the owner', async () => {
    const signUrl = vi.fn(async (key: string, expiresIn: number) => `${key}?expires=${expiresIn}`)

    const publicPhotos = await serializePhotos(
      [pendingPhoto, approvedPhoto, rejectedPhoto],
      'owner-id',
      'viewer-id',
      signUrl,
    )
    expect(publicPhotos.map((photo) => photo.id)).toEqual(['photo-approved'])
    expect(publicPhotos[0]?.url).toBe('owner-id/photo-approved.webp?expires=3600')
    expect(publicPhotos[0]?.thumbnailUrl).toBe('owner-id/photo-approved-thumb.webp?expires=3600')

    const ownerPhotos = await serializePhotos(
      [pendingPhoto, approvedPhoto, rejectedPhoto],
      'owner-id',
      'owner-id',
      signUrl,
    )
    expect(ownerPhotos.map((photo) => photo.moderationStatus)).toEqual(['pending', 'approved'])
    expect(signUrl).toHaveBeenCalledWith('owner-id/photo-pending.webp', 3600)
  })

  it('rejects storage keys outside the profile folder', async () => {
    await expect(
      serializePhotos(
        [{ ...approvedPhoto, storageKey: 'another-user/photo.webp' }],
        'owner-id',
        'owner-id',
        async (key) => key,
      ),
    ).rejects.toThrow('The stored photo path is invalid.')
  })
})

describe('photo processing', () => {
  it('validates input signatures and emits EXIF-free, long-edge-limited WebP variants', async () => {
    const input = await sharp({
      create: {
        width: 1600,
        height: 800,
        channels: 3,
        background: { r: 80, g: 40, b: 160 },
      },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer()

    expect(photoMagicBytesMatch(input, 'image/jpeg')).toBe(true)
    expect(photoMagicBytesMatch(input, 'image/png')).toBe(false)

    const processed = await processPhoto(input, 'image/jpeg')
    const fullMetadata = await sharp(processed.full).metadata()
    const thumbnailMetadata = await sharp(processed.thumbnail).metadata()
    expect(fullMetadata.format).toBe('webp')
    expect(processed.width).toBe(540)
    expect(processed.height).toBe(1080)
    expect(Math.max(thumbnailMetadata.width ?? 0, thumbnailMetadata.height ?? 0)).toBe(320)
    expect(fullMetadata.exif).toBeUndefined()
    expect(fullMetadata.orientation).toBeUndefined()
  })

  it('rejects declared image types that do not match their magic bytes', async () => {
    await expect(processPhoto(new Uint8Array([0, 1, 2]), 'image/webp')).rejects.toMatchObject({
      name: PhotoInputError.name,
      status: 415,
    })
  })
})
