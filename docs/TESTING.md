# Testing Invoice BizFolio

[Choose a check](#choose-a-check) · [Real PostgreSQL](#3-running-real-db-tests-locally) · [Isolated E2E](#isolated-e2e) · [Safety](#e2e-safety) · [Local Playwright](#running-playwright-locally) · [New test target](#replacing-a-test-target)

Use a disposable local database for real-Postgres tests. Playwright uses the dedicated E2E project. Neither workflow should use the Development database or a hosted Staging or Production target.

## Choose a check

Start from a frozen install with Node 24.x and the project pnpm version. Use a clean checkout with no private credentials for CI simulation. See [the CI workflow](../.github/workflows/ci.yml) for its placeholder environment. Keep the normal Development configuration separate.

| Change | Run | Passing means |
| --- | --- | --- |
| Documentation, paths or package scripts | `pnpm exec vitest run tests/unit/clean003-docs-guards.test.ts tests/unit/clean-sweep-guards.test.ts` | Referenced paths and guarded artifacts still exist. Review the actual instructions separately. |
| Everyday code change | `pnpm verify` then `pnpm knip` | Typecheck, lint ratchet, migration history and default Vitest suite pass. Knip checks unused code separately. |
| CI parity | `pnpm test:coverage` and `pnpm build` under CI placeholders | Coverage gates and bundling pass. This does not validate real service credentials. |
| Locking or tenant changes | `pnpm test:realdb` with the disposable database below | Concurrent operations behave as tested on real PostgreSQL. |
| Browser flows | [E2E setup](#isolated-e2e) | Selected synthetic journeys pass. Verify external integrations separately. |

On failure record the test, commit and first actionable error. Reproduce the file with `pnpm exec vitest run` followed by its path. A reduced-worker rerun can isolate resource pressure. Always report the original failure and verify the wider suite again. Do not update snapshots or baselines just to get a passing run.

## 1. Test Suite Architecture

Invoice BizFolio runs three distinct test layers to check fast feedback, database behavior and multi-tenant concurrency:

| Layer | Command | Database Engine | Concurrency / Locking Mode | Purpose |
|---|---|---|---|---|
| **Unit & Pure Logic** | `pnpm exec vitest run tests/unit` | None / Pure In-Memory | Vitest workers | Money math, GST state matrix, number formats, date policies, status transitions, URL guard. |
| **PGlite Integration** | `pnpm test:integration` | `@electric-sql/pglite` (WASM Postgres) | Single-connection in-memory | Statutory business rules, IDOR tenancy boundaries, profile isolation, credit note derivations, DB constraints/triggers. |
| **Real-Postgres Integration** | `pnpm test:realdb` | Real PostgreSQL 17 (Container or Neon branch) | Multi-connection TCP pool | Lock contention, `FOR UPDATE` isolation, concurrent invoice finalization, void races, double-approval races, quota enforcement, failure injection. |

---

## 2. Why Two Kinds of Integration Tests?

1. **PGlite (`tests/integration/**`)**:
   - Executes full PostgreSQL SQL dialect and triggers inside WebAssembly.
   - Extremely fast (sub-second setup, runs in-memory per suite).
   - **Limitation**: PGlite operates as a single connection. It cannot verify row-level lock contention (`SELECT ... FOR UPDATE`), transaction isolation serialization conflicts, or race conditions between simultaneous requests.

2. **Real PostgreSQL (`tests/realdb/**`)**:
   - Runs against an authentic PostgreSQL 17 server for CI. Check the target version separately before relying on version-specific behaviour.
   - Utilizes `node-postgres` (`pg` driver) pool with plain TCP connections.
   - Tests execute with `fileParallelism: false` and `maxWorkers: 1` so global business sequences do not collide across files.
   - Verifies that parallel finalizations serialize deterministically, sequence counters advance with zero gaps, and double-claim/quota races fail gracefully without corrupting state.

---

## 3. Running Real-DB Tests Locally

### Option A: Local Docker (Recommended)

Use only a trusted, isolated host. The supplied Compose port mapping is not restricted to loopback. For a private workstation prefer the loopback-only alternative below.

A lightweight test container is configured in `docker-compose.test.yml`. It uses `postgres:17` with tmpfs storage on port `54329` to avoid conflicting with any local Postgres server:

```bash
# 1. Start the test database
docker compose -f docker-compose.test.yml up -d

# 2. Export test database connection
export TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:54329/bm_test
# On Windows PowerShell:
# $env:TEST_DATABASE_URL = "postgresql://postgres:postgres@localhost:54329/bm_test"

# 3. Run real-DB suites
pnpm test:realdb

# 4. Stop and wipe throwaway data
docker compose -f docker-compose.test.yml down
```

**Loopback-only alternative** for PowerShell, if the port and container name are free. Use instead of Compose. Start with Docker Desktop running and an empty test environment. Do not reuse any existing database.

```powershell
docker run --rm --detach --name ibf-disposable-pg17 --tmpfs /var/lib/postgresql/data -p 127.0.0.1:54329:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=bm_test postgres:17
```

Stop if creation failed. Run `docker exec ibf-disposable-pg17 pg_isready -h 127.0.0.1 -U postgres -d bm_test` until ready. Set only the local test URL shown above in that shell, run `pnpm test:realdb` and stop the container you created with `docker stop ibf-disposable-pg17`. Clear the test URL by closing that shell.

### Option B: Disposable Neon Branch

Use a separate, empty, approved throwaway project. Never use ibf-e2e, Development, hosted Staging or Production. Set the URL privately in that process only. The disposable flag cannot establish ownership or protect arbitrary shared targets.

To run against a remote Neon branch:

```bash
export TEST_DATABASE_URL="postgresql://user:pass@ep-branch-name.region.aws.neon.tech/neondb?sslmode=require"
export TEST_DATABASE_IS_DISPOSABLE=1
pnpm test:realdb
```

---

## 4. Production Database Safety Guard (`url-guard.ts`)

Destructive concurrency tests clear and mutate tenant rows. To prevent catastrophic data loss or accidental test execution against production or staging environments, `validateTestDatabaseUrl` runs before any network connection or migration:

1. **Missing URL Hard Failure**: If `TEST_DATABASE_URL` is empty or undefined, tests fail immediately with a descriptive error. They **never silently skip**.
2. **Production URL Matching**: Rejects any test URL targeting the same host and database as `DATABASE_URL` or `DATABASE_URL_UNPOOLED`.
3. **Neon Host Normalization**: Normalizes `-pooler` connection strings (`ep-xyz-pooler...`) to direct endpoint hosts so pooler vs direct URL variations are caught.
4. **Remote Host Guard**: Any non-localhost target (`not in localhost, 127.0.0.1, ::1`) requires `TEST_DATABASE_IS_DISPOSABLE=1`. Without this explicit flag, execution is refused immediately.

---

## 5. Must-Have Concurrency & Tenancy Test Matrix

| Audit Issue | Invariant Under Test | Test Suite File | Engine |
|---|---|---|---|
| **API-001** | IDOR & Tenant Isolation | `tests/integration/api001-tenant-isolation.test.ts` | PGlite |
| **API-002** | Parallel Finalize & Gapless Sequences | `tests/realdb/finalize-concurrency.test.ts` | Real Postgres |
| **API-002** | Failure Injection (Post-allocation rollback) | `tests/realdb/api002-failure-injection.test.ts` | Real Postgres |
| **API-003** | Parallel Payments & Overpayment Prevention | `tests/realdb/payment-concurrency.test.ts` | Real Postgres |
| **API-004** | Credit-Note Over-Credit & Invariant Binding | `tests/realdb/payment-concurrency.test.ts` (Test 5) | Real Postgres |
| **API-007** | Profile Edit Settings Isolation | `tests/integration/api007-profile-settings-isolation.test.ts` | PGlite |
| **API-009** | Double Approval & Claim Concurrency | `tests/realdb/api009-double-approval.test.ts` | Real Postgres |
| **API-010** | Monthly Quota & Trial Expiration Race | `tests/realdb/api010-quota-trial.test.ts` | Real Postgres |
| **AUTH-004**| GSTIN Uniqueness & Identity Locks | `tests/realdb/auth004-gstin-uniqueness.test.ts` | Real Postgres |
| **DB-001**  | Immutability Trigger Protection | `tests/integration/db001-immutability.test.ts` | PGlite |

---

## 6. Determinism & Test Writing Rules

1. **Assert Invariants, Not Timings**: Never assert which concurrent branch wins; assert that exactly one wins and that all losers fail with typed domain errors.
2. **Barrier Synchronization**: Use `runConcurrently` (`tests/realdb/helpers/concurrency.ts`) backed by `createGate()` so requests hit Postgres as simultaneously as the runtime event loop allows.
3. **No Sleeps**: Avoid `setTimeout` sleeps to coordinate races.
4. **Zero Skips**: No `describe.skipIf`, `it.skip`, `.only`, or `retry > 0` allowed in `tests/realdb/**`. Guarded by `tests/unit/realdb-suite-integrity.test.ts`.
5. **Integer Money**: All financial quantities must be expressed in integer paise.

---

## 7. Historical mutation verification (TEST-002)

These outcomes describe the original exercise. A normal test run does not reapply these mutations.

| # | Invariant Under Test | Mutation Introduced | Test Suite Expected to Fail | Result |
|---|---|---|---|---|
| **M1** | API-002 | Remove `.for('update')` from `lockDraftInvoice` | `tests/realdb/finalize-concurrency.test.ts` | KILLED |
| **M2** | API-003 | Remove `.for('update')` from invoice lock in `recordPaymentInTransaction` | `tests/realdb/payment-concurrency.test.ts` | KILLED |
| **M3** | API-003 | Delete remaining balance overpayment check | `tests/realdb/payment-concurrency.test.ts` | KILLED |
| **M4** | API-004 | Delete over-credit check in `finalize-credit-note-tx.ts` | `tests/realdb/payment-concurrency.test.ts` | KILLED |
| **M5** | API-009 | Remove `status = 'pending'` predicate in approval UPDATE | `tests/realdb/api009-double-approval.test.ts` | KILLED |
| **M6** | DB-001 | Comment out invoice immutability trigger in migration | `tests/integration/db001-immutability.test.ts` | KILLED |
| **M7** | API-001 | Remove `business_id` predicate from ownership helper | `tests/integration/api001-tenant-isolation.test.ts` | KILLED |
| **M8** | API-010 | Remove finalize-time quota check | `tests/realdb/api010-quota-trial.test.ts` | KILLED |
| **M9** | AUTH-004| Remove duplicate-GSTIN (23505) mapping | `tests/realdb/auth004-gstin-uniqueness.test.ts` | KILLED |
| **M10**| DB-007 | Comment out audit log trigger in migration | `tests/integration/db007-audit-log.test.ts` | KILLED |

---

## 8. Run tests with the CI environment

In CI (`.github/workflows/ci.yml`, "Quality gates" job) the tests run with obviously fake placeholder values (e.g. `NEXT_PUBLIC_APP_URL=https://ci.example.invalid`, `NEXT_PUBLIC_SUPPORT_EMAIL=support@ci.example.invalid`) so no secrets are needed. Before pushing, run the suite once with that same `env:` block exported: a test that passes locally can fail in CI when it depends on a default value.

**Contact Email Mocking Note**:
Tests that assert on support or feedback contact emails (such as `NEXT_PUBLIC_SUPPORT_EMAIL` or `FEEDBACK_RECIPIENT_EMAIL`) must mock `@/lib/config/contact` directly:
```typescript
vi.mock('@/lib/config/contact', () => ({
  SUPPORT_EMAIL: 'support@example.invalid',
  FEEDBACK_RECIPIENT_EMAIL: 'support@example.invalid',
}));
```
Relying on raw `process.env` values in tests causes failures across different local and CI environments.

---

## 9. Guard Tests (Trip-Prone Invariants)

Invoice BizFolio maintains automated static AST and import-chain guard tests to prevent architectural erosion. When modifying code, be aware of the following tests that developers are most likely to trip:

| Guard Test | Invariant Enforced | What Breaks It |
|---|---|---|
| `tests/unit/perf005-client-bundle-guards.test.ts` | Client bundle isolation | Importing `drizzle-orm`, `lib/db/schema`, `node:*`, or `lib/security/upload.ts` (directly or transitively) into a `'use client'` module. |
| `tests/unit/debt003-split-guards.test.ts`, `tests/unit/debt003b-split-guards.test.ts` | Line limits for the DEBT-003 splits | Letting a split entry file (invoice form, checkout form, admin console, billing tab, sidebar) or any file in their split folders grow past its limit (300–400 lines; the exact limits are in the two tests). |
| `tests/unit/use-server-exports.test.ts` | Next.js `'use server'` exports | Exporting anything other than functions (constants, Zod schemas, objects, types-as-values) from a `'use server'` file. |
| `tests/unit/action-permissions.test.ts` | Action authorization coverage | Adding a Server Action in `lib/actions/` without registering its access category in `lib/auth/action-permissions.ts`. |
| `tests/unit/fe005-guards.test.ts` | External UPI QR domain ban | Referencing external QR generation domains (e.g. `api.qrserver.com`) in `app/`, `components/`, or `lib/`. |
| `tests/unit/p3-wrapup-guards.test.ts` | Native browser dialog ban | Using `window.alert()`, `window.confirm()`, or `window.prompt()` instead of `ConfirmDialog`. |

| `tests/unit/clean003-docs-guards.test.ts` | Living documentation accuracy | Referencing non-existent repo paths, broken relative markdown links, or invalid pnpm commands in living docs. |
| `pnpm knip` | Dead code & dependency audit | Leaving unused files, unreferenced exports/types, or unused dependencies in the codebase. |

---

## 10. Knip exceptions

The repo enforces `knip` in CI (Quality gates) to detect dead code and unused files, dependencies, and exports. The following intentional exceptions are configured in `knip.json`:

1. **Ignored Files (`ignore`)**:
   - `config/security-headers.d.mts`: TypeScript declaration companion typing `config/security-headers.mjs` (imported by `next.config.mjs`, `lib/observability/sentry-config.ts`, and unit tests).
   - `scripts/ci/audit-gate-core.d.mts`: TypeScript declaration companion typing `scripts/ci/audit-gate-core.mjs` (imported by audit scripts and unit tests).

2. The old Neon UI peer `@tanstack/react-query` and its Knip exception were retired with the UI stack. The cleanup guard checks that those packages stay out of the application.

3. **Rules (`rules`)**:
   - `types: off` / `nsTypes: off`: Exporting Props, Result, and schema types across domain and UI modules is our established project convention. All other Knip rules remain strictly enabled.

The `preinstall` hook runs the local `scripts/check-package-manager.cjs` check with Node. It needs no external helper or Knip exception.

Run `pnpm knip` locally before pushing; CI fails on any finding.

Run `pnpm knip` before pushing. Remove unused code or document a narrow exception. CI checks the result.

## Testing & coverage (TEST-001)

- **Scope & Protection**:
  Unit test suite covers statutory tax math, invoice numbering, IST date handling, invoice payment/lifecycle status, subscription entitlements, and statutory words.
- **Explicit Test Policy Labelling**:
  Use explicit policy labels in their describe/it titles:
  - `SPEC`: Statutory / business specification (must never be broken without legal review).
  - `ORACLE`: Cross-checked against independent reference model (BigInt, pure math).
  - `PROP`: Mathematical property (invariance, symmetry, identity, monotonic).
  - `CHAR`: Characterization of current production behaviour.
  - `it.todo`: Documented gap, defect, or out-of-scope statutory extension.
- **Oracle Differential Testing**:
  Differential testing comparing Drizzle/JS runtime against an arbitrary-precision integer model (`BigInt`) across random seeds and full edge distributions.
- **Coverage Thresholds & CI Enforcement**:
  See [Vitest configuration](../vitest.config.mts). GST and money require 90% across all four metrics. Other listed core modules require 90% for lines, statements and functions, and 85% for branches. Enforced in CI via `pnpm test:coverage`.
- **Statutory Change Guard**:
  Rule: no change to tax or rounding logic may land without an accompanying `SPEC` test.
- **Discrepancy Registry**:
  See `docs/reports/TEST-001-findings.md` for registered statutory ambiguities, defects, and edge-case behaviors.

## Isolated E2E

The required check retains the name **E2E staging configuration**. The current workflow targets the dedicated `ibf-e2e` project. Never point the suite at Development or either hosted app. The [workflow](../.github/workflows/e2e.yml) does not fall back to older secrets.

The Playwright suite (`e2e/`) runs in GitHub Actions (`.github/workflows/e2e.yml`) on eligible same-repository pull requests and from
the manual "Run workflow" button. **The pull request is built and
started on the GitHub runner** and the tests run against `http://localhost:3000`.

```
PR push ──► GitHub Action: migrate the test database ──► pnpm build ──► pnpm start (localhost:3000)
                          ──► wait for /ping ──► Playwright ──► report artifact (kept 7 days)
```

If a required secret or variable is missing on a same-repository PR or manual run, **E2E staging configuration**
fails and Playwright does not start. Dependabot and fork PRs do not receive repository secrets; verify those
in an isolated checkout only after reviewing the changes. Never give untrusted code secrets.

### What the runner app uses

| Piece | Value |
|---|---|
| Database | The **test** Neon database (pooled URL for the app and tests, direct URL for migrations) |
| Sign-in | That database's **own Neon Auth** (`IBF_E2E_NEON_AUTH_BASE_URL`). Neon allows `localhost` while "Allow Localhost" is ON, so no trusted-domain entry is needed. |
| Rate limits | A **local Redis look-alike** on the runner (Redis + `serverless-redis-http` service containers), empty every run, and the specs still reset the auth counters between scenarios on that local host only (one run can sign up 4 users from one IP; the limit is 3 per hour). The app reaches it through `scripts/ci/upstash-local-proxy.ts` (`http://localhost:8080`), which removes the Upstash-only `allow-key-locking` script flag that normal Redis rejects; the rate-limit logic itself is unchanged. `lib/env.ts` accepts this `http://localhost` address in local development or explicitly isolated validation-skipped runs, never on Render. The runner needs no hosted Redis credentials. |
| Cookie secret, cron secret | Fresh random values generated by the workflow **every run** (masked, never stored) |
| PDF, e-mail, file storage, payee | **Fake** values: no real PDF render, e-mail or upload can happen. For eligible runs, global setup saves missing synthetic payee details through Super Admin in the test database. |
| App address | `http://localhost:3000`. The runner sets `SKIP_ENV_VALIDATION=1`, because production validation rejects `localhost` addresses. This is ignored on Render. |
| E-mail confirmation | `E2E_VERIFY_MODE=db`: the tests mark the test address verified in the database (sign-up uses 6-digit codes; there is no mailbox test any more). |

### GitHub secrets and variables

Set these repository secrets in Settings → Secrets and variables → Actions. Source the first six from the E2E vault only.

| Secret | Purpose |
| --- | --- |
| `IBF_E2E_DATABASE_URL` | Pooled application URL for bizfolio_app |
| `IBF_E2E_DATABASE_URL_UNPOOLED` | Direct bizfolio_migration URL for preflight and migration |
| `IBF_E2E_NEON_AUTH_BASE_URL` | Matching Neon Auth URL with localhost enabled |
| `IBF_E2E_ADMIN_EMAIL` | Synthetic e2e-admin@example.test |
| `IBF_E2E_ADMIN_PASSWORD` | Test Administrator password |
| `IBF_E2E_VERIFIER_PASSWORD` | Signup Verifier password injected as E2E_VERIFIER_PASSWORD for Playwright only |
| `E2E_CONFIRM_STAGING` | Existing safety confirmation, exactly yes-this-is-not-production |

Set repository variables under GitHub Settings → Secrets and variables → Actions → Variables. Use comma-separated hostnames without URLs or credentials. Mirror the lists in the ignored `.env.e2e.local` using the runner names.

| GitHub repository variable | Runner and local name | Purpose |
|---|---|---|
| `IBF_E2E_DB_HOST_ALLOWLIST` | `E2E_DB_HOST_ALLOWLIST` | Allow only the pooled and direct hosts of `ibf-e2e`. |
| `E2E_SHARED_DB_HOSTS` | `E2E_SHARED_DB_HOSTS` | Reject both forms of current Staging and legacy Test during isolated preflight. Keep this list nonempty. |
| `E2E_FORBIDDEN_DB_HOSTS` | `E2E_FORBIDDEN_DB_HOSTS` | Block both forms of current and legacy Production and Staging/Test. |
| `E2E_FORBIDDEN_HOSTS` | `E2E_FORBIDDEN_HOSTS` | Block protected app hosts. |

Remove each legacy exclusion only after retiring its database. Keep current Staging in both exclusion lists.

### E2E safety

Before any browser starts, `assertSafeTarget` (`e2e/support/env.ts`) refuses to run unless all of these hold:
- **Confirmation phrase**: `E2E_CONFIRM_STAGING="yes-this-is-not-production"`.
- **App address**: the host of `E2E_BASE_URL` is not in `E2E_FORBIDDEN_HOSTS` (the production address).
- **Database hosts**: the pooled and the direct test database hosts are in `E2E_DB_HOST_ALLOWLIST` and not in `E2E_FORBIDDEN_DB_HOSTS` (the production Neon hosts).
- **Rate-limit reset**: keys are deleted only when `E2E_UPSTASH_ALLOW_FLUSH` is on and the Redis host is in `E2E_UPSTASH_HOST_ALLOWLIST` (CI: `localhost`), and only the auth rate-limit keys.

The workflow serializes runs, checks role names and endpoint agreement before migrations, and serves the app on localhost. The test administrator is synthetic. The application role cannot modify Neon Auth or invoke the verifier. The migration role does not verify users.

Keep signup verification enabled. Only Playwright uses the direct bizfolio_e2e_verifier login. It calls the branch-bound `ibf_e2e.confirm_signup(text)` function for the test administrator or a generated journey, staff or CA identity under example.test. This tests sign-in after confirmation, not email delivery. Never give the app or CI an owner URL.

#### How the Auth URL reaches the app

The workflow checks the `IBF_E2E_NEON_AUTH_BASE_URL` secret under the name `E2E_NEON_AUTH_BASE_URL`. The isolated app receives the same endpoint as `NEON_AUTH_BASE_URL`. For a local run, pass only that isolated endpoint to the app. Keep the verifier password out of the app process.

The shared and forbidden lists can include retired endpoints. Those entries block accidental reuse. They do not grant access or require the old services to run.

#### Local runner inventory

Use 17 explicit settings in the private runner file. CI maps the secrets and variables above, then supplies run-specific values. The two historical STAGING names are still required by the interface.

| Group | Names | Check |
| --- | --- | --- |
| Target | `E2E_TARGET`, `E2E_BASE_URL`, `E2E_CONFIRM_STAGING` | isolated, local port 3100, explicit non-production confirmation |
| Destinations | `E2E_DB_HOST_ALLOWLIST`, `E2E_SHARED_DB_HOSTS`, `E2E_FORBIDDEN_DB_HOSTS`, `E2E_FORBIDDEN_HOSTS` | Match GitHub. The allowlist maps from `IBF_E2E_DB_HOST_ALLOWLIST`. Check both direct and pooled hosts. |
| Database | `E2E_DATABASE_URL`, `E2E_STAGING_DATABASE_URL_UNPOOLED` | Restricted app role plus separate direct migration role on ibf-e2e |
| Auth | `E2E_NEON_AUTH_BASE_URL`, `E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD` | Same branch and synthetic login. App admin allowlist must include the test email. |
| Signup | `E2E_VERIFIER_PASSWORD`, `E2E_VERIFY_MODE`, `E2E_EXPECT_VERIFICATION_REQUIRED` | Runner-only verifier, db mode, verification expected |
| Services | `E2E_UPSTASH_ALLOW_FLUSH`, `E2E_EXPECT_ARCHIVAL` | Both false in saved settings. No hosted archival assertion. |

Leave `E2E_UPSTASH_REST_URL`, `E2E_UPSTASH_REST_TOKEN` and `E2E_UPSTASH_HOST_ALLOWLIST` commented except for the per-process disposable reset under [Running Playwright locally](#running-playwright-locally). Leave `UPDATE_A11Y_BASELINE` unset unless intentionally reviewing a new baseline.

### Running Playwright locally

For a full manual run prepare the separate application first. To target one spec, pass its path after the Playwright test command. The runner variables alone cannot start the server. Use the [workflow](../.github/workflows/e2e.yml) as the reference for the migration, seed, build and preflight sequence. Only run migrations and seeds on a confirmed disposable target.

Use a separate checkout without Development's `.env.local`. Keep runner settings in git-ignored `.env.e2e.local`. Never load the entire file into the app process. Check that local ports 3100, 8079 and 8080 are free and no CI run is using the same database. GitHub Actions uses port 3000 on its own runner.

1. Start the local Redis look-alike (Docker Desktop running):
   ```bash
   docker network create bm-e2e
   docker run -d --rm --name bm-e2e-redis --network bm-e2e redis:7-alpine
   docker run -d --rm --name bm-e2e-srh --network bm-e2e -p 127.0.0.1:8079:80 -e SRH_MODE=env -e SRH_TOKEN=e2e-local-srh-token -e SRH_CONNECTION_STRING=redis://bm-e2e-redis:6379 hiett/serverless-redis-http:0.0.10
   ```
2. In a second terminal: `pnpm e2e:redis-proxy` (listens on `http://127.0.0.1:8080`). Check it:
   `curl -H "Authorization: Bearer e2e-local-srh-token" -H "Content-Type: application/json" -d '["PING"]' http://localhost:8080/` must answer `PONG`.
3. Use the app settings from `e2e.yml` with the isolated test database and Auth endpoint, fake external services,
   fresh temporary cookie and cron secrets, `UPSTASH_REDIS_REST_URL=http://127.0.0.1:8080`,
   `SKIP_ENV_VALIDATION=1` and `NEXT_PUBLIC_APP_URL=http://localhost:3100` for both build and start.
   Run `pnpm build` then `pnpm exec next start -H 127.0.0.1 -p 3100`. Keep migration and verifier credentials out of the app.
4. In a fresh terminal in the isolated checkout, explicitly load the runner settings. For example, run `node --env-file=.env.e2e.local node_modules/@playwright/test/cli.js test` with no inherited conflicting values. Alternatively run `pnpm e2e` with the settings already loaded, including `E2E_BASE_URL=http://localhost:3100`.
   Only for the disposable instance above, set `E2E_UPSTASH_REST_URL=http://127.0.0.1:8080`,
   `E2E_UPSTASH_HOST_ALLOWLIST=127.0.0.1`, the bridge token as `E2E_UPSTASH_REST_TOKEN` and
   `E2E_UPSTASH_ALLOW_FLUSH=true` for that process so scenarios can reset signup rate limits.
   Keep the saved flag false and leave `UPDATE_A11Y_BASELINE` unset during ordinary runs.
5. Stop the app and proxy (Ctrl+C), then `docker stop bm-e2e-srh bm-e2e-redis` and `docker network rm bm-e2e`.

Load env files with `node --env-file`, not shell `source`: the database URLs contain `&`.

#### Commands for a configured runner

Choose one command for the task. The migration command writes to the isolated database. Run it only during approved setup after the destination checks, before starting the suite.

```bash
# Run full E2E suite headlessly
pnpm e2e

# Run with interactive Playwright UI
pnpm e2e:ui

# Run headed in Chromium
pnpm e2e:headed

# List all discovered tests
pnpm e2e:list

# Open the HTML test report
pnpm e2e:report

# Apply migrations to the test database (CI does this before every run)
pnpm e2e:migrate-staging
```

### Subscription checkout setup

On the GitHub Actions localhost runner, the test admin saves synthetic payment details through the admin form only if the test database has no payee row. Existing rows are preserved. For manual local runs, save synthetic details under **Super Admin → Gateways & Settings → Edit Payment Details** before testing checkout.

### Diagnose failures

Use `pnpm e2e:list` for discovery and `pnpm e2e:report` to open a local report. Discovery is not execution. A focused run can pass a spec path to the test command. Before retrying, check the exact host, credential role, matching Auth URL and admin access. For signup limits wait or reset only the disposable bridge above. Never widen an allowlist. Treat traces, screenshots and session files as private. Test actual PDF delivery and outbound mail separately on an approved target.

### Accessibility baseline

```bash
UPDATE_A11Y_BASELINE=1 pnpm e2e --project=quality
```

Review the diff in `e2e/a11y-baseline.json` and commit it with the change.

### Replacing a test target

Do not reset the dedicated project between runs. A replacement requires separate approval, role provisioning, migrations, scoped grants and seed data.

For a newly approved E2E project with Neon Auth enabled, use the [one-time verifier setup](sql/install-e2e-verifier.sql).
Check the project and branch in Neon, substitute its branch ID in both guards and run the SQL as `neondb_owner` outside migrations and CI.
The login starts without a password. Set it privately with psql's `\password bizfolio_e2e_verifier` on that same direct owner connection.
Verify the login cannot access Auth tables directly and neither the app nor the migrator can execute the function.
Update the isolated credentials and both allowed hosts together. Confirm the old endpoint is excluded before running tests.

### Playwright coverage

The E2E suite verifies:
- **Core Multi-Tenant Journey** (`01-journey.spec.ts`): Signup, email verification, business onboarding, customer & product creation, draft invoice creation with line-item GST calculations, statutory numbering, finalization preview verification, credit note issuance with remaining unit decrement, subscription checkout & UPI evidence submission, admin claim approval with role escalation, and multi-sheet GSTR-1 Excel export.
- **Security & Multi-Tenant Isolation** (`02-security-isolation.spec.ts`): Cross-tenant invoice detail access denied, invoice PDF/print route isolation, archival token signing & replay protection, unauthenticated route redirection, and admin-only privilege gates.
- **Not Found & Route Boundaries** (`03-not-found-and-boundaries.spec.ts`): Branded 404 views for nonexistent routes, nonexistent entity IDs handled gracefully inside authenticated shell without crashing, and dev-only boundary harnesses blocked in preview/production.
- **Mobile Smoke** (`04-mobile-smoke.spec.ts`): Viewport verification (375x667) ensuring zero horizontal scroll overflow (`scrollWidth <= clientWidth + 1`), visible primary actions, and clean console logs.
- **Accessibility Ratchet** (`05-a11y.spec.ts`): WCAG 2.1 AA audits across 11 key views using `@axe-core/playwright`. Ratchet prevents new violations while tracking improvements.
- **Print Layout & PDF** (`06-print-layout.spec.ts`): Media print emulation verifying navigation chrome hiding, A4 width boundaries (≤ 794px), and valid `%PDF-` generation.
- **Team members** (`08-team.spec.ts`): the owner invites a new person, who signs up through the invite link, joins as staff, sees the staff view, and loses access when removed.
- **Read-only accountant / CA** (`09-ca.spec.ts`): the plan gate for the Accountant role, then a CA who can view but not change business data.
- **Bulk import** (`10-bulk-import.spec.ts`): the Professional plan gate, then importing customers and products from an Excel file.
- **Notifications** (`11-notifications.spec.ts`): the bell panel, its settings link and notification preferences.
- **Professional checkout** (`12-professional-checkout.spec.ts`): the Professional plan checkout screens (no payment claim is submitted; `01-journey` covers claims and approval).

- **Independent Money & Statutory Oracle**:
  E2E assertions use a completely independent integer-paise tax engine (`e2e/support/money.ts`) rather than importing production helpers from `lib/gst/*`, eliminating circular test errors.

### Playwright projects (`playwright.config.ts`)

One worker, run in this order: `journey` (specs 01–03) first; then `mobile` (04), `quality` (05–06), `team` (08), `import` (10), `notifications` (11) and `checkout` (12), which depend on `journey`; `ca` (09) depends on `team`.

### Where to change a test

| Path | Responsibility |
| --- | --- |
| `e2e/fixtures/` | Shared typed Playwright fixtures |
| `e2e/pages/` | Page objects and reusable browser interactions |
| `e2e/setup/` | Suite setup and preflight checks |
| `e2e/specs/` | End-to-end journeys and assertions |
| `e2e/support/` | Environment guards, data helpers, independent calculations and export checks |
| `e2e/a11y-baseline.json` | Reviewed accessibility baseline |
| `playwright.config.ts` | Project order, dependencies and runner options |

Use `pnpm e2e:list` for the live test inventory. A passing isolated run does not verify hosted file storage, Cloudflare rendering or delivery of real email.
