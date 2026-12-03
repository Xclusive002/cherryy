# Cherryy platform migration

## Status

The project is being moved from Cloudflare Workers/Vite to Next.js on Vercel,
with Supabase and Upstash as managed services. The Next.js shell, home page,
health route, environment validation, Postgres schema, service adapters, and
Supabase email/password sign-in with age checks, private photo uploads, signed photo
delivery, PostGIS candidate retrieval, transactional swipes, and the native
Supabase Realtime chat flow are in place. This is not a production-ready
cutover: remaining authorization policies, data transfer, full database
compatibility, and live chat verification remain incomplete. Preserve existing
Cloudflare resources and data until the replacement is tested and cutover is
approved.

## Cloudflare-specific surfaces and replacements

| Existing concern                                                    | New target                                                                                                                                                                                            |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wrangler Worker configuration, bindings, and generated Worker types | Vercel project settings and server-only environment variables. `wrangler.jsonc` has been removed; local `.wrangler/` state is intentionally untouched.                                                |
| Vite client and Cloudflare Vite plugin                              | Next.js App Router, React, and Tailwind CSS v4.                                                                                                                                                       |
| D1 SQLite and SQLite-shaped Drizzle schema                          | Supabase Postgres and Postgres Drizzle schema. Legacy SQLite migrations were removed; `drizzle/` is the only migration source. Raw SQL still needs a complete dialect and query migration before use. |
| R2 media                                                            | Private Supabase Storage, accessed through the server adapter. Bucket policies and signed delivery need production verification.                                                                      |
| KV rate limits and ephemeral cache                                  | Upstash Redis. Verify atomic rate-limit behavior under concurrency before launch.                                                                                                                     |
| Durable Object chat rooms and WebSocket Hibernation                 | Native Node.js message routes on Vercel plus Supabase Realtime Postgres Changes and private Broadcast/Presence channels. No WebSocket server runs in Vercel functions.                                |
| Cloudflare Queues and dead-letter queue                             | Supabase Queues/pgmq with a secured Vercel function as the consumer.                                                                                                                                  |
| Cron Triggers                                                       | Vercel Cron calling a secret-protected route.                                                                                                                                                         |
| Workers-only APIs and runtime bindings                              | Node.js/Vercel APIs and standard Web APIs. Keep `sharp` on the Node runtime.                                                                                                                          |
| Hono Worker entry and route tree                                    | Hono handlers are temporarily dispatched by the Next.js `/api/[...path]` route. Convert to native App Router handlers as features are migrated.                                                       |
| Vite asset fallback and SPA routing                                 | Next.js routes and static assets in `src/app`.                                                                                                                                                        |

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
| Database          | `src/server/db/schema.ts`, `drizzle.config.ts`, and `drizzle/` define the Postgres direction. The old D1 migration history was removed; review the new migration SQL before applying it anywhere.                                                                      |
| Service adapters  | `src/server/platform.ts` maps database, private storage, cache, realtime control broadcasts, and queues to Supabase/Upstash services.                                                                                                                                  |
| Runtime code      | `src/server/` retains Hono handlers and many D1-shaped queries. Native chat routes use Drizzle/Postgres; migrate and test remaining routes before production.                                                                                                          |
| Legacy UI         | `src/client/` contains the Cloudflare-era React application. It is not currently connected to the Next.js App Router and needs deliberate screen-by-screen porting.                                                                                                    |
| Location seed     | Production location choices use seven ordered, idempotent SQL Editor files under `drizzle/`: all worldwide regions, all mapped cities in African countries, and up to five major cities elsewhere. `scripts/seed-locations.ts` remains optional for local development. |
| Deployment and CI | `.github/workflows/pr.yml` runs typecheck, lint, and tests. Configure Vercel deployment in the Vercel project; do not restore the retired Wrangler deploy workflow.                                                                                                    |

## Risks and cutover requirements

1. **Authentication:** Supabase Auth email/password signup, pre-verification
   private onboarding, verified-email access checks, server-side DOB
   enforcement, and local/global sign-out are implemented. Enable email
   confirmation and configure the confirmation template and redirect URLs,
   then verify end-to-end in each deployment environment and expire D1-era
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
