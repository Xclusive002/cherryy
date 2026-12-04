import { describe, expect, it } from 'vitest'
import { getSafeDatabaseErrorDetails } from '../src/server/db-error-details'

describe('safe database error details', () => {
  it('exposes SQL identifiers and codes without logging error messages or values', () => {
    const error = Object.assign(new Error('A private value must not be logged.'), {
      code: '42703',
      table_name: 'profiles',
      column_name: 'intent',
      constraint_name: 'profiles_intent_check',
      detail: 'private value',
    })

    expect(getSafeDatabaseErrorDetails(error)).toEqual({
      databaseCode: '42703',
      databaseTable: 'profiles',
      databaseColumn: 'intent',
      databaseConstraint: 'profiles_intent_check',
    })
  })

  it('reads safe database fields from a wrapped cause', () => {
    const error = new Error('Database operation failed.', {
      cause: Object.assign(new Error('Database error.'), { code: '42P01' }),
    })

    expect(getSafeDatabaseErrorDetails(error)).toEqual({ databaseCode: '42P01' })
  })
})
