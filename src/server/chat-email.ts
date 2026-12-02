import { eq, sql } from 'drizzle-orm'
import { ResendEmailProvider } from './email-notifications'
import { getAuthDatabase } from './db/auth-runtime'
import { profiles } from './db/schema'
import { isUserOnlineInMatch } from './chat-realtime'
import { createSupabaseAdminClient } from './supabase/admin'

export async function notifyOfflineChatRecipient(
  matchId: string,
  messageId: string,
  recipientId: string,
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY
  const from = process.env.EMAIL_FROM
  if (!apiKey || !from) return

  const activeRows = await getAuthDatabase().execute<{ recipientId: string }>(sql`
    SELECT match."user_a"::text AS "recipientId"
    FROM public.messages message
    INNER JOIN public.matches match ON match."id" = message."match_id"
    WHERE message."id" = ${messageId}::uuid
      AND message."match_id" = ${matchId}::uuid
      AND message."sender_id" <> ${recipientId}::uuid
      AND message."read_at" IS NULL
      AND match."unmatched_at" IS NULL
      AND (${recipientId}::uuid = match."user_a" OR ${recipientId}::uuid = match."user_b")
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks block
        WHERE (block."blocker_id" = match."user_a" AND block."blocked_id" = match."user_b")
           OR (block."blocker_id" = match."user_b" AND block."blocked_id" = match."user_a")
      )
    LIMIT 1
  `)
  if (!activeRows.length) return
  if (await isUserOnlineInMatch(matchId, recipientId)) return

  const [profile] = await getAuthDatabase()
    .select({ emailVerifiedAt: profiles.emailVerifiedAt })
    .from(profiles)
    .where(eq(profiles.id, recipientId))
    .limit(1)
  if (!profile?.emailVerifiedAt) return

  const admin = createSupabaseAdminClient()
  const { data, error } = await admin.auth.admin.getUserById(recipientId)
  if (error)
    throw new Error('The offline message recipient could not be verified.', { cause: error })
  if (!data.user?.email) return

  await new ResendEmailProvider(apiKey, from).send({
    to: data.user.email,
    subject: 'A new message is waiting on Cherryy',
    text: 'You have a new message on Cherryy. Sign in to read it.',
  })
}
