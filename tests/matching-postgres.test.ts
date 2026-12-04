import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { candidateQuery } from '../src/server/matching/postgres'

describe('PostGIS candidate retrieval', () => {
  it('uses mutual eligibility predicates, spatial indexes, and the 300 candidate ceiling', () => {
    const query = new PgDialect()
      .sqlToQuery(candidateQuery('00000000-0000-0000-0000-000000000001'))
      .sql.toLowerCase()

    expect(query).toContain('st_dwithin')
    expect(query).toContain(
      'least(actor."max_distance_km", candidate_pref."max_distance_km") * 1000',
    )
    expect(query).toContain('candidate."date_of_birth"')
    expect(query).toContain('actor."age_min"')
    expect(query).toContain('candidate_pref."seeking_genders"')
    expect(query).toContain('candidate_pref."intent"')
    expect(query).toContain('actor."intent" = \'tonight\'')
    expect(query.split('from public.profiles p')[0]).toContain('pref."intent"')
    expect(query).toContain('candidate_pref."intent" = \'ongoing_casual\'')
    expect(query).toContain('candidate_pref."visibility"')
    expect(query).toContain('public.blocks')
    expect(query).toContain('public.swipes')
    expect(query).toContain('report."reason" = \'underage\'')
    expect(query).toContain('limit 300')
  })
})
