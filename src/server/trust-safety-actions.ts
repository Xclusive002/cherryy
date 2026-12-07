import { sql } from 'drizzle-orm'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { ReportReason } from '../shared/enums'
import * as schema from './db/schema'

export type SafetyExecutor = Pick<PostgresJsDatabase<typeof schema>, 'execute'>

export async function createSafetyReport(
  executor: SafetyExecutor,
  report: {
    reporterId: string
    targetId: string
    matchId: string | null
    reason: ReportReason
    details: string | null
    reelPostId?: string | null
  },
): Promise<{ id: string; affectedMatchIds: string[] }> {
  const inserted = await executor.execute<{ id: string }>(sql`
    INSERT INTO public.reports (
      "reporter_id", "target_id", "match_id", "reason", "details", "reel_post_id"
    )
    VALUES (
      ${report.reporterId}::uuid,
      ${report.targetId}::uuid,
      ${report.matchId}::uuid,
      ${report.reason}::public.report_reason,
      ${report.details},
      ${report.reelPostId ?? null}::uuid
    )
    RETURNING "id"::text AS "id"
  `)
  const created = inserted[0]
  if (!created) throw new Error('The report could not be saved.')

  if (report.reason !== 'underage') return { id: created.id, affectedMatchIds: [] }

  await executor.execute(sql`
    DELETE FROM public.feed_queue
    WHERE "user_id" = ${report.targetId}::uuid OR "candidate_id" = ${report.targetId}::uuid
  `)
  const activeMatches = await executor.execute<{ id: string }>(sql`
    SELECT "id"::text AS "id"
    FROM public.matches
    WHERE "unmatched_at" IS NULL
      AND ("user_a" = ${report.targetId}::uuid OR "user_b" = ${report.targetId}::uuid)
  `)
  return { id: created.id, affectedMatchIds: activeMatches.map((match) => match.id) }
}

export async function setProfileStatus(
  executor: SafetyExecutor,
  userId: string,
  status: 'active' | 'banned',
): Promise<string[]> {
  const activeMatches = await executor.execute<{ id: string }>(sql`
    SELECT "id"::text AS "id"
    FROM public.matches
    WHERE "unmatched_at" IS NULL
      AND ("user_a" = ${userId}::uuid OR "user_b" = ${userId}::uuid)
  `)
  await executor.execute(sql`
    UPDATE public.profiles
    SET "status" = ${status}::public.profile_status, "updated_at" = now()
    WHERE "id" = ${userId}::uuid
  `)
  if (status === 'banned') {
    await executor.execute(sql`
      UPDATE public.matches
      SET "unmatched_at" = now()
      WHERE "unmatched_at" IS NULL
        AND ("user_a" = ${userId}::uuid OR "user_b" = ${userId}::uuid)
    `)
    await executor.execute(sql`
      DELETE FROM public.feed_queue
      WHERE "user_id" = ${userId}::uuid OR "candidate_id" = ${userId}::uuid
    `)
  }
  return status === 'banned' ? activeMatches.map((match) => match.id) : []
}

export async function blockProfile(
  executor: SafetyExecutor,
  blockerId: string,
  blockedId: string,
): Promise<string[]> {
  const activeMatches = await executor.execute<{ id: string }>(sql`
    SELECT "id"::text AS "id"
    FROM public.matches
    WHERE "unmatched_at" IS NULL
      AND (
        ("user_a" = ${blockerId}::uuid AND "user_b" = ${blockedId}::uuid)
        OR ("user_a" = ${blockedId}::uuid AND "user_b" = ${blockerId}::uuid)
      )
  `)
  await executor.execute(sql`
    INSERT INTO public.blocks ("blocker_id", "blocked_id")
    VALUES (${blockerId}::uuid, ${blockedId}::uuid)
    ON CONFLICT ("blocker_id", "blocked_id") DO NOTHING
  `)
  await executor.execute(sql`
    UPDATE public.matches
    SET "unmatched_at" = now()
    WHERE "unmatched_at" IS NULL
      AND (
        ("user_a" = ${blockerId}::uuid AND "user_b" = ${blockedId}::uuid)
        OR ("user_a" = ${blockedId}::uuid AND "user_b" = ${blockerId}::uuid)
      )
  `)
  await executor.execute(sql`
    DELETE FROM public.feed_queue
    WHERE ("user_id" = ${blockerId}::uuid AND "candidate_id" = ${blockedId}::uuid)
       OR ("user_id" = ${blockedId}::uuid AND "candidate_id" = ${blockerId}::uuid)
  `)
  return activeMatches.map((match) => match.id)
}
