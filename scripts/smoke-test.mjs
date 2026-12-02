#!/usr/bin/env node

const baseUrl = process.argv[2]

if (!baseUrl) {
  console.error('Usage: node scripts/smoke-test.mjs https://cherry.example.com')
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

  const signupResponse = await fetch(new URL('/api/auth/signup', base), {
    method: 'POST',
    headers: {
      Origin: base.origin,
      'Content-Type': 'application/json',
    },
    body: '{}',
  })
  if (signupResponse.status !== 400) {
    throw new Error(
      `Invalid email signup payload should return HTTP 400, received ${signupResponse.status}.`,
    )
  }
  console.log('Email signup endpoint validation passed.')
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Smoke test failed.')
  process.exitCode = 1
})
