import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'

export function createSupabaseAdminClient() {
  const config = z
    .object({
      url: z.string().url(),
      serviceRoleKey: z.string().min(1),
    })
    .parse({
      url: process.env.NEXT_PUBLIC_SUPABASE_URL,
      serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    })

  return createClient(config.url, config.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}
