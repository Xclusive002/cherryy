# Cherryy

Cherryy is an adults-only dating app for people who are direct about what they
want. Its visual direction is “Last call”: nocturnal, tactile, warm, and
consent-forward. See the [Cherry design skill](./.github/skills/cherry-design/SKILL.md).

## Current status

The app runs on Next.js and Vercel, with Supabase and Upstash as managed services. The App Router shell, email/password sign-in,
age checks, private photo uploads, signed photo delivery, PostGIS feed retrieval,
transactional swipes, and the native Realtime chat flow are available. Remaining
legacy API authorization, the full feature UI, and live deployment verification
still need work.
See [MIGRATION.md](./MIGRATION.md) for status and risks.

## Stack

- Next.js App Router, React, strict TypeScript, and Tailwind CSS v4.
- Hono API handlers temporarily dispatched through a Next.js catch-all route.
- Supabase Postgres and private Storage, Supabase Realtime/Queues, and Upstash
  Redis.
- Drizzle ORM and Postgres migrations under `drizzle/`.
- Vercel functions and cron for server and scheduled work.

The Vercel function region is currently `iad1`. TODO: change it to the region
nearest the Supabase project before deployment.

## Local development

Use Node.js 24 and pnpm 10:

```powershell
pnpm install --frozen-lockfile
Copy-Item .env.example .env.local
pnpm dev
```

The landing page and `/api/health` work without connecting to Supabase. Other
API routes require the server-side values in `.env.local`; never commit that
file or expose service-role, database, cron, or email secrets to the browser.

Open `http://localhost:3000` and verify
`http://localhost:3000/api/health`.

## Environment and database

`.env.example` lists the variables and their source. `DATABASE_URL` is the
Supabase pooled connection; `DIRECT_URL` is only for local Drizzle migrations.
Vercel's direct Git deployments do not apply database migrations. Review
migration SQL and apply migrations from a trusted local shell before deploying
code that depends on them. Location data can be loaded in Supabase SQL Editor
without a database URL.
Migrations `0006` and `0007` add the protected cron state/deletion queue and
report-resolution timestamps used by scheduled cleanup.
`BLOCKED_COUNTRIES` and their notice text require legal review before launch.
Migration `0003` creates the private WebP-only `photos` Storage bucket. Photo
uploads go through `/api/onboarding/photos`; the server validates and converts
JPEG, PNG, or WebP input (up to 8 MB) to WebP and stores full-size and thumbnail
objects. Only one-hour signed URLs are returned, and unapproved photos are
visible only to their owner.

The matching feed reads candidates with PostGIS and stores ranked cards in
`feed_queue`. `/api/swipes` checks current eligibility and creates reciprocal
matches in one transaction. Run the existing matching evaluation with
`pnpm exec tsx scripts/eval-matching.ts`.

## Chat

The `/chat` inbox and `/chat/[id]` screens use native Node.js route handlers for
message history, idempotent sends, delivery/read updates, reports, blocks, and
unmatches. The browser receives message changes and private typing/presence
events through Supabase Realtime; Vercel functions do not host chat WebSockets.
The former `/matches` inbox URL redirects to `/chat`.
Apply `drizzle/0004_chat_realtime.sql` to add messages to the Realtime
publication and authorize private match channels. Keep the channel private and
retain the participant-only RLS policies from `drizzle/0001_rls.sql`.

Chat sending requires the Upstash Redis REST variables in `.env.local` and in
Vercel. The per-user/per-match limit is 20 messages per minute. Links and phone
numbers are blocked in each sender's first three messages in a chat. Verified
offline recipients can receive a generic Resend notification after the response; email
does not include message text. Configure `RESEND_API_KEY` and `EMAIL_FROM` to
enable delivery. Confirm migrations 0004 and 0005 and private Realtime
authorization in the target Supabase project before testing with two signed-in
browsers.

