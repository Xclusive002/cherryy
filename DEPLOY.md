# Direct deployment

This project uses one Supabase project and one Vercel Production deployment.
Every push to `main` runs checks, builds the app, applies database migrations,
and deploys to Vercel. No staging project, release tags, or manual migration
step is required.

## 1. Set up Supabase

1. Create one Supabase project and enable PostGIS under **Database →
   Extensions**.
2. In **Project Settings → Database → Connection string**, copy:
   - The transaction pooler URL (port `6543`) for Vercel's `DATABASE_URL`.
   - The direct connection URL for GitHub's `SUPABASE_DIRECT_URL` secret.
     This URL is used only by the deployment workflow to apply migrations.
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
5. In Resend, verify the sending domain and create an API key. Set
   `RESEND_API_KEY` and `EMAIL_FROM` in Vercel using the verified sender to
   enable optional verification from the profile page. Resend is not needed
   for signup or login; no Supabase confirmation email template or SMTP setup
   is used.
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
   `UPSTASH_REDIS_REST_TOKEN`. Resend's `RESEND_API_KEY` and `EMAIL_FROM` are
   optional and enable profile email verification.
7. Disable Vercel's automatic Git deployments for this project. The GitHub
   Action below performs the production deployment after applying migrations,
   preventing a second, ungated deployment on the same push.

## 3. Add GitHub Actions secrets

Open the repository's **Settings → Secrets and variables → Actions** and add
these repository secrets:

| Secret                | Where to get it                                        |
| --------------------- | ------------------------------------------------------ |
| `SUPABASE_DIRECT_URL` | Supabase direct database connection string             |
| `VERCEL_TOKEN`        | Vercel account settings → Tokens                       |
| `VERCEL_ORG_ID`       | Vercel project `.vercel/project.json` or Team settings |
| `VERCEL_PROJECT_ID`   | Vercel project `.vercel/project.json`                  |

The workflow is [.github/workflows/deploy.yml](./.github/workflows/deploy.yml).
It runs on pushes to `main`, checks types/lint/tests, builds using the
Production environment variables pulled from Vercel, applies migrations, and
deploys the prebuilt artifact. It never runs migrations inside the Vercel
build.

## 4. Push to deploy

Authenticate GitHub in your Git client, then push the branch:

```powershell
git switch main
git push origin main
```

In GitHub, open **Actions → Deploy to Vercel** and follow the run. A successful
run leaves the production deployment available at your Vercel domain.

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
