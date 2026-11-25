#!/usr/bin/env node

const baseUrl = process.argv[2]
const turnstileToken = process.env.TURNSTILE_TOKEN

if (!baseUrl) {
  console.error('Usage: node scripts/smoke-test.mjs https://cherry.example.com')
  process.exit(2)
}

if (!turnstileToken) {
  console.error(
    'Set TURNSTILE_TOKEN to a fresh token from the production Turnstile widget before running the login check.',
  )
  process.exit(2)
}

const base = new URL(baseUrl)
if (!['https:', 'http:'].includes(base.protocol)) {
  console.error('The deployment URL must use HTTP or HTTPS.')
  process.exit(2)
}

async function main() {
  const healthResponse = await fetch(new URL('/api/health', base))
  if (!healthResponse.ok) {
    throw new Error(`/api/health returned HTTP ${healthResponse.status}.`)
  }
  const health = await healthResponse.json()
  if (health.ok !== true || typeof health.time !== 'string') {
    throw new Error('/api/health returned an unexpected response.')
  }
  console.log(`Health check passed (${health.time}).`)

  const loginResponse = await fetch(new URL('/api/auth/google', base), {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ turnstileToken }),
  })
  if (!loginResponse.ok) {
    const detail = await loginResponse.text()
    throw new Error(`Google sign-in start returned HTTP ${loginResponse.status}: ${detail}`)
  }

  const login = await loginResponse.json()
  const authorizationUrl = new URL(login.url)
  if (authorizationUrl.hostname !== 'accounts.google.com') {
    throw new Error('Google sign-in did not return an accounts.google.com authorization URL.')
  }
  if (
    authorizationUrl.searchParams.get('response_type') !== 'code' ||
    !authorizationUrl.searchParams.get('client_id') ||
    !authorizationUrl.searchParams.get('state') ||
    !authorizationUrl.searchParams.get('code_challenge')
  ) {
    throw new Error('The Google authorization URL is missing OAuth code-flow or PKCE parameters.')
  }

  const cookies =
    typeof loginResponse.headers.getSetCookie === 'function'
      ? loginResponse.headers.getSetCookie()
      : [loginResponse.headers.get('set-cookie') ?? '']
  for (const name of ['cherry_oauth_state', 'cherry_oauth_verifier']) {
    const cookie = cookies.find((value) => value.startsWith(`${name}=`))
    if (
      !cookie ||
      !/;\s*HttpOnly/i.test(cookie) ||
      !/;\s*Secure/i.test(cookie) ||
      !/;\s*SameSite=Lax/i.test(cookie)
    ) {
      throw new Error(`The ${name} cookie is missing or has insecure attributes.`)
    }
  }

  console.log('Google authorization URL, PKCE parameters, and OAuth cookies passed.')
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Smoke test failed.')
  process.exitCode = 1
})
