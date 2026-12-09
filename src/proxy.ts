import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { protectedRedirect } from './server/auth/access'
import { PENDING_SIGNUP_COOKIE, readPendingSignupUserId } from './server/auth/pending-signup'
import { countryNoticeForCode } from './server/country-availability'

function isAdminEmail(email: string | undefined): boolean {
  return hasEmailInList(email, process.env.ADMIN_EMAILS)
}

function hasEmailInList(email: string | undefined, list: string | undefined): boolean {
  if (!email) return false
  const admins = new Set(
    (list ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  )
  return admins.has(email.toLowerCase())
}

function canAccessMonetization(email: string | undefined): boolean {
  return (
    isAdminEmail(email) ||
    hasEmailInList(email, process.env.FINANCE_ADMIN_EMAILS) ||
    hasEmailInList(email, process.env.SUPPORT_ADMIN_EMAILS)
  )
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname
  const isApiRequest = pathname.startsWith('/api/')
  if (pathname === '/api/health') return NextResponse.next()
  const countryNotice = countryNoticeForCode(request.headers.get('x-vercel-ip-country'))
  if (
    countryNotice &&
    pathname !== '/' &&
    pathname !== '/api/health' &&
    pathname !== '/api/auth/logout' &&
    pathname !== '/api/age-confirmation'
  ) {
    if (isApiRequest) return NextResponse.json({ error: countryNotice }, { status: 403 })
    return NextResponse.redirect(new URL('/?error=country-unavailable', request.url))
  }

  if (pathname === '/auth/callback') return NextResponse.next()

  const ageConfirmed = request.cookies.get('cherryy_age_confirmed')?.value === '1'
  if (!isApiRequest && !ageConfirmed) {
    const destination = protectedRedirect(pathname, {
      authenticated: false,
      ageConfirmed: false,
      isAdmin: false,
    })
    if (destination) return NextResponse.redirect(new URL(destination, request.url))
    if (pathname === '/') return NextResponse.next()
  }

  if (
    pathname === '/onboarding' &&
    readPendingSignupUserId(request.cookies.get(PENDING_SIGNUP_COOKIE)?.value)
  ) {
    return NextResponse.next()
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) {
    throw new Error('Supabase authentication is not configured.')
  }

  let response = NextResponse.next({ request })
  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookieValues) => {
        cookieValues.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        cookieValues.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        )
      },
    },
  })
  const { data } = await supabase.auth.getUser()
  const user = data.user
  const destination = isApiRequest
    ? null
    : protectedRedirect(pathname, {
        authenticated: Boolean(user),
        ageConfirmed,
        isAdmin:
          isAdminEmail(user?.email) ||
          ((pathname === '/admin/monetization' || pathname.startsWith('/admin/monetization/')) &&
            canAccessMonetization(user?.email)),
      })

  if (destination) {
    const redirect = NextResponse.redirect(new URL(destination, request.url))
    response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie))
    return redirect
  }

  return response
}

export const config = {
  matcher: [
    '/',
    '/auth/callback',
    '/app/:path*',
    '/nearby/:path*',
    '/camera/:path*',
    '/reels/:path*',
    '/stories/:path*',
    '/onboarding/:path*',
    '/admin/:path*',
    '/matches/:path*',
    '/chat/:path*',
    '/call/:path*',
    '/profile/:path*',
    '/wallet/:path*',
    '/store/:path*',
    '/subscriptions/:path*',
    '/api/:path*',
  ],
}
