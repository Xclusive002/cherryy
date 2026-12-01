import { describe, expect, it } from 'vitest'
import { chatClientEventSchema, chatMessageInputSchema } from '../src/shared/chat'
import { containsUnsafeContactDetails } from '../src/server/chat-room'
import {
  decodeChatCursor,
  encodeChatCursor,
  isUnsafeEarlyMessage,
  messageDeliveryStatus,
} from '../src/server/chat-utils'

describe('chat message validation', () => {
  it('accepts a bounded message with a client-generated id', () => {
    expect(
      chatClientEventSchema.safeParse({
        type: 'send',
        clientId: 'message-12345678',
        body: 'What kind of evening sounds good?',
      }).success,
    ).toBe(true)
  })

  it('rejects messages over 2,000 characters and invalid client ids', () => {
    expect(
      chatClientEventSchema.safeParse({
        type: 'send',
        clientId: 'message-12345678',
        body: 'a'.repeat(2001),
      }).success,
    ).toBe(false)
    expect(
      chatClientEventSchema.safeParse({
        type: 'send',
        clientId: 'short',
        body: 'Hello there',
      }).success,
    ).toBe(false)
  })
})

describe('early-message contact safety', () => {
  it('flags links and phone numbers', () => {
    expect(containsUnsafeContactDetails('Check https://example.com')).toBe(true)
    expect(containsUnsafeContactDetails('Visit example.co.uk when you can')).toBe(true)
    expect(containsUnsafeContactDetails('Reach me at +1 (212) 555-0198')).toBe(true)
  })

  it('allows ordinary messages and numbers that are not phone contacts', () => {
    expect(containsUnsafeContactDetails('I am free around 7 tonight.')).toBe(false)
    expect(containsUnsafeContactDetails('I have two tickets for the show.')).toBe(false)
    expect(containsUnsafeContactDetails('Write to hello@example.com')).toBe(false)
  })
})

describe('chat route utilities', () => {
  it('round-trips history cursors and rejects malformed values', () => {
    const createdAt = new Date('2026-03-16T18:24:31.123Z')
    const id = '01a9d77c-b7b3-4f4a-9c2c-c4cf0ea0402b'

    expect(decodeChatCursor(encodeChatCursor(createdAt, id))).toEqual({ createdAt, id })
    expect(decodeChatCursor('not-a-cursor')).toBeNull()
    expect(decodeChatCursor('x'.repeat(513))).toBeNull()
  })

  it("blocks contact details only before the sender's first three messages", () => {
    expect(isUnsafeEarlyMessage('Call me at +1 212 555 0198', 2)).toBe(true)
    expect(isUnsafeEarlyMessage('Call me at +1 212 555 0198', 3)).toBe(false)
  })

  it('maps delivery timestamps to their public state', () => {
    const timestamp = new Date('2026-03-16T18:24:31.123Z')
    expect(messageDeliveryStatus(null, null)).toBe('sent')
    expect(messageDeliveryStatus(timestamp, null)).toBe('delivered')
    expect(messageDeliveryStatus(timestamp, timestamp)).toBe('read')
  })

  it('requires a UUID client id and limits message text to 2,000 characters', () => {
    const valid = {
      clientId: '01a9d77c-b7b3-4f4a-9c2c-c4cf0ea0402b',
      body: 'A clear, kind first message.',
    }
    expect(chatMessageInputSchema.safeParse(valid).success).toBe(true)
    expect(chatMessageInputSchema.safeParse({ ...valid, clientId: 'invalid' }).success).toBe(false)
    expect(chatMessageInputSchema.safeParse({ ...valid, body: 'x'.repeat(2001) }).success).toBe(
      false,
    )
  })
})
