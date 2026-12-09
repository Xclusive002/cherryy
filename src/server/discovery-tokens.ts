import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { getServerEnv } from '../env'

const profileIdSchema = z.string().uuid()
const tokenSchema = z
  .string()
  .max(512)
  .regex(/^p1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)

function tokenKey(secret: string): Buffer {
  return createHash('sha256').update(secret).digest()
}

export function sealProfileId(profileId: string, secret: string): string {
  const id = profileIdSchema.parse(profileId)
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', tokenKey(secret), nonce)
  const encrypted = Buffer.concat([cipher.update(id, 'utf8'), cipher.final()])
  return [
    'p1',
    nonce.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.')
}

export function openProfileToken(token: string, secret: string): string | null {
  const parsed = tokenSchema.safeParse(token)
  if (!parsed.success) return null

  const [, nonce, tag, encrypted] = parsed.data.split('.')
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      tokenKey(secret),
      Buffer.from(nonce, 'base64url'),
    )
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(encrypted, 'base64url')),
      decipher.final(),
    ]).toString('utf8')
    const profileId = profileIdSchema.safeParse(decrypted)
    return profileId.success ? profileId.data : null
  } catch {
    return null
  }
}

export function createProfileToken(profileId: string): string {
  return sealProfileId(profileId, getServerEnv().SUPABASE_SERVICE_ROLE_KEY)
}

export function resolveProfileToken(token: string): string | null {
  return openProfileToken(token, getServerEnv().SUPABASE_SERVICE_ROLE_KEY)
}
