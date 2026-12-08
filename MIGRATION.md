# Cherryy platform migration

## Status

The application runs on Next.js and Vercel, with Supabase Postgres, Storage,
Auth, and Realtime plus Upstash Redis. The App Router, Postgres schema and
service adapters, Supabase sign-in, age checks, private photo uploads, PostGIS
candidate retrieval, transactional swipes, and native Realtime chat routes are
in place. This is not a claim that every legacy handler or production flow has
been verified; review the remaining risks below before launch. The application
does not require Cloudflare Workers, D1, KV, R2, Queues, or Wrangler.

## Runtime architecture

| Concern                  | Vercel-compatible implementation                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Hosting and functions    | Vercel, Node.js App Router route handlers, and Vercel Cron.                                                                       |
| Database                 | Supabase Postgres, Drizzle, and ordered SQL migrations under `drizzle/`.                                                          |
| Media                    | Private Supabase Storage accessed through the server adapter.                                                                     |
| Rate limits and cache    | Upstash Redis.                                                                                                                    |
| Background queue         | Supabase Queues/pgmq with a secured Vercel function consumer.                                                                     |
| Realtime chat            | Supabase Realtime; Vercel functions do not host WebSocket servers.                                                                |
| Legacy API compatibility | Hono handlers dispatched through `src/app/api/[...path]`, backed by the Postgres service adapter. New routes use native handlers. |

## Reusable code

- Cherry palette tokens and design rules remain in
  `src/client/design/tokens.css` and `.github/skills/cherry-design/SKILL.md`.
- Shared Zod schemas and geo utilities remain under `src/shared/`.
- Pure matching scoring/filtering modules remain under `src/server/matching/`;
  candidate retrieval now uses PostGIS and stores feed entries in `feed_queue`.
- Product copy and most existing feature UI are useful references, but the
  legacy client is excluded from the Next.js TypeScript build and is not
  mounted by the current home route.

## File-by-file move list

| Area              | Current location and action                                                                                                                                                                                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next.js shell     | `src/app/layout.tsx`, `src/app/globals.css`, route groups under `src/app/`, `src/proxy.ts`, `src/app/icon.svg`, and `src/app/opengraph-image.tsx` provide the new app shell and protected routes.                                                                      |
| API compatibility | `src/app/api/[...path]/route.ts` forwards legacy API requests to `src/server/index.ts`; native handlers cover authentication, matching, photos, and chat.                                                                                                              |
| Configuration     | `next.config.ts`, `postcss.config.mjs`, `tsconfig.json`, `vercel.json`, and `src/env.ts` replace Vite/Wrangler application configuration and validate environment variables.                                                                                           |
| Database          | `src/server/db/schema.ts`, `drizzle.config.ts`, and `drizzle/` define the Postgres schema and migration history. Review SQL migrations before applying them anywhere.                                                                                                  |
| Service adapters  | `src/server/platform.ts` maps database, private storage, cache, realtime control broadcasts, and queues to Supabase/Upstash services.                                                                                                                                  |
| Runtime code      | `src/server/` retains Hono compatibility handlers. The compatibility adapter translates their placeholder queries to Postgres; test each route and transaction before production.                                                                                      |
| Legacy UI         | `src/client/` contains the earlier React application. It is not currently connected to the Next.js App Router and needs deliberate screen-by-screen porting.                                                                                                           |
| Location seed     | Production location choices use seven ordered, idempotent SQL Editor files under `drizzle/`: all worldwide regions, all mapped cities in African countries, and up to five major cities elsewhere. `scripts/seed-locations.ts` remains optional for local development. |
| Deployment and CI | `.github/workflows/pr.yml` runs typecheck, lint, and tests. Configure Vercel deployment in the Vercel project; do not restore the retired Wrangler deploy workflow.                                                                                                    |

## Risks and cutover requirements

1. **Authentication:** Supabase Auth email/password signup, pre-verification
   private onboarding, verified-email access checks, server-side DOB
   enforcement, and local/global sign-out are implemented. Enable email
   confirmation and configure the confirmation template and redirect URLs,
   then verify end-to-end in each deployment environment and expire old
   sessions deliberately.
2. **Authorization:** default-deny RLS is enabled. The only browser table policy currently
   allows participants to read active, unblocked match messages. Complete and
   test server-side authorization for remaining features; the service-role key
   bypasses RLS and must never reach client code.
3. **Chat:** native message APIs, private Realtime delivery, presence, read
   states, reconnect handling, and offline email notices are implemented.
   Apply migration 0004 and verify authorization, delivery, and block/unmatch
   behavior with two browsers in the deployed Supabase project.
4. **Database:** audit and port every SQLite query, transaction, upsert, and
   migration. The feed now uses indexed PostGIS `ST_DWithin`; verify its query
   plan and privacy boundaries against the deployed Supabase database.
5. **Operations and data:** validate queue retries/idempotency, Vercel function
   duration/region, private Storage access, rate limits, exports/deletion, and a
   rehearsed data migration with rollback.
6. **Product UI:** the Next landing, age confirmation, onboarding age check,
   app shell, admin gate, matches, and chat screens are in place. Complete
   profile onboarding, discovery, and settings, then check all screens for
   mobile, accessibility, and the Cherry design rules.
