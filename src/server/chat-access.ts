import { sql } from 'drizzle-orm'
import type { User } from '@supabase/supabase-js'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { getAuthDatabase } from './db/auth-runtime'
import * as schema from './db/schema'
import { createSupabaseServerClient } from './supabase/server'

export interface ChatMatch extends Record<string, unknown> {
  id: string
  userA: string
  userB: string
  createdAt: Date
}

export type ChatExecutor = Pick<PostgresJsDatabase<typeof schema>, 'execute'>

export async function getVerifiedChatUser(): Promise<User | null> {
  const supabase = await createSupabaseServerClient({ writable: true })
  const { data, error } = await supabase.auth.getUser()
  if (error && error.status !== 400 && error.status !== 401) throw error
  if (error || !data.user?.email_confirmed_at) return null
  return data.user
}

export async function loadMatchForMember(
  matchId: string,
  userId: string,
  executor: ChatExecutor = getAuthDatabase(),
): Promise<ChatMatch | null> {
  const rows = await executor.execute<ChatMatch>(sql`
    SELECT m."id"::text AS "id",
           m."user_a"::text AS "userA",
           m."user_b"::text AS "userB",
           m."created_at" AS "createdAt"
    FROM public.matches m
    WHERE m."id" = ${matchId}::uuid
      AND (m."user_a" = ${userId}::uuid OR m."user_b" = ${userId}::uuid)
    LIMIT 1
  `)
  return rows[0] ?? null
}

export async function loadActiveMatch(
  matchId: string,
  userId: string,
  executor: ChatExecutor = getAuthDatabase(),
): Promise<ChatMatch | null> {
  const rows = await executor.execute<ChatMatch>(sql`
    SELECT m."id"::text AS "id",
           m."user_a"::text AS "userA",
           m."user_b"::text AS "userB",
           m."created_at" AS "createdAt"
    FROM public.matches m
    WHERE m."id" = ${matchId}::uuid
      AND m."unmatched_at" IS NULL
      AND (m."user_a" = ${userId}::uuid OR m."user_b" = ${userId}::uuid)
      AND EXISTS (
        SELECT 1 FROM public.profiles participant
        WHERE participant."id" = ${userId}::uuid
          AND participant."status" = 'active'
          AND participant."onboarding_done_at" IS NOT NULL
      )
      AND EXISTS (
        SELECT 1 FROM public.profiles other
        WHERE other."id" = CASE
          WHEN m."user_a" = ${userId}::uuid THEN m."user_b"
          ELSE m."user_a"
        END
          AND other."status" = 'active'
          AND other."onboarding_done_at" IS NOT NULL
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE (block."blocker_id" = m."user_a" AND block."blocked_id" = m."user_b")
           OR (block."blocker_id" = m."user_b" AND block."blocked_id" = m."user_a")
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.reports report
        WHERE report."target_id" IN (m."user_a", m."user_b")
          AND report."reason" = 'underage' AND report."status" = 'open'
      )
    LIMIT 1
  `)
  return rows[0] ?? null
}

export async function lockMatchForMember(
  matchId: string,
  userId: string,
  executor: ChatExecutor,
): Promise<ChatMatch | null> {
  const rows = await executor.execute<ChatMatch>(sql`
    SELECT m."id"::text AS "id",
           m."user_a"::text AS "userA",
           m."user_b"::text AS "userB",
           m."created_at" AS "createdAt"
    FROM public.matches m
    WHERE m."id" = ${matchId}::uuid
      AND (m."user_a" = ${userId}::uuid OR m."user_b" = ${userId}::uuid)
    FOR UPDATE
  `)
  return rows[0] ?? null
}
