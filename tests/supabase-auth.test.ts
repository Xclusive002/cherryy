import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { isSafeInternalPath, protectedRedirect } from '../src/server/auth/access'

const authMocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  exchangeCodeForSession: vi.fn(),
  verifyOtp: vi.fn(),
  createServerClient: vi.fn(),
  signOut: vi.fn(),
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  resend: vi.fn(),
  createUser: vi.fn(),
  updateUserById: vi.fn(),
  deleteUser: vi.fn(),
  getUserById: vi.fn(),
  getConfirmationEmailProvider: vi.fn(),
  sendEmailVerification: vi.fn(),
  emailDeliveryStatus: vi.fn(),
  consumeEmailVerificationToken: vi.fn(),
  restoreEmailVerificationToken: vi.fn(),
  createSupabaseServerClient: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
  getAuthDatabase: vi.fn(),
}))

const validAuthCookies =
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
vi.mock('../src/server/auth/verification-email', () => ({
  getConfirmationEmailProvider: authMocks.getConfirmationEmailProvider,
  sendEmailVerification: authMocks.sendEmailVerification,
  emailDeliveryStatus: authMocks.emailDeliveryStatus,
  consumeEmailVerificationToken: authMocks.consumeEmailVerificationToken,
  restoreEmailVerificationToken: authMocks.restoreEmailVerificationToken,
}))
vi.mock('../src/server/upstash-rate-limit', () => ({
  enforceRateLimit: vi.fn().mockResolvedValue(null),
}))

