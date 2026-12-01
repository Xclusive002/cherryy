# Production deployment runbook

This runbook configures staging and production infrastructure and the guarded
deployment pipeline. It does not create resources, run migrations, or deploy
anything by itself. Do not launch to users until the open cutover and
authorization items in [MIGRATION.md](./MIGRATION.md) are closed and the
production checklist below is approved.

## 1. Create Supabase staging and production

Use separate Supabase projects for `staging` and `production`, in the same
region as the Vercel functions. Supabase Branching can replace a separate
staging project if the team has that feature enabled, but keep production
isolated from preview data. Set a unique database password for each project
and store it only in the relevant secret manager.

For each project:

1. In **Database → Extensions**, enable PostGIS. Migration `0000` also creates
   the extension in the `extensions` schema; verify it is enabled before
   applying the migration set.
2. In **Project Settings → Database → Connection string**, copy both:
   - **Transaction pooler** to `DATABASE_URL` for application queries. Use
     port `6543` and the transaction pooler's username. The runtime config uses
     `prepare: false`.
   - **Direct connection** to the environment-specific GitHub Actions secret
     `SUPABASE_STAGING_DIRECT_URL` or `SUPABASE_PRODUCTION_DIRECT_URL`. Drizzle
     migrations use `DIRECT_URL`; do not put this migration-only credential
     into Vercel.
3. Configure Auth in **Authentication → Providers → Google**. Enable Google
   and add the OAuth client ID and client secret from Google Cloud.
4. Configure **Authentication → URL Configuration**:
   - Staging Site URL: `https://staging.cherryy.com`
   - Production Site URL: `https://YOUR_PRODUCTION_DOMAIN`
   - Add `http://localhost:3000/**`, `https://staging.cherryy.com/**`,
     `https://YOUR_PRODUCTION_DOMAIN/**`, and the exact Vercel preview wildcard
     for the project/team, for example
     `https://*-YOUR_VERCEL_TEAM.vercel.app/**`.
5. Apply the migration pipeline before accepting users. Migration `0003`
   creates or updates the private `photos` bucket with an 8 MB limit and
   `image/webp` allow-list. Verify in **Storage → Buckets** that `photos` is
   private. Never switch it to public. If you create it manually before
   migrations, use bucket ID/name `photos`, public access off, max file size
   `8388608`, and allowed MIME type `image/webp`.

Use a staging account and staging project for all initial sign-in tests. Do not
copy production profiles, images, refresh tokens, or chat messages into
staging.

## 2. Import and configure the Vercel project

1. In Vercel, choose **Add New → Project** and import
   `Xclusive002/cherryy`.
2. Set **Framework Preset** to **Next.js**, **Root Directory** to `./` (the
   repository root), **Node.js Version** to `24.x`, and build command to
   `pnpm build`. Keep the default install command and output directory.
3. In **Settings → Functions → Function Region**, select the region closest
   to the Supabase projects. Update `regions` in `vercel.json` to the
   corresponding Vercel region slug before merging; it currently says
   `iad1`.
4. Add `cherryy.com` (or the approved production hostname) and
   `staging.cherryy.com` under **Settings → Domains**. Follow the displayed DNS
   records and wait for HTTPS to become active. Set the staging domain to the
   stable preview alias used by the staging workflow.
5. In **Settings → Deployment Protection**, enable Vercel Authentication for
   Preview deployments. Keep production publicly reachable. For manual smoke
   tests against protected previews, create a Deployment Protection bypass
   secret and pass it to the smoke script through
   `VERCEL_PROTECTION_BYPASS`.
6. Prevent a push to `main` from bypassing the migration workflow:
   configure the Git production branch as a protected, non-updated branch
   (for example `vercel-release-only`) or disable automatic production
   deployments. The workflows below build an artifact, migrate, and only then
   deploy it with the Vercel CLI. Keep normal PR previews enabled.
7. Add Upstash Redis from **Storage → Marketplace → Upstash Redis**. Create a
   separate database for staging and production, in the same region where
   available. Connect each database to the corresponding Vercel environment
   and verify it supplies `UPSTASH_REDIS_REST_URL` and
   `UPSTASH_REDIS_REST_TOKEN`.
8. Enable **Web Analytics** and **Speed Insights** in the project dashboard.
   The Next.js root layout includes both Vercel SDK components, with dynamic
   chat/admin identifiers and query strings removed from telemetry URLs. Update
   the privacy notice to disclose this processing before enabling production
   collection. Verify data appears after a real staging or production visit.
9. In **Firewall → Rules**, create rate-limit rules grouped by client IP:
   - Path starts with `/api/auth/`: 30 requests per minute.
   - Path starts with `/api/geo/`: 60 requests per minute.

   Use the dashboard's rate-limit/block action for each rule. These are edge
   guardrails; retain the route-level Upstash limits as the application-level
   control. Review thresholds against legitimate traffic before tightening.

