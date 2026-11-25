# Cherry production deployment

This runbook prepares independent staging and production environments. The
commands below are examples for the Wrangler version pinned by this project.
Replace `YOUR_ACCOUNT`, `YOUR_DOMAIN`, and all `TODO-*` values with your own
values. No Cloudflare resources are created by this document or by preparing
these files.

## 1. Create Cloudflare resources

Run these commands from the repository root after authenticating Wrangler with
the intended Cloudflare account. They create separate resources for staging
and production:

```powershell
pnpm exec wrangler d1 create cherry-db-staging
pnpm exec wrangler d1 create cherry-db-production

pnpm exec wrangler r2 bucket create cherry-media-staging
pnpm exec wrangler r2 bucket create cherry-media-production

pnpm exec wrangler kv namespace create cherry-cache-staging
pnpm exec wrangler kv namespace create cherry-cache-production

pnpm exec wrangler queues create cherry-jobs-staging
pnpm exec wrangler queues create cherry-jobs-staging-dlq
pnpm exec wrangler queues create cherry-jobs-production
pnpm exec wrangler queues create cherry-jobs-production-dlq
```

Copy the IDs printed by the D1 and KV commands into
[wrangler.jsonc](./wrangler.jsonc):

| Resource                   | `wrangler.jsonc` field                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------- |
| Staging D1 ID              | `env.staging.d1_databases[0].database_id`                                                             |
| Production D1 ID           | `env.production.d1_databases[0].database_id`                                                          |
| Staging KV namespace ID    | `env.staging.kv_namespaces[0].id`                                                                     |
| Production KV namespace ID | `env.production.kv_namespaces[0].id`                                                                  |
| Staging R2 bucket          | `env.staging.r2_buckets[0].bucket_name` must be `cherry-media-staging`                                |
| Production R2 bucket       | `env.production.r2_buckets[0].bucket_name` must be `cherry-media-production`                          |
| Staging queue and DLQ      | `env.staging.queues.producers[0].queue` and `env.staging.queues.consumers[0].dead_letter_queue`       |
| Production queue and DLQ   | `env.production.queues.producers[0].queue` and `env.production.queues.consumers[0].dead_letter_queue` |

Keep the staging and production D1, KV, R2, and queue values separate. The
top-level bindings are for local development; production deploys use
`--env production`. Do not deploy while any production or staging field still
contains a `TODO-*` placeholder.

`ChatRoom` is a Durable Object class. Wrangler creates/updates its namespace
through the existing `migrations` declaration when each Worker environment is
first deployed; there is no separate namespace-create command.

## 2. Apply migrations and seed locations

Apply the schema migrations to each remote D1 database before the first
deployment:

```powershell
pnpm exec wrangler d1 migrations apply cherry-db-staging --remote --env staging
pnpm exec wrangler d1 migrations apply cherry-db-production --remote --env production
```

The current [seed-locations.sql](./scripts/seed-locations.sql) is a small
bootstrap sample containing only Los Angeles, California. It deliberately does
not add demo users, and it is **not** a global location catalogue. Before
production launch, replace or extend it with the approved, licensed worldwide
country/state/city dataset used by the product. Do not treat the sample as
production-ready location coverage.

For staging bootstrap, the exact remote seed command is:

```powershell
pnpm exec wrangler d1 execute cherry-db-staging --remote --env staging --file scripts/seed-locations.sql
```

After replacing the sample SQL with the complete approved catalogue, use this
command to seed production:

```powershell
pnpm exec wrangler d1 execute cherry-db-production --remote --env production --file scripts/seed-locations.sql
```

The old [seed.sql](./scripts/seed.sql) also inserts synthetic user accounts.
Never run it against production.

## 3. Configure runtime secrets

Create a different strong `SESSION_SECRET` for each environment. Generate a
32-byte value locally and paste it into Wrangler's secure prompt; do not put
the generated value in source control or a shell command history:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Set the following secrets once for staging and again with the production
credentials and canonical production URL. Wrangler prompts for each value:

