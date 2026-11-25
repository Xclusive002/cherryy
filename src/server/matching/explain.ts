import { jaccard } from './features'
import type { MatchFeatures, MatchUser } from './types'

export function topReasons(
  actor: MatchUser,
  candidate: MatchUser,
  features: MatchFeatures,
): string[] {
  const reasons: Array<{ label: string; contribution: number }> = [
    { label: 'You match on intent', contribution: features.intent },
    { label: 'You are nearby', contribution: features.distance },
    { label: 'You have overlapping availability', contribution: features.availability },
  ]
  if (jaccard(actor.vibeTags, candidate.vibeTags) > 0) {
    reasons.push({
      label: `You both like ${actor.vibeTags.find((tag) => candidate.vibeTags.includes(tag)) ?? 'shared interests'}`,
      contribution: features.vibe,
    })
  }
  reasons.push({ label: 'A likely reciprocal match', contribution: features.reciprocity })
  return reasons
    .sort((a, b) => b.contribution - a.contribution)
    .slice(0, 3)
    .map((reason) => reason.label)
}
