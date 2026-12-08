import { createSupabaseServerClient } from './supabase/server'
import { NextResponse } from 'next/server'

export interface AdminIdentity {
  id: string
  email: string
}

export function isAdminEmail(email: string): boolean {
  const allowed = new Set(
    (process.env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  )
  return allowed.has(email.toLowerCase())
}

export async function getAuthenticatedIdentity(): Promise<AdminIdentity | null> {
  const supabase = await createSupabaseServerClient({ writable: true })
  const { data, error } = await supabase.auth.getUser()
  if (error && error.status !== 400 && error.status !== 401) throw error
  const user = data.user
  if (error || !user?.email) return null
  return { id: user.id, email: user.email }
}

export async function getAdminIdentity(): Promise<AdminIdentity | null> {
  const identity = await getAuthenticatedIdentity()
  return identity && isAdminEmail(identity.email) ? identity : null
}

function isInEmailList(email: string, value: string | undefined): boolean {
  return new Set(
    (value ?? '')
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  ).has(email.toLowerCase())
}

export type MonetizationAdminRole = 'super_admin' | 'finance_admin' | 'support_admin'

type MonetizationAdminResult =
  | { identity: AdminIdentity; role: MonetizationAdminRole; response: null }
  | { identity: AdminIdentity | null; role: MonetizationAdminRole | null; response: NextResponse }

export async function getMonetizationAdmin(
  write = false,
  supportPaymentHistory = false,
): Promise<MonetizationAdminResult> {
  const identity = await getAuthenticatedIdentity()
  if (!identity) {
    return {
      identity: null,
      role: null,
      response: NextResponse.json(
        { error: 'Sign in to access monetization administration.' },
        { status: 401 },
      ),
    }
  }
  const role: MonetizationAdminRole | null = isAdminEmail(identity.email)
    ? 'super_admin'
    : isInEmailList(identity.email, process.env.FINANCE_ADMIN_EMAILS)
      ? 'finance_admin'
      : isInEmailList(identity.email, process.env.SUPPORT_ADMIN_EMAILS)
        ? 'support_admin'
        : null
  if (
    !role ||
    (write && role === 'support_admin') ||
    (role === 'support_admin' && !supportPaymentHistory)
  ) {
    return {
      identity,
      role,
      response: NextResponse.json(
        { error: 'You do not have permission for this action.' },
        { status: 403 },
      ),
    }
  }
  return { identity, role, response: null }
}
