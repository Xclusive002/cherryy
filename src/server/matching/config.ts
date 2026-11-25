export const matchingConfig = {
  weights: {
    intent: 0.25,
    distance: 0.2,
    availability: 0.15,
    vibe: 0.15,
    affinity: 0.1,
    reciprocity: 0.1,
    activity: 0.05,
  },
  dailyLikeLimit: 100,
  queueSize: 50,
  rebuildThreshold: 10,
  candidateLimit: 300,
  explorationShare: 0.1,
  explorationBand: { from: 0.3, to: 0.6 },
  exposureCapDivisor: 50,
  affinityLearningRate: 0.08,
  affinityHourlyDecay: 0.999,
  l2Decay: 0.999,
} as const

export type MatchingConfig = typeof matchingConfig
