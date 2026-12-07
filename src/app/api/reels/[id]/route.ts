import { after, NextResponse } from 'next/server'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../server/auth/access'
import { getAuthDatabase } from '../../../../server/db/auth-runtime'
import { reelComments, reelLikes, reelPosts } from '../../../../server/db/schema'
import { getReelsMember } from '../../../../server/reel-access'
import { createSupabaseAdminClient } from '../../../../server/supabase/admin'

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
  const postId = z.string().uuid().safeParse(id)
  if (!postId.success) {
    return NextResponse.json({ error: 'Choose a valid post.' }, { status: 400 })
  }

  const removed = await getAuthDatabase().transaction(async (tx) => {
    const [post] = await tx
      .select({
        storageKey: reelPosts.storageKey,
        thumbnailStorageKey: reelPosts.thumbnailStorageKey,
      })
      .from(reelPosts)
      .where(
        and(
          eq(reelPosts.id, postId.data),
          eq(reelPosts.creatorId, access.member.userId),
          isNull(reelPosts.removedAt),
        ),
      )
      .for('update')
      .limit(1)
    if (!post) return null

    await tx
      .update(reelPosts)
      .set({ moderationStatus: 'rejected', removedAt: new Date() })
      .where(eq(reelPosts.id, postId.data))
    await tx
      .update(reelComments)
      .set({ removedAt: new Date() })
      .where(and(eq(reelComments.postId, postId.data), isNull(reelComments.removedAt)))
    await tx.delete(reelLikes).where(eq(reelLikes.postId, postId.data))
    return post
  })

  if (!removed) {
    return NextResponse.json(
      { error: 'This post is no longer available to remove.' },
      { status: 404 },
    )
  }
  const storage = createSupabaseAdminClient().storage.from('reels')
  after(async () => {
    const keys = [removed.storageKey, removed.thumbnailStorageKey].filter(
      (key): key is string => key !== null,
    )
    const { error } = await storage.remove(keys)
    if (error) throw new Error('The removed post media could not be deleted.', { cause: error })
  })
  return NextResponse.json({ ok: true })
}
