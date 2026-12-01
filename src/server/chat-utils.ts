import { z } from 'zod'
import { containsUnsafeContactDetails } from './chat-room'

const cursorSchema = z.object({
  createdAt: z.string(),
  id: z.string().uuid(),
})

export interface ChatCursor {
  createdAt: Date
  id: string
}

export function encodeChatCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id })).toString(
    'base64url',
  )
}

export function decodeChatCursor(value: string): ChatCursor | null {
  if (value.length > 512) return null
  try {
    const parsed = cursorSchema.safeParse(JSON.parse(Buffer.from(value, 'base64url').toString()))
    if (!parsed.success) return null
    const createdAt = new Date(parsed.data.createdAt)
    if (Number.isNaN(createdAt.valueOf()) || createdAt.toISOString() !== parsed.data.createdAt) {
      return null
    }
    return { createdAt, id: parsed.data.id }
  } catch {
    return null
  }
}

export function isUnsafeEarlyMessage(body: string, previousMessageCount: number): boolean {
  return previousMessageCount < 3 && containsUnsafeContactDetails(body)
}

export function messageDeliveryStatus(
  deliveredAt: Date | null,
  readAt: Date | null,
): 'sent' | 'delivered' | 'read' {
  if (readAt) return 'read'
  if (deliveredAt) return 'delivered'
  return 'sent'
}
