import { NextResponse } from 'next/server'
import { healthResponseSchema } from '../../../shared/health'

export const runtime = 'nodejs'

export function GET() {
  const response = healthResponseSchema.parse({
    ok: true,
    time: new Date().toISOString(),
  })
  return NextResponse.json(response)
}
