import { matchingConfig } from './config'
import { dot, sigmoid, sparseFeatures } from './features'
import type { AffinityWeights, MatchUser } from './types'

export function updateAffinity(
  weights: AffinityWeights,
  _actor: MatchUser,
  candidate: MatchUser,
  positive: boolean,
): AffinityWeights {
  const features = sparseFeatures(candidate)
  const probability = sigmoid(dot(weights, features))
  const updated = { ...weights }
  for (const [key, value] of Object.entries(features)) {
    const delta = positive
      ? matchingConfig.affinityLearningRate * (1 - probability) * value
      : -matchingConfig.affinityLearningRate * probability * value
    updated[key] = (updated[key] ?? 0) + delta
  }
  return updated
}

export function decayAffinity(weights: AffinityWeights, elapsedHours: number): AffinityWeights {
  const decay = Math.pow(matchingConfig.l2Decay, Math.max(0, elapsedHours))
  return Object.fromEntries(Object.entries(weights).map(([key, value]) => [key, value * decay]))
}
