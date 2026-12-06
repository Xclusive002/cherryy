# Direct deployment

This project uses Vercel's Git integration for direct deployments from GitHub.
Pushes to the configured production branch build and deploy on Vercel. This
repository does not use GitHub Actions. Database migrations are separate and
must be applied manually before deploying code that depends on them.

## 1. Set up Supabase

1. Create one Supabase project and enable PostGIS under **Database →
   Extensions**.
2. In **Project Settings → Database → Connection string**, copy:
   - The transaction pooler URL (port `6543`) for Vercel's `DATABASE_URL`.
   - The direct connection URL for `DIRECT_URL`. Use it locally to run Drizzle
     migrations; do not add it to Vercel or commit it.
3. Under **Authentication → Providers → Email**, enable email/password auth
   and turn **Confirm email** off. This lets existing unconfirmed accounts
   sign in as well as new users. Cherryy autoconfirms the Supabase Auth user
   at signup and tracks optional profile email verification separately.
   Disable the Google provider if it is currently enabled.
4. In **Authentication → URL Configuration**, set the Site URL to
   `https://www.cherryy.name.ng`. Add these Redirect URLs:
   - `http://localhost:3000/auth/callback`
   - `https://*-YOUR_TEAM.vercel.app/auth/callback`
   - `https://www.cherryy.name.ng/auth/callback`
5. In Sendly, verify the sending domain and create a server-side API key with
   the `messages:send` permission. Add Sendly's DNS records at the provider
   used by the domain's active nameservers. Set `SENDLY_API_KEY` and
   `EMAIL_FROM` in Vercel using a sender address on the verified domain to
   enable optional profile verification and generic chat notifications.
   Sendly is not needed for signup or login; no Supabase confirmation email
   template or SMTP setup is used.
6. Keep the `photos` Storage bucket private. The migration creates/configures
   this bucket; verify it is private in **Storage → Buckets** after the first
   deployment.

## 2. Create the Vercel project

1. In Vercel, choose **Add New → Project** and import
   `Xclusive002/cherryy`.
2. Set **Framework Preset** to **Next.js**, **Root Directory** to `./`,
   **Node.js Version** to `24.x`, and build command to `pnpm build`.
3. Set the Function Region near your Supabase project. Update the `regions`
   value in `vercel.json` if `iad1` is not appropriate.
4. Add your custom domain if you have one and follow Vercel's DNS instructions.
5. Add the values from `.env.example` to Vercel's **Production** environment.
   Use values for your one Supabase project. Do not set `DIRECT_URL` in Vercel;
   the runtime uses `DATABASE_URL`.
6. Connect Upstash Redis and set `UPSTASH_REDIS_REST_URL` and
   `UPSTASH_REDIS_REST_TOKEN`. Sendly's `SENDLY_API_KEY` and `EMAIL_FROM` are
   optional and enable profile email verification.
7. In **Settings → Git**, connect `Xclusive002/cherryy` and set `main` as the
   Production Branch. Keep automatic Git deployments enabled. Vercel creates a
   production deployment for pushes to `main` and Preview deployments for
   other branches and pull requests.

## 3. Deploy directly from GitHub

After connecting the repository, pushing to `main` is enough to trigger a
Vercel Production deployment. No GitHub Actions secrets, workflow runs, or
manual Vercel CLI deploy are needed. Set all runtime environment variables in
Vercel's Production environment, and add Preview values if Preview deployments
need to access Supabase or other services.

If GitHub branch protection requires status checks from the removed Actions
workflows, remove those required checks in the repository's branch protection
settings.

## 4. Apply database migrations

Vercel Git deployments do not apply Drizzle migrations. Before deploying code
that depends on a schema change, review the SQL under `drizzle/`, confirm the
Supabase project and direct database connection, and take a backup or verify
PITR recovery. Set `DIRECT_URL` in your local PowerShell session to the
Supabase **direct** connection string, then run:

```powershell
pnpm db:migrate
Remove-Item Env:DIRECT_URL
```

This applies pending migrations and records them in Drizzle's migration
history. Apply migrations before the related code reaches production. For the
current signup fix, migration `0009_profile_email_verification.sql` must be
applied before retrying signup.

If `public.profiles` does not exist, the database is missing the base schema;
do not apply migration 0009 by itself. For a fresh Supabase project, open
`drizzle/supabase-bootstrap.sql`, copy its full contents into the production
project's **SQL Editor**, and run it once. The script applies migrations
0000-0009 in order and records them in Drizzle's migration history. It stops
if it detects the base Cherryy schema, so do not use it to update an existing
database.

After the schema exists, run each of these files as a separate query in the
production project's **Supabase SQL Editor**, in this order. Do not rerun the
schema bootstrap. The seed files are idempotent and do not need `DIRECT_URL`:

1. `drizzle/supabase-location-seed.sql`
2. `drizzle/supabase-location-seed-regions-02.sql`
3. `drizzle/supabase-location-seed-regions-03.sql`
4. `drizzle/supabase-location-seed-cities-01.sql`
5. `drizzle/supabase-location-seed-cities-02.sql`
6. `drizzle/supabase-location-seed-cities-03.sql`
7. `drizzle/supabase-location-seed-cities-04.sql`

This adds worldwide country and region choices, all mapped cities for African
countries, and up to five major cities for other countries. Nigeria is first in
the picker; typing searches worldwide. The local
`pnpm db:seed-locations` command remains optional for local development.

To set up local development variables after linking the project:

```powershell
pnpm dlx vercel@latest link
pnpm dlx vercel@latest env pull .env.local --environment=development
```

Keep `.env.local` private and never commit it.

## 5. Configure email auth and operational settings

1. Set `NEXT_PUBLIC_APP_URL` to `https://www.cherryy.name.ng` in Vercel
   Production and `http://localhost:3000` for local development. Keep the
   Supabase email provider enabled and **Confirm email** off.
2. Set a random `CRON_SECRET` of at least 32 characters in Vercel Production.
   Confirm the cron routes in **Settings → Cron Jobs** after deployment.
   Hobby schedules can run once per day; Pro supports schedules down to every
   minute. Feed queues also top up on demand.
3. Configure Vercel Firewall rate limits for `/api/auth/*` and `/api/geo/*`,
   review log retention, and enable Analytics/Speed Insights only after the
   privacy notice is ready.
4. Review `BLOCKED_COUNTRIES` and its notices with legal counsel before using
   country restrictions.

## 6. Smoke test and rollback

After deployment, run the smoke test from PowerShell with a signed URL for an
approved test photo:

```powershell
$base = "https://YOUR_CUSTOM_DOMAIN"
$photoUrl = Read-Host "One-hour signed URL for an approved photo"
.\scripts\smoke-test.ps1 `
  -BaseUrl $base `
  -PhotoSignedUrl $photoUrl
Remove-Variable photoUrl
```

The script checks health, that the email signup endpoint validates its input,
signed-photo fetching, and cron authentication rejection.

To roll back application code, select the last known-good deployment in
**Vercel → Deployments** and choose **Instant Rollback**. This does not reverse
database migrations. Drizzle migrations are forward-only; review migration SQL
and confirm a Supabase backup/PITR recovery point before deployment. For a bad
migration, prefer a tested corrective migration rather than editing migration
history or guessing a rollback.