10. In **Logs → Settings**, choose the shortest retention period your plan
    supports that meets the incident-response requirement; 7 days is a
    reasonable initial setting. Never log emails, tokens, exact coordinates,
    or message bodies.
11. After the first deployment, open **Settings → Cron Jobs** and confirm the
    three routes from `vercel.json` appear. They are scheduled daily to work
    on Hobby. Vercel Hobby supports at most one run per day; Pro supports
    schedules down to every minute. On Pro, change `/api/cron/hourly` to
    `0 * * * *` if hourly execution is needed. Feed queues also top up on
    demand.

### Environment variables

In **Settings → Environment Variables**, set values separately for Development,
Preview, and Production. Use staging services for Development and Preview;
use production services only for Production. The names below correspond to
`.env.example`.

| Variable                         | Development / Preview                                                   | Production                                            |
| -------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`       | Staging project URL                                                     | Production project URL                                |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`  | Staging anon key                                                        | Production anon key                                   |
| `SUPABASE_SERVICE_ROLE_KEY`      | Staging service-role key; server-only                                   | Production service-role key; server-only              |
| `DATABASE_URL`                   | Staging transaction-pooler URL                                          | Production transaction-pooler URL                     |
| `DIRECT_URL`                     | Local `.env.local` and GitHub Actions only                              | Local `.env.local` and GitHub Actions only            |
| `UPSTASH_REDIS_REST_URL`         | Staging Redis REST URL                                                  | Production Redis REST URL                             |
| `UPSTASH_REDIS_REST_TOKEN`       | Staging Redis token                                                     | Production Redis token                                |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Staging widget site key                                                 | Production widget site key                            |
| `TURNSTILE_SECRET`               | Staging widget secret                                                   | Production widget secret                              |
| `RESEND_API_KEY`                 | Staging/test key, or omit to disable email                              | Production key                                        |
| `EMAIL_FROM`                     | Staging verified sender, or omit with email disabled                    | Production verified sender                            |
| `CRON_SECRET`                    | Unique random value, at least 32 characters                             | Different unique random value, at least 32 characters |
| `NEXT_PUBLIC_APP_URL`            | `http://localhost:3000` for Development; stable staging URL for Preview | Canonical production URL                              |
| `ADMIN_EMAILS`                   | Staging administrator addresses                                         | Approved production administrator addresses           |
| `BLOCKED_COUNTRIES`              | Empty or legally reviewed staging value                                 | Legally reviewed ISO country codes                    |
| `BLOCKED_COUNTRY_NOTICES`        | Optional staging JSON map                                               | Optional reviewed production JSON map                 |

`DIRECT_URL` is intentionally not required by the Vercel runtime; it is only
for Drizzle migrations. Keep it in local `.env.local` and the protected GitHub
environments, not in Vercel. Generate independent cron secrets with:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

For local development, pull the Development variables after linking the
project:

```powershell
pnpm dlx vercel@latest link
pnpm dlx vercel@latest env pull .env.local --environment=development
```

Review the pulled file locally, never commit it, and confirm it targets
staging.

## 3. Configure migration-gated CI deployments

The workflows in `.github/workflows/staging-deploy.yml` and
`.github/workflows/production-release.yml` use Drizzle's direct connection.
They build first, run `pnpm exec drizzle-kit migrate`, then deploy the
prebuilt artifact. No migration runs in `next build` or a Vercel build step.

In GitHub, create **Settings → Environments → `staging`** and
**`production`**. Add these environment secrets:

