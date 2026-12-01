import { createSupabaseAdminClient } from './supabase/admin'

type MatchBroadcastEvent = 'conversation_closed'

function waitForSubscription(
  channel: ReturnType<ReturnType<typeof createSupabaseAdminClient>['channel']>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Realtime channel timed out.')), 5000)
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        clearTimeout(timeout)
        resolve()
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        clearTimeout(timeout)
        reject(new Error(`Realtime channel failed: ${status}`))
      }
    })
  })
}

export async function broadcastMatchEvent(
  matchId: string,
  event: MatchBroadcastEvent,
  payload: Record<string, string>,
): Promise<void> {
  const supabase = createSupabaseAdminClient()
  const channel = supabase.channel(`match:${matchId}`, { config: { private: true } })
  try {
    await waitForSubscription(channel)
    const result = await channel.send({ type: 'broadcast', event, payload })
    if (result !== 'ok') throw new Error(`Realtime broadcast failed: ${result}`)
  } finally {
    await supabase.removeChannel(channel)
  }
}

export async function isUserOnlineInMatch(matchId: string, userId: string): Promise<boolean> {
  const supabase = createSupabaseAdminClient()
  const channel = supabase.channel(`match:${matchId}`, {
    config: { private: true, presence: { key: userId } },
  })
  try {
    await waitForSubscription(channel)
    const presence = channel.presenceState() as Record<string, unknown[]>
    return Array.isArray(presence[userId]) && presence[userId].length > 0
  } finally {
    await supabase.removeChannel(channel)
  }
}
