import type { Intent, SwipeAction, Visibility } from '../db/schema'

export type SparseFeatures = Record<string, number>
export type AffinityWeights = Record<string, number>

export interface MatchUser {
  id: string
  status: 'pending' | 'active' | 'inactive' | 'paused' | 'banned' | 'deleted'
  createdAt: number
  lastActiveAt: number
  age: number
  gender: string
  countryCode: string
  lat: number | null
  lng: number | null
  timezone: string | null
  onboardingDoneAt: number | null
  verifiedPhotoAt: number | null
  seekingGenders: string[]
  ageMin: number
  ageMax: number
  maxDistanceKm: number
  sameCountryOnly: boolean
  intent: Intent
  intentNote: string | null
  distanceUnit: 'km' | 'mi'
  availabilityMask: number
  vibeTags: string[]
  dealbreakers: string[]
  traits?: string[]
  canHost: boolean | null
  visibility: Visibility
  bio: string | null
  photoCount: number
  prefVector: AffinityWeights
  responseRate: number
  impressionsToday: number
  openReports: number
  openUnderageReport: boolean
  swipeCount: number
  historicalLikeRate: number
  travel?: { lat: number; lng: number; countryCode: string; expiresAt: number } | null
}

export interface MatchFeatures {
  intent: number
  distance: number
  availability: number
  vibe: number
  affinity: number
  reciprocity: number
  activity: number
}

export interface RankedCandidate {
  candidate: MatchUser
  score: number
  features: MatchFeatures
  reasons: string[]
}

export interface SwipeInput {
  targetId: string
  action: SwipeAction
}
