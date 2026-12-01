import { Google, generateCodeVerifier, generateState } from 'arctic'
import type { Context } from 'hono'
import { Hono } from 'hono'
import { z } from 'zod'
import type { Env } from './env'
import {
  createSessionToken,
  createUlid,
  parseCookie,
  sha256Hex,
  signOAuthState,
  verifyOAuthState,
} from './auth-helpers'
import type { AuthUser } from './session'
import { TurnstileUnavailableError, verifyTurnstile } from './turnstile'
import { countryNoticeFor } from './trust-safety'

const SESSION_COOKIE = 'cherry_session'
const STATE_COOKIE = 'cherry_oauth_state'
const VERIFIER_COOKIE = 'cherry_oauth_verifier'
const THIRTY_DAYS_SECONDS = 30 * 24 * 60 * 60

const googleIdentitySchema = z.object({
  sub: z.string().min(1),
  aud: z.string().min(1),
  iss: z.enum(['https://accounts.google.com', 'accounts.google.com']),
  exp: z.union([z.number(), z.string().regex(/^\d+$/).transform(Number)]),
  email: z.string().email(),
  email_verified: z.union([z.boolean(), z.literal('true')]).transform(Boolean),
})

const googleUserInfoSchema = z.object({
  sub: z.string().min(1),
  email: z.string().email(),
  email_verified: z.boolean(),
  name: z.string().optional(),
})

type AuthContext = Context<{ Bindings: Env; Variables: { user: AuthUser | null } }>

function getAppOrigin(env: Env): string {
  if (!env.APP_URL) throw new Error('APP_URL is not configured.')
  return new URL(env.APP_URL).origin
}

function getRedirectUri(request: Request, env: Env): string {
  const requestUrl = new URL(request.url)
  if (
    requestUrl.hostname === 'localhost' &&
    (requestUrl.port === '5173' || requestUrl.port === '8787')
  ) {
    return `${requestUrl.origin}/api/auth/google/callback`
  }
  return `${getAppOrigin(env)}/api/auth/google/callback`
}

function googleProvider(request: Request, env: Env): Google {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new Error('Google OAuth credentials are not configured.')
  }
  return new Google(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, getRedirectUri(request, env))
}

function secureCookie(name: string, value: string, maxAge: number): string {
  return `${name}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Lax`
}

function clearCookie(name: string): string {
  return secureCookie(name, '', 0)
}

function clearOAuthCookies(context: AuthContext) {
  context.header('Set-Cookie', clearCookie(STATE_COOKIE), { append: true })
  context.header('Set-Cookie', clearCookie(VERIFIER_COOKIE), { append: true })
}

function adminEmailSet(env: Env): Set<string> {
  return new Set(
    (env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  )
}

export const authRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser | null } }>()
export const meRoutes = new Hono<{ Bindings: Env; Variables: { user: AuthUser | null } }>()

async function beginGoogleAuthorization(context: AuthContext) {
  if (!context.env.SESSION_SECRET || !context.env.APP_URL) {
    return context.json({ error: 'Auth is not configured.' }, 503)
  }
  if (!context.env.GOOGLE_CLIENT_ID || !context.env.GOOGLE_CLIENT_SECRET) {
    return context.json({ error: 'Google OAuth credentials are not configured.' }, 503)
  }
  const state = generateState()
  const verifier = generateCodeVerifier()
  const authorizationUrl = googleProvider(context.req.raw, context.env).createAuthorizationURL(
    state,
    verifier,
    ['openid', 'email', 'profile'],
  )
  context.header(
    'Set-Cookie',
    secureCookie(STATE_COOKIE, await signOAuthState(state, context.env.SESSION_SECRET), 600),
  )
  context.header('Set-Cookie', secureCookie(VERIFIER_COOKIE, verifier, 600), { append: true })
  return context.json({ url: authorizationUrl.toString() })
}

authRoutes.post('/google', async (context) => {
  const body = z
    .object({ turnstileToken: z.string().min(1).max(4096) })
    .safeParse(await context.req.json().catch(() => null))
  if (!body.success) return context.json({ error: 'Complete the security check to continue.' }, 400)
  let verified: boolean
  try {
    verified = await verifyTurnstile(
      context.env,
      body.data.turnstileToken,
      context.req.header('cf-connecting-ip'),
      new URL(context.req.url).hostname,
    )
  } catch (error) {
    if (error instanceof TurnstileUnavailableError) {
      return context.json({ error: error.message }, 503)
    }
    throw error
  }
  if (!verified)
    return context.json({ error: 'The security check expired. Please try again.' }, 403)
  return beginGoogleAuthorization(context)
})

authRoutes.get('/google', (context) =>
  context.json({ error: 'Complete the security check before starting Google sign-in.' }, 405),
)

