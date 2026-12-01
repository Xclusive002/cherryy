import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

export function authorizeCronRequest(request: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET
  if (!secret || secret.length < 32) {
    return NextResponse.json({ error: 'Cron authorization is not configured.' }, { status: 503 })
  }

  const authorization = request.headers.get('authorization') ?? ''
  const expected = `Bearer ${secret}`
  const suppliedBytes = Buffer.from(authorization)
  const expectedBytes = Buffer.from(expected)
  if (
    suppliedBytes.length !== expectedBytes.length ||
    !timingSafeEqual(suppliedBytes, expectedBytes)
  ) {
    return NextResponse.json({ error: 'This cron request is not authorized.' }, { status: 401 })
  }
  return null
}