describe('Supabase authentication', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test-project.supabase.co'
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key'
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key'
    process.env.RESEND_API_KEY = 'test-resend-key'
    process.env.EMAIL_FROM = 'Cherryy <notifications@example.com>'
    authMocks.getConfirmationEmailProvider.mockReturnValue({ send: vi.fn() })
    authMocks.sendEmailVerification.mockResolvedValue(undefined)
    authMocks.emailDeliveryStatus.mockReturnValue(null)
    authMocks.createSupabaseServerClient.mockResolvedValue({
      auth: {
        exchangeCodeForSession: authMocks.exchangeCodeForSession,
        verifyOtp: authMocks.verifyOtp,
        getUser: authMocks.getUser,
        signOut: authMocks.signOut,
        signUp: authMocks.signUp,
        signInWithPassword: authMocks.signInWithPassword,
        resend: authMocks.resend,
      },
    })
    authMocks.createSupabaseAdminClient.mockReturnValue({
      auth: {
        admin: {
          createUser: authMocks.createUser,
          updateUserById: authMocks.updateUserById,
          deleteUser: authMocks.deleteUser,
          getUserById: authMocks.getUserById,
        },
      },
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
  }, 45_000)

  it('lets the email confirmation callback run before checking for a session', async () => {
    const { proxy } = await import('../src/proxy')
    const request = new NextRequest(
      'https://cherry.example/auth/callback?token_hash=hash&type=email',
    )
    request.cookies.set('cherryy_age_confirmed', '1')

    const response = await proxy(request)

    expect(response.status).toBe(200)
    expect(response.headers.get('x-middleware-next')).toBe('1')
    expect(authMocks.createServerClient).not.toHaveBeenCalled()
  })

  it('lets a signed pending signup pass reach onboarding without a Supabase session', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key'
    const { createPendingSignupTicket, PENDING_SIGNUP_COOKIE } =
      await import('../src/server/auth/pending-signup')
    const { proxy } = await import('../src/proxy')
    const request = new NextRequest('https://cherry.example/onboarding')
    request.cookies.set('cherryy_age_confirmed', '1')
    request.cookies.set(
      PENDING_SIGNUP_COOKIE,
      createPendingSignupTicket('f281f3b2-c36a-4a46-92c7-81e64c0a6010'),
    )

    const response = await proxy(request)

    expect(response.status).toBe(200)
    expect(authMocks.createServerClient).not.toHaveBeenCalled()
  })

  it('uses the signed pending signup ticket for onboarding writes without a session', async () => {
    const userId = 'f281f3b2-c36a-4a46-92c7-81e64c0a6010'
    const { createPendingSignupTicket, PENDING_SIGNUP_COOKIE } =
      await import('../src/server/auth/pending-signup')
    const { getOnboardingUser } = await import('../src/server/auth/onboarding-user')
    authMocks.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'No session' },
    })

    const auth = await getOnboardingUser(
      new Request('http://localhost:3000/api/me/onboarding', {
        headers: {
          Cookie: `${PENDING_SIGNUP_COOKIE}=${createPendingSignupTicket(userId)}`,
        },
      }),
    )

    expect(auth.userId).toBe(userId)
    expect(auth.response).toBeNull()
  })

  it('redirects protected pages to the age confirmation and then sign-in', () => {
    expect(
      protectedRedirect('/app/messages', {
        authenticated: false,
        ageConfirmed: false,
        isAdmin: false,
      }),
    ).toBe('/?next=%2Fapp%2Fmessages')
    expect(
      protectedRedirect('/app', {
        authenticated: false,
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

  it('does not accept the auth callback as a post-login destination', () => {
    expect(isSafeInternalPath('/auth/callback')).toBe(false)
    expect(isSafeInternalPath('/auth/callback?code=old-code')).toBe(false)
    expect(isSafeInternalPath('/onboarding')).toBe(true)
  })

  it('returns 401 from /api/me when there is no authenticated user', async () => {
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
      error: 'Sign in to continue.',
    })
    expect(authMocks.getAuthDatabase).not.toHaveBeenCalled()
  }, 45_000)

  it('allows an unverified session and returns only safe account and onboarding state from /api/me', async () => {
    authMocks.getUser.mockResolvedValue(
      {
        data: {
          user: {
            id: 'auth-user-id',
            email: 'adult@example.com',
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
                emailVerifiedAt: null,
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
      user: { id: 'auth-user-id', email: 'adult@example.com', emailVerified: false },
      onboarding: { status: 'pending', step: 'location', stepNumber: 2, complete: false },
    })
  })

  it('creates a pending account and signs the new user in without email verification', async () => {
    const userId = 'f281f3b2-c36a-4a46-92c7-81e64c0a6010'
    const onConflictDoNothing = vi.fn().mockResolvedValue(undefined)
    const values = vi.fn().mockReturnValue({ onConflictDoNothing })
    const insert = vi.fn().mockReturnValue({ values })
    authMocks.createUser.mockResolvedValue({
      data: { user: { id: userId, email: 'new@example.com' } },
      error: null,
    })
    authMocks.signInWithPassword.mockResolvedValue({ error: null })
    authMocks.getConfirmationEmailProvider.mockReturnValue(null)
    authMocks.getAuthDatabase.mockReturnValue({ insert })

    const { POST } = await import('../src/app/api/auth/signup/route')
    const response = await POST(
      new NextRequest('http://localhost:3000/api/auth/signup', {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:3000',
          'Content-Type': 'application/json',
          Cookie: 'cherryy_age_confirmed=1',
        },
        body: JSON.stringify({ email: 'new@example.com', password: 'a-safe-password-123' }),
      }),
    )

    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ next: '/onboarding' })
    expect(authMocks.createUser).toHaveBeenCalledWith({
      email: 'new@example.com',
      password: 'a-safe-password-123',
      email_confirm: true,
    })
    expect(values).toHaveBeenCalledWith({
      id: userId,
      status: 'pending',
      emailVerifiedAt: null,
    })
    expect(authMocks.signInWithPassword).toHaveBeenCalledWith({
      email: 'new@example.com',
      password: 'a-safe-password-123',
    })
    expect(authMocks.sendEmailVerification).not.toHaveBeenCalled()
  })

  it('sends optional email verification only for the signed-in user after onboarding', async () => {
    authMocks.getUser.mockResolvedValue({
      data: { user: { id: 'pending-user', email: 'pending@example.com' } },
      error: null,
    })
    authMocks.getAuthDatabase.mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                status: 'active',
                onboardingDoneAt: new Date(),
                emailVerifiedAt: null,
              },
            ],
          }),
        }),
      }),
    })

    const { POST } = await import('../src/app/api/auth/resend-verification/route')
    const response = await POST(
      new NextRequest('http://localhost:3000/api/auth/resend-verification', {
        method: 'POST',
        headers: { Origin: 'http://localhost:3000', 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
    )

    expect(response.status).toBe(200)
    expect(authMocks.sendEmailVerification).toHaveBeenCalledWith(
      expect.anything(),
      'pending-user',
      'pending@example.com',
    )
  })

  it('requires an authenticated session to request profile email verification', async () => {
    authMocks.getUser.mockResolvedValue({ data: { user: null }, error: null })
    const { POST } = await import('../src/app/api/auth/resend-verification/route')
    const response = await POST(
      new NextRequest('http://localhost:3000/api/auth/resend-verification', {
        method: 'POST',
        headers: { Origin: 'http://localhost:3000', 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
    )

    expect(response.status).toBe(401)
    expect(authMocks.sendEmailVerification).not.toHaveBeenCalled()
  })

  it('requires an age-confirmation cookie before email signup', async () => {
    const { POST } = await import('../src/app/api/auth/signup/route')
    const response = await POST(
      new NextRequest('http://localhost:3000/api/auth/signup', {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:3000',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: 'new@example.com', password: 'a-safe-password-123' }),
      }),
    )

    expect(response.status).toBe(403)
    expect(authMocks.signUp).not.toHaveBeenCalled()
  })

  it('explains when an email confirmation callback has no token', async () => {
    const { GET } = await import('../src/app/auth/callback/route')
    const request = new NextRequest('http://localhost:3000/auth/callback?next=%2F', {
      headers: { Cookie: 'cherryy_age_confirmed=1' },
    })

    const response = await GET(request)

    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/?error=email-confirmation-invalid',
    )
    expect(authMocks.createSupabaseServerClient).not.toHaveBeenCalled()
  })

  it('explains when a PKCE confirmation callback did not receive its verifier cookie', async () => {
    const { GET } = await import('../src/app/auth/callback/route')
    const request = new NextRequest('http://localhost:3000/auth/callback?code=confirmation-code', {
      headers: { Cookie: 'cherryy_age_confirmed=1' },
    })

    const response = await GET(request)

    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/?error=email-verifier-missing',
    )
    expect(authMocks.createSupabaseServerClient).not.toHaveBeenCalled()
  })

  it('verifies a token-hash confirmation without a PKCE cookie', async () => {
    authMocks.verifyOtp.mockResolvedValue({ error: null })
    authMocks.getUser.mockResolvedValue({
      data: {
        user: {
          id: 'verified-user',
          email: 'verified@example.com',
          email_confirmed_at: '2026-12-01T00:00:00Z',
        },
      },
      error: null,
    })
    const updateWhere = vi.fn().mockResolvedValue(undefined)
    authMocks.getAuthDatabase.mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ onboardingDoneAt: null }],
          }),
        }),
      }),
      update: () => ({
        set: () => ({ where: updateWhere }),
      }),
    })

    const { GET } = await import('../src/app/auth/callback/route')
    const response = await GET(
      new NextRequest(
        'http://localhost:3000/auth/callback?token_hash=confirmation-token&type=email',
      ),
    )

    expect(authMocks.verifyOtp).toHaveBeenCalledWith({
      token_hash: 'confirmation-token',
      type: 'email',
    })
    expect(updateWhere).toHaveBeenCalled()
    expect(response.headers.get('location')).toBe('http://localhost:3000/?next=%2Fonboarding')
  })

  it('confirms email with the app-issued one-time verification token', async () => {
    authMocks.consumeEmailVerificationToken.mockResolvedValue('pending-user')
    authMocks.getUser.mockResolvedValue({
      data: { user: { id: 'pending-user', email: 'pending@example.com' } },
      error: null,
    })
    const returning = vi.fn().mockResolvedValue([{ id: 'pending-user' }])
    const where = vi.fn().mockReturnValue({ returning })
    const set = vi.fn().mockReturnValue({ where })
    authMocks.getAuthDatabase.mockReturnValue({ update: () => ({ set }) })
    const { GET } = await import('../src/app/auth/callback/route')
    const response = await GET(
      new NextRequest(`http://localhost:3000/auth/callback?verification_token=${'a'.repeat(43)}`),
    )

    expect(authMocks.consumeEmailVerificationToken).toHaveBeenCalledWith('a'.repeat(43))
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ emailVerifiedAt: expect.any(Date) }))
    expect(response.headers.get('location')).toBe('http://localhost:3000/profile?email-verified=1')
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0')
  })

  it('rejects a replayed or expired app-issued verification token', async () => {
    authMocks.consumeEmailVerificationToken.mockResolvedValue(null)
    const { GET } = await import('../src/app/auth/callback/route')
    const response = await GET(
      new NextRequest(`http://localhost:3000/auth/callback?verification_token=${'a'.repeat(43)}`),
    )

    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/?error=email-confirmation-invalid',
    )
    expect(authMocks.getAuthDatabase).not.toHaveBeenCalled()
  })

  it('returns a distinct error when Supabase rejects the confirmation code', async () => {
    authMocks.exchangeCodeForSession.mockResolvedValue({
      error: { code: 'invalid_grant', message: 'Confirmation code could not be verified' },
    })
    const { GET } = await import('../src/app/auth/callback/route')
    const request = new NextRequest('http://localhost:3000/auth/callback?code=confirmation-code', {
      headers: { Cookie: validAuthCookies },
    })

    const response = await GET(request)

    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/?error=email-confirmation-failed',
    )
    expect(authMocks.getUser).not.toHaveBeenCalled()
  })

  it('allows an unconfirmed Supabase account through the auth callback', async () => {
    authMocks.exchangeCodeForSession.mockResolvedValue({ error: null })
    authMocks.getUser.mockResolvedValue({
      data: { user: { id: 'unverified-user', email: 'unverified@example.com' } },
      error: null,
    })
    authMocks.getAuthDatabase.mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ onboardingDoneAt: null }],
          }),
        }),
      }),
    })

    const { GET } = await import('../src/app/auth/callback/route')
    const request = new NextRequest('http://localhost:3000/auth/callback?code=confirmation-code', {
      headers: { Cookie: validAuthCookies },
    })
    const response = await GET(request)

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('http://localhost:3000/onboarding')
    expect(authMocks.signOut).not.toHaveBeenCalled()
  })

  it('creates a pending profile and sends a new verified user to onboarding', async () => {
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
    const request = new NextRequest('http://localhost:3000/auth/callback?code=confirmation-code', {
      headers: { Cookie: validAuthCookies },
    })
    const response = await GET(request)

    expect(response.headers.get('location')).toBe('http://localhost:3000/onboarding')
    expect(insertValues).toHaveBeenCalledWith({ id: user.id, status: 'pending' })
  })

  it('sends a verified user with completed onboarding to the camera', async () => {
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
    const request = new NextRequest('http://localhost:3000/auth/callback?code=confirmation-code', {
      headers: { Cookie: validAuthCookies },
    })
    const response = await GET(request)

    expect(response.headers.get('location')).toBe('http://localhost:3000/camera')
  })

  it('deletes a signed-in pending account when server-side DOB verification fails', async () => {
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
      new NextRequest('http://localhost:3000/api/me/onboarding', {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:3000',
          'Content-Type': 'application/json',
          Cookie: 'cherryy_age_confirmed=1',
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

  it('saves an adult DOB and returns the next onboarding step', async () => {
    authMocks.getUser.mockResolvedValue({
      data: { user: { id: 'auth-user-id' } },
      error: null,
    })
    authMocks.getAuthDatabase.mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ status: 'pending', emailVerifiedAt: null }],
          }),
        }),
      }),
      update: () => ({
        set: () => ({
          where: async () => undefined,
        }),
      }),
    })

    const { POST } = await import('../src/app/api/me/onboarding/route')
    const response = await POST(
      new NextRequest('http://localhost:3000/api/me/onboarding', {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:3000',
          'Content-Type': 'application/json',
          Cookie: 'cherryy_age_confirmed=1',
        },
        body: JSON.stringify({ dob: '1990-01-01' }),
      }),
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      ageConfirmed: true,
      next: 'profile',
    })
  })

  it('deletes the pending signup when its pre-verification DOB check fails', async () => {
    const userId = 'f281f3b2-c36a-4a46-92c7-81e64c0a6010'
    const { createPendingSignupTicket, PENDING_SIGNUP_COOKIE } =
      await import('../src/server/auth/pending-signup')
    authMocks.getUser.mockResolvedValue({ data: { user: null }, error: null })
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
      new NextRequest('http://localhost:3000/api/me/onboarding', {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:3000',
          'Content-Type': 'application/json',
          Cookie: `cherryy_age_confirmed=1; ${PENDING_SIGNUP_COOKIE}=${createPendingSignupTicket(userId)}`,
        },
        body: JSON.stringify({ dob: '2010-01-01' }),
      }),
    )

    expect(response.status).toBe(403)
    expect(authMocks.deleteUser).toHaveBeenCalledWith(userId)
    expect(authMocks.signOut).not.toHaveBeenCalled()
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0')
  })

  it('does not expose onboarding state without a signed-in or pending account', async () => {
    authMocks.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'No session' },
    })

    const { GET } = await import('../src/app/api/me/onboarding/route')
    const response = await GET(
      new NextRequest('http://localhost:3000/api/me/onboarding', {
        headers: { Cookie: 'cherryy_age_confirmed=1' },
      }),
    )

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Sign in to continue onboarding.' })
    expect(authMocks.getAuthDatabase).not.toHaveBeenCalled()
  })
})
