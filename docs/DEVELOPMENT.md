# Development handbook

[Setup](#local-setup) · [Commands](#available-scripts) · [Migrations](#database--migrations) · [Scheduled jobs](#background-jobs) · [Documentation maintenance](#documentation-maintenance)

Use Development credentials only. For an existing setup, skip installation and seeding and follow the [daily development steps](#daily-development).

## Prerequisites

- **Node.js** — Node 24 (exact version pinned in `.nvmrc`; `package.json` engines is `24.x`; use the same major on Render). If you have [nvm](https://github.com/nvm-sh/nvm) installed, run `nvm use` to select the version automatically.
- **pnpm** — pnpm 11 (pinned in `package.json` as `pnpm@11.9.0`). Run `corepack enable` to ensure the correct package manager is active. Do not use npm or yarn.

## Local Setup

1. On the repository page select **Code**, copy the HTTPS clone URL and run `git clone <copied-url>`. Open the resulting directory in your terminal.

2. Enable corepack and install dependencies:
   ```bash
   corepack enable
   pnpm install --frozen-lockfile
   ```

3. Copy `.env.example` to `.env.local` and configure required local values:
   ```bash
   # New Development setup only. Preserve any existing configuration.
   cp -n .env.example .env.local
   ```
   **Minimum to start the app locally.** The server refuses to start without the Core group (checked at boot by `lib/env-boot.ts`, development included):
   - `DATABASE_URL` (+ `DATABASE_URL_UNPOOLED` for migrations; use matching pooled and direct URLs and follow [role setup](APPLICATION_OPERATIONS_GUIDE.md#database-roles) before seeding);
   - `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET` (32+ characters);
   - `CRON_SECRET` (32+ characters);
   - `PLATFORM_ADMIN_USER_IDS` or `PLATFORM_ADMIN_EMAILS`.

   `NEXT_PUBLIC_APP_URL` defaults to `http://localhost:3000`. Use the Development bucket for upload checks. Leave live PDF, email and Turnstile credentials unset. Signing up needs the [local Redis REST proxy](ENVIRONMENT_VARIABLES.md#development-redis), because the signup rate limit fails closed. For subscription checkout, sign in as Super Admin and open **Gateways & Settings → Edit Payment Details**. Save the UPI ID, UPI display name, bank name, account holder, account number and IFSC in each database. Use synthetic details outside Production. Until valid settings are available, checkout hides payment instructions and blocks new claims. The full table is in [Environment Variables](ENVIRONMENT_VARIABLES.md#variable-reference); see [release instructions](APPLICATION_OPERATIONS_GUIDE.md#7-release-to-production) for production.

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

Applied migrations and snapshots are immutable. Use `pnpm db:push` only on a throwaway local database. Hosted releases do not run migrations automatically. Follow the [separate migration procedure](APPLICATION_OPERATIONS_GUIDE.md#database-migrations-production) before any Production schema change.

## Daily development

1. Check `git status -sb`. Preserve local edits. Start a task branch from synchronized `main`.
2. Use [Development settings](ENVIRONMENT_VARIABLES.md#which-file-do-i-use) and the [local Redis proxy](ENVIRONMENT_VARIABLES.md#development-redis). Start `pnpm dev`. Stop the server with Ctrl+C. Do not stop a Redis instance used by another task.
3. Reproduce the issue, change the smallest relevant unit and run the [matching tests](TESTING.md#choose-a-check). Use a separate checkout for the [isolated browser suite](TESTING.md#isolated-e2e).
4. Check the diff for unintended credentials and generated files. Run `pnpm verify` and `pnpm knip`. Open a PR, address findings, and verify the latest commit before merging.

| Symptom | First check |
| --- | --- |
| Server exits during startup | Compare missing **names** with the [variable reference](ENVIRONMENT_VARIABLES.md#variable-reference). Check the current working directory and restart. |
| Signup is rate-limited or unavailable | Confirm the local Redis bridge is running and its token matches. Keep shared Redis out of local tests. |
| Schema changes fail | Verify the direct migration role and branch. Do not substitute owner access or rewrite applied migrations. |

## Documentation maintenance

**Would someone following the current guide misunderstand the design, miss a required step or take an unsafe action?** If so, update the affected sections in the same change. A one-line change to a backup destination qualifies. A layout fix, an internal refactor or a bug fix that restores documented behavior usually needs no guide edit.

Keep one explanation for each decision or procedure. Link to it wherever else it matters. Use the table to pick only the sections affected.

| What changed | Where to document it |
| --- | --- |
| Service boundaries, data flows, authentication or storage design | [Architecture](ARCHITECTURE.md). Explain the decision, its consequences and any changed diagram. |
| Local setup, build commands or the code review process | This handbook. Include any new prerequisites or required steps. |
| Configuration names, sources or scope | [Environment variables](ENVIRONMENT_VARIABLES.md). Keep the [public template](../.env.example) in sync for applicable settings. Use placeholders only. |
| Deployment, scheduled jobs, migrations, monitoring, backup or recovery | [Application operations](APPLICATION_OPERATIONS_GUIDE.md). Include the target, verification and recovery steps. |
| Required checks, test commands or isolation rules | [Testing](TESTING.md). Explain how to run the check safely and recognize success. |
| GST rules or dependency security policy | [GST guidance](GST_COMPLIANCE_NOTES.md) or [dependency guidance](./security/dependencies.md), as applicable. |
| Project purpose, quick start or guide locations | [README](../README.md). Keep the entry point short. |

For example, when replacing a hosting provider, explain the new service boundary once in Architecture. Put deployment and rollback steps in Operations. Update configuration, local setup and testing guidance only where those instructions change. Keep credentials and private account inventories outside Git.

Before review, check the actual code, scripts and workflows against the revised instructions. Update affected implementation files, configuration, tests and safeguards even when the guides stay unchanged. Search for obsolete names and paths, check links and run the relevant [test gates](TESTING.md). Preserve applied migrations and historical reports. Use the pull request for verification results and skipped checks. Ask the owner before creating a separate guide or permanent report.

## Background Jobs

The schedules in `lib/cron/schedules.ts` describe externally triggered routes. Starting the dev server does not register a scheduler. Use only a local origin and local secret for development. See [hosted jobs](APPLICATION_OPERATIONS_GUIDE.md#hosting-render-and-scheduled-jobs) for paths, timing and completion checks.

## Deploying and operating

A merge is separate from a release. Use [Staging](APPLICATION_OPERATIONS_GUIDE.md#6-verify-staging-on-demand), [Production](APPLICATION_OPERATIONS_GUIDE.md#7-release-to-production) and [backup recovery](APPLICATION_OPERATIONS_GUIDE.md#12-check-download-and-practise-recovery) for hosted work.
