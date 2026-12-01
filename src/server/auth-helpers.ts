import { z } from 'zod'

const stateCookieSchema = z.string().regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function base64UrlToBytes(value: string): ArrayBuffer {
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/')
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))
  const buffer = new ArrayBuffer(binary.length)
  const bytes = new Uint8Array(buffer)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return buffer
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  if (secret.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters.')
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

export async function signOAuthState(state: string, secret: string): Promise<string> {
  const signature = await crypto.subtle.sign(
    'HMAC',
    await hmacKey(secret),
    new TextEncoder().encode(state),
  )
  return `${state}.${bytesToBase64Url(new Uint8Array(signature))}`
}

export async function verifyOAuthState(
  cookieValue: string | undefined,
  returnedState: string | undefined,
  secret: string,
): Promise<boolean> {
  if (!cookieValue || !returnedState) return false
  const parsed = stateCookieSchema.safeParse(cookieValue)
  if (!parsed.success) return false
  const separator = parsed.data.lastIndexOf('.')
  const state = parsed.data.slice(0, separator)
  if (state !== returnedState) return false
  try {
    return await crypto.subtle.verify(
      'HMAC',
      await hmacKey(secret),
      base64UrlToBytes(parsed.data.slice(separator + 1)),
      new TextEncoder().encode(state),
    )
  } catch {
    return false
  }
}

export function sha256Hex(value: string): Promise<string> {
  return crypto.subtle
    .digest('SHA-256', new TextEncoder().encode(value))
    .then((digest) =>
      Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(''),
    )
}

export function createSessionToken(): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)))
}

export function createUlid(now = Date.now()): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  let timestamp = BigInt(now)
  let output = ''
  for (let index = 0; index < 10; index += 1) {
    output = alphabet[Number(timestamp & 31n)] + output
    timestamp >>= 5n
  }
  const randomBytes = crypto.getRandomValues(new Uint8Array(10))
  let random = 0n
  for (const byte of randomBytes) random = (random << 8n) | BigInt(byte)
  for (let index = 0; index < 16; index += 1) {
    output += alphabet[Number((random >> BigInt((15 - index) * 5)) & 31n)]
  }
  return output
}

export function isAdultOnDate(dateOfBirth: string, now = new Date()): boolean {
  if (!isValidDateOfBirth(dateOfBirth, now)) return false
  const date = new Date(`${dateOfBirth}T00:00:00.000Z`)
  const cutoff = new Date(now)
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 18)
  return date <= cutoff
}

export function isValidDateOfBirth(dateOfBirth: string, now = new Date()): boolean {
  const parsed = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .safeParse(dateOfBirth)
  if (!parsed.success) return false
  const date = new Date(`${dateOfBirth}T00:00:00.000Z`)
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== dateOfBirth) return false
  return date <= now
}

export function isSessionUnexpired(expiresAt: number, nowSeconds = Math.floor(Date.now() / 1000)) {
  return Number.isInteger(expiresAt) && expiresAt > nowSeconds
}

export function isCsrfRequestAllowed(request: Request, appUrl: string): boolean {
  const origin = request.headers.get('Origin')
  const fetchSite = request.headers.get('Sec-Fetch-Site')?.toLowerCase()
  if (!origin || !fetchSite || !['same-origin', 'same-site'].includes(fetchSite)) return false

  let requestOrigin: string
  let configuredOrigin: string
  let submittedOrigin: string
  try {
    requestOrigin = new URL(request.url).origin
    configuredOrigin = new URL(appUrl).origin
    submittedOrigin = new URL(origin).origin
  } catch {
    return false
  }

  const allowedOrigins = new Set([requestOrigin, configuredOrigin])
  if (new URL(request.url).hostname === 'localhost') {
    allowedOrigins.add('http://localhost:5173')
    allowedOrigins.add('http://localhost:8787')
  }
  return allowedOrigins.has(submittedOrigin)
}

export function parseCookie(request: Request, name: string): string | undefined {
  const cookie = request.headers.get('Cookie')
  if (!cookie) return undefined
  for (const part of cookie.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue
    try {
      return decodeURIComponent(part.slice(separator + 1).trim())
    } catch {
      return undefined
    }
  }
  return undefined
}