```powershell
# Staging
pnpm exec wrangler secret put GOOGLE_CLIENT_ID --env staging
pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET --env staging
pnpm exec wrangler secret put SESSION_SECRET --env staging
pnpm exec wrangler secret put TURNSTILE_SECRET --env staging
pnpm exec wrangler secret put TURNSTILE_SITE_KEY --env staging
pnpm exec wrangler secret put RESEND_API_KEY --env staging
pnpm exec wrangler secret put ADMIN_EMAILS --env staging
pnpm exec wrangler secret put APP_URL --env staging
pnpm exec wrangler secret put EMAIL_FROM --env staging

# Production
pnpm exec wrangler secret put GOOGLE_CLIENT_ID --env production
pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET --env production
pnpm exec wrangler secret put SESSION_SECRET --env production
pnpm exec wrangler secret put TURNSTILE_SECRET --env production
pnpm exec wrangler secret put TURNSTILE_SITE_KEY --env production
pnpm exec wrangler secret put RESEND_API_KEY --env production
pnpm exec wrangler secret put ADMIN_EMAILS --env production
pnpm exec wrangler secret put APP_URL --env production
pnpm exec wrangler secret put EMAIL_FROM --env production
```

Use the full canonical origins, with no trailing slash, for `APP_URL`, for
example `https://staging.YOUR_DOMAIN` and `https://YOUR_DOMAIN`. `EMAIL_FROM`
must be a sender verified by Resend. `ADMIN_EMAILS` is a comma-separated
allowlist. `TURNSTILE_SITE_KEY` is a public widget key, not a credential, but
the Worker reads it from its environment and returns it to the client.

Set other reviewed product configuration (such as `BLOCKED_COUNTRIES` and
`BLOCKED_COUNTRY_NOTICES`) separately for each environment. The blocked-country
list and notices require legal review.

## 4. Configure domains and Google OAuth

1. In Cloudflare, open **Workers & Pages**, select `cherry-staging`, then
   **Settings → Domains & Routes → Add → Custom Domain**. Add
   `staging.YOUR_DOMAIN`. Repeat for `cherry-production` and `YOUR_DOMAIN`
   (or your chosen production hostname). Cloudflare provisions the DNS record
   and certificate. If using a Worker route instead, add the proxied route
   `YOUR_DOMAIN/*` to the corresponding Worker and ensure DNS is proxied.
2. Confirm `APP_URL` exactly matches each hostname and scheme.
3. In Google Cloud Console, configure the OAuth consent screen (External
   audience for a public service, required support/developer contact, and
   `openid`, `email`, `profile` scopes). Publish the consent screen before
   accepting public production users.
4. In the Google OAuth Web client, add these exact authorized redirect URIs:

   ```text
   https://staging.YOUR_DOMAIN/api/auth/google/callback
   https://YOUR_DOMAIN/api/auth/google/callback
   ```

   The production value must match the canonical `APP_URL` host exactly.
   Never use a wildcard or HTTP production callback.

## 5. Cloudflare edge and storage settings

Apply these settings to both hostnames, reviewing staging behavior before
production:

1. **WAF managed rules:** enable Cloudflare Managed Rules and OWASP Core Rules.
   Start with logging or a staging rollout, review false positives, then block
   confirmed malicious traffic. Exclude only specific rules that demonstrably
   break the app; do not disable the entire managed ruleset.
2. **Auth rate limiting:** create a rate-limiting rule scoped to the hostname
   and URI path `/api/auth/*`, keyed by source IP. A conservative starting
   point is 20 requests per minute with a one-minute mitigation period. Test
   Google callback retries and shared-network users before enforcing in
   production. The Worker has its own auth rate limit as well.
3. **Bot Fight Mode:** enable it for the zone and verify Turnstile, Google OAuth
   callbacks, API requests, and chat WebSockets from staging before production.
4. **Turnstile:** create a widget for each hostname, allow only the matching
   hostname, then store its site key and secret in the corresponding Worker
   environment as shown above. Never reuse test keys in production.
