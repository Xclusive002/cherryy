import { NextResponse } from 'next/server'
import { isSameOriginRequest } from '../../../server/auth/access'

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not pass the origin check.' },
      { status: 403 },
    )
  }

  const response = NextResponse.json({ confirmed: true })
  response.cookies.set('cherryy_age_confirmed', '1', {
    httpOnly: true,
    maxAge: 60 * 60 * 24 * 365,
    path: '/',
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
  })
  return response
}
