import { NextResponse } from 'next/server'
import { authorizeCronRequest } from '../../../../server/cron/auth'
import { runDailyCleanup } from '../../../../server/cron/jobs'

export const runtime = 'nodejs'
export const maxDuration = 30

export async function GET(request: Request) {
  const authorizationError = authorizeCronRequest(request)
  if (authorizationError) return authorizationError

  const counts = await runDailyCleanup()
  console.info(JSON.stringify({ job: 'daily', ...counts }))
  return NextResponse.json(counts, {
    status: counts.failedDeletionRequests > 0 ? 500 : 200,
  })
}
