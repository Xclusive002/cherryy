import { describe, expect, it } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'
import { pendingIncomingLikesCountQuery } from '../src/server/pending-incoming-likes'

describe('pending incoming like counts', () => {
  it('uses one safe count query for Likes You and the Discover badge', () => {
    const compiled = new PgDialect().sqlToQuery(pendingIncomingLikesCountQuery('viewer-id'))

    expect(compiled.sql).toContain('count(*)::int AS "count"')
    expect(compiled.sql).toContain('date_of_birth')
    expect(compiled.sql).toContain('public.blocks')
    expect(compiled.sql).toContain('public.reports')
    expect(compiled.sql).toContain('public.matches')
    expect(compiled.params).toContain('viewer-id')
  })
})