| GitHub environment | Required secrets                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------ |
| `staging`          | `SUPABASE_STAGING_DIRECT_URL`, `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `VERCEL_STAGING_DOMAIN` |
| `production`       | `SUPABASE_PRODUCTION_DIRECT_URL`, `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`                       |

Set required reviewers and any desired wait timer on the `production`
environment. In **Settings → Branches**, protect `main`, require the pull
request checks from `pr.yml`, and disallow direct pushes. A merge to `main`
then triggers the staging migration and deployment. Run the staging smoke test
before publishing a release.

To publish a production release from a tested commit on `main`, use PowerShell:

```powershell
git switch main
git pull --ff-only
$tag = "v1.0.0" # replace with the next release version
git tag -a $tag -m "Cherryy $tag"
git push origin $tag
gh release create $tag --generate-notes
```

The published GitHub Release triggers the production workflow. The workflow
checks that the tag commit is on `main`, builds with Production variables,
migrates the production database, and then runs
`vercel deploy --prebuilt --prod`. Approve the protected GitHub `production`
environment only after staging validation and release review.

Do not run `pnpm db:migrate` locally against shared databases. To intentionally
test a migration against staging outside the workflow, first verify the
destination, then use an approved staging direct URL:

```powershell
$env:DIRECT_URL = "<staging direct connection string>"
pnpm exec drizzle-kit migrate
Remove-Item Env:DIRECT_URL
```

Never use the production URL in a local shell. Migration SQL is in `drizzle/`;
review it and test rollback/forward-fix plans in staging before release.

## 4. Configure Google Cloud OAuth

1. In Google Cloud Console, select the OAuth project and configure the consent
   screen as **External** or the approved organization audience. Add the
   application name, support email, verified domain, homepage, privacy policy,
   and terms of service. Request only the basic `openid`, `email`, and `profile`
   scopes.
2. While the consent screen is in Testing, add staging test accounts. Before
   production sign-in, publish the consent screen and complete Google's
   verification steps if required for the chosen audience.
3. Create or edit a Web OAuth client. Add the following as **Authorized
   redirect URIs** (not the app's `/auth/callback` path):

   ```text
   https://STAGING_PROJECT_REF.supabase.co/auth/v1/callback
   https://PRODUCTION_PROJECT_REF.supabase.co/auth/v1/callback
   ```

4. In both Supabase projects, enable Google under **Authentication →
   Providers**, and enter the same approved client ID and client secret.
5. Recheck each Supabase project's Site URL and redirect allow-list from step 1.
   The app callback is `/auth/callback`; Supabase must permit each exact
   staging, production, localhost, and selected Vercel preview return URL.

## 5. Turnstile, firewall, analytics, logs, and cron checks

Create separate Cloudflare Turnstile widgets for staging and production. Add
only the matching hostnames to each widget. Put the site key in
`NEXT_PUBLIC_TURNSTILE_SITE_KEY` and the secret in `TURNSTILE_SECRET` for that
environment. Do not use test keys in Production.

Before opening production traffic, verify:

- The Vercel Firewall rules match `/api/auth/*` and `/api/geo/*`; Upstash is
  connected independently in both environments.
- Web Analytics and Speed Insights are enabled in Vercel and their SDK
  components are present in the root layout.
- Log retention is set, and application logs contain no PII.
- All three cron routes appear in the Vercel dashboard. `CRON_SECRET` is set
  separately in each Vercel environment.
- Production OAuth works with a verified test account and a verified 18+
  onboarding flow.
- Supabase Storage reports the `photos` bucket as private and signed URLs
  expire as expected.
- Country restrictions and their notices have completed legal review.

## 6. Smoke tests

After deploying to staging, obtain a one-hour signed URL for an approved test
photo while signed in. Do not paste it into tickets or CI logs. If Preview
Deployment Protection is enabled, set its automation bypass token in
`VERCEL_PROTECTION_BYPASS` for the duration of the test.

Run the smoke script from PowerShell. It checks `/api/health`, verifies that
Supabase starts the Google OAuth redirect, fetches the supplied signed photo,
and confirms the cron endpoint rejects a request without a bearer secret:

```powershell
$base = "https://staging.cherryy.com"
$supabase = "https://STAGING_PROJECT_REF.supabase.co"
$anonKey = Read-Host "Staging Supabase anon key"
$photoUrl = Read-Host "One-hour signed URL for an approved staging photo"
.\scripts\smoke-test.ps1 `
  -BaseUrl $base `
  -SupabaseUrl $supabase `
  -SupabaseAnonKey $anonKey `
  -PhotoSignedUrl $photoUrl
Remove-Variable anonKey, photoUrl
```

Expected output is four `PASS` lines. Repeat against the production domain only
after release approval, using a production test account and photo.

Validate the workflow YAML locally without running deployments or migrations:

```powershell
python -m pip install yamllint
python -m yamllint -d relaxed .github/workflows/staging-deploy.yml .github/workflows/production-release.yml
```

## 7. Rollback

### Application rollback

In **Vercel → Deployments**, select the last known-good Production deployment
and choose **Promote to Production** or **Instant Rollback**. Confirm the
production domain points to the restored deployment, then run the health and
login smoke tests. Vercel rollback changes application code, not database
state.

### Migration rollback

Drizzle does not automatically reverse an applied migration. Before each
production release, take or verify a Supabase backup/PITR recovery point and
review the migration SQL. Prefer additive, backward-compatible migrations so
the previous application deployment continues to work.

If a migration fails before completing, inspect its exact error and the
`drizzle.__drizzle_migrations` history before retrying. Do not manually edit
migration history or run a guessed down-migration. If an applied migration
causes a problem:

1. Stop further production releases and pause affected writes if data integrity
   is at risk.
2. Roll back the Vercel deployment if the previous code remains compatible.
3. For a schema defect, prepare and test a corrective forward migration in
   staging. For data corruption, involve the database owner and use the
   approved Supabase PITR/restore plan; restoring can discard writes made after
   the recovery point.
4. Re-run health, auth, photo, chat, and cron checks before resuming releases.

Never drop production data or reverse a migration without an approved backup,
impact assessment, and recovery plan.