The Camera, Reels, and Stories screens and chat entry points are removed; their
former URLs redirect to `/chat`. Migration `0011_archive_reels.sql` remains
historical database migration code: it moves old Reels-only records and media
references into the access-restricted `cherryy_archive` schema, preserves
report links, and removes Reels-specific profile and report columns. Archived
objects and the private `reels` Storage bucket are retained only for historical
data cleanup. Account deletion removes a member's archived media objects
before deleting their account.

## Membership, wallet, and store

The monetization routes use Paystack for NGN checkouts. Subscription, coin
package, and store prices are read from the database; payment verification and
webhooks confirm transactions server-side before granting membership or coins.
Users can still discover, match, message mutual matches, and use safety tools
without a paid plan. Wallet coins are non-transferable and non-withdrawable.
Incognito visibility automatically returns to everyone when its paid period
ends; hourly maintenance clears queued discovery entries so those profiles can
re-enter feeds.

Before enabling checkout:

1. Apply `drizzle/0011_archive_reels.sql` and
   `drizzle/0012_monetization.sql` in order using the trusted migration
   connection. Set `DIRECT_URL` to the confirmed Supabase direct connection,
   review the pending SQL, then run `pnpm db:migrate`. Vercel builds do not run
   migrations. Do not apply these migrations to production until a current
   backup/PITR recovery point is confirmed.
2. Create separate Paystack test and live API credentials. Locally, use test
   credentials in the ignored `.env.local`; use test credentials in Vercel
   Preview and live credentials only in the Production environment. Add
   `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`, and
   `PAYSTACK_WEBHOOK_SECRET` to the respective Vercel environment scopes.
   The secret key and webhook secret are server-only. `PAYSTACK_PUBLIC_KEY`
   is reserved for public client integrations; checkout currently redirects
   to Paystack from a server-created authorization URL.
3. Keep `NEXT_PUBLIC_APP_URL` set to the matching origin:
   `http://localhost:3000` locally, the approved preview origin in Preview,
   and `https://www.cherryy.name.ng` in Production. Also configure
   `DATABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and the Upstash Redis
   credentials required by the app's rate limits in each applicable scope.
4. In Paystack **Settings → API Keys & Webhooks**, configure a webhook for
   each environment. The production URL is
   `https://www.cherryy.name.ng/api/webhooks/paystack`; use the matching
   localhost or preview URL for non-production environments. Configure the
   webhook secret that corresponds to that Paystack environment. Paystack's
   `charge.success` event is verified with the Paystack API before fulfillment.
5. Set `ADMIN_EMAILS` for super-admin access. Optionally set
   `FINANCE_ADMIN_EMAILS` for audited financial writes and
   `SUPPORT_ADMIN_EMAILS` for read-only monetization access. These are
   comma-separated email allowlists and must be configured independently for
   Preview and Production.

Plan, coin package, and product records are seeded by
`0012_monetization.sql`. Admins can manage packages and products and update
the seeded plan details from `/admin/monetization`; existing paid periods
retain their recorded transaction amount. Never change a production price
until the corresponding Paystack recurring plan has been updated and verified
in the same environment.

## Trust and safety checklist

Before launch, verify each control in the deployed environment:

