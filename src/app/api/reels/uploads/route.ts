import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../server/auth/access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { reelUploads } from '../../../../server/db/schema'
import { getReelsMember } from '../../../../server/reel-access'
import { MAX_REEL_PHOTO_BYTES, MAX_REEL_VIDEO_BYTES } from '../../../../server/reel-media'
import { createSupabaseAdminClient } from '../../../../server/supabase/admin'
import { enforceRateLimit } from '../../../../server/upstash-rate-limit'

export const runtime = 'nodejs'

const uploadSchema = z
  .object({
    mediaType: z.enum(['photo', 'video']),
    contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm']),
    sizeBytes: z.number().int().positive(),
  })
  .superRefine((value, context) => {
    const isVideo = value.mediaType === 'video'
    if (isVideo !== value.contentType.startsWith('video/')) {
      context.addIssue({ code: 'custom', message: 'Choose a supported photo or video file.' })
    }
    const maxBytes = isVideo ? MAX_REEL_VIDEO_BYTES : MAX_REEL_PHOTO_BYTES
    if (value.sizeBytes > maxBytes) {
      context.addIssue({
        code: 'custom',
        message: isVideo ? 'Choose a video under 50 MB.' : 'Choose a photo under 8 MB.',
      })
    }
  })

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const access = await getReelsMember(request, true)
  if (access.response) return access.response

  const parsed = uploadSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Choose a supported file to upload.' },
      { status: 400 },
    )
  }

  const rateLimitResponse = await enforceRateLimit(
    request,
    'reel-uploads',
    [
      { name: 'hour', limit: 6, windowSeconds: 3600 },
      { name: 'day', limit: 20, windowSeconds: 86400 },
    ],
    access.member.userId,
  )
  if (rateLimitResponse) return rateLimitResponse

  const uploadId = randomUUID()
  const extension = parsed.data.contentType.split('/')[1]
  const storageKey = `upload-${uploadId}.${extension}`
  const storage = createSupabaseAdminClient().storage.from('reels')
  const { data, error } = await storage.createSignedUploadUrl(storageKey, { upsert: false })
  if (error || !data?.token) {
    throw new Error('A secure upload link could not be created.', { cause: error })
  }

  try {
    await getAuthDatabase()
      .insert(reelUploads)
      .values({
        id: uploadId,
        userId: access.member.userId,
        storageKey,
        mediaType: parsed.data.mediaType,
        contentType: parsed.data.contentType,
        sizeBytes: parsed.data.sizeBytes,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      })
  } catch (error) {
    const { error: cleanupError } = await storage.remove([storageKey])
    if (cleanupError) {
      throw new AggregateError([cleanupError], 'The unused upload link could not be cleaned up.', {
        cause: error,
      })
    }
    throw error
  }

  return NextResponse.json({ uploadId, path: data.path, token: data.token }, { status: 201 })
}
