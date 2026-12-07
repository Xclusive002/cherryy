import { and, eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../../../server/auth/access'
import { getAdminIdentity } from '../../../../../../server/admin-access'
import { getAuthDatabase } from '../../../../../../server/db/auth-runtime'
import { auditLog, reelPosts } from '../../../../../../server/db/schema'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ id: string }> }
const inputSchema = z.object({ status: z.enum(['approved', 'rejected']) })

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
  const postId = z.string().uuid().safeParse(id)
  const input = inputSchema.safeParse(await request.json().catch(() => null))
  if (!postId.success || !input.success) {
    return NextResponse.json({ error: 'Choose a valid photo review result.' }, { status: 400 })
  }

  const result = await getAuthDatabase().transaction(async (tx) => {
    const [post] = await tx
      .select({ creatorId: reelPosts.creatorId, mediaType: reelPosts.mediaType })
      .from(reelPosts)
      .where(and(eq(reelPosts.id, postId.data), eq(reelPosts.moderationStatus, 'pending')))
      .for('update')
      .limit(1)
    if (!post || post.mediaType !== 'photo') return null

    await tx
      .update(reelPosts)
      .set({
        moderationStatus: input.data.status,
        removedAt: input.data.status === 'rejected' ? new Date() : null,
      })
      .where(eq(reelPosts.id, postId.data))
    await tx.insert(auditLog).values({
      actorId: admin.id,
      action: `reel.photo.${input.data.status}`,
      targetId: post.creatorId,
      details: JSON.stringify({ postId: postId.data }),
    })
    return true
  })

  if (!result) {
    return NextResponse.json(
      { error: 'This photo is no longer waiting for review.' },
      { status: 404 },
    )
  }
  return NextResponse.json({ ok: true })
}
