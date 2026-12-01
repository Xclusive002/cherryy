import { Ratelimit } from '@upstash/ratelimit'
import { Redis } from '@upstash/redis'
import { z } from 'zod'

function createChatLimiter() {
  const config = z
    .object({
      UPSTASH_REDIS_REST_URL: z.string().url(),
      UPSTASH_REDIS_REST_TOKEN: z.string().min(1),
    })
    .parse(process.env)

  return new Ratelimit({
    redis: new Redis({
      url: config.UPSTASH_REDIS_REST_URL,
      token: config.UPSTASH_REDIS_REST_TOKEN,
    }),
    limiter: Ratelimit.slidingWindow(20, '1 m'),
    prefix: 'cherryy:chat-send',
  })
}

type ChatLimiter = ReturnType<typeof createChatLimiter>

const limiterGlobal = globalThis as typeof globalThis & {
  cherryyChatLimiter?: ChatLimiter
}

export function limitChatMessage(matchId: string, userId: string) {
  limiterGlobal.cherryyChatLimiter ??= createChatLimiter()
  return limiterGlobal.cherryyChatLimiter.limit(`${matchId}:${userId}`)
}
