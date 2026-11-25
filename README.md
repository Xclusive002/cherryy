# Cherry

## Deployment

See [DEPLOY.md](./DEPLOY.md) for staging and production resource setup,
secrets, remote migrations, Cloudflare settings, automated deployments,
rollback, and smoke tests.

## Google sign-in setup

### Configure the OAuth consent screen

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Go to **Google Auth Platform → Branding**. Set Cherry as the app name and provide the support email and developer contact email.
3. Go to **Google Auth Platform → Audience**. Choose **External** for a public app. While testing, add the Google accounts that may sign in as test users. Publish the consent screen before public production use.
4. Go to **Google Auth Platform → Data Access** and request only the OpenID Connect scopes `openid`, `email`, and `profile`.
5. Go to **Google Auth Platform → Clients → Create client**, choose **Web application**, and add these authorized redirect URIs:

   ```text
   http://localhost:5173/api/auth/google/callback
   http://localhost:8787/api/auth/google/callback
   https://YOUR_PRODUCTION_DOMAIN/api/auth/google/callback
   ```

   Replace `YOUR_PRODUCTION_DOMAIN` with the deployed HTTPS host, without a trailing slash. The URI must match exactly. Add an authorized JavaScript origin for the production host if the Google Console requests one; local development origins are `http://localhost:5173` and `http://localhost:8787`.

6. Copy the client ID and client secret from the Web application client.

The OAuth callback uses Arctic’s authorization-code flow with PKCE. The Worker verifies the signed state, exchanges the code, and checks Google’s token-info response for issuer, audience, expiry, and verified email before creating a session.

### Configure local development

Copy `.dev.vars.example` to `.dev.vars`, then fill in the values:

```dotenv
GOOGLE_CLIENT_ID=your-web-client-id
GOOGLE_CLIENT_SECRET=your-web-client-secret
SESSION_SECRET=at-least-32-random-characters
TURNSTILE_SECRET=your-turnstile-secret
TURNSTILE_SITE_KEY=your-turnstile-site-key
APP_URL=http://localhost:5173
ADMIN_EMAILS=
BLOCKED_COUNTRIES=
BLOCKED_COUNTRY_NOTICES={}
RESEND_API_KEY=re_your_resend_api_key
EMAIL_FROM=Cherry <notifications@your-domain.example>
```

Generate a session secret with a password manager or a cryptographically secure generator. Keep `.dev.vars` private and never commit it. The OAuth and Resend secrets are only needed at runtime; do not put them in Vite-prefixed client variables. Verify your sender domain with Resend before using its address.

### Configure Cloudflare secrets

For each deployed environment, set its secrets from the repository root:

```powershell
pnpm exec wrangler secret put GOOGLE_CLIENT_ID
pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET
pnpm exec wrangler secret put SESSION_SECRET
pnpm exec wrangler secret put TURNSTILE_SECRET
pnpm exec wrangler secret put TURNSTILE_SITE_KEY
pnpm exec wrangler secret put RESEND_API_KEY
```

For named environments, use `--env staging` or `--env production`, for example:

```powershell
pnpm exec wrangler secret put GOOGLE_CLIENT_ID --env production
pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET --env production
pnpm exec wrangler secret put SESSION_SECRET --env production
pnpm exec wrangler secret put TURNSTILE_SECRET --env production
pnpm exec wrangler secret put TURNSTILE_SITE_KEY --env production
pnpm exec wrangler secret put RESEND_API_KEY --env production
```

Set `APP_URL` to the canonical deployed origin and `EMAIL_FROM` to a verified Resend sender in each Worker environment. `ADMIN_EMAILS` is an optional comma-separated allowlist of administrator email addresses. Never set `SESSION_SECRET` or `RESEND_API_KEY` to a placeholder in production.

### Turnstile and admin access

Create a Cloudflare Turnstile widget for each deployed hostname. Set `TURNSTILE_SITE_KEY` to its public site key and set `TURNSTILE_SECRET` with `wrangler secret put TURNSTILE_SECRET` for local or deployed environments. The landing page uses the widget before Google sign-in, and onboarding completion verifies its token server-side. Local development can use Cloudflare's documented dummy site/secret keys; never use those test keys in production.

Restrict `/admin` with a Cloudflare Access application as an additional perimeter. This is not a replacement for the Worker's authorization checks: every `/api/admin/*` request still requires `users.is_admin` or an email in `ADMIN_EMAILS`.

### Country availability

Set `BLOCKED_COUNTRIES` to a comma-separated list of ISO2 country codes after legal review. `BLOCKED_COUNTRY_NOTICES` may contain a JSON object mapping those codes to user-facing notices, for example `{"XY":"Cherry is not available in your country."}`. The default list is empty; this configuration is a product gate, not legal advice. **The country list and notices need legal review before launch.**

### Security checklist

- [x] Google sign-in and authentication endpoints are rate limited in [`src/server/index.ts`](./src/server/index.ts) and challenge-verified in [`src/server/auth.ts`](./src/server/auth.ts) / [`src/server/turnstile.ts`](./src/server/turnstile.ts).
- [x] Origin and Fetch-Site checks reject cross-site writes in [`src/server/session.ts`](./src/server/session.ts); strict origin handling and security headers are applied in [`src/server/index.ts`](./src/server/index.ts).
- [x] Reports validate bounded fields, require access to the profile, prioritize underage reports, and immediately place the target on a safety hold in [`src/server/trust-safety.ts`](./src/server/trust-safety.ts).
- [x] Blocks remove both feed directions, unmatch, and close active chat rooms in [`src/server/trust-safety.ts`](./src/server/trust-safety.ts) and [`src/server/chat.ts`](./src/server/chat.ts).
- [x] Admin APIs authorize `is_admin` or `ADMIN_EMAILS`, and record report, photo, and user actions in [`src/server/trust-safety.ts`](./src/server/trust-safety.ts).
- [x] Pending photos remain private to their owner until approved; the default moderation provider is a manual queue in [`src/server/onboarding.ts`](./src/server/onboarding.ts) and [`src/server/photo-moderation.ts`](./src/server/photo-moderation.ts).
- [x] Turnstile is checked server-side on Google sign-in and onboarding review completion in [`src/server/auth.ts`](./src/server/auth.ts), [`src/server/onboarding.ts`](./src/server/onboarding.ts), and [`src/server/turnstile.ts`](./src/server/turnstile.ts).
- [x] Auth, swipe, upload, report, and geo-search endpoints use reusable KV rate limits in [`src/server/rate-limit.ts`](./src/server/rate-limit.ts) and [`src/server/index.ts`](./src/server/index.ts).
- [x] Blocked-country notices are served and enforced by [`src/server/trust-safety.ts`](./src/server/trust-safety.ts), [`src/server/geo.ts`](./src/server/geo.ts), and [`src/server/onboarding.ts`](./src/server/onboarding.ts); the configured list requires legal review.
- [x] Authorization, mutual block effects, and rate-limit behavior are covered in [`tests/trust-safety.test.ts`](./tests/trust-safety.test.ts).

### Local callback addresses

- Vite/Cloudflare Vite development: `http://localhost:5173/api/auth/google/callback`
- Direct Wrangler development: `http://localhost:8787/api/auth/google/callback`
- Production: `https://YOUR_PRODUCTION_DOMAIN/api/auth/google/callback`

Register every address you actually use in the same Google OAuth Web client.
