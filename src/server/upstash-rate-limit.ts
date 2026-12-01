import { Ratelimit } from '@upstash/ratelimit'
import { Redis } from '@upstash/redis'
import { NextResponse } from 'next/server'
import { z } from 'zod'

export interface RateLimitRule {
  name: string
  limit: number
  windowSeconds: number
}

interface RateLimitResult {
  success: boolean
  reset: number
}

interface Limiter {
  limit(identifier: string): Promise<RateLimitResult>
}

const redisConfigSchema = z.object({
  UPSTASH_REDIS_REST_URL: z.string().url(),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1),
})

const globalLimiters = globalThis as typeof globalThis & {
  cherryyRateLimitRedis?: Redis
  cherryyRateLimiters?: Map<string, Limiter>
}

function getLimiter(policy: string, rule: RateLimitRule): Limiter {
  const key = `${policy}:${rule.name}:${rule.limit}:${rule.windowSeconds}`
  globalLimiters.cherryyRateLimiters ??= new Map()
  const cached = globalLimiters.cherryyRateLimiters.get(key)
  if (cached) return cached

  const config = redisConfigSchema.parse(process.env)
  globalLimiters.cherryyRateLimitRedis ??= new Redis({
    url: config.UPSTASH_REDIS_REST_URL,
    token: config.UPSTASH_REDIS_REST_TOKEN,
  })
  const limiter = new Ratelimit({
    redis: globalLimiters.cherryyRateLimitRedis,
    limiter: Ratelimit.slidingWindow(rule.limit, `${rule.windowSeconds} s`),
    prefix: `cherryy:${policy}:${rule.name}`,
  })
  globalLimiters.cherryyRateLimiters.set(key, limiter)
  return limiter
}

function clientAddress(request: Request): string {
  return (
    request.headers.get('cf-connecting-ip')?.trim() ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  )
}

async function checkRateLimits(
  policy: string,
  identity: string,
  rules: readonly RateLimitRule[],
): Promise<{ success: boolean; reset: number }> {
  for (const rule of rules) {
    const result = await getLimiter(policy, rule).limit(identity)
    if (!result.success) return result
  }
  return { success: true, reset: Date.now() }
}

export async function enforceRateLimit(
  request: Request,
  policy: string,
  rules: readonly RateLimitRule[],
  userId?: string,
): Promise<NextResponse | null> {
  try {
    const identity = userId ? `user:${userId}` : `ip:${clientAddress(request)}`
    const result = await checkRateLimits(policy, identity, rules)
    if (result.success) return null
    const retryAfter = Math.max(1, Math.ceil((result.reset - Date.now()) / 1000))
    return NextResponse.json(
      { error: 'Too many requests. Try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    )
  } catch {
    return NextResponse.json(
      { error: 'Rate limiting is temporarily unavailable. Try again shortly.' },
      { status: 503 },
    )
  }
}
