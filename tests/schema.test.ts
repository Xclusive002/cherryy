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

  it('archives retired Reels data without exposing it through the public schema', async () => {
    const { readFile } = await import('node:fs/promises')
    const historicalMigration = (await readFile('drizzle/0010_reels.sql', 'utf8')).replaceAll(
      '\r\n',
      '\n',
    )
    const archiveMigration = await readFile('drizzle/0011_archive_reels.sql', 'utf8')

    expect(historicalMigration).toContain('CREATE TABLE public.reel_posts')
    expect(archiveMigration).toContain('CREATE SCHEMA cherryy_archive')
    expect(archiveMigration).toContain('REVOKE ALL ON SCHEMA cherryy_archive')
    expect(archiveMigration).toContain('INSERT INTO cherryy_archive.report_reel_links')
    expect(archiveMigration).toContain('ALTER TABLE public.reports DROP COLUMN reel_post_id')
    expect(archiveMigration).toContain('ALTER TABLE public.profiles DROP COLUMN public_id')
    expect(archiveMigration).toContain('ALTER TABLE public.reel_posts SET SCHEMA cherryy_archive')
    expect(archiveMigration).toContain('REVOKE ALL ON ALL TABLES IN SCHEMA cherryy_archive')
  })

  it('creates server-only monetization tables and immutable wallet history', async () => {
    const { readFile } = await import('node:fs/promises')
    const migration = (await readFile('drizzle/0012_monetization.sql', 'utf8')).replaceAll(
      '\r\n',
      '\n',
    )

    expect(migration).toContain('CREATE TABLE public.payment_transactions')
    expect(migration).toContain('reference varchar(120) NOT NULL UNIQUE')
    expect(migration).toContain('CREATE TABLE public.payment_webhook_events')
    expect(migration).toContain('event_fingerprint char(64) NOT NULL UNIQUE')
    expect(migration).not.toContain('payment_webhook_events_type_reference_unique')
    expect(migration).toContain('CREATE TABLE public.wallet_transactions')
    expect(migration).toContain('available_at timestamptz NOT NULL DEFAULT now()')
    expect(migration).toContain('CREATE TRIGGER wallet_transactions_immutable')
    expect(migration).toContain('CREATE TRIGGER monetization_admin_audit_immutable')
    expect(migration).toContain('ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY')
    expect(migration).toContain("('starter', 'Starter', 500, 50000, false)")
    expect(migration).toContain(
      "('premium', 'Cherryy Premium', 'More visibility and control.', 550000, 1400000",
    )
  })
})
