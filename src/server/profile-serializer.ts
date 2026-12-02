import type { DistanceUnit, ModerationStatus } from './db/schema'
import { createSupabaseAdminClient } from './supabase/admin'

export interface ProfilePhotoRecord {
  id: string
  storageKey: string
  position: number
  width: number
  height: number
  moderationStatus: ModerationStatus
  createdAt: number | Date
}

export interface ProfileRecord {
  userId: string
  displayName: string
  dob: string
  gender: string
  bio: string | null
  countryCode: string
  countryName: string
  stateName: string | null
  cityName: string
  timezone: string | null
  distanceUnit: DistanceUnit
  emailVerified?: boolean
}

export function ageOnDate(dateOfBirth: string, today = new Date()): number {
  const birth = new Date(`${dateOfBirth}T00:00:00.000Z`)
  let age = today.getUTCFullYear() - birth.getUTCFullYear()
  const beforeBirthday =
    today.getUTCMonth() < birth.getUTCMonth() ||
    (today.getUTCMonth() === birth.getUTCMonth() && today.getUTCDate() < birth.getUTCDate())
  if (beforeBirthday) age -= 1
  return age
}

export interface SerializedPhoto {
  id: string
  position: number
  width: number
  height: number
  moderationStatus: ModerationStatus
  createdAt: number
  url: string
  thumbnailUrl: string
}

type PhotoUrlSigner = (storageKey: string, expiresIn: number) => Promise<string>

export async function serializePhotos(
  photos: ProfilePhotoRecord[],
  ownerId: string,
  viewerId: string,
  signUrl?: PhotoUrlSigner,
): Promise<SerializedPhoto[]> {
  const visiblePhotos = photos.filter(
    (photo) =>
      photo.moderationStatus === 'approved' ||
      (viewerId === ownerId && photo.moderationStatus === 'pending'),
  )
  if (!visiblePhotos.length) return []

  const signer: PhotoUrlSigner =
    signUrl ??
    (() => {
      const storage = createSupabaseAdminClient().storage.from('photos')
      return async (storageKey: string, expiresIn: number) => {
        const { data, error } = await storage.createSignedUrl(storageKey, expiresIn)
        if (error || !data?.signedUrl) {
          throw new Error('A signed photo URL could not be created.', { cause: error })
        }
        return data.signedUrl
      }
    })()

  return Promise.all(
    visiblePhotos.map(async (photo) => {
      const prefix = `${ownerId}/`
      const thumbnailKey = photo.storageKey.replace(/\.webp$/, '-thumb.webp')
      if (!photo.storageKey.startsWith(prefix) || thumbnailKey === photo.storageKey) {
        throw new Error('The stored photo path is invalid.')
      }
      const [url, thumbnailUrl] = await Promise.all([
        signer(photo.storageKey, 60 * 60),
        signer(thumbnailKey, 60 * 60),
      ])
      return {
        id: photo.id,
        position: photo.position,
        width: photo.width,
        height: photo.height,
        moderationStatus: photo.moderationStatus,
        createdAt:
          photo.createdAt instanceof Date
            ? Math.floor(photo.createdAt.getTime() / 1000)
            : photo.createdAt,
        url,
        thumbnailUrl,
      }
    }),
  )
}

export async function serializeProfile(
  profile: ProfileRecord,
  photos: ProfilePhotoRecord[],
  today = new Date(),
  viewerId = profile.userId,
) {
  const gender = profile.gender.startsWith('self_describe:')
    ? profile.gender.slice('self_describe:'.length)
    : profile.gender.replaceAll('_', ' ')
  return {
    id: profile.userId,
    displayName: profile.displayName,
    age: ageOnDate(profile.dob, today),
    gender,
    bio: profile.bio,
    location: {
      countryCode: profile.countryCode,
      countryName: profile.countryName,
      stateName: profile.stateName,
      cityName: profile.cityName,
      timezone: profile.timezone,
    },
    distanceUnit: profile.distanceUnit,
    emailVerified: profile.emailVerified ?? false,
    photos: await serializePhotos(photos, profile.userId, viewerId),
  }
}

export type SafeProfile = Awaited<ReturnType<typeof serializeProfile>>
