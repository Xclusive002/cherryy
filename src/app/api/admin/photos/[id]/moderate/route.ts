import { and, eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../../../server/auth/access'
import { getAdminIdentity } from '../../../../../../server/admin-access'
import { getAuthDatabase } from '../../../../../../server/db/auth-runtime'
import { auditLog, photos } from '../../../../../../server/db/schema'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ id: string }> }
const photoIdSchema = z.string().uuid()
const moderationSchema = z.object({ status: z.enum(['approved', 'rejected']) })

export async function POST(request: Request, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const admin = await getAdminIdentity()
  if (!admin) {
    return NextResponse.json({ error: 'Administrator access is required.' }, { status: 403 })
  }
  const { id } = await context.params
  const photoId = photoIdSchema.safeParse(id)
  const input = moderationSchema.safeParse(await request.json().catch(() => null))
  if (!photoId.success || !input.success) {
    return NextResponse.json({ error: 'Choose a valid photo moderation result.' }, { status: 400 })
  }

  const result = await getAuthDatabase().transaction(async (tx) => {
    const [photo] = await tx
      .select({ userId: photos.userId })
      .from(photos)
      .where(and(eq(photos.id, photoId.data), eq(photos.moderationStatus, 'pending')))
      .for('update')
      .limit(1)
    if (!photo) return null

    await tx
      .update(photos)
      .set({ moderationStatus: input.data.status })
      .where(eq(photos.id, photoId.data))
    await tx.insert(auditLog).values({
      actorId: admin.id,
      action: `photo.${input.data.status}`,
      targetId: photo.userId,
      details: JSON.stringify({ photoId: photoId.data }),
    })
    return { userId: photo.userId }
  })

  if (!result) {
    return NextResponse.json(
      { error: 'This photo is no longer waiting for review.' },
      { status: 404 },
    )
  }
  return NextResponse.json({ ok: true })
}
