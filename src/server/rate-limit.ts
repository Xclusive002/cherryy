import type { MiddlewareHandler } from 'hono'
import type { AuthUser } from './session'
import type { Env } from './env'

interface RateRule {
  windowSeconds: number
  limit: number
  name: string
}

type RateEnvironment = {
  Bindings: Env
  Variables: { user: AuthUser | null }
}

export function rateLimit(
  policy: string,
  rules: readonly RateRule[],
): MiddlewareHandler<RateEnvironment> {
  return async (context, next) => {
    const identity =
      context.get('user')?.id ??
      context.req.header('cf-connecting-ip') ??
      context.req.header('x-forwarded-for')?.split(',')[0]?.trim() ??
      'unknown'
    const now = Math.floor(Date.now() / 1000)

    for (const rule of rules) {
      const bucket = Math.floor(now / rule.windowSeconds)
      const key = `rate:${policy}:${rule.name}:${identity}:${bucket}`
      let count: number
      try {
        const stored = await context.env.CACHE.get(key)
        count = stored === null ? 0 : Number(stored)
        if (!Number.isSafeInteger(count) || count < 0) {
          await context.env.CACHE.delete(key)
          count = 0
        }
        if (count >= rule.limit) {
          const retryAfter = rule.windowSeconds - (now % rule.windowSeconds)
          context.header('Retry-After', String(retryAfter))
          return context.json({ error: 'Too many requests. Try again shortly.' }, 429)
        }
        await context.env.CACHE.put(key, String(count + 1), {
          expirationTtl: rule.windowSeconds * 2,
        })
      } catch {
        return context.json(
          { error: 'Rate limiting is temporarily unavailable. Try again shortly.' },
          503,
        )
      }
    }

    await next()
  }
}
