import { matchingConfig } from '../matching/config'

export function dailyLikeLimitForPlan(planCode: string): number | null {
  return planCode === 'plus' || planCode === 'premium' ? null : matchingConfig.dailyLikeLimit
}

export function weeklySuperLikeLimitForPlan(planCode: string): number {
  if (planCode === 'premium') return 15
  if (planCode === 'plus') return 5
  return 0
}
