import { NextResponse } from 'next/server'
import { authorizeCronRequest } from '../../../../server/cron/auth'
import { runHourlyMaintenance } from '../../../../server/cron/jobs'

export const runtime = 'nodejs'
export const maxDuration = 30

export async function GET(request: Request) {
  const authorizationError = authorizeCronRequest(request)
  if (authorizationError) return authorizationError

  const counts = await runHourlyMaintenance()
  console.info(JSON.stringify({ job: 'hourly', ...counts }))
  return NextResponse.json(counts)
}
