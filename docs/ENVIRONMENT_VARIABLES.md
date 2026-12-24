# Environment configuration

[Service matrix](#environments) · [Development setup](DEVELOPMENT.md) · [Variable reference](#variable-reference) · [Deployment](APPLICATION_OPERATIONS_GUIDE.md)

Use the [template](../.env.example) for names and examples only. Retrieve values privately from the matching environment’s provider or password manager. Never put credentials, account aliases or vault inventories in this public repository.

## Which file do I use?

| Location | Purpose | How it takes effect |
| --- | --- | --- |
| [`.env.example`](../.env.example) | Public template for names, examples and disabled options | Copy once for a new Development setup. Never overwrite a configured file or enter real credentials in the template. |
| `.env.local` | Actual private Development configuration for the local Next.js app | Restart the development server after edits. Rebuild for changes to browser values in a built app. |
| `.env.e2e.local` | Private inputs for the isolated Playwright **runner**, including its test login and destination checks | Load explicitly in the runner process. The [test server](TESTING.md#isolated-e2e) needs its own settings. Never pass the verifier password to that server. |
| Render → service → Environment | Active Staging or Production configuration | Check the service name, then deploy the approved revision. Local file edits do not update Render. |
| GitHub → Actions and Environments | CI settings, manual jobs and separately protected backup and migration credentials | Set the correct scope before a new run. See [role separation](APPLICATION_OPERATIONS_GUIDE.md#database-roles). |

A line beginning with `#` is a comment. A blank assignment can still override a default. Leave optional integrations commented out until the matching service is ready. Treat `NEXT_PUBLIC_` values as visible to anyone with the built client. Never use this prefix for private keys.

**Payment instructions** live in the selected database. Use Super Admin → Gateways & Settings → Edit Payment Details. Keep test data synthetic. Do not add payment account fields to these files.

## Environments


Environment variables are validated centrally and lazily via `lib/env.ts`, split into Core, Feature, Ops, and Build groups.

Use each environment's own pooled database, matching Neon Auth endpoint, cookie secret, cron secret and admin identity. Keep direct migration credentials in the migration process. The table below describes the intended configuration. Copying the template does not switch CI or deployed services.

| Environment | Redis | Login and PDF rendering | Email and monitoring |
| --- | --- | --- | --- |
| Development | Local REST proxy on port 18080 | Omit Turnstile and PDF keys by default | Leave Brevo and Sentry off |
| E2E | Disposable CI proxy on port 8080 | Omit Turnstile and PDF keys for normal runs | Use test identities and omit Brevo and Sentry |
| Staging | Authenticated Render internal URL only | Staging Turnstile pair and PDF token | Staging Sentry. Keep Brevo off until sandbox and recipient controls are verified |
| Production | Upstash HTTPS and matching token | Production Turnstile pair and PDF token | Production Sentry and verified Brevo sender for invoice email |

Keep Playwright settings separate from the app. The required staging configuration check now validates the isolated E2E runner. Never point disposable tests at the deployed Staging or Production database.

### Development Redis

Start Docker Desktop. On the prepared workstation, run `docker --context desktop-linux start ibf-dev-redis ibf-dev-rest` if stopped. Reuse the Development REST token from the password manager. Skip the creation commands below when those containers already exist.

On a **fresh workstation only**, generate a unique local token in your password manager. In PowerShell 7, enter it at the masked prompt. The REST container receives it as `SRH_TOKEN` and Docker administrators can inspect it. Never reuse a hosted credential.

```powershell
docker network create ibf-dev-loopback
docker run -d --name ibf-dev-redis --network ibf-dev-loopback --tmpfs /data redis:7-alpine redis-server --maxmemory 25mb --maxmemory-policy noeviction
$env:SRH_TOKEN = Read-Host 'Development REST token' -MaskInput
try {
  if ([string]::IsNullOrWhiteSpace($env:SRH_TOKEN)) { throw 'Token required' }
  docker run -d --name ibf-dev-rest --network ibf-dev-loopback -p 127.0.0.1:18079:80 -e SRH_MODE=env -e SRH_TOKEN -e SRH_CONNECTION_STRING=redis://ibf-dev-redis:6379 hiett/serverless-redis-http:0.0.10
} finally {
  Remove-Item Env:SRH_TOKEN
}
```

For either setup, start one proxy in a dedicated PowerShell window at the repository root. Leave it running while developing.

```powershell
$env:PROXY_PORT = '18080'
$env:PROXY_TARGET = 'http://127.0.0.1:18079'
node --import tsx scripts/ci/upstash-local-proxy.ts
```

For Development, set `UPSTASH_REDIS_REST_URL=http://127.0.0.1:18080` and use that same local token for `UPSTASH_REDIS_REST_TOKEN` in the private `.env.local`. Restart the development server after configuration. Keep the E2E proxy and token separate.

### Variable reference

| Variable Name | Group | Public? | Required in Prod? | Purpose | Missing / Failure Behavior |
|---|---|---|---|---|---|
| `NEXT_PUBLIC_APP_URL` | Core: App | Yes | **Yes** | Fully qualified canonical origin of the application (e.g. `https://<name>.onrender.com`). | Fails boot / build (`EnvConfigError`). Non-production falls back to `http://localhost:3000`. |
| `SEO_INDEXING_ENABLED` | Search indexing | No | No | Set to `true` at build time only on a Render production service intended for public indexing. | Public pages carry no-index metadata, robots disallows crawling, and the sitemap is empty. |
| `NEXT_PUBLIC_SUPPORT_EMAIL` | Core: Contact | Yes | No | Customer-facing support email address rendered in navigation, footer, and help text. | Required in production (the server refuses to start without it). Outside production falls back to the placeholder `support@example.invalid` (`lib/config/contact.ts`). |
| `FEEDBACK_RECIPIENT_EMAIL` | Core: Contact | No | No | Internal recipient address for user feedback submissions. | Falls back to `NEXT_PUBLIC_SUPPORT_EMAIL` (`lib/config/contact.ts`). |
| `BILLING_EMAIL` | Core: Contact | No | No | Inbox for payment-claim notices (e.g. a Gmail `+billing` alias, so they arrive labelled). Sent as "Invoice BizFolio Billing". | Unset: notices go to `PLATFORM_ADMIN_EMAILS`. Must be one valid address. |
| `DATABASE_URL` | Core: Database | No | **Yes** | Pooled Neon URL for `bizfolio_app` on `neondb`. | Fails boot (`EnvConfigError`). Must be valid `postgres://` or `postgresql://`. |
| `DATABASE_URL_UNPOOLED` | Ops: Database | No | **Yes (Migrations)** | Direct Neon URL for `bizfolio_migration` on the same endpoint. Keep it outside Render. | Migration scripts (`drizzle.config.ts`, CI workflow) fail if unset. |
| `NEON_AUTH_BASE_URL` | Core: Auth | No | **Yes** | Base URL of the Neon Auth service for session authentication. | Fails boot (`EnvConfigError`). Must be a valid `https://` URL. |
| `NEON_AUTH_COOKIE_SECRET` | Core: Auth | No | **Yes** | Symmetric key used to encrypt and sign authentication session cookies. | Fails boot (`EnvConfigError`). Must be at least 32 characters long. |
| `IDRIVE_E2_ENDPOINT` | Feature: Storage | No | **Yes** (Archival) | S3-compatible endpoint host for iDrive e2 object storage (PDF archival and logos). | Fails callers on use. Logged as issue at boot. Bare host required. |
| `IDRIVE_E2_REGION` | Feature: Storage | No | **Yes** (Archival) | Storage region identifier for iDrive e2 bucket (e.g. `ap-southeast-2`, the region the launch buckets use). | Fails callers on use. Logged as issue at boot. |
| `IDRIVE_E2_BUCKET_NAME` | Feature: Storage | No | **Yes** (Archival) | Bucket name for storing archived statutory invoice/credit-note PDFs and business logos. | Fails callers on use. Logged as issue at boot. |
| `IDRIVE_E2_ACCESS_KEY` | Feature: Storage | No | **Yes** (Archival) | S3 access key ID for iDrive e2 bucket authentication. | Fails callers on use. Logged as issue at boot. |
| `IDRIVE_E2_SECRET_KEY` | Feature: Storage | No | **Yes** (Archival) | S3 secret access key for iDrive e2 bucket authentication. | Fails callers on use. Logged as issue at boot. |
| `CLOUDFLARE_ACCOUNT_ID` | Feature: PDF | No | **Yes** (Archival) | Cloudflare account ID (32 hex characters) for Browser Rendering, which turns finalized documents into PDFs. | Fails callers on use. Logged as issue at boot. |
| `CLOUDFLARE_API_TOKEN` | Feature: PDF | No | **Yes** (Archival) | Cloudflare API token with only the **Browser Run - Edit** permission. | Fails callers on use. Logged as issue at boot. |
| `BREVO_API_KEY` | Feature: Email | No | **Yes** (Email) | API key for the Brevo transactional e-mail API (sent over HTTPS). | Fails callers on use. Logged as issue at boot. |
| `EMAIL_FROM` | Feature: Email | No | **Yes** (Email) | Sender verified in Brevo, as `email` or `Name <email>` (pilot: your Gmail). | Fails callers on use. Must match sender format pattern. |
| `UPSTASH_REDIS_REST_URL` | Feature: Rate Limit | No | Yes for REST | Use Upstash HTTPS in Production. Outside Render, HTTP on localhost or 127.0.0.1 is allowed in development or when validation is skipped for isolated tests. Omit on Staging. | Invalid settings are logged at boot. Callers apply their rate limit failure policy. |
| `UPSTASH_REDIS_REST_TOKEN` | Feature: Rate Limit | No | Yes for REST | Use the token for the matching REST endpoint. Omit on Staging. | Invalid settings prevent REST operations. |
| `NEXT_PUBLIC_LOGIN_TURNSTILE_SITE_KEY` | Login | Yes | Render | Public site key for this hostname. | Omit both keys for normal local tests. |
| `LOGIN_TURNSTILE_SECRET_KEY` | Login | No | Render | Server secret paired with the site key. | Render requires login verification. |
| `TRUSTED_CLIENT_IP_INGRESS` | Network | No | No | Leave unset. | Forwarded client IP trust stays off. |
| `STAGING_REDIS_INTERNAL_URL` | Feature: Rate Limit | No | Staging only | Set the authenticated internal Redis URL only on the Render service named `ibf-staging`. Leave both Upstash REST variables unset there. | Staging rejects missing or mixed credentials without falling back to Production. |
| `CRON_SECRET` | Core: Cron | No | **Yes** | Bearer secret authorizing the cron endpoints (`/api/cron/retry-invoice-archival`, `/api/cron/daily-notifications`), sent by cron-job.org. | Fails boot (`EnvConfigError`). Must be at least 32 characters long. |
| `PLATFORM_ADMIN_USER_IDS` | Core: Admin | No | **Yes** (or emails) | Comma-separated list of platform administrator user IDs (preferred). | Fails boot if both admin IDs and admin emails are unset. |
| `PLATFORM_ADMIN_EMAILS` | Core: Admin | No | **Yes** (or IDs) | Comma-separated list of platform administrator emails (fallback for verified emails). | Fails boot if both admin IDs and admin emails are unset. |
| `SENTRY_DSN` | Ops: Monitoring | No | Recommended | Private Sentry DSN for server-side error capturing (Node.js and Edge runtimes). | Server Sentry initialization skipped; server errors unmonitored. |
| `NEXT_PUBLIC_SENTRY_DSN` | Ops: Monitoring | Yes | Recommended | Public Sentry DSN for scrubbed browser telemetry. | Browser Sentry initialization skipped; client errors unmonitored. |
| `NEXT_PUBLIC_SENTRY_RELEASE` | Monitoring | Yes | Automatic | Next.js supplies the public release from `RENDER_GIT_COMMIT`. | Empty without commit metadata. |
| `NEXT_PUBLIC_SENTRY_ENVIRONMENT` | Ops: Monitoring | Yes | Recommended | Sentry environment name (`staging` on Staging, `production` on Production). Read at build time. | Falls back to `NODE_ENV`. |
| `SENTRY_AUTH_TOKEN` | Build: Sentry | No | **Yes** (Build) | Sentry authentication token for uploading source maps during production builds. | Build issues a console warning; source maps are not uploaded to Sentry. |
| `SENTRY_ORG` | Build: Sentry | No | **Yes** (Build) | Sentry organization slug used by `withSentryConfig` in `next.config.mjs`. | Build issues a console warning; source maps are not uploaded to Sentry. |
| `SENTRY_PROJECT` | Build: Sentry | No | **Yes** (Build) | Sentry project slug used by `withSentryConfig` in `next.config.mjs`. | Build issues a console warning; source maps are not uploaded to Sentry. |
| `SKIP_ENV_VALIDATION` | Build: CI | No | No | Skips boot-time environment validation during local builds and CI quality jobs (`1`). | Strictly ignored on Render (`RENDER=true`). |
| `TEST_DATABASE_URL` | Tests: RealDB | No | No | Connection string for dedicated disposable test database used in `pnpm test:realdb`. | Real-database tests fail immediately if unset (`url-guard.ts`). |
| `TEST_DATABASE_IS_DISPOSABLE` | Tests: RealDB | No | No | Explicit confirmation flag (`1`) required when running real-DB tests on remote hosts. | Real-database tests refuse execution against non-localhost targets. |
| `E2E_TARGET` | Tests: E2E | No | CI | Workflow sets `isolated` on every branch. | Keep out of app deployments. |
| `E2E_BASE_URL` | Tests: E2E | No | No | Address of the app under test: `http://localhost:3000` (the PR built and started on the CI runner). | Required: the suite refuses to start (env validation in `e2e/support/env.ts`). |
| `E2E_CONFIRM_STAGING` | Tests: E2E | No | No | Affirmative safety string (`yes-this-is-not-production`) required before running E2E. | E2E suite aborts immediately if absent or invalid. |
| `E2E_FORBIDDEN_HOSTS` | Tests: E2E | No | No | Comma-separated deny list of production hostnames to prevent targeting production. | E2E suite aborts if target matches any forbidden host. |
| `E2E_DATABASE_URL` | Tests: E2E | No | No | Pooled application connection for the isolated E2E database. Keep the verifier password separate. | Required: the suite refuses to start. |
| `E2E_NEON_AUTH_BASE_URL` | Tests: E2E | No | No | The workflow checks the GitHub secret `IBF_E2E_NEON_AUTH_BASE_URL` under this name. The isolated app receives the same endpoint as `NEON_AUTH_BASE_URL`. | Missing configuration blocks the CI run. The Auth endpoint must match the isolated database. |
| `E2E_DB_HOST_ALLOWLIST` | Tests: E2E | No | No | Only the pooled and direct ibf-e2e hosts, supplied by GitHub variable `IBF_E2E_DB_HOST_ALLOWLIST`. | Required. The suite rejects unlisted hosts. |
| `E2E_SHARED_DB_HOSTS` | Tests: E2E | No | No | Comma-separated pooled and direct hosts for current Staging and legacy Test. | Required. Isolated preflight rejects an empty list or a matching database endpoint. |
| `E2E_FORBIDDEN_DB_HOSTS` | Tests: E2E | No | No | Comma-separated pooled and direct hosts for current and legacy Production and Staging/Test. | Required. The suite rejects matching hosts even if allowed elsewhere. |
| `E2E_VERIFIER_PASSWORD` | Tests: E2E | No | No | Playwright only, never supply to the app. | Synthetic signup confirmation fails without it. |
| `E2E_VERIFY_MODE` | Tests: E2E | No | No | How signup e-mails are verified: `db` (confirm synthetic accounts with the restricted verifier; `direct_db` is an alias). The CI workflow forces `db`. | Defaults to `db`. |
| `E2E_EXPECT_VERIFICATION_REQUIRED` | Tests: E2E | No | No | Flag indicating whether email verification is enforced on signup (`true`/`false`). | Defaults to `true`. |
| `E2E_ADMIN_EMAIL` | Tests: E2E | No | No | Email address of the dedicated platform admin account used in E2E tests (must also be in the isolated app's `PLATFORM_ADMIN_EMAILS`). | Required: the suite refuses to start. |
| `E2E_ADMIN_PASSWORD` | Tests: E2E | No | No | Password of the E2E platform admin account (8+ characters). | Required: the suite refuses to start. |
| `E2E_UPSTASH_REST_URL` | Tests: E2E | No | No | Disposable E2E REST endpoint. CI uses a runner-local Redis proxy with flushing enabled. | Rate limit cleanup skipped if absent. |
| `E2E_UPSTASH_REST_TOKEN` | Tests: E2E | No | No | Disposable E2E Redis authentication token. | Rate limit cleanup skipped if absent. |
| `E2E_UPSTASH_ALLOW_FLUSH` | Tests: E2E | No | No | Permission flag allowing flush of test rate-limit keys on disposable E2E Redis. | Defaults to `false`. |
| `E2E_UPSTASH_HOST_ALLOWLIST` | Tests: E2E | No | No | Hostname allowlist for disposable E2E Redis instances permitted to be flushed. | Flush aborted if host not allowlisted. |
| `E2E_EXPECT_ARCHIVAL` | Tests: E2E | No | No | `true` makes the journey require that finalized PDFs are actually archived. Keep `false` while the PDF provider quota is too small (see the launch-day notes). | Defaults to `false`: archival is checked but not required. |
| `UPDATE_A11Y_BASELINE` | Tests: E2E | No | No | Flag (`true`/`1`) to update the axe-core accessibility baseline file `e2e/a11y-baseline.json`. | Baseline is verified without updating when false. |
| `E2E_STAGING_DATABASE_URL_UNPOOLED` | Tests: E2E | No | No | Direct migration URL for isolated ibf-e2e only. The name is historical. | Isolated migration runner fails if unset. |

### Validation Rules

- **Production rules**: `NEXT_PUBLIC_APP_URL` must use `https://` and be a publicly reachable host (not localhost, `.local`, or `.internal`). `NEON_AUTH_COOKIE_SECRET` and `CRON_SECRET` must be at least 32 characters. At least one administrator must be configured in `PLATFORM_ADMIN_USER_IDS` or `PLATFORM_ADMIN_EMAILS` (comma-separated valid emails).
- **Development defaults**: In non-production environments (`NODE_ENV !== 'production'`), `NEXT_PUBLIC_APP_URL` defaults to `http://localhost:3000` if omitted.
- **Build time bypass**: `SKIP_ENV_VALIDATION=1` skips the boot-time check and relaxes production URL strictness for local and CI builds. It is strictly ignored on Render (`RENDER=true`). Builds still require syntactically valid auth and database variables, which CI can supply with dummy values.


## Where settings come from

D = Development, S = Staging, P = Production. Use the isolated runner mapping for E2E. Each environment owns its credentials.

| Settings | Where used | Retrieve or generate | Verify after a change |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_APP_URL`, `SEO_INDEXING_ENABLED` | D S P | Local origin or matching Render service URL. Keep indexing off unless publication is approved. | Rebuild and check redirects, canonical URL and robots behaviour. |
| `PORT`, `NODE_VERSION` | Hosted | Preserve the Render port. Production pins Node explicitly. Check Staging build logs against [.nvmrc](../.nvmrc) and the package engine. | Review the runtime line and successful port binding. |
| `DATABASE_URL` | D S P | Neon → correct project and branch → Connect → bizfolio_app, pooling on | Check /health-db and read a known record. |
| `DATABASE_URL_UNPOOLED` | Local migration process | Neon → bizfolio_migration, pooling off. Production uses the GitHub migration secret. | Check role and branch before an approved migration. Never add owner access to Render. |
| `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET` | D S P | Matching Neon Auth endpoint and an independent random secret per target | Match trusted origins and test a new session. Rotating the secret can invalidate sessions. |
| `IDRIVE_E2_ENDPOINT`, `IDRIVE_E2_REGION`, `IDRIVE_E2_BUCKET_NAME`, `IDRIVE_E2_ACCESS_KEY`, `IDRIVE_E2_SECRET_KEY` | D S P | IDrive e2 → bucket details and Access Keys. Use the matching regional endpoint and one bucket-scoped pair. Save the secret on creation. | Check private access. Test upload and removal with synthetic data only on an approved target. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | D P | D uses local bridge token and proxy. P uses the matching Upstash REST pair. | Check protected health. Never flush a shared store. |
| `STAGING_REDIS_INTERNAL_URL` | S only | Authenticated internal connection from ibf-staging-redis | Verify health after resume. Leave both Upstash keys absent. |
| `NEXT_PUBLIC_LOGIN_TURNSTILE_SITE_KEY`, `LOGIN_TURNSTILE_SECRET_KEY` | S P | Cloudflare → Turnstile → matching widget and hostname | Rebuild. Check a fresh login and server validation in analytics. No recent traffic alone is inconclusive. |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | S P | Cloudflare account and restricted rendering token for this target | Check a synthetic render on Staging and the archival result. |
| `NEXT_PUBLIC_SUPPORT_EMAIL`, `BILLING_EMAIL`, optional `FEEDBACK_RECIPIENT_EMAIL` | D S P | Monitored inboxes. Feedback defaults to support. Use test recipients outside P. | Verify visible contact address. Test delivery only with permission. |
| `BREVO_API_KEY`, `EMAIL_FROM` | P | Brevo API settings and verified sender | Check transactional logs for an intended recipient. Login codes use Neon separately. |
| `CRON_SECRET` | D S P | Independent random secret. Keep Production Render, both cron-job.org Bearer headers and GitHub manual fallback aligned. | Check job history and completion, not just HTTP acceptance. |
| `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_ENVIRONMENT` | S P, label also in D | Sentry → project client keys and environment label | Check the correct browser and server project. |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | S P | Restricted build token and matching slugs | Check source map upload and release. The build derives `NEXT_PUBLIC_SENTRY_RELEASE` from Render commit metadata. |
| `PLATFORM_ADMIN_EMAILS` or `PLATFORM_ADMIN_USER_IDS` | D S P | Verified email or exact Neon Auth user ID | Either grants access. Verify replacement in a fresh session before removing old access from both lists. Keep billing recipients current. |

For a new cookie or cron secret use a password manager's cryptographically secure generator, for example 64 random hexadecimal characters. Generate separately each time. Never reuse provider tokens. Save privately before configuring consumers. Coordinate rotation, verify new access, then revoke the replaced credential. For a suspected compromise, contain access immediately. Keep every passphrase needed for retained archives. Rebuilding is essential after changing browser-visible values.

For isolated aliases use [E2E setup](TESTING.md#isolated-e2e). For the direct backup and migration URLs see [database roles](APPLICATION_OPERATIONS_GUIDE.md#database-roles). Generate a fresh 32-byte random secret with `openssl rand -hex 32` only in a private terminal when a new secret is required.
