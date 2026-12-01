import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isSameOriginRequest } from '../../../../server/auth/access'
import { createSupabaseServerClient } from '../../../../server/supabase/server'

const logoutSchema = z.object({ scope: z.enum(['local', 'global']).default('local') })

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }

  const payload = logoutSchema.safeParse(await request.json().catch(() => null))
  if (!payload.success) {
    return NextResponse.json({ error: 'Choose a valid sign-out option.' }, { status: 400 })
  }

  const supabase = await createSupabaseServerClient({ writable: true })
  const { error } = await supabase.auth.signOut({ scope: payload.data.scope })
  if (error) {
    return NextResponse.json(
      { error: 'Your session could not be ended. Try again.' },
      { status: 500 },
    )
  }
  return NextResponse.json({ signedOut: true })
}
