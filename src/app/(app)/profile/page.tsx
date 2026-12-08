import { eq } from 'drizzle-orm'
import { cookies } from 'next/headers'
import Image from 'next/image'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import AppShell from '../../../components/app-shell'
import EmailVerifiedBadge from '../../../components/email-verified-badge'
import LogoutButton from '../../../components/logout-button'
import ResendVerification from '../../../components/resend-verification'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import {
  ageOnDate,
  serializePhotos,
  type ProfilePhotoRecord,
} from '../../../server/profile-serializer'
import { cities, countries, photos, preferences, profiles, states } from '../../../server/db/schema'
import { createSupabaseServerClient } from '../../../server/supabase/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

function humanize(value: string): string {
  return value
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .replace(/^Non Binary$/, 'Non-binary')
}

function distancePreference(sameCountryOnly: boolean, maxDistanceKm: number): string {
  if (sameCountryOnly) return 'In my country'
  if (maxDistanceKm >= 5000) return 'Anywhere'
  return `${maxDistanceKm} km`
}

function availabilityDays(mask: number): string[] {
  return days.filter((_, index) => (mask & (15 << (index * 4))) !== 0)
}

export default async function ProfilePage() {
  const cookieStore = await cookies()
  if (cookieStore.get('cherryy_age_confirmed')?.value !== '1') {
    redirect('/?next=%2Fprofile')
  }

  const supabase = await createSupabaseServerClient()
  const { data } = await supabase.auth.getUser()
  if (!data.user) redirect('/?error=sign-in-required')

  const db = getAuthDatabase()
  const [profile] = await db
    .select({
      status: profiles.status,
      displayName: profiles.displayName,
      dateOfBirth: profiles.dateOfBirth,
      emailVerifiedAt: profiles.emailVerifiedAt,
      gender: profiles.gender,
      bio: profiles.bio,
      countryCode: profiles.countryCode,
      distanceUnit: profiles.distanceUnit,
      timezone: profiles.timezone,
      languageCodes: profiles.languageCodes,
      verifiedPhotoAt: profiles.verifiedPhotoAt,
      onboardingDoneAt: profiles.onboardingDoneAt,
      createdAt: profiles.createdAt,
      cityName: cities.name,
      stateName: states.name,
      countryName: countries.name,
    })
    .from(profiles)
    .leftJoin(cities, eq(cities.id, profiles.cityId))
    .leftJoin(states, eq(states.id, profiles.stateId))
    .leftJoin(countries, eq(countries.iso2, profiles.countryCode))
    .where(eq(profiles.id, data.user.id))
    .limit(1)
  if (!profile || !profile.onboardingDoneAt) redirect('/onboarding')
  if (profile.status !== 'active') redirect('/?error=account-unavailable')

  const [savedPreferences] = await db
    .select({
      seekingGenders: preferences.seekingGenders,
      ageMin: preferences.ageMin,
      ageMax: preferences.ageMax,
      maxDistanceKm: preferences.maxDistanceKm,
      sameCountryOnly: preferences.sameCountryOnly,
      intent: preferences.intent,
      intentNote: preferences.intentNote,
      availabilityMask: preferences.availabilityMask,
      canHost: preferences.canHost,
      vibeTags: preferences.vibeTags,
      dealbreakers: preferences.dealbreakers,
    })
    .from(preferences)
    .where(eq(preferences.profileId, data.user.id))
    .limit(1)

  const photoRows = await db
    .select({
      id: photos.id,
      storageKey: photos.storageKey,
      position: photos.position,
      width: photos.width,
      height: photos.height,
      moderationStatus: photos.moderationStatus,
      createdAt: photos.createdAt,
    })
    .from(photos)
    .where(eq(photos.userId, data.user.id))
    .orderBy(photos.position)
  const profilePhotos = await serializePhotos(
    photoRows as ProfilePhotoRecord[],
    data.user.id,
    data.user.id,
  )
  const photosById = new Map(profilePhotos.map((photo) => [photo.id, photo]))
  const age = profile.dateOfBirth === null ? null : ageOnDate(profile.dateOfBirth, new Date())
  const location = [profile.cityName, profile.stateName, profile.countryName]
    .filter(Boolean)
    .join(', ')
  const selectedDays = savedPreferences ? availabilityDays(savedPreferences.availabilityMask) : []

  return (
    <AppShell activeTab="profile">
      <main className="profile-screen profile-full-screen">
        <section aria-labelledby="profile-title" className="profile-content profile-full-content">
          <div className="profile-full-heading">
            <div>
              <p className="home-eyebrow">Your Cherryy profile</p>
              <h1 id="profile-title">{profile.displayName ?? 'Your profile'}</h1>
              <p>Every detail you choose to share, in one place.</p>
            </div>
            <Link className="home-action" href="/profile/edit">
              Edit my profile
            </Link>
          </div>

          <div className="profile-feature">
            <div className="profile-photo-strip" aria-label="Your profile photos">
              {photoRows.length ? (
                photoRows.map((photo) => {
                  const visiblePhoto = photosById.get(photo.id)
                  return (
                    <figure className="profile-photo-tile" key={photo.id}>
                      {visiblePhoto ? (
                        <Image
                          src={visiblePhoto.thumbnailUrl}
                          alt={`Your photo ${photo.position + 1}`}
                          fill
                          sizes="(max-width: 700px) 42vw, 15rem"
                          unoptimized
                        />
                      ) : (
                        <span>
                          {photo.moderationStatus === 'rejected'
                            ? 'Not approved'
                            : 'Photo unavailable'}
                        </span>
                      )}
                      <figcaption>
                        {photo.moderationStatus === 'approved'
                          ? 'Approved'
                          : photo.moderationStatus === 'rejected'
                            ? 'Not approved'
                            : 'In review'}
                      </figcaption>
                    </figure>
                  )
                })
              ) : (
                <p>No photos yet. Add them when you edit your profile.</p>
              )}
            </div>
            <div className="profile-feature-copy">
              <div className="profile-heading">
                <h2>{profile.displayName ?? 'Your name'}</h2>
                {profile.emailVerifiedAt && <EmailVerifiedBadge />}
              </div>
              <p className="profile-age-line">
                {age === null ? 'Age not set' : `${age} years old`}
                {profile.gender
                  ? ` · ${humanize(profile.gender.replace(/^self_describe:/, ''))}`
                  : ''}
              </p>
              {profile.bio && <p className="profile-bio">{profile.bio}</p>}
              <p className="profile-location-line">{location || 'Location not set'}</p>
              <p className="profile-distance-line">
                Distance preference: {humanize(profile.distanceUnit)}
              </p>
            </div>
          </div>

          <div className="profile-detail-columns">
            <section aria-labelledby="profile-details-title" className="profile-detail-sheet">
              <p className="home-eyebrow">The details</p>
              <h2 id="profile-details-title">About you</h2>
              <dl className="profile-detail-list">
                <div>
                  <dt>Name</dt>
                  <dd>{profile.displayName || 'Not set'}</dd>
                </div>
                <div>
                  <dt>Age</dt>
                  <dd>{age === null ? 'Not set' : `${age}`}</dd>
                </div>
                <div>
                  <dt>Gender</dt>
                  <dd>
                    {profile.gender
                      ? humanize(profile.gender.replace(/^self_describe:/, ''))
                      : 'Not set'}
                  </dd>
                </div>
                <div>
                  <dt>Location</dt>
                  <dd>{location || 'Not set'}</dd>
                </div>
                <div>
                  <dt>Distance units</dt>
                  <dd>{profile.distanceUnit === 'mi' ? 'Miles' : 'Kilometres'}</dd>
                </div>
                <div>
                  <dt>Languages</dt>
                  <dd>
                    {profile.languageCodes.length
                      ? profile.languageCodes.join(', ')
                      : 'Not specified'}
                  </dd>
                </div>
                <div>
                  <dt>Photo verification</dt>
                  <dd>{profile.verifiedPhotoAt ? 'Verified photo' : 'Not verified'}</dd>
                </div>
                <div>
                  <dt>Member since</dt>
                  <dd>
                    {new Intl.DateTimeFormat('en', { dateStyle: 'long' }).format(profile.createdAt)}
                  </dd>
                </div>
              </dl>
            </section>

            <section aria-labelledby="looking-for-title" className="profile-detail-sheet">
              <p className="home-eyebrow">Your preferences</p>
              <h2 id="looking-for-title">Who you want to meet</h2>
              {savedPreferences ? (
                <dl className="profile-detail-list">
                  <div>
                    <dt>Looking for</dt>
                    <dd>
                      {savedPreferences.seekingGenders.map(humanize).join(', ') || 'Not specified'}
                    </dd>
                  </div>
                  <div>
                    <dt>Age range</dt>
                    <dd>
                      {savedPreferences.ageMin}–{savedPreferences.ageMax}
                    </dd>
                  </div>
                  <div>
                    <dt>Distance</dt>
                    <dd>
                      {distancePreference(
                        savedPreferences.sameCountryOnly,
                        savedPreferences.maxDistanceKm,
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Intent</dt>
                    <dd>{humanize(savedPreferences.intent)}</dd>
                  </div>
                  {savedPreferences.intentNote && (
                    <div>
                      <dt>Intent note</dt>
                      <dd>{savedPreferences.intentNote}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Availability</dt>
                    <dd>{selectedDays.length ? selectedDays.join(', ') : 'Flexible'}</dd>
                  </div>
                  <div>
                    <dt>Can host</dt>
                    <dd>
                      {savedPreferences.canHost === null
                        ? 'Not specified'
                        : savedPreferences.canHost
                          ? 'Yes'
                          : 'No'}
                    </dd>
                  </div>
                  <div>
                    <dt>Interests</dt>
                    <dd>{savedPreferences.vibeTags.join(', ') || 'Not specified'}</dd>
                  </div>
                  <div>
                    <dt>Dealbreakers</dt>
                    <dd>{savedPreferences.dealbreakers.join(', ') || 'None specified'}</dd>
                  </div>
                </dl>
              ) : (
                <p>Your matching preferences have not been saved yet.</p>
              )}
            </section>
          </div>

          <section aria-labelledby="verification-title" className="profile-verification">
            <div>
              <p className="home-eyebrow">Account email</p>
              <h2 id="verification-title">
                {profile.emailVerifiedAt ? 'Your email is verified.' : 'Add your purple check.'}
              </h2>
              <p className="profile-email">{data.user.email}</p>
              <p>
                {profile.emailVerifiedAt
                  ? 'Your profile shows that you control this email address.'
                  : 'Email verification is optional for Cherryy. Verify your email to add a purple check to your profile.'}
              </p>
            </div>
            {profile.emailVerifiedAt ? <EmailVerifiedBadge label /> : <ResendVerification />}
          </section>

          <nav className="profile-monetization-links" aria-label="Membership and purchases">
            <Link href="/subscriptions">Membership plans</Link>
            <Link href="/wallet">My wallet</Link>
            <Link href="/store">Cherryy Store</Link>
          </nav>

          <div className="profile-bottom-actions">
            <LogoutButton />
          </div>
        </section>
      </main>
    </AppShell>
  )
}
