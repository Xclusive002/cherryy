# Cherry production deployment

This runbook prepares independent staging and production environments. The
commands below are examples for the Wrangler version pinned by this project.
Replace `YOUR_ACCOUNT`, `YOUR_DOMAIN`, and all `TODO-*` values with your own
values. No Cloudflare resources are created by this document or by preparing
these files.

## Do these steps in order

1. Install Node.js 24 and prepare the repo in section 0.
2. Create Cloudflare resources and fill in the IDs in section 1.
3. Apply migrations in section 2. Do not use the Los Angeles-only sample for a
   public launch.
4. Configure GitHub Actions credentials and push the config to `main` using
   section 7. That first successful workflow creates the staging Worker.
5. Attach the staging domain in section 4. Create the staging Turnstile widget,
   then return to section 3 to set its runtime secrets. Configure Google OAuth
   in section 5 and test the full staging flow.
6. Review and seed the global location catalogue in section 2. Verify staging
   before seeding production.
7. Prepare production Google OAuth and Turnstile widgets, then create the
   production GitHub environment and required reviewers in section 7. Push a
   version tag to create the production Worker.
8. After that first production deploy, set production runtime secrets in
   section 3 and attach its custom domain in section 4.
9. Finish the Cloudflare security settings and run the smoke test in sections
   6 and 8.

Do not go live with the sample Los Angeles-only location seed. The automated
deploy workflow cannot substitute for your Cloudflare IDs, secrets, OAuth
configuration, location-data review, or staging test.

### 0. Get the code and prepare your terminal

Install Node.js 24, then open PowerShell and run:

```powershell
git clone https://github.com/Xclusive002/cherryy.git
Set-Location .\cherryy
npm install --global pnpm@10
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
```

If you already cloned the repo, run `git pull --ff-only` inside it instead of
cloning again. Use the `main` branch for staging.

### What Turnstile is

Turnstile is Cloudflare's bot-check widget service. It is part of your
Cloudflare account, not a separate website or account you need to sign up for.
The Cherry client displays the widget; the Worker checks its one-use token
server-side before starting Google sign-in or completing onboarding. See
Cloudflare's [Turnstile setup guide](https://developers.cloudflare.com/turnstile/get-started/)
and [widget instructions](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/).

For each environment, in the Cloudflare dashboard:

