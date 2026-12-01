import { z } from 'zod'
import type { Env } from './env'
import { processAccountJob } from './account-jobs'
import { handleChatEmailJob } from './email-notifications'
import { rebuildFeedQueue } from './matching/postgres'

const rebuildFeedSchema = z.object({
  type: z.literal('rebuild-feed'),
  userId: z.string().min(1).max(64),
})

const accountJobSchema = z.object({
  type: z.enum(['account-export', 'account-delete']),
  jobId: z.string().min(1).max(64),
  userId: z.string().min(1).max(64),
})

const messageSchema = z.union([rebuildFeedSchema, accountJobSchema])

interface QueueMessage {
  msg_id: string
  read_ct: number
  message: unknown
}

const queueMessageSchema = z
  .object({
    msg_id: z.union([z.string(), z.number().int().transform(String)]),
    read_ct: z.number().int().nonnegative(),
    message: z.unknown(),
  })
  .array()

async function dispatch(env: Env, message: unknown): Promise<void> {
  const parsed = messageSchema.safeParse(message)
  if (parsed.success) {
    if (parsed.data.type === 'rebuild-feed') {
      await rebuildFeedQueue(parsed.data.userId)
      return
    }
    if (!(await processAccountJob(env, parsed.data))) {
      throw new Error('The account job payload was not accepted.')
    }
    return
  }

  if (!(await handleChatEmailJob(env, message))) {
    throw new Error('The queued job type or payload is not supported.')
  }
}

export async function processQueueBatch(
  env: Env,
  batchSize = 10,
  maxAttempts = 5,
): Promise<{ processed: number; retried: number; deadLettered: number }> {
  const rows = await env.PG`
    SELECT msg_id, read_ct, message
    FROM pgmq.read('cherry_jobs', 120, ${batchSize})
  `
  const messages: QueueMessage[] = queueMessageSchema.parse(rows)
  let processed = 0
  let retried = 0
  let deadLettered = 0

  for (const message of messages) {
    try {
      await dispatch(env, message.message)
      await env.PG`SELECT pgmq.delete('cherry_jobs', ${message.msg_id})`
      processed += 1
    } catch (error) {
      if (message.read_ct >= maxAttempts) {
        const serializedMessage = JSON.stringify(message.message)
        if (serializedMessage === undefined) {
          throw new Error(
            'The failed queue payload could not be serialized for the dead-letter queue.',
            { cause: error },
          )
        }
        await env.PG`
          SELECT pgmq.send(
            'cherry_jobs_dlq',
            jsonb_build_object(
              'source_msg_id', ${message.msg_id},
              'read_count', ${message.read_ct},
              'failed_at', now(),
              'message', ${serializedMessage}::jsonb
            )
          )
        `
        await env.PG`SELECT pgmq.delete('cherry_jobs', ${message.msg_id})`
        deadLettered += 1
      } else {
        retried += 1
      }

      if (error instanceof Error) {
        console.error('Queue job processing failed.', {
          messageId: message.msg_id,
          attempt: message.read_ct,
          disposition: message.read_ct >= maxAttempts ? 'dead-lettered' : 'retry',
        })
      }
    }
  }

  return { processed, retried, deadLettered }
}
