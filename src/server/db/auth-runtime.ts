import postgres from 'postgres'
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { z } from 'zod'
import * as schema from './schema'

type AuthDatabase = PostgresJsDatabase<typeof schema>

const globalDatabase = globalThis as typeof globalThis & {
  cherryyAuthDatabase?: AuthDatabase
  cherryyAuthConnection?: ReturnType<typeof postgres>
}

export function getAuthDatabase(): AuthDatabase {
  if (globalDatabase.cherryyAuthDatabase) return globalDatabase.cherryyAuthDatabase
  const connectionString = z.string().url().parse(process.env.DATABASE_URL)
  const connection =
    globalDatabase.cherryyAuthConnection ?? postgres(connectionString, { max: 1, prepare: false })
  globalDatabase.cherryyAuthConnection = connection
  globalDatabase.cherryyAuthDatabase = drizzle(connection, { schema })
  return globalDatabase.cherryyAuthDatabase
}
