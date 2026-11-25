# Cherry: repository instructions

Cherry is a global dating web app for adults (18+) who want casual connections and are upfront about it. Users sign in with Google, pick their own country, state and city anywhere in the world, and get matches from a tailored matchmaking engine. Hosted entirely on Cloudflare.

## Stack (do not swap without asking)

- Single Cloudflare Worker: Hono API + React 19 (Vite, `@cloudflare/vite-plugin`) served as static assets with SPA fallback.
- TypeScript strict everywhere. Validate every input with zod. Share types between client and server.
- Data: Cloudflare D1 via Drizzle ORM (migrations in `/migrations`). Photos in R2. Rate limits and short-lived caches in KV. Realtime chat in Durable Objects (WebSocket Hibernation API). Background work with Cron Triggers and Queues.
- Auth: Google OAuth 2.0 (authorization code + PKCE) using `arctic`. Server-side sessions in D1, opaque random tokens stored hashed (SHA-256), HttpOnly + Secure + SameSite=Lax cookie.
- UI: React Router, TanStack Query, react-hook-form + zod, Tailwind v4 mapped to CSS variable tokens, `motion` for animation.
- Tests: Vitest + `@cloudflare/vitest-pool-workers`, Playwright for e2e, axe for accessibility.
- Package manager: pnpm.

## Runtime rules

- Workers runtime only: no Node `fs`, no long CPU loops, no packages that need native binaries. Use Web APIs (`fetch`, `crypto.subtle`, `URL`).
- Secrets only via `wrangler secret` / `.dev.vars`. Never commit secrets. Never log tokens, emails, coordinates or messages.
- Every route checks the session and authorizes the resource (user can only touch their own data, or data of their own matches).
- All SQL goes through Drizzle or parameterized `prepare().bind()`. No string-built SQL.

## Product invariants (never break these)

1. No profile is visible, searchable or matchable until the user is verified 18+ (DOB check on the server) and has finished onboarding.
2. Never return exact coordinates, date of birth, email or Google ID to other users. Others see only age, city/state/country and a distance band (for example "under 2 km").
3. A block is mutual and instant: neither side appears in the other's feed, matches or chat.
4. Chat opens only after a mutual like. Either person can unmatch or report from the chat.
5. Locations are global. Never hard-code a country, currency, phone format or unit. Distance units (km/mi) follow the user's setting, defaulting by country.
6. Only city-level or coarse (about 1 km) coordinates are stored. Precise browser geolocation is optional and rounded before saving.

## Code conventions

- Small focused commits and PR-sized changes. After each task run `pnpm typecheck && pnpm lint && pnpm test` and fix failures before finishing.
- Matching logic lives in `src/server/matching/` as pure functions with unit tests. No database calls inside scoring functions.
- Do not add a dependency without stating why it is needed and that it runs on Workers.
- Handle loading, empty, error and offline states for every screen. Errors say what happened and what to do next.
- Accessibility floor: keyboard reachable, visible focus, labels on all inputs, `prefers-reduced-motion` respected, color contrast AA.
- Copy: sentence case, plain verbs, adult and direct but respectful. No explicit imagery or language anywhere in the product UI.

## Design

All UI work must follow the `cherry-design` skill in `.github/skills/cherry-design/SKILL.md`. Do not use generic SaaS styling.
