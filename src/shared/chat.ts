import { z } from 'zod'

export const chatClientEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('send'),
    clientId: z.string().regex(/^[\w-]{8,80}$/),
    body: z.string().trim().min(1).max(2000),
  }),
  z.object({
    type: z.literal('typing'),
    isTyping: z.boolean(),
  }),
  z.object({
    type: z.literal('delivered'),
    messageId: z.string().min(1).max(64),
  }),
])

export const chatMessageInputSchema = z.object({
  clientId: z.string().uuid(),
  body: z.string().trim().min(1).max(2000),
})

export const chatReadInputSchema = z.object({
  status: z.enum(['delivered', 'read']).default('read'),
  messageIds: z.array(z.string().uuid()).max(100).optional(),
})

export const chatMessageSchema = z.object({
  id: z.string(),
  clientId: z.string().nullable(),
  matchId: z.string(),
  senderId: z.string(),
  body: z.string(),
  createdAt: z.number(),
  deliveredAt: z.number().nullable(),
  readAt: z.number().nullable(),
  status: z.enum(['sent', 'delivered', 'read']),
})

export const chatServerEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('connected'), userId: z.string() }),
  z.object({ type: z.literal('message'), message: chatMessageSchema }),
  z.object({
    type: z.literal('error'),
    clientId: z.string().optional(),
    message: z.string(),
  }),
  z.object({
    type: z.literal('blocked'),
    clientId: z.string(),
    message: z.string(),
  }),
  z.object({
    type: z.literal('rate_limited'),
    clientId: z.string(),
    message: z.string(),
  }),
  z.object({
    type: z.literal('typing'),
    userId: z.string(),
    isTyping: z.boolean(),
  }),
  z.object({
    type: z.literal('delivery'),
    messageId: z.string(),
    status: z.enum(['delivered', 'read']),
  }),
  z.object({
    type: z.literal('delivery-sync'),
    status: z.literal('delivered'),
  }),
])

export type ChatClientEvent = z.infer<typeof chatClientEventSchema>
export type ChatMessage = z.infer<typeof chatMessageSchema>
export type ChatServerEvent = z.infer<typeof chatServerEventSchema>
