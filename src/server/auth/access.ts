export interface ProtectedAccess {
  authenticated: boolean
  emailVerified: boolean
  ageConfirmed: boolean
  isAdmin: boolean
}

export function protectedRedirect(pathname: string, access: ProtectedAccess): string | null {
  if (pathname === '/') return null
  if (!access.ageConfirmed) return `/?next=${encodeURIComponent(pathname)}`
  if (!access.authenticated) {
    return `/?next=${encodeURIComponent(pathname)}&error=sign-in-required`
  }
  if (!access.emailVerified) return '/?error=email-unverified'
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    if (!access.isAdmin) return '/app?error=admin-access-required'
  }
  return null
}

export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get('origin')
  const fetchSite = request.headers.get('sec-fetch-site')
  if (fetchSite === 'cross-site' || fetchSite === 'same-site') return false
  if (fetchSite === 'same-origin') return true

  if (origin) {
    const requestUrl = new URL(request.url)
    const forwardedProtocol = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
    const protocol = forwardedProtocol || requestUrl.protocol.slice(0, -1)
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host')
    const requestOrigins = new Set([requestUrl.origin])
    if (host) requestOrigins.add(`${protocol}://${host}`)
    return requestOrigins.has(origin)
  }
  return false
}

export function isSafeInternalPath(value: string | null): value is string {
  if (value === null || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    return false
  }

  return value.split(/[?#]/, 1)[0] !== '/auth/callback'
}
