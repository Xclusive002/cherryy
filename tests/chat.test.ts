import { describe, expect, it } from 'vitest'
import { chatClientEventSchema } from '../src/shared/chat'
import { containsUnsafeContactDetails } from '../src/server/chat-room'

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
