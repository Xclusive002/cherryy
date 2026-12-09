import { and, asc, inArray } from 'drizzle-orm'
import type { DistanceUnit } from './db/schema'
import { getAuthDatabase } from './db/auth-runtime'
import { photos } from './db/schema'
import { createProfileToken } from './discovery-tokens'
import { serializeProfile, type ProfilePhotoRecord, type ProfileRecord } from './profile-serializer'
import { distanceBand } from '../shared/geo'

export interface DiscoveryProfileRecord extends ProfileRecord {
  distanceKm: number | null
  interests: string[]
  photoVerified: boolean
  intent?: string
}

export async function serializeDiscoveryProfiles(
  records: DiscoveryProfileRecord[],
  viewerId: string,
  viewerInterests: string[],
) {
  if (!records.length) return []

  const photoRows = await getAuthDatabase()
    .select({
      id: photos.id,
      userId: photos.userId,
      storageKey: photos.storageKey,
      position: photos.position,
      width: photos.width,
      height: photos.height,
      moderationStatus: photos.moderationStatus,
      createdAt: photos.createdAt,
    })
    .from(photos)
    .where(
      and(
        inArray(
          photos.userId,
          records.map((record) => record.userId),
        ),
        inArray(photos.moderationStatus, ['approved']),
      ),
    )
    .orderBy(asc(photos.userId), asc(photos.position))

  const photosByUser = new Map<string, ProfilePhotoRecord[]>()
  for (const photo of photoRows) {
    const recordsForUser = photosByUser.get(photo.userId) ?? []
    recordsForUser.push({
      id: photo.id,
      storageKey: photo.storageKey,
      position: photo.position,
      width: photo.width,
      height: photo.height,
      moderationStatus: photo.moderationStatus,
      createdAt: photo.createdAt,
    })
    photosByUser.set(photo.userId, recordsForUser)
  }

  return Promise.all(
    records.map(async (record) => {
      const profile = await serializeProfile(
        record,
        photosByUser.get(record.userId) ?? [],
        new Date(),
        viewerId,
      )
      return {
        id: createProfileToken(record.userId),
        displayName: profile.displayName,
        age: profile.age,
        bio: profile.bio,
        emailVerified: profile.emailVerified,
        photoVerified: record.photoVerified,
        intent: record.intent ?? null,
        location: {
          cityName: profile.location.cityName,
          stateName: profile.location.stateName,
          countryName: profile.location.countryName,
        },
        distanceBand:
          record.distanceKm === null
            ? 'Distance unavailable'
            : distanceBand(record.distanceKm, record.distanceUnit as DistanceUnit),
        interests: record.interests,
        sharedInterests: record.interests.filter((interest) => viewerInterests.includes(interest)),
        photos: profile.photos,
      }
    }),
  )
}
