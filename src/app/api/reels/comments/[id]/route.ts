import { and, eq, isNull } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../../server/auth/access'
import { getAuthDatabase } from '../../../../../server/db/auth-runtime'
import { reelComments } from '../../../../../server/db/schema'
import { getReelsMember } from '../../../../../server/reel-access'

export const runtime = 'nodejs'

type RouteContext = { params: Promise<{ id: string }> }

export async function DELETE(request: Request, context: RouteContext) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }
  const access = await getReelsMember(request)
  if (access.response) return access.response

  const { id } = await context.params
  const commentId = z.string().uuid().safeParse(id)
  if (!commentId.success) {
    return NextResponse.json({ error: 'Choose a valid comment.' }, { status: 400 })
  }
  const [comment] = await getAuthDatabase()
    .update(reelComments)
    .set({ removedAt: new Date() })
    .where(
      and(
        eq(reelComments.id, commentId.data),
        eq(reelComments.authorId, access.member.userId),
        isNull(reelComments.removedAt),
      ),
    )
    .returning({ id: reelComments.id })
  if (!comment) {
    return NextResponse.json(
      { error: 'This comment is no longer available to remove.' },
      { status: 404 },
    )
  }
  return NextResponse.json({ ok: true })
}
