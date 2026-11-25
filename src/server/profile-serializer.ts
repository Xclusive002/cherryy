import type { DistanceUnit, ModerationStatus } from './db/schema'

export interface ProfilePhotoRecord {
  id: string
  position: number
  width: number
  height: number
  moderationStatus: ModerationStatus
  createdAt: number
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

export function serializeProfile(
  profile: ProfileRecord,
  photos: ProfilePhotoRecord[],
  today = new Date(),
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
    photos: photos.map((photo) => ({
      id: photo.id,
      position: photo.position,
      width: photo.width,
      height: photo.height,
      moderationStatus: photo.moderationStatus,
      createdAt: photo.createdAt,
      url: `/api/onboarding/photos/${encodeURIComponent(photo.id)}`,
      thumbnailUrl: `/api/onboarding/photos/${encodeURIComponent(photo.id)}?size=thumbnail`,
    })),
  }
}

export type SafeProfile = ReturnType<typeof serializeProfile>
