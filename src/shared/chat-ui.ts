export type ConversationStatus =
  'New Chat' | 'Received' | 'Sent' | 'Opened' | 'Delivered' | 'Typing'

export interface ConversationStatusInput {
  hasMessage: boolean
  unread: boolean
  senderId: string | null
  currentUserId: string
  delivered: boolean
  opened: boolean
  typing?: boolean
}

export function conversationStatus(input: ConversationStatusInput): ConversationStatus {
  if (input.typing) return 'Typing'
  if (!input.hasMessage) return 'New Chat'
  if (input.unread) return 'Received'
  if (input.senderId !== input.currentUserId) return 'Opened'
  if (input.opened) return 'Opened'
  if (input.delivered) return 'Delivered'
  return 'Sent'
}

export interface SortableConversation {
  id: string
  lastMessageAt: number
}

export function orderConversations<T extends SortableConversation>(
  conversations: T[],
  pinnedIds: ReadonlySet<string>,
): T[] {
  return [...conversations].sort((left, right) => {
    const pinnedDifference = Number(pinnedIds.has(right.id)) - Number(pinnedIds.has(left.id))
    return pinnedDifference || right.lastMessageAt - left.lastMessageAt
  })
}

export interface PendingChatMessage {
  clientId: string
  body: string
  createdAt: number
  failed?: boolean
}

export type ChatResponsiveLayout = 'mobile' | 'drawer' | 'sidebar'

export function chatLayoutForWidth(width: number): ChatResponsiveLayout {
  if (width < 768) return 'mobile'
  if (width < 1024) return 'drawer'
  return 'sidebar'
}

export function queuePendingMessage(
  messages: PendingChatMessage[],
  message: PendingChatMessage,
): PendingChatMessage[] {
  return [...messages, message]
}

export function markPendingMessageFailed(
  messages: PendingChatMessage[],
  clientId: string,
): PendingChatMessage[] {
  return messages.map((message) =>
    message.clientId === clientId ? { ...message, failed: true } : message,
  )
}

export function preparePendingMessageRetry(
  messages: PendingChatMessage[],
  clientId: string,
): PendingChatMessage[] {
  return messages.map((message) =>
    message.clientId === clientId ? { ...message, failed: false } : message,
  )
}

export function removePendingMessage(
  messages: PendingChatMessage[],
  clientId: string,
): PendingChatMessage[] {
  return messages.filter((message) => message.clientId !== clientId)
}

export type DemoRequestAction = 'accept' | 'decline' | 'block' | 'report'

export function handleDemoRequestAction(action: DemoRequestAction): {
  dismissed: boolean
  message: string
} {
  if (action === 'decline' || action === 'block') {
    return { dismissed: true, message: 'This demo request was removed from this device.' }
  }
  return {
    dismissed: false,
    message: 'Message requests are a preview and are not connected to the chat service yet.',
  }
}
