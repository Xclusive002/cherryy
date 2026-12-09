import { and, eq, inArray, or, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../server/auth/access'
import { getAuthDatabase } from '../../../server/db/auth-runtime'
import { feedQueue, matches, swipes, userSignals } from '../../../server/db/schema'
import { updateAffinity } from '../../../server/matching/affinity'
import { candidateQuery, loadMatchUser } from '../../../server/matching/postgres'
import { normalizeMatchPair } from '../../../server/matching/pair'
import { createSupabaseServerClient } from '../../../server/supabase/server'
import { enforceRateLimit } from '../../../server/upstash-rate-limit'
import { currentPlanCodeQuery } from '../../../server/monetization/entitlements'
import {
  dailyLikeLimitForPlan,
  weeklySuperLikeLimitForPlan,
} from '../../../server/monetization/limits'
import { resolveProfileToken } from '../../../server/discovery-tokens'

export const runtime = 'nodejs'

const swipeSchema = z
  .object({
    targetId: z.string().uuid().optional(),
    targetToken: z.string().min(1).max(512).optional(),
    action: z.enum(['like', 'pass', 'super']),
  })
  .refine(({ targetId, targetToken }) => Boolean(targetId) !== Boolean(targetToken), {
    path: ['targetToken'],
    message: 'Provide one valid target reference.',
  })

class SwipeRejected extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }

  const parsed = swipeSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Choose a valid profile and response.' }, { status: 400 })
  }
  const targetId = parsed.data.targetId ?? resolveProfileToken(parsed.data.targetToken ?? '')
  const { action } = parsed.data
  if (!targetId) {
    return NextResponse.json({ error: 'That profile is not available.' }, { status: 404 })
  }

  const supabase = await createSupabaseServerClient({ writable: true })
  const { data: authData, error: authError } = await supabase.auth.getUser()
  const user = authData.user
  if (authError || !user) {
    return NextResponse.json({ error: 'Sign in to send a response.' }, { status: 401 })
  }
  if (targetId === user.id) {
    return NextResponse.json({ error: 'A user cannot swipe themselves.' }, { status: 400 })
  }

  const rateLimitResponse = await enforceRateLimit(
    request,
    'swipes',
    [
      { name: 'burst', limit: 12, windowSeconds: 10 },
      { name: 'daily', limit: 500, windowSeconds: 86400 },
    ],
    user.id,
  )
  if (rateLimitResponse) return rateLimitResponse

  const actor = await loadMatchUser(user.id)
  if (!actor || actor.status !== 'active' || !actor.onboardingDoneAt) {
    return NextResponse.json({ error: 'Finish onboarding before swiping.' }, { status: 403 })
  }
  if (actor.openUnderageReport) {
    return NextResponse.json(
      { error: 'Your profile is hidden during a safety review.' },
      { status: 403 },
    )
  }

  try {
    const result = await getAuthDatabase().transaction(async (tx) => {
      const lockedProfiles = await tx.execute<{ id: string }>(sql`
        SELECT "id"::text AS "id"
        FROM public.profiles
        WHERE "id" IN (${user.id}::uuid, ${targetId}::uuid)
        ORDER BY "id"
        FOR UPDATE
      `)
      if (lockedProfiles.length !== 2) {
        throw new SwipeRejected('That profile is not available.', 404)
      }

      const [existingSwipe] = await tx
        .select({ action: swipes.action })
        .from(swipes)
        .where(and(eq(swipes.actorId, user.id), eq(swipes.targetId, targetId)))
        .limit(1)
      const [userA, userB] = normalizeMatchPair(user.id, targetId)
      if (existingSwipe) {
        const [existingMatch] = await tx
          .select({ id: matches.id })
          .from(matches)
          .where(
            and(
              eq(matches.userA, userA),
              eq(matches.userB, userB),
              sql`${matches.unmatchedAt} IS NULL`,
            ),
          )
          .limit(1)
        return {
          matched: Boolean(existingMatch),
          matchId: existingMatch?.id,
          idempotent: true,
        }
      }

      const eligible = await tx.execute(candidateQuery(user.id, targetId))
      if (!eligible.length) {
        throw new SwipeRejected('That profile is no longer available in your feed.', 409)
      }

      if (action !== 'pass') {
        const planRows = await tx.execute<{ planCode: string }>(currentPlanCodeQuery(user.id))
        const planCode = planRows[0]?.planCode ?? 'free'
        const countRows = await tx.execute<{ count: number }>(sql`
          SELECT count(*)::int AS "count"
          FROM public.swipes swipe
          INNER JOIN public.profiles profile ON profile."id" = swipe."actor_id"
          WHERE swipe."actor_id" = ${user.id}::uuid
            AND swipe."action" IN ('like', 'super')
            AND swipe."created_at" >= (
              date_trunc(
                'day',
                now() AT TIME ZONE COALESCE(profile."timezone", 'UTC')
              ) AT TIME ZONE COALESCE(profile."timezone", 'UTC')
            )
        `)
        const dailyLikeLimit = dailyLikeLimitForPlan(planCode)
        if (dailyLikeLimit !== null && Number(countRows[0]?.count ?? 0) >= dailyLikeLimit) {
          throw new SwipeRejected('Daily like limit reached. Try again tomorrow.', 429)
        }

        if (action === 'super') {
          const weeklyLimit = weeklySuperLikeLimitForPlan(planCode)
          const weeklyRows = await tx.execute<{ count: number }>(sql`
            SELECT count(*)::int AS "count"
            FROM public.swipes
            WHERE actor_id = ${user.id}::uuid
              AND action = 'super'
              AND created_at >= now() - interval '7 days'
          `)
          if (Number(weeklyRows[0]?.count ?? 0) >= weeklyLimit) {
            const available = await tx.execute<{ id: string }>(sql`
              SELECT id::text AS "id"
              FROM public.user_entitlements
              WHERE user_id = ${user.id}::uuid
                AND feature_key = 'super_like'
                AND source IN ('purchase', 'admin')
                AND available_at <= now()
                AND quantity_remaining > 0
                AND (expires_at IS NULL OR expires_at > now())
              ORDER BY expires_at ASC NULLS LAST, created_at ASC
              LIMIT 1
              FOR UPDATE SKIP LOCKED
            `)
            if (!available[0]) {
              throw new SwipeRejected('You have used your available Super Likes.', 403)
            }
            await tx.execute(sql`
              UPDATE public.user_entitlements
              SET quantity_remaining = quantity_remaining - 1
              WHERE id = ${available[0].id}::uuid
            `)
          }
        }
      }

      await tx.insert(swipes).values({ actorId: user.id, targetId, action })

      let matchId: string | undefined
      let matched = false
      if (action !== 'pass') {
        const [reciprocal] = await tx
          .select({ id: swipes.id })
          .from(swipes)
          .where(
            and(
              eq(swipes.actorId, targetId),
              eq(swipes.targetId, user.id),
              inArray(swipes.action, ['like', 'super']),
            ),
          )
          .limit(1)
        if (reciprocal) {
          const [insertedMatch] = await tx
            .insert(matches)
            .values({ userA, userB })
            .onConflictDoNothing()
            .returning({ id: matches.id })
          if (insertedMatch) {
            matchId = insertedMatch.id
            matched = true
          } else {
            const [existingMatch] = await tx
              .select({ id: matches.id })
              .from(matches)
              .where(
                and(
                  eq(matches.userA, userA),
                  eq(matches.userB, userB),
                  sql`${matches.unmatchedAt} IS NULL`,
                ),
              )
              .limit(1)
            matchId = existingMatch?.id
            matched = Boolean(existingMatch)
          }
        }
      }

      await tx
        .delete(feedQueue)
        .where(
          matched
            ? or(
                and(eq(feedQueue.userId, user.id), eq(feedQueue.candidateId, targetId)),
                and(eq(feedQueue.userId, targetId), eq(feedQueue.candidateId, user.id)),
              )
            : and(eq(feedQueue.userId, user.id), eq(feedQueue.candidateId, targetId)),
        )

      const actorForAffinity = await loadMatchUser(user.id, undefined, tx)
      const candidateForAffinity = await loadMatchUser(targetId, undefined, tx)
      if (actorForAffinity && candidateForAffinity) {
        const positive = action !== 'pass'
        const actorWeights = updateAffinity(
          actorForAffinity.prefVector,
          actorForAffinity,
          candidateForAffinity,
          positive,
        )
        const candidateWeights = updateAffinity(
          candidateForAffinity.prefVector,
          candidateForAffinity,
          actorForAffinity,
          positive,
        )
        const now = new Date()
        const today = now.toISOString().slice(0, 10)
        await tx
          .insert(userSignals)
          .values({
            userId: user.id,
            prefVector: actorWeights,
            impressionsDay: today,
            responseRate: 0.5,
          })
          .onConflictDoUpdate({
            target: userSignals.userId,
            set: { prefVector: actorWeights, updatedAt: now },
          })
        await tx
          .insert(userSignals)
          .values({
            userId: targetId,
            prefVector: candidateWeights,
            impressionsDay: today,
            responseRate: 0.5,
          })
          .onConflictDoUpdate({
            target: userSignals.userId,
            set: { prefVector: candidateWeights, updatedAt: now },
          })
      }

      return { matched, matchId, idempotent: false }
    })

    return NextResponse.json(result, { status: result.idempotent ? 200 : 201 })
  } catch (error) {
    if (error instanceof SwipeRejected) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    throw error
  }
}
