import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  schema: './src/server/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    url: process.env.DIRECT_URL ?? 'postgres://postgres:postgres@127.0.0.1:54322/postgres',
  },
})
