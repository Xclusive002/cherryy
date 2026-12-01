import { z } from 'zod'

const countryCodeSchema = z.string().regex(/^[A-Z]{2}$/)
const noticeMapSchema = z.record(z.string(), z.string().max(500))

export function countryNoticeForCode(
  countryCode: string | null | undefined,
  blockedCountries = process.env.BLOCKED_COUNTRIES ?? '',
  configuredNotices = process.env.BLOCKED_COUNTRY_NOTICES ?? '{}',
): string | null {
  const code = countryCode?.trim().toUpperCase()
  if (!code || !countryCodeSchema.safeParse(code).success) return null

  const blocked = new Set(
    blockedCountries
      .split(',')
      .map((value) => value.trim().toUpperCase())
      .filter((value) => countryCodeSchema.safeParse(value).success),
  )
  if (!blocked.has(code)) return null

  let parsedNotices: unknown
  try {
    parsedNotices = JSON.parse(configuredNotices)
  } catch {
    throw new Error('BLOCKED_COUNTRY_NOTICES must be a JSON object of ISO2 notices.')
  }
  const notices = noticeMapSchema.safeParse(parsedNotices)
  if (!notices.success) {
    throw new Error('BLOCKED_COUNTRY_NOTICES must be a JSON object of ISO2 notices.')
  }
  const normalizedNotices = new Map(
    Object.entries(notices.data).map(([key, value]) => [key.toUpperCase(), value]),
  )
  return (
    normalizedNotices.get(code) ??
    'Cherryy is not available in your country. Check back later for updates.'
  )
}