5. **Cloudflare Web Analytics:** add the production and staging hostnames as
   sites in **Analytics & Logs → Web Analytics**, then add the generated
   beacon snippet to the client HTML entry point. Check that the snippet uses
   the intended site's token and does not include personal or profile data.
6. **Cloudflare Access:** create an Access self-hosted application for
   `YOUR_DOMAIN/admin*` (and staging equivalent), allowing only staff
   identities. Keep the Worker’s per-request admin checks enabled; Access is
   an additional perimeter, not authorization replacement. If protecting
   `/api/admin/*` with Access too, test the browser/API session flow together.
7. **Always HTTPS:** enable **Always Use HTTPS** and **Automatic HTTPS
   Rewrites** for the zone. Confirm the canonical host redirects to HTTPS.
8. **Private R2:** keep public `r2.dev` access disabled and do not attach a
   public custom domain to either media bucket. Photos are served through
   authenticated Worker routes, which check the viewer's session and profile
   visibility and return private/no-store responses. Do not introduce public
   object URLs or shared cache keys; if a future feature needs unauthenticated
   delivery, implement and review short-lived, narrowly scoped signed URLs
   before enabling it.

## 6. GitHub Actions deployment

The [deploy workflow](./.github/workflows/deploy.yml) runs checks and builds
before deploying. It applies remote D1 migrations before each Worker deploy:

- Pushes to `main` deploy to staging.
- A pushed `v*` tag deploys that tagged commit to production.

In GitHub, create **staging** and **production** Environments. Add
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as environment secrets for
both. Give the API token only the Workers Scripts, D1, and required resource
permissions for these environments (Workers Scripts Edit, D1 Edit, Workers KV
Storage Edit, R2 Storage Edit, Queues Edit, and account read access where
Wrangler requires it). Configure required reviewers on the
production Environment so a tag cannot silently publish production.

Once resource IDs and secrets are configured, promote a commit as follows:

```powershell
git checkout main
git pull --ff-only
git tag v1.0.0
git push origin v1.0.0
```

The tag should point to a commit that has already passed staging smoke tests.
The deployment workflow does not seed location data on every release.

## 7. Smoke test

After deployment, obtain a fresh Turnstile token from the deployed login page.
Run the smoke test with Node 24 and that one-use token:

```powershell
$env:TURNSTILE_TOKEN = "PASTE_FRESH_TURNSTILE_TOKEN"
node scripts/smoke-test.mjs https://YOUR_DOMAIN
Remove-Item Env:TURNSTILE_TOKEN
```

The script checks `/api/health`, submits the real Turnstile-gated
`POST /api/auth/google` start request, verifies the returned Google OAuth
authorization URL and PKCE parameters, and checks that signed-state and
code-verifier cookies are `HttpOnly`, `Secure`, and `SameSite=Lax`. It does not
complete Google sign-in or access account data.

Run it first against `https://staging.YOUR_DOMAIN`, then production. Also
manually complete a staging Google sign-in, onboarding, photo moderation,
match, and chat flow before public launch.

## 8. Rollback and recovery

1. Pause the next deployment and record the failing release tag and Worker
   version in Cloudflare **Workers & Pages → Deployments**.
2. Roll back the Worker version from that Deployments screen, or use Wrangler
   after identifying the last known-good version:

   ```powershell
   pnpm exec wrangler deployments list --env production
   pnpm exec wrangler rollback VERSION_ID --env production
   ```

   Use `--env staging` for a staging rollback. Re-run the smoke test.

3. Worker rollback does not roll back D1 migrations, queue contents, or
   Durable Object storage. Keep schema changes backward-compatible with both
   the old and new Worker versions. Prefer a forward fix for a migration
   problem; restore D1 from Cloudflare D1 Time Travel only after reviewing the
   data-loss window and coordinating a write pause.
4. Do not delete or recreate a queue, D1 database, R2 bucket, KV namespace, or
   Durable Object migration to roll back an application release. Preserve
   failed queue messages in the configured DLQ and inspect/replay only after
   correcting the consumer.
