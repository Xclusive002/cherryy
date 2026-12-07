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
  it('defines the Postgres swipe, match, photo, and feed constraints', async () => {
    const { readFile } = await import('node:fs/promises')
    const migration = await readFile('drizzle/0000_happy_darkhawk.sql', 'utf8')

    expect(migration).toContain('CREATE UNIQUE INDEX "photos_user_position_unique"')
    expect(migration).toContain('CONSTRAINT "matches_user_pair_unique" UNIQUE("user_a","user_b")')
    expect(migration).toContain(
      'CONSTRAINT "swipes_actor_target_unique" UNIQUE("actor_id","target_id")',
    )
    expect(migration).toContain('CREATE TABLE "feed_queue"')
    expect(migration).toContain('PRIMARY KEY("user_id","candidate_id")')
    expect(migration).toContain('CHECK ("matches"."user_a" < "matches"."user_b")')
  })

  it('keeps browser message access limited to active, unblocked match participants', async () => {
    const { readFile } = await import('node:fs/promises')
    const migration = await readFile('drizzle/0001_rls.sql', 'utf8')

    expect(migration).toContain('ENABLE ROW LEVEL SECURITY')
    expect(migration).toContain('SECURITY DEFINER')
    expect(migration).toContain('can_read_match_messages')
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION')
    expect(migration).toContain('CREATE POLICY "messages_select_match_participants"')
    expect(migration).not.toContain('CREATE POLICY "messages_insert')
  })

  it('creates a private WebP-only photo bucket and supports learned matching weights', async () => {
    const { readFile } = await import('node:fs/promises')
    const migration = await readFile('drizzle/0003_even_komodo.sql', 'utf8')

    expect(migration).toContain("VALUES ('photos', 'photos', false, 8388608, ARRAY['image/webp'])")
    expect(migration).toContain('USING to_jsonb("pref_vector")')
    expect(migration).toContain('reports_underage_open_target_idx')
  })

  it('publishes chat changes and restricts private Realtime channels to active participants', async () => {
    const { readFile } = await import('node:fs/promises')
    const migration = await readFile('drizzle/0004_chat_realtime.sql', 'utf8')

    expect(migration).toContain(
      'ALTER PUBLICATION "supabase_realtime" ADD TABLE "public"."messages"',
    )
    expect(migration).toContain("\"extension\" IN ('broadcast', 'presence')")
    expect(migration).toContain('"extension" = \'broadcast\'')
    expect(migration).toContain('"public"."can_read_match_messages"(match_id::uuid)')
    expect(migration).toContain('FOR SELECT')
    expect(migration).toContain('FOR INSERT')
    expect(migration).not.toContain('ENABLE ROW LEVEL SECURITY')
  })

  it('creates private Reels media, adult-safe creator identifiers, and protected engagement tables', async () => {
    const { readFile } = await import('node:fs/promises')
    const migration = (await readFile('drizzle/0010_reels.sql', 'utf8')).replaceAll('\r\n', '\n')

    expect(migration).toContain('ADD COLUMN IF NOT EXISTS public_id uuid')
    expect(migration).toContain("VALUES (\n  'reels',\n  'reels',\n  false,\n  52428800")
    expect(migration).toContain('duration_ms BETWEEN 1 AND 40000')
    expect(migration).toContain('ALTER TABLE public.reel_posts ENABLE ROW LEVEL SECURITY')
    expect(migration).toContain('ALTER TABLE public.reel_notifications ENABLE ROW LEVEL SECURITY')
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS reel_post_id uuid')
  })
})
