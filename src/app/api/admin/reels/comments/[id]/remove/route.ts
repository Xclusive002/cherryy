import { and, eq, isNull } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../../../../server/auth/access'
import { getAdminIdentity } from '../../../../../../../server/admin-access'
import { getAuthDatabase } from '../../../../../../../server/db/auth-runtime'
import { auditLog, reelComments } from '../../../../../../../server/db/schema'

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
  const commentId = z.string().uuid().safeParse(id)
  if (!commentId.success) {
    return NextResponse.json({ error: 'Choose a valid comment.' }, { status: 400 })
  }

  const removed = await getAuthDatabase().transaction(async (tx) => {
    const [comment] = await tx
      .select({ authorId: reelComments.authorId, postId: reelComments.postId })
      .from(reelComments)
      .where(and(eq(reelComments.id, commentId.data), isNull(reelComments.removedAt)))
      .for('update')
      .limit(1)
    if (!comment) return false

    await tx
      .update(reelComments)
      .set({ removedAt: new Date() })
      .where(eq(reelComments.id, commentId.data))
    await tx.insert(auditLog).values({
      actorId: admin.id,
      action: 'reel.comment.remove',
      targetId: comment.authorId,
      details: JSON.stringify({ commentId: commentId.data, postId: comment.postId }),
    })
    return true
  })

  if (!removed) {
    return NextResponse.json(
      { error: 'This comment is no longer available to remove.' },
      { status: 404 },
    )
  }
  return NextResponse.json({ ok: true })
}
