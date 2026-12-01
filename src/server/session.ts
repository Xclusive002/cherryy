import type { Context, MiddlewareHandler } from 'hono'
import type { UserStatus } from './db/legacy-schema'
import type { Env as AuthEnv } from './env'
import { isCsrfRequestAllowed, isSessionUnexpired, parseCookie, sha256Hex } from './auth-helpers'

export interface AuthUser {
  id: string
  email: string
  emailVerified: boolean
  status: UserStatus
  isAdmin: boolean
  profileComplete: boolean
}

type AppEnvironment = {
  Bindings: AuthEnv
  Variables: { user: AuthUser | null }
}

export type AppContext = Context<AppEnvironment>

const SESSION_COOKIE = 'cherry_session'
const SESSION_LIFETIME_SECONDS = 30 * 24 * 60 * 60

function sessionCookie(token: string, maxAge: number): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Lax`
}

export const csrfMiddleware: MiddlewareHandler<AppEnvironment> = async (context, next) => {
  if (context.req.method !== 'GET') {
    const appUrl = context.env.APP_URL ?? context.req.url
    if (!isCsrfRequestAllowed(context.req.raw, appUrl)) {
      return context.json({ error: 'This request did not pass the origin security check.' }, 403)
    }
  }
  await next()
}

export const sessionMiddleware: MiddlewareHandler<AppEnvironment> = async (context, next) => {
  const token = parseCookie(context.req.raw, SESSION_COOKIE)
  let validToken: string | null = null
  let renewedExpiry: number | null = null

  if (token) {
    const now = Math.floor(Date.now() / 1000)
    const session = await context.env.DB.prepare(
      `SELECT u.id, u.email, u.email_verified AS emailVerified,
              u.status, u.is_admin AS isAdmin,
              CASE WHEN p.onboarding_done_at IS NOT NULL THEN 1 ELSE 0 END AS profileComplete,
              s.expires_at AS expiresAt
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       LEFT JOIN profiles p ON p.user_id = u.id
       WHERE s.id_hash = ? AND s.expires_at > ? LIMIT 1`,
    )
      .bind(await sha256Hex(token), now)
      .first<{
        id: string
        email: string
        emailVerified: number
        status: UserStatus
        isAdmin: number
        profileComplete: number
        expiresAt: number
      }>()

    if (session && isSessionUnexpired(session.expiresAt, now)) {
      if (session.status === 'active' || session.status === 'pending') {
        context.set('user', {
          id: session.id,
          email: session.email,
          emailVerified: session.emailVerified === 1,
          status: session.status,
          isAdmin: session.isAdmin === 1,
          profileComplete: session.profileComplete === 1,
        })
        validToken = token
        renewedExpiry = now + SESSION_LIFETIME_SECONDS
        await context.env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE id_hash = ?')
          .bind(renewedExpiry, await sha256Hex(token))
          .run()
      } else {
        await context.env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?')
          .bind(await sha256Hex(token))
          .run()
      }
    } else {
      await context.env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?')
        .bind(await sha256Hex(token))
        .run()
    }
  }

  if (!context.get('user')) context.set('user', null)
  await next()
  if (validToken && renewedExpiry) {
    context.header('Set-Cookie', sessionCookie(validToken, SESSION_LIFETIME_SECONDS), {
      append: true,
    })
  }
}

export function getSessionCookieForTest(
  token: string,
  expiresAt: number,
  now: number,
): string | null {
  return isSessionUnexpired(expiresAt, now) ? sessionCookie(token, expiresAt - now) : null
}
