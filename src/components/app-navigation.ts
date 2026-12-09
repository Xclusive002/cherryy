export const appTabs = [
  { id: 'nearby', label: 'Nearby', href: '/app', icon: 'nearby' },
  { id: 'chats', label: 'Chat', href: '/matches', icon: 'chat' },
  { id: 'camera', label: 'Camera', href: '/camera', icon: 'camera' },
  { id: 'reels', label: 'Reels', href: '/reels', icon: 'reels' },
  { id: 'stories', label: 'Stories', href: '/stories', icon: 'stories' },
] as const

export const monetizationLinks = [
  { id: 'membership', label: 'Membership', href: '/subscriptions' },
  { id: 'store', label: 'Store', href: '/store' },
  { id: 'wallet', label: 'Wallet', href: '/wallet' },
] as const

export const appSectionTitles = {
  nearby: 'Nearby',
  chats: 'Chat',
  camera: 'Camera',
  reels: 'Reels',
  stories: 'Stories',
  profile: 'Profile',
  membership: 'Membership',
  store: 'Store',
  wallet: 'Wallet',
} as const

export type AppTab = keyof typeof appSectionTitles
export type AppTabIcon =
  (typeof appTabs)[number]['icon'] | 'profile' | 'search' | 'friends' | 'more'