- [ ] Signup creates a private pending profile and signs the user in immediately. Email verification is optional and is started from the profile page; the [onboarding handler](./src/app/api/me/onboarding/route.ts) verifies date of birth on the server before a profile can become active.
- [ ] Reports are validated and rate-limited by the [report APIs](./src/app/api/reports/route.ts) and [chat report route](./src/app/api/matches/[id]/report/route.ts). Underage reports clear queued feed cards and close active conversations through [safety actions](./src/server/trust-safety-actions.ts), the [chat access check](./src/server/chat-access.ts), and [Realtime RLS migration 0005](./drizzle/0005_trust_safety_realtime.sql).
- [ ] Blocks are available from the [profile block route](./src/app/api/users/[id]/block/route.ts) and [chat block route](./src/app/api/matches/[id]/block/route.ts); verify both feed directions and chat access stop immediately.
- [ ] Admin access is server-checked against `ADMIN_EMAILS` by [admin access](./src/server/admin-access.ts) and the [admin page](<./src/app/(admin)/admin/page.tsx>). Report resolution, photo moderation, and account status changes write an `audit_log` row in the same transaction through the [admin API routes](./src/app/api/admin/).
- [ ] Photos stay in the private `photos` bucket. Uploads use the [manual moderation queue](./src/server/photo-moderation.ts) and moderation images are served with short-lived signed URLs by the [admin photo queue](./src/app/api/admin/photos/route.ts).
- [ ] Upstash limits cover [auth callbacks](./src/app/auth/callback/route.ts), [feed geo search](./src/app/api/feed/route.ts), [swipes](./src/app/api/swipes/route.ts), [uploads](./src/app/api/onboarding/photos/route.ts), [reports](./src/app/api/reports/route.ts), and [profile blocks](./src/app/api/users/[id]/block/route.ts). Chat sends also use the per-user/per-match [chat limiter](./src/server/chat-rate-limit.ts); legacy geo and auth endpoints use the [Hono middleware](./src/server/index.ts).
- [ ] Country restrictions use `x-vercel-ip-country` in the [request proxy](./src/proxy.ts) and [country notice helper](./src/server/country-availability.ts). `BLOCKED_COUNTRIES` and all per-country notice text **require legal review before launch**.
- [ ] Input schemas and limits are enforced at the relevant route boundaries; RLS is enabled by [migration 0001](./drizzle/0001_rls.sql), chat membership is scoped by [migration 0004](./drizzle/0004_chat_realtime.sql), and underage-review access is enforced by [migration 0005](./drizzle/0005_trust_safety_realtime.sql).
- [ ] Scheduled jobs require the bearer secret in the [cron authorization helper](./src/server/cron/auth.ts); the [job implementations](./src/server/cron/jobs.ts) use resumable feed refresh, idempotent maintenance and cleanup, and bounded account deletion. New tables are RLS-enabled in [migration 0006](./drizzle/0006_new_the_initiative.sql), and [migration 0007](./drizzle/0007_living_roulette.sql) tracks report resolution for retention.

Use the admin console at `/admin` only with a signed-in account listed in
`ADMIN_EMAILS`. Configure Upstash and the admin allowlist in Vercel before
enabling the corresponding production flows.

## Scheduled jobs

The protected [feed refresh](./src/app/api/cron/feed-refresh/route.ts),
[hourly maintenance](./src/app/api/cron/hourly/route.ts), and
[daily cleanup](./src/app/api/cron/daily/route.ts) handlers require
`Authorization: Bearer ${CRON_SECRET}`. Set a random `CRON_SECRET` of at least
32 characters in `.env.local` and Vercel. The checked-in schedules run each job
once per day at a different UTC hour so they work on Vercel Hobby. Hobby allows
cron jobs at most once per day; Pro supports schedules as frequent as every
minute. On Pro, you can change the hourly route's schedule in `vercel.json` to
`0 * * * *`. Feed requests also rebuild queues with fewer than 20 candidates,
so a daily feed-refresh schedule still tops up active users on demand.

Run `pnpm dev`, set the same secret in the current PowerShell session, then
trigger each route locally with `curl.exe`:

```powershell
$env:CRON_SECRET = "<same value as .env.local>"
curl.exe -H "Authorization: Bearer $env:CRON_SECRET" http://localhost:3000/api/cron/feed-refresh
curl.exe -H "Authorization: Bearer $env:CRON_SECRET" http://localhost:3000/api/cron/hourly
curl.exe -H "Authorization: Bearer $env:CRON_SECRET" http://localhost:3000/api/cron/daily
```