1. Sign in at [dash.cloudflare.com](https://dash.cloudflare.com/) and select
   **Turnstile** in the account navigation (or open
   [Turnstile](https://dash.cloudflare.com/?to=/:account/turnstile)).
2. Select **Add widget**. Name one `Cherry staging` and the other
   `Cherry production`.
3. Add only the hostname that widget is for, such as `staging.YOUR_DOMAIN` or
   `YOUR_DOMAIN`. Do not include `https://`, paths, or wildcards.
4. Choose **Managed** mode. Choose the region where your visitors will use the
   service; Cloudflare says the region cannot be changed after widget creation.
5. Create the widget and copy both values. The **site key** is the public
   widget identifier. The **secret key** must remain private.
6. Set the staging widget's site key and secret as
   `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` in the staging commands below.
   Repeat with the production widget's pair and `--env production`. The site
   key is stored as a Worker secret here for simple environment setup; it is
   returned to the client by the Worker. Never put the secret key in client
   code, GitHub source, or a committed file.

Each environment must use a widget that allows its deployed hostname. If you
change the hostname later, update the widget's allowed hostnames and the
matching Google redirect URI too.

## 1. Create Cloudflare resources

Install project dependencies, log into the Cloudflare account that owns the
domain, and verify which account Wrangler will use:

```powershell
pnpm install --frozen-lockfile
pnpm exec wrangler login
pnpm exec wrangler whoami
```

Then run the following from the repository root. They create separate
resources for staging and production:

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
not add demo users, and it is **not** a global location catalogue. For a test
staging environment only, the sample can be applied with:

```powershell
pnpm exec wrangler d1 execute cherry-db-staging --remote --env staging --file scripts/seed-locations.sql
```

For the full country/state/city catalogue, the repository includes
[seed-locations.ts](./scripts/seed-locations.ts). It downloads the
countries-states-cities dataset, transforms it, and submits batched SQL to the
selected D1 database. The source data is covered by the Open Database License;
review its current terms, attribution, completeness, and suitability for your
launch before importing it. The importer downloads the upstream `master`
version, so review the script's source URL and pin an approved dataset revision
before relying on reproducible production data. Use staging first:

```powershell
pnpm run seed:locations -- --remote --env=staging
```

Only after you have verified staging and approved the data source, seed
production:

```powershell
pnpm run seed:locations -- --remote --env=production
```

These commands have real effects: they download location data and write it into
the selected **remote** database. Do not run them until you have checked the
selected environment and reviewed the source dataset. The importer refuses a
remote run without an explicit environment or database. The old
[seed.sql](./scripts/seed.sql) inserts synthetic user accounts; never run it
against staging with real users or production.

## 3. Configure runtime secrets

First deploy the Worker so it exists, then run these commands from the project
folder. If `wrangler secret put` says the Worker does not exist, finish the
first staging deploy in section 4 and retry. Repeat for production after its
first tag deployment. Wrangler asks for each value interactively; paste the
value when prompted. These commands do not show the secret in the command line.

Create a different strong `SESSION_SECRET` for each environment. Generate a
32-byte value locally and paste it into Wrangler's secure prompt; do not put
the generated value in source control or a shell command history:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Set these for staging after its first deploy. Set production values after the
first production tag deploy has created that Worker. Use the corresponding
environment's credentials and canonical URL; Wrangler prompts for each value:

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

## 4. Deploy staging once, then connect its domain

The workflow deploys staging on pushes to `main`. It needs the repository's
Cloudflare GitHub secrets first (see section 7), and `wrangler.jsonc` must
already contain real staging resource IDs. Since the repository was already
pushed, open GitHub → **Actions** → **Deploy Cherry** and rerun the latest
`main` run after setup. If this is a new commit, pushing it to `main` also
starts the staging workflow.

The first successful deployment creates the `cherry-staging` Worker. It may
initially be available at its `workers.dev` address. To attach the real
hostname:

1. Make sure the domain is active in Cloudflare DNS. If the domain is
   registered elsewhere, change its nameservers at the registrar to the
   Cloudflare nameservers shown for the zone and wait for activation.
2. In Cloudflare, open **Workers & Pages**, select `cherry-staging`, then
   **Settings → Domains & Routes → Add → Custom Domain**.
3. Enter `staging.YOUR_DOMAIN` and select **Add Custom Domain**. Cloudflare
   creates the DNS record and certificate. Current instructions are in
   [Cloudflare Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).
4. Repeat for production only after the production Worker has been deployed.
   Enter `YOUR_DOMAIN` on `cherry-production` (or use your chosen production
   hostname).
5. Do not manually create a competing DNS record for the same hostname. A
   Worker Custom Domain sends all paths on that hostname to the Worker.

You can deploy initially without a custom domain to create the Worker. Add
runtime secrets after that first deploy if Wrangler says the script does not
exist yet. Until the secrets and hostname are configured, authentication is
expected not to work.

## 5. Configure Google sign-in

Do this for staging before testing sign-in, and for production before inviting
users:

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create
   or choose a Google Cloud project.
2. Open **Google Auth Platform → Branding**. Add the public app name, support
   email, and developer contact email.
3. Open **Audience**. Select **External** for a public app. During setup, add
   your testers as test users. Publish the consent screen before public launch.
4. Open **Data Access** and request only `openid`, `email`, and `profile`.
5. Open **Clients → Create client → Web application**. Add the exact
   authorized redirect URI(s):

   ```text
   https://staging.YOUR_DOMAIN/api/auth/google/callback
   https://YOUR_DOMAIN/api/auth/google/callback
   ```

   The production URI must use exactly the hostname stored in production
   `APP_URL`; no wildcard, trailing slash, or HTTP production URI. You can add
   both redirect URIs to one Web client, or keep distinct staging and
   production clients.

6. Copy the Web client ID and secret. When running `wrangler secret put`, use
   the corresponding staging or production values.
7. After saving `APP_URL`, test sign-in from that exact hostname. Google rejects
   callback URLs that do not exactly match the registered URI.

## 6. Cloudflare edge and storage settings

Apply these settings to both hostnames, reviewing staging behavior before
production:

1. **WAF managed rules:** in the Cloudflare dashboard select the zone, then
   **Security → WAF → Managed rules**. Enable Cloudflare Managed Rules and the
   OWASP Core Ruleset if included in your plan. Start by observing on staging,
   review false positives, then block confirmed malicious traffic. Do not
   disable the full ruleset to work around one false positive.
2. **Auth rate limiting:** open **Security → WAF → Rate limiting rules** and
   create a rule for each host where the URI path starts with `/api/auth/`.
   Key it by source IP. A conservative starting point is 20 requests per
   minute with a one-minute mitigation period. Test Google callback retries
   and shared-network users in staging before production enforcement. The
   Worker also has its own auth rate limit.
3. **Bot Fight Mode:** open **Security → Bots** (the exact menu label can vary
   by plan) and enable Bot Fight Mode for the zone. Verify Turnstile, Google
   callbacks, API calls, and chat WebSockets from staging before production.
4. **Turnstile:** create one widget per deployed hostname using the dashboard
   steps above, allow only the matching hostname, and use that widget's two
   keys only in its matching Worker environment. Never reuse test keys in
   production.
5. **Cloudflare Web Analytics:** open **Analytics & Logs → Web Analytics**, add
   each hostname as a site, and copy its beacon snippet. This final step needs
   a code change: add the chosen site's snippet to `index.html`, then commit,
   push, and deploy. Do not put profile, location, or other personal data in
   analytics events. If you do not want to make that code change yet, skip
   Web Analytics; it is not automatically installed by this repository.
6. **Cloudflare Access:** create an Access self-hosted application for
   `YOUR_DOMAIN/admin*` (and staging equivalent), allowing only staff
   identities. Keep the Worker’s per-request admin checks enabled; Access is
   an additional perimeter, not authorization replacement. If protecting
   `/api/admin/*` with Access too, test the browser/API session flow together.
7. **Always HTTPS:** enable **Always Use HTTPS** and **Automatic HTTPS
   Rewrites** for the zone. Confirm the canonical host redirects to HTTPS.
8. **Private R2:** in **R2 → your bucket → Settings**, keep public `r2.dev`
   access disabled; do not attach a public custom domain to either media
   bucket. Photos are served through authenticated Worker routes, which check
   the viewer's session and profile visibility and return private/no-store
   responses. Do not create public object URLs or shared cache keys. If a
   future feature needs unauthenticated delivery, review a short-lived,
   narrowly scoped signed-URL design before enabling it.

## 7. GitHub Actions deployment

The [deploy workflow](./.github/workflows/deploy.yml) runs checks and builds
before deploying. It applies remote D1 migrations before each Worker deploy:

- Pushes to `main` deploy to staging.
- A pushed `v*` tag deploys that tagged commit to production.

Before the workflow can deploy:

1. In Cloudflare, open **Manage Account → Account API tokens → Create Token**.
   Create a custom token with only the permissions required to deploy Workers
   and access the app's D1, KV, R2, and Queues resources. Cloudflare may require
   account read access for Wrangler. Copy the token once; do not put it in the
   repository.
2. Find your Cloudflare Account ID in the account's **Workers & Pages** overview
   or account details.
3. In GitHub, open the repository → **Settings → Environments**. Create an
   environment named `staging` and another named `production`.
4. In each environment, add these as **Environment secrets**:
   `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. They must be added to
   both because each deploy job uses its matching environment.
5. On the `production` Environment, add required reviewers so a release tag
   waits for your approval.
6. On your computer, edit `wrangler.jsonc` to replace the staging and
   production D1/KV TODO IDs. Save the file, then commit and push the config:

   ```powershell
   git checkout main
   git pull --ff-only
   git add wrangler.jsonc
   git commit -m "Configure Cloudflare resource IDs"
   git push origin main
   ```

7. Open the repository's **Actions** tab, select **Deploy Cherry**, and watch
   the newest run. If it failed before you added the environment secrets or
   resource IDs, open that run and select **Re-run jobs** after correcting the
   setup. A green run means the staging Worker was deployed, not that sign-in
   or the custom domain is configured; continue with sections 3–6.

The Workflow deploys code; the `GOOGLE_*`, `TURNSTILE_*`, `SESSION_SECRET`,
`APP_URL`, `ADMIN_EMAILS`, and email-provider secrets are **Worker runtime
secrets**, set separately using `wrangler secret put` in section 3. Do not
confuse those with the two GitHub Actions deployment secrets.

For Resend email delivery, create a Resend account, verify a sender domain,
create an API key, and use its value for `RESEND_API_KEY`; use a verified sender
address for `EMAIL_FROM`. Without these, match/message email notices and emailed
data-export links will not work.

Once staging has passed its smoke test and production OAuth/widget settings
are prepared, promote the tested commit as follows. The first production
deployment creates the Worker; immediately afterward, return to section 3 to
set its runtime secrets and section 4 to attach the production domain.

```powershell
git checkout main
git pull --ff-only
git tag v1.0.0
git push origin v1.0.0
```

The tag should point to a commit that has already passed staging smoke tests.
The deployment workflow does not seed location data on every release.

## 8. Smoke test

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

## 9. Rollback and recovery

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
