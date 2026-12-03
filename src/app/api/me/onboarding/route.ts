import { and, eq, sql } from 'drizzle-orm'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { isAdultOnDate, isValidDateOfBirth } from '../../../../server/auth-helpers'
import { isSameOriginRequest } from '../../../../server/auth/access'
import { countryNoticeForCode } from '../../../../server/country-availability'
import { PENDING_SIGNUP_COOKIE } from '../../../../server/auth/pending-signup'
import { getOnboardingUser } from '../../../../server/auth/onboarding-user'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import {
  cities,
  countries,
  photos,
  preferences,
  profiles,
  feedQueue,
  states,
} from '../../../../server/db/schema'
import {
  ONBOARDING_STEPS,
  onboardingIntentPayloadSchema,
  onboardingLocationPayloadSchema,
  onboardingPhotosPayloadSchema,
  onboardingProfilePayloadSchema,
  onboardingReviewPayloadSchema,
  onboardingVibePayloadSchema,
  resolveOnboardingStep,
} from '../../../../shared/onboarding-flow'
import { genderChoiceSchema } from '../../../../shared/onboarding'
import { serializePhotos, type ProfilePhotoRecord } from '../../../../server/profile-serializer'
import { createSupabaseAdminClient } from '../../../../server/supabase/admin'

const dobSchema = z.object({ dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
const stepSchema = z.object({
  step: z.enum(['profile', 'location', 'intent', 'vibe', 'photos', 'review']),
  editing: z.boolean().optional(),
})

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status })
}