Each route returns aggregate job counts and logs only the job name and counts;
the feed refresh uses a persisted cursor and bounded batches, while deletion
requests are retried safely.

## Email and password auth

1. In Supabase, open **Authentication → Providers → Email** and enable email
   and password sign-in. Turn **Confirm email** off so both new and existing
   unconfirmed accounts can sign in. Cherryy confirms new Supabase Auth users
   automatically but tracks optional purple-check verification separately on
   the profile. Disable the Google provider if it is currently enabled.
2. In **Authentication → URL Configuration**, set the Site URL to
   `https://www.cherryy.name.ng`. Add these Redirect URLs, replacing the
   preview pattern with your Vercel project/team:
   - `http://localhost:3000/auth/callback`
   - `https://*-<vercel-team>.vercel.app/auth/callback`
   - `https://www.cherryy.name.ng/auth/callback`
3. Set `NEXT_PUBLIC_APP_URL` to `http://localhost:3000` locally and
   `https://www.cherryy.name.ng` in Vercel. Set
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY`, and `DATABASE_URL` in `.env.local` and Vercel.
   Keep the service-role key server-only.
   To access `/admin`, set `ADMIN_EMAILS` to the exact email address used by
   each administrator to sign in. Separate multiple addresses with commas.
   Configure it for the relevant Vercel environment and redeploy after
   changing it.
4. In Resend, verify the sending domain and create an API key. Set
   `RESEND_API_KEY` and `EMAIL_FROM` in `.env.local` and Vercel to enable
   optional verification emails from the profile page. Resend is not required
   for signup, login, onboarding, or using Cherryy.
   If Resend returns a 403 despite a verified domain, confirm that the API key
   and domain are in the same Resend account or team, `EMAIL_FROM` uses the
   exact verified domain, and both variables are set for the active Vercel
   environment. Redeploy after changing environment variables.

After confirming the age gate, users create an account with an email address
and password. Cherryy creates a pending profile, signs the user in, and sends
them directly to onboarding. Completing onboarding and the server-side 18+
check, not email verification, unlocks the app. A signed-in user can request
an optional single-use, one-hour verification link from `/profile`; Resend
stores only a hash of the token and a successful verification adds the purple
check to the profile. `/api/me` returns the signed-in user's safe account and
onboarding state, including their own `emailVerified` status.

```powershell
pnpm db:generate
pnpm db:migrate
```

For production location choices, run these files in order in Supabase **SQL
Editor** after the schema exists. Each file is a separate query and is
idempotent, so it is safe to rerun:

1. `drizzle/supabase-location-seed.sql`
2. `drizzle/supabase-location-seed-regions-02.sql`
3. `drizzle/supabase-location-seed-regions-03.sql`
4. `drizzle/supabase-location-seed-cities-01.sql`
5. `drizzle/supabase-location-seed-cities-02.sql`
6. `drizzle/supabase-location-seed-cities-03.sql`
7. `drizzle/supabase-location-seed-cities-04.sql`

Together these add countries worldwide and every region in the source dataset.
They include all mapped cities for African countries, including Nigeria,
Ghana, South Africa, and Cameroon, plus up to five major cities for other
countries. African countries appear first in the picker; typing searches
worldwide. No direct database URL is needed.
After applying the seed files, reload the app to fetch the current region list.
The picker requests fresh region data; if a country is still missing regions,
verify all three region seed files ran against the same Supabase project used by
the deployment.

Only run database commands when the selected local or remote connection string
is explicit and verified. For production, set `DIRECT_URL` locally to the
confirmed Supabase direct connection string, review pending migrations and
confirm backup/PITR recovery before running `pnpm db:migrate`. Vercel builds
never run migrations. `pnpm db:seed-locations` remains available for local
development when a local database URL is configured.

## Checks

```powershell
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

This repository does not use GitHub Actions. Run typecheck, lint, tests, and
build locally before pushing; Vercel handles the build and deployment.
