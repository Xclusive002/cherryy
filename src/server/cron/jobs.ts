import { and, eq, inArray, lt, or, sql } from 'drizzle-orm'
import { getAuthDatabase } from '../db/auth-runtime'
import {
  accountDeletionRequests,
  auditLog,
  cronJobState,
  feedQueue,
  photos,
  reports,
  travelLocations,
} from '../db/schema'
import { createSupabaseAdminClient } from '../supabase/admin'
import { rebuildFeedQueue } from '../matching/postgres'

const FEED_BATCH_SIZE = 8
const FEED_TIME_BUDGET_MS = 20_000
const DELETION_BATCH_SIZE = 5
const DELETION_TIME_BUDGET_MS = 20_000

function activityWithinDays(days: number) {
  return sql`(
    p."updated_at" >= now() - (${days} * interval '1 day')
    OR EXISTS (
      SELECT 1 FROM public.swipes activity_swipe
      WHERE (activity_swipe."actor_id" = p."id" OR activity_swipe."target_id" = p."id")
        AND activity_swipe."created_at" >= now() - (${days} * interval '1 day')
    )
    OR EXISTS (
      SELECT 1
      FROM public.messages activity_message
      INNER JOIN public.matches activity_match
        ON activity_match."id" = activity_message."match_id"
      WHERE (activity_match."user_a" = p."id" OR activity_match."user_b" = p."id")
        AND activity_message."created_at" >= now() - (${days} * interval '1 day')
    )
  )`
}

async function saveFeedCursor(cursorUserId: string | null) {
  const db = getAuthDatabase()
  await db
    .insert(cronJobState)
    .values({ jobName: 'feed-refresh', cursorUserId })
    .onConflictDoUpdate({
      target: cronJobState.jobName,
      set: { cursorUserId, updatedAt: new Date() },
    })
}

export async function runFeedRefresh() {
  const db = getAuthDatabase()
  const [state] = await db
    .select({ cursorUserId: cronJobState.cursorUserId })
    .from(cronJobState)
    .where(eq(cronJobState.jobName, 'feed-refresh'))
    .limit(1)
  const cursorUserId = state?.cursorUserId ?? null
  const cursorClause = cursorUserId ? sql`AND p."id" > ${cursorUserId}::uuid` : sql``
  const users = await db.execute<{ id: string; queuedCount: number | string }>(sql`
    SELECT p."id"::text AS "id",
           (SELECT count(*)::int FROM public.feed_queue queue
             WHERE queue."user_id" = p."id") AS "queuedCount"
    FROM public.profiles p
    WHERE p."status" = 'active'
      AND p."onboarding_done_at" IS NOT NULL
      AND ${activityWithinDays(7)}
      AND (SELECT count(*) FROM public.feed_queue queue
           WHERE queue."user_id" = p."id") < 20
      ${cursorClause}
    ORDER BY p."id"
    LIMIT ${FEED_BATCH_SIZE}
  `)

  if (!users.length) {
    if (cursorUserId) await saveFeedCursor(null)
    return { processed: 0, refreshed: 0, queuedCandidates: 0, cursorReset: Boolean(cursorUserId) }
  }

  const startedAt = Date.now()
  let processed = 0
  let refreshed = 0
  let queuedCandidates = 0

  for (const user of users) {
    if (Date.now() - startedAt >= FEED_TIME_BUDGET_MS) break
    const queuedCount = Number(user.queuedCount)
    processed += 1
    if (queuedCount < 20) {
      queuedCandidates += await rebuildFeedQueue(user.id)
      refreshed += 1
    }
    await saveFeedCursor(user.id)
  }

  return { processed, refreshed, queuedCandidates, cursorReset: false }
}

