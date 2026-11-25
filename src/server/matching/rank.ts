import { matchingConfig } from './config'
import type { RankedCandidate } from './types'

export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state += 0x6d2b79f5
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export function hashSeed(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export function ageBucket(age: number): number {
  return Math.floor(age / 5)
}

export function rankCandidates(
  scored: RankedCandidate[],
  seedText: string,
  limit = matchingConfig.queueSize,
): RankedCandidate[] {
  const sorted = [...scored].sort(
    (a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id),
  )
  const explorationCount = Math.min(
    limit,
    Math.max(0, Math.floor(limit * matchingConfig.explorationShare)),
  )
  const start = Math.floor(sorted.length * matchingConfig.explorationBand.from)
  const end = Math.floor(sorted.length * matchingConfig.explorationBand.to)
  const band = sorted.slice(start, Math.max(start + 1, end))
  const random = seededRandom(hashSeed(seedText))

  const chosenExploration: RankedCandidate[] = []
  const pool = [...band]
  while (chosenExploration.length < explorationCount && pool.length) {
    const index = Math.floor(random() * pool.length)
    chosenExploration.push(pool.splice(index, 1)[0]!)
  }

  const chosen = [...chosenExploration]
  const usedIds = new Set(chosen.map((entry) => entry.candidate.id))
  for (const entry of sorted) {
    if (chosen.length >= limit) break
    if (usedIds.has(entry.candidate.id)) continue
    chosen.push(entry)
    usedIds.add(entry.candidate.id)
  }

  const output: RankedCandidate[] = []
  let previousCombined = ''
  let combinedRun = 0
  for (const entry of chosen) {
    const combined = `${entry.candidate.intent}:${ageBucket(entry.candidate.age)}`
    combinedRun = combined === previousCombined ? combinedRun + 1 : 1
    if (combinedRun > 3) continue
    output.push(entry)
    previousCombined = combined
  }

  if (output.length < limit) {
    for (const entry of sorted) {
      if (output.length >= limit) break
      if (!output.includes(entry)) output.push(entry)
    }
  }
  return output.slice(0, limit)
}
