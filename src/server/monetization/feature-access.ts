export function subscriptionIncludesFeature(planCode: string, feature: string): boolean {
  const plans: Record<string, readonly string[]> = {
    plus: ['unlimited_likes', 'see_likes', 'advanced_filters', 'rewind', 'incognito', 'super_like'],
    premium: [
      'unlimited_likes',
      'see_likes',
      'advanced_filters',
      'rewind',
      'incognito',
      'profile_insights',
      'super_like',
    ],
  }
  return plans[planCode]?.includes(feature) ?? false
}
