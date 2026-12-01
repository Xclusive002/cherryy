# Cherryy: repository instructions (Vercel edition)

Cherryy is a global dating web app for adults (18+) who want casual connections and are upfront about it. Users sign in with Google, pick their own country, state and city anywhere in the world, and get matches from a tailored matchmaking engine. Hosted on Vercel with Supabase. The product name is spelled "Cherryy" (double y) everywhere in UI copy, metadata and emails.

## Stack (do not swap without asking)
- Next.js (latest stable, App Router) + React + TypeScript strict, deployed on Vercel. Node.js runtime for anything touching the database (no Edge runtime for DB code).
- Supabase: Postgres with PostGIS (geo queries), Auth (Google provider), Realtime (chat), Storage (private photo bucket).
- ORM: Drizzle with the pooled connection string (`prepare: false` for the transaction pooler). Migrations in `/drizzle`, applied by CI, never during the Vercel build.
- Rate limiting and short-lived cache: Upstash Redis (Vercel Marketplace) with `@upstash/ratelimit`.
- Background work: Vercel Cron calling `/api/cron/*` (protected by `CRON_SECRET`) and `after()` from `next/server` for post-response work.
- Email: Resend behind an `EmailProvider` interface. Bot protection: Cloudflare Turnstile (works on any host).
- UI: Tailwind v4 mapped to CSS variable tokens, `next/font` for Fraunces and Instrument Sans, TanStack Query, react-hook-form + zod, `motion`.
- Tests: Vitest, Playwright, axe. Package manager: pnpm.

## Runtime and security rules
- Secrets only in Vercel environment variables and `.env.local` (gitignored). Validate all env vars with zod at startup (`src/env.ts`). Never use `NEXT_PUBLIC_` for anything secret. The Supabase service-role key is server-only.
- Validate every input (route handlers and server actions) with zod. All SQL through Drizzle or parameterized queries.
- Enable Row Level Security on every table (default deny). The server connects with the database owner role and enforces authorization in code; the browser Supabase client is used only for Realtime and is limited by RLS policies.
- Every route handler and server action checks the session and authorizes the specific resource.
- Never log tokens, emails, coordinates or message bodies.
- Vercel limits: functions have a max duration and no long-lived WebSockets. Use Supabase Realtime for realtime features and keep cron jobs short and idempotent.

## Product invariants (never break these)
1. No profile is visible, searchable or matchable until the user is verified 18+ (DOB check on the server) and has finished onboarding.
2. Never return exact coordinates, date of birth, email or auth IDs to other users. Others see only age, city/state/country and a distance band (for example "under 2 km").
3. A block is mutual and instant: neither side appears in the other's feed, matches or chat.
4. Chat opens only after a mutual like. Either person can unmatch or report from the chat.
5. Locations are global. Never hard-code a country, currency, phone format or unit. Distance units (km/mi) follow the user's setting, defaulting by country.
6. Store only city-level or coarse (about 1 km) coordinates, as a PostGIS `geography(Point, 4326)`.
7. Photos live in a private bucket and are shown only through short-lived signed URLs, and only after moderation approval.

## Code conventions
- Small focused commits. After each task run `pnpm typecheck && pnpm lint && pnpm test` and fix failures.
- Matching logic lives in `src/server/matching/` as pure functions with unit tests. Scoring functions make no database calls. Candidate retrieval uses PostGIS `ST_DWithin`.
- Prefer Server Components and route handlers; use client components only for interactivity.
- Do not add a dependency without stating why. Handle loading, empty, error and offline states for every screen.
- Accessibility floor: keyboard reachable, visible focus, labeled inputs, `prefers-reduced-motion` respected, AA contrast.
- Copy: sentence case, plain verbs, adult and direct but respectful. No explicit imagery or language anywhere in the product UI (this also keeps the app within hosting providers' acceptable use policies).

## Design
All UI work must follow the `cherry-design` skill in `.github/skills/cherry-design/SKILL.md`. Do not use generic SaaS styling.