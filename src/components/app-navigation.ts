export const appTabs = [
  { id: 'nearby', label: 'Nearby', href: '/nearby', icon: 'nearby' },
  { id: 'chats', label: 'Chat', href: '/chat', icon: 'chat' },
  { id: 'discover', label: 'Discover', href: '/app', icon: 'friends' },
  { id: 'profile', label: 'Profile', href: '/profile', icon: 'profile' },
] as const

export const monetizationLinks = [
  { id: 'membership', label: 'Membership', href: '/subscriptions' },
  { id: 'store', label: 'Store', href: '/store' },
  { id: 'wallet', label: 'Wallet', href: '/wallet' },
] as const

export const appSectionTitles = {
  nearby: 'Nearby',
  chats: 'Chat',
  discover: 'Discover',
  profile: 'Profile',
  membership: 'Membership',
  store: 'Store',
  wallet: 'Wallet',
} as const

export type AppTab = keyof typeof appSectionTitles
export type AppTabIcon = (typeof appTabs)[number]['icon'] | 'search' | 'more'
