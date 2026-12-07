import { and, eq, isNull } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../../../server/auth/access'
import { getAdminIdentity } from '../../../../../../server/admin-access'
import { getAuthDatabase } from '../../../../../../server/db/auth-runtime'
import { auditLog, reelPosts } from '../../../../../../server/db/schema'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ id: string }> }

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
  if (!postId.success) {
    return NextResponse.json({ error: 'Choose a valid post.' }, { status: 400 })
  }

  const removed = await getAuthDatabase().transaction(async (tx) => {
    const [post] = await tx
      .select({ creatorId: reelPosts.creatorId })
      .from(reelPosts)
      .where(
        and(
          eq(reelPosts.id, postId.data),
          eq(reelPosts.moderationStatus, 'approved'),
          isNull(reelPosts.removedAt),
        ),
      )
      .for('update')
      .limit(1)
    if (!post) return false

    await tx
      .update(reelPosts)
      .set({ moderationStatus: 'rejected', removedAt: new Date() })
      .where(eq(reelPosts.id, postId.data))
    await tx.insert(auditLog).values({
      actorId: admin.id,
      action: 'reel.remove',
      targetId: post.creatorId,
      details: JSON.stringify({ postId: postId.data }),
    })
    return true
  })

  if (!removed) {
    return NextResponse.json(
      { error: 'This post is no longer available to remove.' },
      { status: 404 },
    )
  }
  return NextResponse.json({ ok: true })
}
