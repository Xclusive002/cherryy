import { describe, expect, it } from 'vitest'
import {
  chatLayoutForWidth,
  conversationStatus,
  handleDemoRequestAction,
  markPendingMessageFailed,
  orderConversations,
  preparePendingMessageRetry,
  queuePendingMessage,
  removePendingMessage,
} from '../src/shared/chat-ui'

describe('chat list ordering and delivery states', () => {
  it('keeps pinned conversations first and sorts each group by latest activity', () => {
    const conversations = [
      { id: 'old', lastMessageAt: 10 },
      { id: 'new', lastMessageAt: 30 },
      { id: 'pinned-old', lastMessageAt: 5 },
      { id: 'pinned-new', lastMessageAt: 20 },
    ]

    expect(orderConversations(conversations, new Set(['pinned-old', 'pinned-new']))).toEqual([
      conversations[3],
      conversations[2],
      conversations[1],
      conversations[0],
    ])
  })

  it('maps last-message details to every conversation status', () => {
    const input = {
      hasMessage: true,
      unread: false,
      senderId: 'me',
      currentUserId: 'me',
      delivered: false,
      opened: false,
    }

    expect(conversationStatus({ ...input, hasMessage: false })).toBe('New Chat')
    expect(conversationStatus({ ...input, unread: true })).toBe('Received')
    expect(conversationStatus(input)).toBe('Sent')
    expect(conversationStatus({ ...input, delivered: true })).toBe('Delivered')
    expect(conversationStatus({ ...input, delivered: true, opened: true })).toBe('Opened')
    expect(conversationStatus({ ...input, typing: true })).toBe('Typing')
  })
})

describe('message request preview and optimistic delivery', () => {
  it('only dismisses declined or blocked demo requests', () => {
    expect(handleDemoRequestAction('accept').dismissed).toBe(false)
    expect(handleDemoRequestAction('report').dismissed).toBe(false)
    expect(handleDemoRequestAction('decline').dismissed).toBe(true)
    expect(handleDemoRequestAction('block').dismissed).toBe(true)
  })

  it('queues optimistically, marks failures retryable, and removes successful retries', () => {
    const message = { clientId: 'message-1', body: 'Hello', createdAt: 1 }
    const queued = queuePendingMessage([], message)
    const failed = markPendingMessageFailed(queued, message.clientId)
    expect(failed[0].failed).toBe(true)

    const retry = preparePendingMessageRetry(failed, message.clientId)
    expect(retry[0].failed).toBe(false)
    expect(removePendingMessage(retry, message.clientId)).toEqual([])
  })
})

describe('responsive chat navigation', () => {
  it('switches from mobile to tablet drawer to desktop sidebar at shell breakpoints', () => {
    expect(chatLayoutForWidth(767)).toBe('mobile')
    expect(chatLayoutForWidth(768)).toBe('drawer')
    expect(chatLayoutForWidth(1023)).toBe('drawer')
    expect(chatLayoutForWidth(1024)).toBe('sidebar')
  })
})
