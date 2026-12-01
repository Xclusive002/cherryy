import { app } from '../../../server'
import { getEnv } from '../../../server/env'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

async function dispatch(request: Request): Promise<Response> {
  return app.fetch(request, getEnv())
}

export const GET = dispatch
export const POST = dispatch
export const PUT = dispatch
export const PATCH = dispatch
export const DELETE = dispatch
export const OPTIONS = dispatch