authRoutes.get('/google/callback', async (context) => {
  const stateCookie = parseCookie(context.req.raw, STATE_COOKIE)
  const verifier = parseCookie(context.req.raw, VERIFIER_COOKIE)
  const returnedState = context.req.query('state')
  const code = context.req.query('code')

  if (
    !context.env.SESSION_SECRET ||
    !(await verifyOAuthState(stateCookie, returnedState, context.env.SESSION_SECRET))
  ) {
    clearOAuthCookies(context)
    return context.json({ error: 'Google sign-in state did not match. Start again.' }, 400)
  }
  if (!code || !verifier) {
    clearOAuthCookies(context)
    return context.json({ error: 'Google did not return a sign-in code. Start again.' }, 400)
  }

  try {
    const tokens = await googleProvider(context.req.raw, context.env).validateAuthorizationCode(
      code,
      verifier,
    )
    const idToken = tokens.idToken()
    if (!idToken) {
      clearOAuthCookies(context)
      return context.json({ error: 'Google did not provide an identity token.' }, 401)
    }

    const tokenInfoResponse = await fetch('https://oauth2.googleapis.com/tokeninfo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ id_token: idToken }),
    })
    if (!tokenInfoResponse.ok) {
      clearOAuthCookies(context)
      return context.json({ error: 'Google identity verification failed. Try again.' }, 401)
    }
    const identity = googleIdentitySchema.safeParse(await tokenInfoResponse.json())
    if (
      !identity.success ||
      identity.data.aud !== context.env.GOOGLE_CLIENT_ID ||
      identity.data.exp <= Math.floor(Date.now() / 1000) ||
      !identity.data.email_verified
    ) {
      clearOAuthCookies(context)
      return context.json({ error: 'Google account claims could not be verified.' }, 401)
    }

    const userInfoResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokens.accessToken()}` },
    })
    if (!userInfoResponse.ok) {
      clearOAuthCookies(context)
      return context.json({ error: 'Google profile details could not be loaded.' }, 401)
    }
    const userInfo = googleUserInfoSchema.safeParse(await userInfoResponse.json())
    if (
      !userInfo.success ||
      userInfo.data.sub !== identity.data.sub ||
      userInfo.data.email.toLowerCase() !== identity.data.email.toLowerCase() ||
      !userInfo.data.email_verified
    ) {
      clearOAuthCookies(context)
      return context.json(
        { error: 'Google profile details did not match the verified account.' },
        401,
      )
    }

    const now = Math.floor(Date.now() / 1000)
    const isAdmin = adminEmailSet(context.env).has(userInfo.data.email.toLowerCase())
    const database = context.env.DB
    const existing = await database
      .prepare(
        `INSERT INTO users (id, google_sub, email, email_verified, created_at, last_active_at, status, is_admin)
         VALUES (?, ?, ?, 1, ?, ?, 'pending', ?)
         ON CONFLICT(google_sub) DO UPDATE SET
           email = excluded.email,
           email_verified = 1,
           last_active_at = excluded.last_active_at,
           is_admin = CASE WHEN excluded.is_admin = 1 THEN 1 ELSE users.is_admin END
         RETURNING id, email, status, email_verified, is_admin`,
      )
      .bind(createUlid(), identity.data.sub, userInfo.data.email, now, now, isAdmin ? 1 : 0)
      .first<Omit<AuthUser, 'profileComplete'>>()

    if (!existing) throw new Error('The user account could not be created.')
    if (
      existing.status === 'banned' ||
      existing.status === 'paused' ||
      existing.status === 'deleted'
    ) {
      clearOAuthCookies(context)
      return context.json(
        { error: 'This account cannot sign in. Contact support if you need help.' },
        403,
      )
    }

    const token = createSessionToken()
    await database
      .prepare(
        'INSERT INTO sessions (id_hash, user_id, expires_at, created_at, user_agent_hash) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(
        await sha256Hex(token),
        existing.id,
        now + THIRTY_DAYS_SECONDS,
        now,
        context.req.header('User-Agent')
          ? await sha256Hex(context.req.header('User-Agent')!)
          : null,
      )
      .run()

    clearOAuthCookies(context)
    context.header('Set-Cookie', secureCookie(SESSION_COOKIE, token, THIRTY_DAYS_SECONDS), {
      append: true,
    })
    return context.redirect(`${getAppOrigin(context.env)}/`, 302)
  } catch (error) {
    clearOAuthCookies(context)
    if (error instanceof Error && error.message.includes('credentials are not configured')) {
      return context.json({ error: error.message }, 503)
    }
    throw error
  }
})

meRoutes.get('/', async (context) => {
  const user = context.get('user')
  if (!user) return context.json({ error: 'Sign in to continue.' }, 401)
  const profile = await context.env.DB.prepare(
    'SELECT country_code AS countryCode FROM profiles WHERE user_id = ? LIMIT 1',
  )
    .bind(user.id)
    .first<{ countryCode: string | null }>()
  return context.json({
    user: {
      id: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
      status: user.status,
      isAdmin: user.isAdmin,
    },
    profileComplete: user.profileComplete,
    countryNotice: profile?.countryCode ? countryNoticeFor(context.env, profile.countryCode) : null,
  })
})

authRoutes.post('/logout', async (context) => {
  const token = parseCookie(context.req.raw, SESSION_COOKIE)
  if (token) {
    await context.env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?')
      .bind(await sha256Hex(token))
      .run()
  }
  context.header('Set-Cookie', clearCookie(SESSION_COOKIE))
  return context.json({ ok: true })
})
