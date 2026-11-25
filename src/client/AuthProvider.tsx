import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'

const meResponseSchema = z.object({
  user: z.object({
    id: z.string(),
    email: z.string().email(),
    emailVerified: z.boolean(),
    status: z.enum(['pending', 'active', 'paused', 'banned', 'deleted']),
    isAdmin: z.boolean(),
  }),
  profileComplete: z.boolean(),
  countryNotice: z.string().nullable().optional(),
})

export type MeResponse = z.infer<typeof meResponseSchema>

interface AuthContextValue {
  user: MeResponse['user'] | null
  profileComplete: boolean
  countryNotice: string | null
  isLoading: boolean
  error: string | null
  refresh: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

async function getMe(): Promise<MeResponse | null> {
  const response = await fetch('/api/me')
  if (response.status === 401) return null
  if (!response.ok) throw new Error('Your sign-in status could not be checked. Try again.')
  return meResponseSchema.parse(await response.json())
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const me = useQuery({
    queryKey: ['me'],
    queryFn: getMe,
    retry: false,
    staleTime: 30_000,
  })

  const value = useMemo<AuthContextValue>(
    () => ({
      user: me.data?.user ?? null,
      profileComplete: me.data?.profileComplete ?? false,
      countryNotice: me.data?.countryNotice ?? null,
      isLoading: me.isLoading,
      error: me.error instanceof Error ? me.error.message : null,
      refresh: async () => {
        await queryClient.invalidateQueries({ queryKey: ['me'] })
      },
      signOut: async () => {
        const response = await fetch('/api/auth/logout', { method: 'POST' })
        if (!response.ok) throw new Error('You could not be signed out. Try again.')
        await queryClient.setQueryData(['me'], null)
      },
    }),
    [me.data, me.error, me.isLoading, queryClient],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider.')
  return value
}