export async function runHourlyMaintenance() {
  const db = getAuthDatabase()
  const decayed = await db.execute(sql`
    UPDATE public.user_signals signal
    SET "pref_vector" = CASE jsonb_typeof(signal."pref_vector")
      WHEN 'object' THEN (
        SELECT COALESCE(jsonb_object_agg(entry.key,
          CASE WHEN jsonb_typeof(entry.value) = 'number'
            THEN to_jsonb((entry.value #>> '{}')::double precision * 0.98)
            ELSE entry.value
          END
        ), '{}'::jsonb)
        FROM jsonb_each(signal."pref_vector") entry
      )
      WHEN 'array' THEN (
        SELECT COALESCE(jsonb_agg(
          CASE WHEN jsonb_typeof(entry.value) = 'number'
            THEN to_jsonb((entry.value #>> '{}')::double precision * 0.98)
            ELSE entry.value
          END
          ORDER BY entry.ordinality
        ), '[]'::jsonb)
        FROM jsonb_array_elements(signal."pref_vector")
          WITH ORDINALITY entry(value, ordinality)
      )
      ELSE signal."pref_vector"
    END,
    "decayed_at" = now(),
    "updated_at" = now()
    WHERE signal."decayed_at" IS NULL
       OR signal."decayed_at" <= now() - interval '1 hour'
    RETURNING 1
  `)

  const reset = await db.execute(sql`
    UPDATE public.user_signals signal
    SET "impressions_today" = 0,
        "likes_sent_today" = 0,
        "impressions_day" = timezone(
          CASE WHEN EXISTS (
            SELECT 1 FROM pg_timezone_names zone WHERE zone.name = p."timezone"
          ) THEN p."timezone" ELSE 'UTC' END,
          now()
        )::date,
        "updated_at" = now()
    FROM public.profiles p
    WHERE p."id" = signal."user_id"
      AND signal."impressions_day" < timezone(
        CASE WHEN EXISTS (
          SELECT 1 FROM pg_timezone_names zone WHERE zone.name = p."timezone"
        ) THEN p."timezone" ELSE 'UTC' END,
        now()
      )::date
    RETURNING 1
  `)

  const expiredTravel = await db
    .delete(travelLocations)
    .where(lt(travelLocations.expiresAt, new Date()))
    .returning({ userId: travelLocations.userId })
  const expiredSubscriptions = await db.execute(sql`
    UPDATE public.user_subscriptions
    SET status = 'expired',
        updated_at = now()
    WHERE status IN ('active', 'past_due', 'cancel_at_period_end')
      AND current_period_end IS NOT NULL
      AND current_period_end <= now()
    RETURNING 1
  `)
  const restoredIncognitoProfiles = await db.execute<{ id: string }>(sql`
    UPDATE public.preferences preference
    SET visibility = 'everyone', updated_at = now()
    WHERE preference.visibility = 'hidden'
      AND NOT EXISTS (
        SELECT 1
        FROM public.user_subscriptions subscription
        INNER JOIN public.subscription_plans plan ON plan.id = subscription.plan_id
        WHERE subscription.user_id = preference.profile_id
          AND plan.code IN ('plus', 'premium')
          AND subscription.status IN ('active', 'past_due', 'cancel_at_period_end')
          AND subscription.current_period_end > now()
      )
    RETURNING preference.profile_id::text AS "id"
  `)
  if (restoredIncognitoProfiles.length) {
    await db.delete(feedQueue).where(
      inArray(
        feedQueue.candidateId,
        restoredIncognitoProfiles.map(({ id }) => id),
      ),
    )
  }
  await db.execute(sql`
    UPDATE public.payment_transactions
    SET status = 'failed',
        failure_reason = 'checkout_expired',
        updated_at = now()
    WHERE status = 'pending'
      AND created_at <= now() - interval '48 hours'
  `)
  await db.execute(sql`
    UPDATE public.user_subscriptions subscription
    SET status = 'cancelled', updated_at = now()
    WHERE subscription.status = 'pending'
      AND subscription.created_at <= now() - interval '48 hours'
      AND NOT EXISTS (
        SELECT 1 FROM public.payment_transactions payment
        WHERE payment.metadata->>'subscriptionId' = subscription.id::text
          AND payment.status IN ('pending', 'processing')
      )
  `)
  return {
    decayedVectors: decayed.length,
    resetDailyCounters: reset.length,
    expiredTravelModes: expiredTravel.length,
    expiredSubscriptions: expiredSubscriptions.length,
    restoredIncognitoProfiles: restoredIncognitoProfiles.length,
  }
}

interface DeletionJob extends Record<string, unknown> {
  id: string
  userId: string | null
}

async function claimDeletionRequest(): Promise<DeletionJob | null> {
  const rows = await getAuthDatabase().execute<DeletionJob>(sql`
    WITH next_request AS (
      SELECT "id"
      FROM public.account_deletion_requests
      WHERE (
        ("status" IN ('queued', 'failed') AND "attempts" < 5)
        OR (
          "status" = 'processing'
          AND "updated_at" < now() - interval '10 minutes'
        )
      )
      ORDER BY "requested_at"
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    UPDATE public.account_deletion_requests request
    SET "status" = 'processing',
        "attempts" = request."attempts" + 1,
        "updated_at" = now()
    FROM next_request
    WHERE request."id" = next_request."id"
    RETURNING request."id"::text AS "id", request."user_id"::text AS "userId"
  `)
  return rows[0] ?? null
}

