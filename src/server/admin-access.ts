import { createSupabaseServerClient } from './supabase/server'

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

export async function getVerifiedIdentity(): Promise<AdminIdentity | null> {
  const supabase = await createSupabaseServerClient({ writable: true })
  const { data, error } = await supabase.auth.getUser()
  if (error && error.status !== 400 && error.status !== 401) throw error
  const user = data.user
  if (error || !user?.email || !user.email_confirmed_at) return null
  return { id: user.id, email: user.email }
}

export async function getAdminIdentity(): Promise<AdminIdentity | null> {
  const identity = await getVerifiedIdentity()
  return identity && isAdminEmail(identity.email) ? identity : null
}