export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  if (request.cookies.get('cherryy_age_confirmed')?.value !== '1') {
    return errorResponse('Confirm that you are 18 or older before continuing.', 403)
  }
  const auth = await getOnboardingUser(request)
  if (auth.response) return auth.response
  if (!auth.userId) return errorResponse('Sign in to continue onboarding.', 401)

  const db = getAuthDatabase()
  const [profile] = await db
    .select({
      status: profiles.status,
      displayName: profiles.displayName,
      dateOfBirth: profiles.dateOfBirth,
      gender: profiles.gender,
      bio: profiles.bio,
      countryCode: profiles.countryCode,
      cityId: profiles.cityId,
      distanceUnit: profiles.distanceUnit,
      onboardingStep: profiles.onboardingStep,
      onboardingDoneAt: profiles.onboardingDoneAt,
    })
    .from(profiles)
    .where(eq(profiles.id, auth.userId))
    .limit(1)
  if (!profile) return errorResponse('Your profile could not be found.', 404)
  if (profile.status === 'banned') return errorResponse('This account is unavailable.', 403)
  if (profile.status !== 'pending' && profile.status !== 'active') {
    return errorResponse('This profile cannot continue onboarding.', 409)
  }
  if (profile.dateOfBirth && !isAdultOnDate(profile.dateOfBirth)) {
    return errorResponse('Cherryy is only for adults 18 and older.', 403)
  }

  const [savedPreferences] = await db
    .select({
      seekingGenders: preferences.seekingGenders,
      ageMin: preferences.ageMin,
      ageMax: preferences.ageMax,
      maxDistanceKm: preferences.maxDistanceKm,
      sameCountryOnly: preferences.sameCountryOnly,
      canHost: preferences.canHost,
      intent: preferences.intent,
      intentNote: preferences.intentNote,
      availabilityMask: preferences.availabilityMask,
      vibeTags: preferences.vibeTags,
      dealbreakers: preferences.dealbreakers,
    })
    .from(preferences)
    .where(eq(preferences.profileId, auth.userId))
    .limit(1)

  const [location] = profile.cityId
    ? await db
        .select({
          id: cities.id,
          name: cities.name,
          stateId: cities.stateId,
          stateName: states.name,
          countryId: countries.id,
          countryIso2: countries.iso2,
          countryName: countries.name,
          defaultDistanceUnit: countries.defaultDistanceUnit,
          lat: cities.lat,
          lng: cities.lng,
          timezone: cities.timezone,
          population: cities.population,
        })
        .from(cities)
        .innerJoin(countries, eq(cities.countryId, countries.id))
        .leftJoin(states, eq(cities.stateId, states.id))
        .where(eq(cities.id, profile.cityId))
        .limit(1)
    : []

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
    .where(eq(photos.userId, auth.userId))
    .orderBy(photos.position)
  const photoRecords: ProfilePhotoRecord[] = photoRows
  const serializedPhotos = await serializePhotos(photoRecords, auth.userId, auth.userId)
  const photosById = new Map(serializedPhotos.map((photo) => [photo.id, photo]))

  const gender = profile.gender?.startsWith('self_describe:') ? 'self_describe' : profile.gender
  const genderChoice = genderChoiceSchema.safeParse(gender)
  const isComplete = Boolean(profile.onboardingDoneAt)
  return NextResponse.json(
    {
      step: resolveOnboardingStep(profile.onboardingStep, Boolean(profile.dateOfBirth), isComplete),
      complete: isComplete,
      profile: {
        displayName: profile.displayName,
        dateOfBirth: profile.dateOfBirth,
        gender: profile.gender,
        genderChoice: genderChoice.success ? genderChoice.data : null,
        genderDescription: profile.gender?.startsWith('self_describe:')
          ? profile.gender.slice('self_describe:'.length)
          : null,
        bio: profile.bio,
        countryCode: profile.countryCode,
        cityId: profile.cityId,
        distanceUnit: profile.distanceUnit,
        onboardingStep: profile.onboardingStep,
      },
      preferences: savedPreferences ?? null,
      location: location ?? null,
      photos: photoRows.map((photo) => {
        const serialized = photosById.get(photo.id)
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
          url: serialized?.url ?? null,
          thumbnailUrl: serialized?.thumbnailUrl ?? null,
        }
      }),
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  )
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  if (request.cookies.get('cherryy_age_confirmed')?.value !== '1') {
    return NextResponse.json(
      { error: 'Confirm that you are 18 or older before continuing.' },
      { status: 403 },
    )
  }
  const body = dobSchema.safeParse(await request.json().catch(() => null))
  if (!body.success || !isValidDateOfBirth(body.data.dob)) {
    return NextResponse.json(
      { error: 'Enter a real date of birth that is not in the future.' },
      { status: 400 },
    )
  }

  const auth = await getOnboardingUser(request)
  if (auth.response) return auth.response
  const { userId, signedInUser, pendingSignupUserId, supabase } = auth
  if (!userId) {
    return NextResponse.json(
      { error: 'Create an account or verify your email to continue.' },
      { status: 401 },
    )
  }

  const db = getAuthDatabase()
  const [profile] = await db
    .select({
      status: profiles.status,
      emailVerifiedAt: profiles.emailVerifiedAt,
      onboardingDoneAt: profiles.onboardingDoneAt,
    })
    .from(profiles)
    .where(eq(profiles.id, userId))
    .limit(1)
  if (!profile) {
    return NextResponse.json({ error: 'Your pending profile could not be found.' }, { status: 409 })
  }
  if (profile.status !== 'pending' && !(profile.status === 'active' && !profile.onboardingDoneAt)) {
    return NextResponse.json({ error: 'Age verification is no longer editable.' }, { status: 409 })
  }

  if (!isAdultOnDate(body.data.dob)) {
    const { error: deletionError } = await createSupabaseAdminClient().auth.admin.deleteUser(userId)
    if (deletionError) {
      return NextResponse.json(
        { error: 'The under-18 account could not be removed. Contact support.' },
        { status: 500 },
      )
    }
    const { error: signOutError } = signedInUser
      ? await supabase.auth.signOut({ scope: 'local' })
      : { error: null }
    if (signOutError) {
      return NextResponse.json(
        { error: 'The account was removed, but this session could not be cleared.' },
        { status: 500 },
      )
    }
    const response = NextResponse.json(
      { error: 'Cherryy is only for adults 18 and older. This pending account was removed.' },
      { status: 403 },
    )
    if (pendingSignupUserId === userId) {
      response.cookies.set(PENDING_SIGNUP_COOKIE, '', {
        httpOnly: true,
        maxAge: 0,
        path: '/',
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
      })
    }
    return response
  }

  await db
    .update(profiles)
    .set({
      status: 'pending',
      dateOfBirth: body.data.dob,
      onboardingStep: sql`greatest(${profiles.onboardingStep}, 1)`,
      updatedAt: new Date(),
    })
    .where(eq(profiles.id, userId))
  return NextResponse.json({
    ageConfirmed: true,
    emailVerified: Boolean(profile.emailVerifiedAt),
    next: 'profile',
  })
}

