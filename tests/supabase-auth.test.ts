import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { isSafeInternalPath, protectedRedirect } from '../src/server/auth/access'

const authMocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  exchangeCodeForSession: vi.fn(),
  createServerClient: vi.fn(),
  signOut: vi.fn(),
  deleteUser: vi.fn(),
  createSupabaseServerClient: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  getAuthDatabase: vi.fn(),
}))

const validOAuthCookies =
  'cherryy_age_confirmed=1; sb-test-project-auth-token-code-verifier=test-verifier'

vi.mock('@supabase/ssr', () => ({
  createServerClient: authMocks.createServerClient,
}))
vi.mock('../src/server/supabase/server', () => ({
  createSupabaseServerClient: authMocks.createSupabaseServerClient,
}))
vi.mock('../src/server/supabase/admin', () => ({
  createSupabaseAdminClient: authMocks.createSupabaseAdminClient,
}))
vi.mock('../src/server/db/auth-runtime', () => ({
  getAuthDatabase: authMocks.getAuthDatabase,
}))
vi.mock('../src/server/upstash-rate-limit', () => ({
  enforceRateLimit: vi.fn().mockResolvedValue(null),
}))

describe('Supabase authentication', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test-project.supabase.co'
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key'
    authMocks.createSupabaseServerClient.mockResolvedValue({
      auth: {
        exchangeCodeForSession: authMocks.exchangeCodeForSession,
        getUser: authMocks.getUser,
        signOut: authMocks.signOut,
      },
    })
    authMocks.createSupabaseAdminClient.mockReturnValue({
      auth: { admin: { deleteUser: authMocks.deleteUser } },
    })
    authMocks.createServerClient.mockImplementation(() => ({
      auth: { getUser: authMocks.getUser },
    }))
  })

  it('allows the public home page to render age confirmation without redirecting to itself', async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    const { proxy } = await import('../src/proxy')
    const response = await proxy(new NextRequest('https://cherry.example/'))

    expect(response.status).toBe(200)
    expect(response.headers.get('location')).toBeNull()
    expect(authMocks.createServerClient).not.toHaveBeenCalled()
  })

  it('lets the OAuth callback reach its route before checking for an existing session', async () => {
    const { proxy } = await import('../src/proxy')
    const request = new NextRequest('https://cherry.example/auth/callback?code=oauth-code')
    request.cookies.set('cherryy_age_confirmed', '1')

    const response = await proxy(request)

    expect(response.status).toBe(200)
    expect(response.headers.get('x-middleware-next')).toBe('1')
    expect(authMocks.createServerClient).not.toHaveBeenCalled()
  })

  it('redirects protected pages to the age confirmation and then sign-in', () => {
    expect(
      protectedRedirect('/app/messages', {
        authenticated: false,
        emailVerified: false,
        ageConfirmed: false,
        isAdmin: false,
      }),
    ).toBe('/?next=%2Fapp%2Fmessages')
    expect(
      protectedRedirect('/app', {
        authenticated: false,
        emailVerified: false,
        ageConfirmed: true,
        isAdmin: false,
      }),
    ).toBe('/?next=%2Fapp&error=sign-in-required')
  })

  it('accepts same-origin browser requests when Origin is omitted but rejects cross-site requests', async () => {
    const { isSameOriginRequest } = await import('../src/server/auth/access')
    expect(
      isSameOriginRequest(
        new Request('http://localhost:3000/api/age-confirmation', {
          method: 'POST',
          headers: { 'Sec-Fetch-Site': 'same-origin' },
        }),
      ),
    ).toBe(true)
    expect(
      isSameOriginRequest(
        new Request('http://localhost:3000/api/age-confirmation', {
          method: 'POST',
          headers: { 'Sec-Fetch-Site': 'cross-site' },
        }),
      ),
    ).toBe(false)
    expect(
      isSameOriginRequest(
        new Request('http://localhost:3000/api/age-confirmation', {
          method: 'POST',
          headers: {
            Origin: 'http://127.0.0.1:3000',
            Host: '127.0.0.1:3000',
            'Sec-Fetch-Site': 'same-origin',
          },
        }),
      ),
    ).toBe(true)
  })

  it('redirects unauthenticated protected page requests through the age and sign-in gates', async () => {
    authMocks.getUser.mockResolvedValue({ data: { user: null }, error: null })
    const { proxy } = await import('../src/proxy')

    const ageGateResponse = await proxy(new NextRequest('https://cherry.example/app'))
    expect(ageGateResponse.status).toBe(307)
    expect(ageGateResponse.headers.get('location')).toBe('https://cherry.example/?next=%2Fapp')
    expect(authMocks.createServerClient).not.toHaveBeenCalled()

    const request = new NextRequest('https://cherry.example/app')
    request.cookies.set('cherryy_age_confirmed', '1')
    const signInResponse = await proxy(request)
    expect(signInResponse.status).toBe(307)
    expect(signInResponse.headers.get('location')).toBe(
      'https://cherry.example/?next=%2Fapp&error=sign-in-required',
    )
  })

  it('does not accept the OAuth callback as a post-login destination', () => {
    expect(isSafeInternalPath('/auth/callback')).toBe(false)
    expect(isSafeInternalPath('/auth/callback?code=old-code')).toBe(false)
    expect(isSafeInternalPath('/onboarding')).toBe(true)
  })

  it('returns 401 from /api/me when there is no verified user', async () => {
    authMocks.getUser.mockResolvedValue(
      {
        data: { user: null },
        error: { message: 'No session' },
      },
      15_000,
    )
    const { GET } = await import('../src/app/api/me/route')
    const response = await GET()
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({
      error: 'Sign in with a verified email to continue.',
    })
    expect(authMocks.getAuthDatabase).not.toHaveBeenCalled()
  })

  it('returns only the signed-in user and onboarding state from /api/me', async () => {
    authMocks.getUser.mockResolvedValue(
      {
        data: {
          user: {
            id: 'auth-user-id',
            email: 'adult@example.com',
            email_confirmed_at: '2026-11-30T00:00:00Z',
            user_metadata: { private_detail: 'do not expose' },
          },
        },
        error: null,
      },
      15_000,
    )
    authMocks.getAuthDatabase.mockReturnValue({
      execute: vi.fn().mockResolvedValue([]),
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                status: 'pending',
                onboardingStep: 2,
                onboardingDoneAt: null,
                dateOfBirth: '1990-01-01',
              },
            ],
          }),
        }),
      }),
    })

    const { GET } = await import('../src/app/api/me/route')
    const response = await GET()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      user: { id: 'auth-user-id', email: 'adult@example.com' },
      onboarding: { status: 'pending', step: 'profile', stepNumber: 2, complete: false },
    })
  })

  it('explains when Google returns without an authorization code', async () => {
    const { GET } = await import('../src/app/auth/callback/route')
    const request = new NextRequest('http://localhost:3000/auth/callback?next=%2F', {
      headers: { Cookie: 'cherryy_age_confirmed=1' },
    })

    const response = await GET(request)

    expect(response.headers.get('location')).toBe('http://localhost:3000/?error=oauth-missing-code')
    expect(authMocks.createSupabaseServerClient).not.toHaveBeenCalled()
  })

  it('explains when the OAuth callback did not receive the PKCE verifier cookie', async () => {
    const { GET } = await import('../src/app/auth/callback/route')
    const request = new NextRequest('http://localhost:3000/auth/callback?code=oauth-code', {
      headers: { Cookie: 'cherryy_age_confirmed=1' },
    })

    const response = await GET(request)

    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/?error=oauth-verifier-missing',
    )
    expect(authMocks.createSupabaseServerClient).not.toHaveBeenCalled()
  })

  it('returns a distinct error when Supabase rejects the OAuth code', async () => {
    authMocks.exchangeCodeForSession.mockResolvedValue({
      error: { code: 'invalid_grant', message: 'OAuth code could not be verified' },
    })
    const { GET } = await import('../src/app/auth/callback/route')
    const request = new NextRequest(
      'http://localhost:3000/auth/callback?code=oauth-code&next=%2Fauth%2Fcallback',
      { headers: { Cookie: validOAuthCookies } },
    )

    const response = await GET(request)

    expect(response.headers.get('location')).toBe('http://localhost:3000/?error=oauth-exchange')
    expect(authMocks.getUser).not.toHaveBeenCalled()
  })

  it('signs out an unverified OAuth account without creating a profile', async () => {
    authMocks.exchangeCodeForSession.mockResolvedValue({ error: null })
    authMocks.getUser.mockResolvedValue({
      data: { user: { id: 'unverified-user', email: 'unverified@example.com' } },
      error: null,
    })
    authMocks.signOut.mockResolvedValue({ error: null })

    const { GET } = await import('../src/app/auth/callback/route')
    const request = new NextRequest('http://localhost:3000/auth/callback?code=oauth-code', {
      headers: { Cookie: validOAuthCookies },
    })
    const response = await GET(request)

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('http://localhost:3000/?error=email-unverified')
    expect(authMocks.signOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(authMocks.getAuthDatabase).not.toHaveBeenCalled()
  })

  it('creates a pending profile and sends a new OAuth user to onboarding', async () => {
    const user = {
      id: 'new-user',
      email: 'new-user@example.com',
      email_confirmed_at: '2026-12-01T00:00:00Z',
    }
    authMocks.exchangeCodeForSession.mockResolvedValue({ error: null })
    authMocks.getUser.mockResolvedValue({ data: { user }, error: null })
    const limit = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ onboardingDoneAt: null }])
    const insertOnConflict = vi.fn().mockResolvedValue(undefined)
    const insertValues = vi.fn(() => ({ onConflictDoNothing: insertOnConflict }))
    authMocks.getAuthDatabase.mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => ({ limit }),
        }),
      }),
      insert: () => ({ values: insertValues }),
    })

    const { GET } = await import('../src/app/auth/callback/route')
    const request = new NextRequest(
      'http://localhost:3000/auth/callback?code=oauth-code&next=%2Fauth%2Fcallback',
      { headers: { Cookie: validOAuthCookies } },
    )
    const response = await GET(request)

    expect(response.headers.get('location')).toBe('http://localhost:3000/onboarding')
    expect(insertValues).toHaveBeenCalledWith({ id: user.id, status: 'pending' })
  })

  it('sends an OAuth user with completed onboarding to the app', async () => {
    authMocks.exchangeCodeForSession.mockResolvedValue({ error: null })
    authMocks.getUser.mockResolvedValue({
      data: {
        user: {
          id: 'existing-user',
          email: 'existing-user@example.com',
          email_confirmed_at: '2026-12-01T00:00:00Z',
        },
      },
      error: null,
    })
    authMocks.getAuthDatabase.mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ onboardingDoneAt: new Date('2026-11-30T00:00:00Z') }],
          }),
        }),
      }),
    })

    const { GET } = await import('../src/app/auth/callback/route')
    const request = new NextRequest('http://localhost:3000/auth/callback?code=oauth-code', {
      headers: { Cookie: validOAuthCookies },
    })
    const response = await GET(request)

    expect(response.headers.get('location')).toBe('http://localhost:3000/app')
  })

  it('deletes a pending Supabase account when server-side DOB verification fails', async () => {
    const user = { id: 'auth-user-id', email_confirmed_at: '2026-11-30T00:00:00Z' }
    authMocks.getUser.mockResolvedValue({ data: { user }, error: null })
    authMocks.signOut.mockResolvedValue({ error: null })
    authMocks.deleteUser.mockResolvedValue({ error: null })
    authMocks.getAuthDatabase.mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ status: 'pending' }],
          }),
        }),
      }),
    })

    const { POST } = await import('../src/app/api/me/onboarding/route')
    const response = await POST(
      new Request('http://localhost:3000/api/me/onboarding', {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:3000',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ dob: '2010-01-01' }),
      }),
    )

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({
      error: 'Cherryy is only for adults 18 and older. This pending account was removed.',
    })
    expect(authMocks.deleteUser).toHaveBeenCalledWith(user.id)
    expect(authMocks.signOut).toHaveBeenCalledWith({ scope: 'local' })
  })
})
