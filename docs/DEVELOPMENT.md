# Development handbook

[Setup](#local-setup) · [Commands](#available-scripts) · [Migrations](#database--migrations) · [Scheduled jobs](#background-jobs)

Use Development credentials only. For an existing setup, skip installation and seeding and follow the [daily startup instructions](APPLICATION_OPERATIONS_GUIDE.md).

## Prerequisites

- **Node.js** — Node 24 (exact version pinned in `.nvmrc`; `package.json` engines is `24.x`; use the same major on Render). If you have [nvm](https://github.com/nvm-sh/nvm) installed, run `nvm use` to select the version automatically.
- **pnpm** — pnpm 11 (pinned in `package.json` as `pnpm@11.9.0`). Run `corepack enable` to ensure the correct package manager is active. Do not use npm or yarn.

## Local Setup

1. On the repository page select **Code**, copy the HTTPS clone URL and run `git clone <copied-url>`. Open the resulting directory in your terminal.

2. Enable corepack and install dependencies:
   ```bash
   corepack enable
   pnpm install
   ```

3. Copy `.env.example` to `.env.local` and configure required local values:
   ```bash
   # New Development setup only. Preserve any existing configuration.
   cp -n .env.example .env.local
   ```
   **Minimum to start the app locally.** The server refuses to start without the Core group (checked at boot by `lib/env-boot.ts`, development included):
   - `DATABASE_URL` (+ `DATABASE_URL_UNPOOLED` for migrations; use matching pooled and direct URLs and follow [role setup](DEPLOYMENT.md#database-roles) before seeding);
   - `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET` (32+ characters);
   - `CRON_SECRET` (32+ characters);
   - `PLATFORM_ADMIN_USER_IDS` or `PLATFORM_ADMIN_EMAILS`.

   `NEXT_PUBLIC_APP_URL` defaults to `http://localhost:3000`. Use the Development bucket for upload checks. Leave live PDF, email and Turnstile credentials unset. Signing up needs the [local Redis REST proxy](ENVIRONMENT_VARIABLES.md#development-redis), because the signup rate limit fails closed. For subscription checkout, sign in as Super Admin and open **Gateways & Settings → Edit Payment Details**. Save the UPI ID, UPI display name, bank name, account holder, account number and IFSC in each database. Use synthetic details outside Production. Until valid settings are available, checkout hides payment instructions and blocks new claims. The full table is in [Environment Variables](ENVIRONMENT_VARIABLES.md#variable-reference); see [docs/DEPLOYMENT.md](DEPLOYMENT.md) for production.

   **IDRIVE_E2_ENDPOINT** — the iDrive e2 S3 endpoint. Both `s3.<region>.idrivee2.com` and `https://s3.<region>.idrivee2.com` are accepted; trailing slashes are ignored. Must be a bare host without bucket paths, query strings, or credentials.

4. Verify the target is ibf-development, start the local Redis pair and proxy, then apply migrations and seed reference data:
   ```bash
   pnpm db:migrate
   pnpm db:seed
   ```

5. Start the local development server:
   ```bash
   pnpm dev
   ```
   The application will be accessible at [http://localhost:3000](http://localhost:3000).

## Available Scripts

The repository defines its scripts in `package.json`. Use `pnpm verify` as the standard pre-push check.

| Group | Script | Command | Description & Usage |
|---|---|---|---|
| **Develop** | `dev` | `next dev` | Starts the Next.js development server with hot-module replacement on localhost:3000. |
| **Develop** | `start` | `next start` | Runs the compiled production build locally for pre-deployment inspection. |
| **Develop** | `preinstall` | `node scripts/check-package-manager.cjs` | Checks that the install is running under pnpm without downloading a helper. |
| **Quality** | `lint` | `eslint` | Executes ESLint across the codebase. |
| **Quality** | `typecheck` | `tsc --noEmit` | Runs the TypeScript compiler in no-emit mode to verify type correctness. |
| **Quality** | `lint:ratchet` | `tsx scripts/ci/lint-ratchet.ts` | Enforces zero-warning and zero-error ratchet baseline; fails if new lint warnings are introduced. |
| **Quality** | `knip` | `knip` | Detects unused files, dead code, unused exports, and unreferenced dependencies (CLEAN-001). |
| **Quality** | `verify` | `pnpm typecheck && pnpm lint:ratchet && pnpm db:check && pnpm test` | **Pre-push quality gate**: runs typecheck, lint ratchet, migration history check, and the full test suite. |
| **Tests** | `test` | `vitest run` | Runs all unit and in-memory PGlite integration tests once and exits. |
| **Tests** | `test:coverage` | `vitest run --coverage` | Runs the Vitest test suite with V8 code coverage collection. |
| **Tests** | `test:integration` | `vitest run tests/integration` | Runs PGlite integration test suites covering database rules, tenant isolation, and workflows. |
| **Tests** | `test:realdb` | `vitest run --config vitest.realdb.config.mts` | Runs multi-connection concurrency tests against real PostgreSQL 17 (Docker or disposable Neon branch). |
| **Tests** | `test:realdb:watch` | `vitest --config vitest.realdb.config.mts` | Runs real-database concurrency tests in interactive watch mode. |
| **Tests** | `test:watch` | `vitest` | Starts Vitest in interactive file-watching mode for unit test development. |
| **Database** | `db:generate` | `drizzle-kit generate` | Generates a new SQL migration file and snapshot from schema changes in `lib/db/schema/`. |
| **Database** | `db:migrate` | `drizzle-kit migrate` | Applies pending migration files to the database using `DATABASE_URL_UNPOOLED`. |
| **Database** | `db:push` | `drizzle-kit push` | Pushes schema changes directly to the database without generating migrations. **Only for throwaway local DBs.** |
| **Database** | `db:studio` | `drizzle-kit studio` | Opens the local Drizzle Studio browser GUI for inspecting and editing database rows. |
| **Database** | `db:seed` | `tsx --env-file=.env.local lib/db/seed.ts` | Seeds statutory GST tax rates and initial reference data. |
| **Database** | `db:check` | `drizzle-kit check` | Validates migration history integrity against existing schema snapshots. |
| **E2E** | `e2e` | `playwright test` | Runs the complete Playwright end-to-end journey suite against the isolated E2E runner. |
| **E2E** | `e2e:headed` | `playwright test --headed` | Runs Playwright tests with a visible browser window. |
| **E2E** | `e2e:ui` | `playwright test --ui` | Launches the interactive Playwright UI runner with time-travel debugging. |
| **E2E** | `e2e:list` | `playwright test --list` | Discovers and prints all E2E test cases without running them. |
| **E2E** | `e2e:report` | `playwright show-report` | Opens the HTML report generated by the last Playwright test run. |
| **E2E** | `e2e:migrate-staging` | `tsx scripts/ci/migrate-staging.ts` | Applies pending database migrations to the isolated Neon E2E database. |
| **E2E** | `e2e:redis-proxy` | `tsx scripts/ci/upstash-local-proxy.ts` | CI only: forwards the app's Redis calls to the local look-alike, removing the Upstash-only `allow-key-locking` script flag. |
| **Performance & Ops** | `build` | `next build` | Creates the optimized Next.js production build. |
| **Performance & Ops** | `ops:audit-gstin` | `tsx scripts/ops/audit-gstin-checksums.ts` | Read-only audit: re-checks the GSTIN checksum of every stored business and customer GSTIN and lists invalid ones (needs `DATABASE_URL`). |
| **Performance & Ops** | `perf:first-load` | `node scripts/perf/first-load-js.mjs` | After `pnpm build`, prints gzip first-load JS per main route from the build manifests (PERF-005). Informational; no budgets are enforced. |
| **Performance & Ops** | `perf:export-benchmark` | `tsx scripts/perf/export-benchmark.ts` | Runs the 100,000-row synthetic GSTR-1 Excel streaming stress benchmark (PERF-002b). |
| **Performance & Ops** | `print-css:build` | `tsx scripts/build-print-css.ts` | Compiles print stylesheet classes into `lib/pdf/print-stylesheet.generated.ts`. |

## Database & Migrations

Invoice BizFolio uses Drizzle ORM with PostgreSQL (Neon Serverless).

### Everyday Migration Workflow

1. Modify schema definitions in `lib/db/schema/`.
2. Generate migration SQL and schema snapshot:
   ```bash
   pnpm db:generate
   ```
3. Inspect and review the generated SQL file in `drizzle/`.
4. Check migration consistency against existing history:
   ```bash
   pnpm db:check
   ```
5. Apply migration locally:
   ```bash
   pnpm db:migrate
   ```

### Production Migration Execution

Migrations are **never applied automatically during deployment**. Schema changes are executed manually via GitHub Actions:
- Workflow: `.github/workflows/migrate-production.yml` ("Production DB migration (manual)").
- Guards: Requires creating a fresh Neon backup branch of production first (`backup_branch_created: yes`), typing the exact confirmation phrase `MIGRATE`, and configuring the protected secret `PRODUCTION_MIGRATION_DATABASE_URL` (mapped to `DATABASE_URL_UNPOOLED` for this step).
- Safety: The migration executes inside a single database transaction; inspect the migration journal and database state before retrying a failed run.
- **Applied migrations are immutable**: Never edit previously applied migration SQL files or snapshots.
- **`pnpm db:push` restriction**: `db:push` is permitted **only** on throwaway local sandbox databases; it is strictly forbidden on shared, staging, or production databases.

## Background Jobs

Invoice BizFolio runs two scheduled jobs (schedules in `lib/cron/schedules.ts`). **cron-job.org** calls them with
`Authorization: Bearer <CRON_SECRET>`; each route replies **202** at once and finishes the work in the background.
- **`/api/cron/retry-invoice-archival`**, daily `0 20 * * *` (20:00 UTC / 01:30 IST): retries PDF archival of
  finalized invoices and credit notes to IDrive e2 object storage, using lease claims (`archival_claimed_at` with
  `SKIP LOCKED`) and up to 5 attempts. Monitored by the Sentry cron monitor `retry-invoice-archival`; reports
  documents still unarchived after 60 minutes.
- **`/api/cron/daily-notifications`**, daily `30 3 * * *` (03:30 UTC / 09:00 IST): creates the bell reminders
  (overdue invoices, GST due dates, plan expiry). Watched by cron-job.org failure e-mails.
- **Fallback**: GitHub → Actions → "Run cron job now (manual)" (`.github/workflows/run-cron-now.yml`).

## Deploying & Operating

Production runs on **Render** (one Free web service, Singapore, `next start`), with uptime checks from UptimeRobot
(`/ping`, `/health-db`), a nightly encrypted database backup (`.github/workflows/backup-db.yml`) and the CI checks on
GitHub. Production auto-deploy stays off during rollout. Follow the [environment rollout](DEPLOYMENT.md#environment-rollout) before any manual deployment.
Operational procedures in [docs/DEPLOYMENT.md](DEPLOYMENT.md):
- [Build Configuration Decisions](DEPLOYMENT.md#build-configuration-decisions-opt-003): TypeScript target ES2022, Node 24 pinning, native image rendering, and standalone build decisions.
- [Monitoring & Alerting](DEPLOYMENT.md#monitoring--alerting-opt-001): UptimeRobot checks, request ID correlation, and Sentry production alert rules.
- [Data Requests & Account Closure](DEPLOYMENT.md#data-requests-export-and-account-closure-opt-002a): DPDP self-serve JSON export, owner verification, account closure workflow, and record retention review.
- [Backup & Restore](DEPLOYMENT.md#backup-and-restore-opt-002): Neon's 6-hour history, the nightly encrypted dump (7 daily + 4 weekly), the quarterly restore drill, and honest recovery targets.
- Use the existing approved provider accounts. Keep credentials separate by environment. Check shared Render hours before resuming Staging for planned tests, then suspend it again. Production stays on its own service.