export async function PATCH(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return errorResponse('This request did not pass the origin check.', 403)
  }
  if (request.cookies.get('cherryy_age_confirmed')?.value !== '1') {
    return errorResponse('Confirm that you are 18 or older before continuing.', 403)
  }
  const auth = await getOnboardingUser(request)
  if (auth.response) return auth.response
  if (!auth.userId) return errorResponse('Sign in to continue onboarding.', 401)

  const body = await request.json().catch(() => null)
  const step = stepSchema.safeParse(body)
  if (!step.success) return errorResponse('Choose a valid onboarding step.', 400)
  const editing = step.data.editing ?? false
  if (editing && !auth.signedInUser) {
    return errorResponse('Sign in before editing your profile.', 401)
  }
  const db = getAuthDatabase()
  const userId = auth.userId
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT "id" FROM "public"."profiles" WHERE "id" = ${userId} FOR UPDATE`)
    const [profile] = await tx
      .select({
        status: profiles.status,
        displayName: profiles.displayName,
        dateOfBirth: profiles.dateOfBirth,
        gender: profiles.gender,
        cityId: profiles.cityId,
        onboardingStep: profiles.onboardingStep,
        onboardingDoneAt: profiles.onboardingDoneAt,
      })
      .from(profiles)
      .where(eq(profiles.id, userId))
      .limit(1)
    if (!profile)
      return { ok: false as const, status: 404, error: 'Your profile could not be found.' }
    const editingCompletedProfile =
      editing && profile.status === 'active' && Boolean(profile.onboardingDoneAt)
    if (
      editing &&
      (!editingCompletedProfile || !auth.signedInUser || auth.signedInUser.id !== userId)
    ) {
      return { ok: false as const, status: 409, error: 'This profile is not available to edit.' }
    }
    if (
      (profile.status !== 'pending' && profile.status !== 'active') ||
      (profile.onboardingDoneAt && !editingCompletedProfile)
    ) {
      return { ok: false as const, status: 409, error: 'This profile cannot continue onboarding.' }
    }
    if (!profile.dateOfBirth || !isAdultOnDate(profile.dateOfBirth)) {
      return { ok: false as const, status: 403, error: 'Confirm that you are 18 or older first.' }
    }
    const currentStep = editingCompletedProfile
      ? 'review'
      : resolveOnboardingStep(profile.onboardingStep, true)
    const currentIndex = ONBOARDING_STEPS.indexOf(currentStep as (typeof ONBOARDING_STEPS)[number])
    const stepIndex = ONBOARDING_STEPS.indexOf(step.data.step as (typeof ONBOARDING_STEPS)[number])
    if (!editingCompletedProfile && stepIndex > currentIndex) {
      return {
        ok: false as const,
        status: 409,
        error: 'Save the earlier onboarding step before continuing.',
      }
    }
    if (profile.status === 'active' && !editingCompletedProfile) {
      await tx
        .update(profiles)
        .set({ status: 'pending', updatedAt: new Date() })
        .where(eq(profiles.id, userId))
    }

    switch (step.data.step) {
      case 'profile': {
        const parsed = onboardingProfilePayloadSchema.safeParse(body)
        if (!parsed.success) {
          return {
            ok: false as const,
            status: 400,
            error: parsed.error.issues[0]?.message ?? 'Check your profile details.',
          }
        }
        const value = parsed.data
        const gender =
          value.gender === 'self_describe'
            ? `self_describe:${value.genderDescription?.trim()}`
            : value.gender
        const maxDistanceKm =
          value.maxDistance === 'anywhere'
            ? 5000
            : value.maxDistance === 'same_country'
              ? 5000
              : value.maxDistance
        await tx
          .update(profiles)
          .set({ displayName: value.displayName, gender, updatedAt: new Date() })
          .where(eq(profiles.id, userId))
        await tx
          .insert(preferences)
          .values({
            profileId: userId,
            seekingGenders: value.seekingGenders,
            ageMin: value.ageMin,
            ageMax: value.ageMax,
            maxDistanceKm,
            sameCountryOnly: value.maxDistance === 'same_country',
            canHost: value.canHost,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: preferences.profileId,
            set: {
              seekingGenders: value.seekingGenders,
              ageMin: value.ageMin,
              ageMax: value.ageMax,
              maxDistanceKm,
              sameCountryOnly: value.maxDistance === 'same_country',
              canHost: value.canHost,
              updatedAt: new Date(),
            },
          })
        break
      }
      case 'location': {
        const parsed = onboardingLocationPayloadSchema.safeParse(body)
        if (!parsed.success) {
          return {
            ok: false as const,
            status: 400,
            error: parsed.error.issues[0]?.message ?? 'Choose a city and distance unit.',
          }
        }
        const [city] = await tx
          .select({
            id: cities.id,
            stateId: cities.stateId,
            countryIso2: countries.iso2,
            lat: cities.lat,
            lng: cities.lng,
            timezone: cities.timezone,
          })
          .from(cities)
          .innerJoin(countries, eq(cities.countryId, countries.id))
          .where(eq(cities.id, parsed.data.cityId))
          .limit(1)
        if (!city) return { ok: false as const, status: 400, error: 'Choose a listed city.' }
        const countryNotice = countryNoticeForCode(city.countryIso2)
        if (countryNotice) return { ok: false as const, status: 403, error: countryNotice }
        if (city.lat === null || city.lng === null) {
          return {
            ok: false as const,
            status: 400,
            error: 'That city has no map location yet. Choose a nearby city instead.',
          }
        }
        const roundedLat = Math.round(city.lat * 100) / 100
        const roundedLng = Math.round(city.lng * 100) / 100
        const geog = sql`ST_SetSRID(ST_MakePoint(${roundedLng}, ${roundedLat}), 4326)::extensions.geography`
        await tx
          .update(profiles)
          .set({
            cityId: city.id,
            stateId: city.stateId,
            countryCode: city.countryIso2,
            timezone: city.timezone,
            distanceUnit: parsed.data.distanceUnit,
            geog,
            updatedAt: new Date(),
          })
          .where(eq(profiles.id, userId))
        break
      }
      case 'intent': {
        const parsed = onboardingIntentPayloadSchema.safeParse(body)
        if (!parsed.success) {
          return {
            ok: false as const,
            status: 400,
            error: parsed.error.issues[0]?.message ?? 'Check your plans and availability.',
          }
        }
        await tx
          .update(preferences)
          .set({
            intent: parsed.data.intent,
            intentNote: parsed.data.intentNote || null,
            availabilityMask: parsed.data.availabilityMask,
            updatedAt: new Date(),
          })
          .where(eq(preferences.profileId, userId))
        break
      }
      case 'vibe': {
        const parsed = onboardingVibePayloadSchema.safeParse(body)
        if (!parsed.success) {
          return {
            ok: false as const,
            status: 400,
            error: parsed.error.issues[0]?.message ?? 'Choose at least one thing you enjoy.',
          }
        }
        await tx
          .update(preferences)
          .set({
            vibeTags: parsed.data.vibeTags,
            dealbreakers: parsed.data.dealbreakers,
            updatedAt: new Date(),
          })
          .where(eq(preferences.profileId, userId))
        break
      }
      case 'photos': {
        const parsed = onboardingPhotosPayloadSchema.safeParse(body)
        if (!parsed.success) {
          return { ok: false as const, status: 400, error: 'Check the photo step.' }
        }
        const [count] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(photos)
          .where(eq(photos.userId, userId))
        if (Number(count?.count ?? 0) < 2) {
          return {
            ok: false as const,
            status: 400,
            error: 'Add at least two photos to continue.',
          }
        }
        break
      }
      case 'review': {
        const parsed = onboardingReviewPayloadSchema.safeParse(body)
        if (!parsed.success) {
          return {
            ok: false as const,
            status: 400,
            error: parsed.error.issues[0]?.message ?? 'Write a short profile introduction.',
          }
        }
        if (currentIndex < ONBOARDING_STEPS.indexOf('review')) {
          return {
            ok: false as const,
            status: 409,
            error: 'Finish the previous onboarding steps before completing your profile.',
          }
        }
        const [savedPreferences] = await tx
          .select({ vibeTags: preferences.vibeTags })
          .from(preferences)
          .where(eq(preferences.profileId, userId))
          .limit(1)
        const [photoCount] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(photos)
          .where(and(eq(photos.userId, userId), sql`${photos.moderationStatus} != 'rejected'`))
        if (
          !profile.displayName ||
          !profile.gender ||
          !profile.cityId ||
          !savedPreferences ||
          !savedPreferences.vibeTags.length ||
          Number(photoCount?.count ?? 0) < 2
        ) {
          return {
            ok: false as const,
            status: 409,
            error: 'Complete your profile, location, interests, and two photos first.',
          }
        }
        await tx
          .update(profiles)
          .set({
            bio: parsed.data.bio,
            status: 'active',
            onboardingStep: ONBOARDING_STEPS.length,
            onboardingDoneAt: profile.onboardingDoneAt ?? new Date(),
            updatedAt: new Date(),
          })
          .where(eq(profiles.id, userId))
        if (editingCompletedProfile) {
          await tx
            .delete(feedQueue)
            .where(
              sql`${feedQueue.userId} = ${userId}::uuid OR ${feedQueue.candidateId} = ${userId}::uuid`,
            )
        }
        return { ok: true as const, complete: true, nextStep: 'complete' as const }
      }
    }

    if (editingCompletedProfile) {
      await tx
        .delete(feedQueue)
        .where(
          sql`${feedQueue.userId} = ${userId}::uuid OR ${feedQueue.candidateId} = ${userId}::uuid`,
        )
    }
    const nextProgress = Math.max(profile.onboardingStep, stepIndex + 1)
    await tx
      .update(profiles)
      .set({ onboardingStep: nextProgress, updatedAt: new Date() })
      .where(eq(profiles.id, userId))
    return {
      ok: true as const,
      complete: false,
      nextStep: resolveOnboardingStep(nextProgress, true),
    }
  })
  if (!result.ok) return errorResponse(result.error, result.status)

  const response = NextResponse.json({ complete: result.complete, nextStep: result.nextStep })
  if (result.complete && auth.pendingSignupUserId === userId) {
    response.cookies.set(PENDING_SIGNUP_COOKIE, '', {
      httpOnly: true,
      maxAge: 0,
      path: '/',
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    })
  }
  return response
}
