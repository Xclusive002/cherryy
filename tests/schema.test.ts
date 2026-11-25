import { describe, expect, it } from 'vitest'
import { normalizeMatchPair } from '../src/server/matching/pair'

describe('match ordering', () => {
  it('normalizes a pair in lexicographic order', () => {
    expect(normalizeMatchPair('01ZZZ', '01AAA')).toEqual(['01AAA', '01ZZZ'])
  })

  it('rejects a self match', () => {
    expect(() => normalizeMatchPair('01AAA', '01AAA')).toThrow('A user cannot match themselves')
  })
})

describe('schema constraints', () => {
  it('defines the swipe and match uniqueness rules', async () => {
    const { readFile, readdir } = await import('node:fs/promises')
    const migrationFiles = (await readdir('migrations')).filter((file) => file.endsWith('.sql'))
    expect(migrationFiles.length).toBeGreaterThan(0)
    const migration = await readFile(`migrations/${migrationFiles[0]}`, 'utf8')

    expect(migration).toContain('CREATE UNIQUE INDEX `photos_user_position_unique`')
    expect(migration).toContain('CREATE UNIQUE INDEX `matches_user_pair_unique`')
    expect(migration).toContain('CREATE UNIQUE INDEX `swipes_actor_target_unique`')
    expect(migration).toContain('CREATE TABLE `feed_queue`')
    expect(migration).toContain('PRIMARY KEY(`user_id`, `candidate_id`)')
    expect(migration).toContain('CHECK("matches"."user_a" < "matches"."user_b")')
  })
})