async function deleteAccount(job: DeletionJob) {
  if (!job.userId) throw new Error('Deletion request has no associated account.')

  const db = getAuthDatabase()
  const storedPhotos = await db
    .select({ storageKey: photos.storageKey })
    .from(photos)
    .where(eq(photos.userId, job.userId))
  const storageKeys = [
    ...new Set(
      storedPhotos.flatMap(({ storageKey }) => [
        storageKey,
        storageKey.replace(/\.webp$/, '-thumb.webp'),
      ]),
    ),
  ]
  if (storageKeys.length) {
    const { error } = await createSupabaseAdminClient().storage.from('photos').remove(storageKeys)
    if (error) throw error
  }

  const archivedMedia = await db.execute<{
    storageKey: string
    thumbnailStorageKey: string | null
  }>(sql`
    SELECT "storage_key" AS "storageKey",
           "thumbnail_storage_key" AS "thumbnailStorageKey"
    FROM cherryy_archive.reel_posts
    WHERE "creator_id" = ${job.userId}::uuid
    UNION ALL
    SELECT "storage_key" AS "storageKey",
           NULL::text AS "thumbnailStorageKey"
    FROM cherryy_archive.reel_uploads
    WHERE "user_id" = ${job.userId}::uuid
  `)
  const archivedStorageKeys = [
    ...new Set(
      archivedMedia.flatMap(({ storageKey, thumbnailStorageKey }) =>
        thumbnailStorageKey ? [storageKey, thumbnailStorageKey] : [storageKey],
      ),
    ),
  ]
  if (archivedStorageKeys.length) {
    const { error } = await createSupabaseAdminClient()
      .storage.from('reels')
      .remove(archivedStorageKeys)
    if (error) throw error
  }

  const authUser = await db.execute<{ id: string }>(sql`
    SELECT "id"::text AS "id"
    FROM auth.users
    WHERE "id" = ${job.userId}::uuid
    LIMIT 1
  `)
  if (authUser.length) {
    await db
      .update(auditLog)
      .set({ actorId: null, targetId: null, details: '{}' })
      .where(or(eq(auditLog.actorId, job.userId), eq(auditLog.targetId, job.userId)))

    const { error } = await createSupabaseAdminClient().auth.admin.deleteUser(job.userId)
    if (error) throw error
  }

  await db
    .update(accountDeletionRequests)
    .set({
      userId: null,
      status: 'completed',
      completedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(accountDeletionRequests.id, job.id))
}

export async function runDailyCleanup() {
  const db = getAuthDatabase()
  const expiredSessions = await db.execute(sql`
    DELETE FROM auth.sessions
    WHERE "not_after" IS NOT NULL AND "not_after" < now()
    RETURNING 1
  `)
  const oldQueueRows = await db
    .delete(feedQueue)
    .where(lt(feedQueue.createdAt, new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)))
    .returning({ userId: feedQueue.userId })
  const oldReports = await db
    .delete(reports)
    .where(
      and(
        inArray(reports.status, ['actioned', 'dismissed']),
        lt(reports.resolvedAt, new Date(Date.now() - 180 * 24 * 60 * 60 * 1000)),
      ),
    )
    .returning({ id: reports.id })
  const inactive = await db.execute(sql`
    UPDATE public.profiles p
    SET "status" = 'inactive',
        "updated_at" = now()
    WHERE p."status" = 'active'
      AND GREATEST(
        p."updated_at",
        COALESCE(
          (SELECT max(activity_swipe."created_at")
           FROM public.swipes activity_swipe
           WHERE activity_swipe."actor_id" = p."id"
              OR activity_swipe."target_id" = p."id"),
          p."created_at"
        ),
        COALESCE(
          (SELECT max(activity_message."created_at")
           FROM public.messages activity_message
           INNER JOIN public.matches activity_match
             ON activity_match."id" = activity_message."match_id"
           WHERE activity_match."user_a" = p."id"
              OR activity_match."user_b" = p."id"),
          p."created_at"
        )
      ) < now() - interval '60 days'
  `)

  let completedDeletionRequests = 0
  let failedDeletionRequests = 0
  const deletionStartedAt = Date.now()
  for (
    let index = 0;
    index < DELETION_BATCH_SIZE && Date.now() - deletionStartedAt < DELETION_TIME_BUDGET_MS;
    index += 1
  ) {
    const job = await claimDeletionRequest()
    if (!job) break
    try {
      await deleteAccount(job)
      completedDeletionRequests += 1
    } catch {
      await db
        .update(accountDeletionRequests)
        .set({ status: 'failed', updatedAt: new Date() })
        .where(eq(accountDeletionRequests.id, job.id))
      failedDeletionRequests += 1
    }
  }

  return {
    expiredSessions: expiredSessions.length,
    oldFeedQueueRows: oldQueueRows.length,
    resolvedReportsPurged: oldReports.length,
    inactiveProfiles: inactive.length,
    completedDeletionRequests,
    failedDeletionRequests,
  }
}
