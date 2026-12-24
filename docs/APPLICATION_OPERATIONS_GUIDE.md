# Invoice BizFolio application operations guide

[Start and maintain the app](#11-operator-reference) · [Check and restore backups](#12-check-download-and-practise-recovery) · [Staging](#6-verify-staging-on-demand) · [Release](#7-release-to-production) · [Release engineering](#release-engineering) · [Database roles](#database-roles) · [Incident recovery](#incident-recovery)

Use this checklist for an existing installation. Record the date, operator, environment, commit and evidence for each release outside this file. An unchecked box is a check for the next release, not a request to recreate a service.

> **Stop if the target is unclear.** Do not replace Production settings to test a change, flush Production Redis, reset an existing database or delete a provider account.

## 1. Identify the environment

| Environment | Neon project and matching IDrive document bucket | App and rate limiting |
| --- | --- | --- |
| Development | `ibf-development` | Local app, local Redis REST proxy on 18080 |
| Isolated E2E | `ibf-e2e` | Disposable runner with its own Redis. CI uses simulated external services. |
| Staging | `ibf-staging` | On-demand Render service with authenticated internal Render Key Value |
| Production | `ibf-production` | Live Render service with dedicated Upstash credentials |

Stay within the pilot’s free plans. Review shared Render usage before every Staging session. Keep document buckets private and preserve Production document versioning. Verify each service uses its own scoped key.

The fifth private bucket, `ibf-production-backups`, holds encrypted database backups only. A branch named `production` can occur inside several Neon projects. Always check the project and endpoint before using the branch.

## 2. Pilot implementation history

The numbered references in source comments refer to these completed changes. Use sections 3–12 for current instructions.

| Reference | Implementation |
| --- | --- |
| 2.1–2.3 | Pilot feature switches, landing content and six-digit Neon Auth verification |
| 2.4–2.6 | Render health endpoints, scheduled job acknowledgement and notification behaviour |
| 2.7–2.9 | Encrypted backups, isolated E2E runner and Brevo transactional mail |
| 2.10–2.11 | Branding, contact validation and deployment documentation |

## 3. Check existing services

- [ ] Compare the target against the [service matrix](ENVIRONMENT_VARIABLES.md#environments). Confirm the app URL, Neon project, Auth origin, document bucket, Redis service and monitoring environment all agree.
- [ ] Keep localhost disabled in Production Neon Auth. Verify the intended origin, signup codes and session revocation after password reset. Neon Auth handles authentication mail separately from Brevo.
- [ ] Verify the target's Turnstile hostname and Cloudflare PDF credentials. Use approved test recipients for Staging mail. Keep external delivery disabled until the applicable controls are verified.
- [ ] **3.9 Sentry.** Check the separate Staging and Production projects, environment labels, build settings and alert recipients. Check the Production archival monitor without recreating the retired Test environment.
- [ ] **3.12 Scheduled jobs.** Check the last successful `retry-invoice-archival` and `daily-notifications` runs in cron-job.org. Confirm their Production origin. Use the [manual fallback](../.github/workflows/run-cron-now.yml) only for an approved recovery or retry.
- [ ] **3.13 UptimeRobot.** Review Production availability and alert delivery. A green uptime check does not prove a backup or scheduled job ran.

## 4. Prepare Development and isolated E2E

- [ ] Follow the [environment table](ENVIRONMENT_VARIABLES.md#variable-reference) and [template](../.env.example). Start the Development Redis pair and proxy if needed. Keep the local files private.
- [ ] Run the applicable local checks. Follow the [isolated runner instructions](TESTING.md#isolated-e2e) for browser testing. The check called **E2E staging configuration** targets `ibf-e2e`, never the hosted Staging app.
- [ ] Confirm the allowlist contains only the isolated database pair. Keep the shared and forbidden host lists populated. Legacy host entries are exclusions. Keep the signup verifier and direct migration credentials out of the running app.

## 5. Handle credentials

- [ ] Use the password manager entry for the selected environment. Keep owner, migration, application and backup access separate. Use the pooled application URL at runtime and direct migration access only for schema work.
- [ ] Keep secrets out of Git, screenshots, logs and `NEXT_PUBLIC_*`. Rebuild after changing public build-time settings. Never bypass environment validation on Render.
- [ ] If a credential is exposed, rotate it and update its consumers together. Verify the replacement and revoke the exposed value. Keep rollback material private.
- [ ] Set the six payment fields through Super Admin in the intended database. Use synthetic payment details outside Production. Do not add payment environment variables.

## 6. Verify Staging on demand

- [ ] Check remaining shared Render hours, the target service and the intended revision. Resume only Staging. Confirm the service is running that revision before testing.
- [ ] Use synthetic records, controlled inboxes and Staging credentials. Check signup, wrong or expired codes, resend, password reset, team invitations, admin access and separation of users' rate limits.
- [ ] Check dashboard and invoice speed, bulk import, report export and account data export. Inspect memory use and browser CSP reports. Test form behaviour on a real phone.
- [ ] **MONEY-01** — Reject `INV/{SEQ:4}` because its yearly counter lacks a financial year. Accept yearly formats with `{FY}` or `{FYYYY}`, and the monthly example `INV/{YY}{MM}/{SEQ:4}`.
- [ ] **MONEY-02** — Select a saved customer and edit only the GSTIN. Confirm the customer stays linked and the preview and finalized invoice both show the GSTIN entered on the draft.
- [ ] **MONEY-04** — Reject credit-note prefixes longer than six characters and check the number preview.
- [ ] Finalize a synthetic invoice and credit note. Check archive status, private download from `ibf-staging`, printing and regeneration. Verify customer email and WhatsApp behaviour against the current feature flags.
- [ ] Confirm that a normal user cannot open Super Admin pages. Verify that password reset revokes old sessions and team invitation acceptance requires a verified email. Test rate limits from separate networks.
- [ ] Verify the payment claim and approval flow with synthetic details, feedback routing, notifications and the Staging Sentry environment. Keep search indexing disabled.
- [ ] If testing scheduled operations, use an isolated test harness. Check duplicate notification protection, archival retry and alerting without firing Production jobs or invalidating live credentials.
- [ ] Verify that the notification bell updates after navigation and refocus. Review CSP violations before proposing enforcement in a separate change. Check robots and sitemap behaviour against the intended indexing setting.
- [ ] Record failures and **suspend Staging after the session**, including after a failed test. Confirm suspension in Render.

## 7. Release to Production

- [ ] Review the public-use readiness items below, release blockers, applicable feature flags, support address, indexing decision and current recovery options.
- [ ] Check the reviewed commit, required CI results and any schema changes. Confirm a usable backup and rollback plan for the current environment. Retired pilot services are no longer a rollback option.
- [ ] Follow the [release procedure](#release-engineering). Keep Production auto-deploy off. A merge alone does not authorize deployment. Apply migrations in the reviewed order and manually deploy only the approved revision.
- [ ] Verify the deployed revision, health, sign-in, existing Super Admin access and saved payment settings without creating real financial transactions. Check monitoring and scheduled operations. Stop and investigate if any target or result differs from the plan.

## 8. Close the release

- [ ] Record evidence without secrets, including any rollback decision. Confirm Production jobs are in their intended state and Staging is suspended.
- [ ] Remove only approved temporary test resources. Treat any infrastructure retirement or credential revocation as a separate decision.

## 9. Ongoing checks

| When | What to verify |
| --- | --- |
| Daily | Check [Nightly database backup](../.github/workflows/backup-db.yml) on main, the latest daily object and any failed scheduled jobs. The scheduled time is 21:00 UTC (02:30 IST the next day). Runs can be delayed or skipped. |
| Weekly | Check Sunday copies, Sentry errors, failed PDF archives, service availability and quota usage. Confirm the backup workflow is still enabled. |
| Monthly | Review Render hours, Redis commands, storage growth, email volume, PDF usage, account access and dependency exceptions. |
| Quarterly | Practice a restore in isolation using the [recovery procedure](#12-check-download-and-practise-recovery). Record the backup used, elapsed time and validation results. |

Keep the newest seven daily and four Sunday copies. Verify `BACKUPS_ENABLED`, `BACKUP_S3_BUCKET=ibf-production-backups` and the scoped `production-backups` environment when troubleshooting. Keep the matching decryption passphrase available.

The dump covers `public` and `drizzle`. Neon Auth needs separate Neon recovery. IDrive documents are outside this dump. Version history may help recover a file, but there is no independent document backup. Regenerating an invoice from database records may produce a different PDF.

## 10. Capacity and upgrades

Check the [dependency audit policy](security/dependencies.md) and review any expiring exceptions before release.

Review response times, memory, shared runtime hours, recovery needs and provider quotas before upgrading. Verify current prices and limits in the relevant provider account. Review domain authentication before expanding customer email delivery. Obtain separate approval for paid changes, public indexing or changes to retention.

## 11. Operator reference

Use the private credential inventory to locate the matching entry. Keep private identifiers, connection strings and tokens there. Use [the environment table](ENVIRONMENT_VARIABLES.md#variable-reference) and [template](../.env.example) for the full contract. Never paste the template over a working file.

### Choose the destination first

| Task | Where to work | What to check |
| --- | --- | --- |
| Develop | Repository root, private `.env.local` | Development only, port 3000. No real mail, hosted PDFs, Turnstile or remote error reporting by default. |
| Automated journeys | Separate checkout, private `.env.e2e.local` loaded only into Playwright | Port 3100 locally, 3000 on CI. [E2E setup](TESTING.md#isolated-e2e) covers the 17 runner settings. |
| Rehearse | Render → ibf-staging → Environment | 26 saved keys at review. Use internal Redis, test Turnstile, PDF and Sentry. No Brevo delivery. Suspend after testing. |
| Release | Render → invoice-bizfolio → Environment | 30 saved keys at review. Upstash and Brevo enabled. Check the approved commit and keep automatic deploys off. |
| Scheduled backups and migrations | GitHub → Settings → Environments | Separate main-only environments. The backup runs unattended. Migrations need approval. |
| Find a failure | Render events and logs, Sentry issues, UptimeRobot, Actions and cron-job.org | Start with the affected environment, time, revision and request ID. Avoid copying personal data. |

Counts are a snapshot. A correctly named key can still have the wrong value. Compare destinations privately, then verify the actual feature.

### Get or replace settings

Use the [source and verification matrix](ENVIRONMENT_VARIABLES.md#where-settings-come-from) for each field. Record the environment and affected consumers privately. Keep a valid fallback until the feature works with the replacement. An invalidated credential needs a fresh replacement.

### Everyday tasks and troubleshooting

- **Start Development.** Follow [local setup](DEVELOPMENT.md#local-setup) first. For an existing installation start Docker Desktop, then `docker start ibf-dev-redis ibf-dev-rest`. In a dedicated PowerShell terminal set `$env:PROXY_PORT='18080'` and `$env:PROXY_TARGET='http://127.0.0.1:18079'` on separate lines. Run `node --import tsx scripts/ci/upstash-local-proxy.ts`. In another terminal run `pnpm dev`. Open http://localhost:3000. Stop both foreground processes with Ctrl+C and stop only your development pair with `docker stop ibf-dev-rest ibf-dev-redis` when finished.
- **Check health.** /ping checks the web service. /health-db also tests PostgreSQL. The protected /api/health checks database and Redis using the correct environment's cron authorization. Anonymous rejection is expected. Never put a secret into a URL. If only Redis fails locally, check Docker, bridge port 18079, proxy port 18080 and token before replacing credentials.
- **Change payment details.** Super Admin → Gateways & Settings → Edit Payment Details. Save UPI ID, payee name, bank, account holder, account number and IFSC. Reload and compare checkout privately. Missing or invalid database settings disable payments. No environment fallback exists.
- **Missed scheduled work.** Compare cron-job.org history for both jobs with Render logs and the affected records. Confirm origin and authorization. The GitHub **Run cron job now** workflow uses repository secrets `CRON_APP_URL` and `CRON_SECRET`. Use it only for an approved retry after ruling out an active run.
- **Public use.** Before admitting other users, review operator identity, support and grievance contacts, pricing, refunds, cancellation, privacy, vendors, retention, legal pages and effective dates. Resolve placeholders and obtain applicable review before publication. Personal use does not establish compliance.
- **Maintenance.** Follow section 9. Review provider dashboards for current quotas before a rehearsal. Never assume two always-on services fit the shared allowance.

## 12. Check, download and practise recovery

**If something has just gone missing**, record when you last saw it, in IST and UTC. Pause affected writes through your incident process. Check Neon history immediately before the available window moves. Preserve the current state. Do not wait for the next scheduled dump or trigger a fresh backup thinking it will bring back a deleted item.

**Recovery access.** Retrieve the backup encryption passphrase for the date of the archive from your private password manager. Keep each generation while dependent archives remain. A signed-in download needs no automation credentials.

### A. Is the automatic backup working?

Open **Actions → Nightly database backup** and [IDrive e2](https://console.idrivee2.com/buckets) in Singapore-2. Record the run link, date, exact filename, size and result privately. Investigate a missing file, unusual size or a last good copy older than a day. Practise the isolated restore quarterly and after major backup changes.

1. In the repository open **Actions → Nightly database backup**. Select the latest **scheduled** run on `main`. The schedule is 21:00 UTC, or 02:30 **the following morning** in India. Checking at 11 am is fine. Scheduling can be delayed. A successful manual run proves a different trigger.
2. Open the job. Confirm that the configuration, dump, encryption check, upload and pruning steps actually ran and succeeded. A skipped job, green CI build or uptime check is insufficient. In **Upload**, note the exact filename after `Uploaded`. The timestamp is UTC at upload time, not the exact database snapshot time.
3. Sign into IDrive e2 and open **Buckets → ibf-production-backups → daily/**. Match that exact `bizfolio-YYYY-MM-DDTHHMMZ.dump.gpg` object, timestamp and nonzero size. Check **weekly/** for the same file when uploaded on **Sunday UTC** (normally Monday morning IST). A newer object does not prove an older run succeeded.
4. The [workflow](../.github/workflows/backup-db.yml) keeps up to **7 daily and 4 weekly files** by name. Manual runs can occupy slots. This is a count of files, not a guarantee of eleven distinct recovery dates. Avoid manual pruning.
5. If missing, check Actions is enabled, the scheduled workflow exists on main, `BACKUPS_ENABLED` is true at repository scope and the backup environment permits main. Inspect the first failed step. A failed prune can follow a successful upload. Verify the file before retrying. For a missed run, after fixing the cause, the authorized owner can choose **Run workflow → main** once. Verify it separately and check the next scheduled run.

### B. Choose and download a copy

- For routine practice, select the newest successful daily archive. For loss, choose a completed backup **before** the incident, using the weekly folder if necessary. Keep the last good copy until recovery is confirmed. If the loss happened during a backup, compare an earlier copy too.
- Use an encrypted, private, non-synced local folder outside the repository. In IDrive select the one object and choose **Download**. Keep its original name. No API keys or database URL are needed. Check the full byte size in object details against local file properties when available.
- Open PowerShell 7 in that folder. Have GnuPG and Docker Desktop (Linux containers) ready. Use only an archive you trust. A database dump can contain executable SQL. Never paste the passphrase into commands or saved scripts. Retrieve the matching **backup encryption passphrase** from the private recovery vault. Database passwords and storage keys cannot decrypt it.
- Run the blocks in order in the **same window**. Stop at an error. Do not continue using a half-completed drill. Use section E to clean up.

```powershell
$ErrorActionPreference = 'Stop'
$archive = Read-Host 'Exact downloaded filename including .dump.gpg'
if ($archive -cnotmatch '^bizfolio-\d{4}-\d{2}-\d{2}T\d{4}Z\.dump\.gpg$') { throw 'Check the original filename' }
$file = Get-Item -LiteralPath $archive
if ($file.Length -le 0 -or $file.PSIsContainer) { throw 'Expected a non-empty archive' }
$file.Length
Get-FileHash -Algorithm SHA256 -LiteralPath $file.FullName
```

Compare with a previously trusted hash if available. For Sunday copies download the matching weekly object into another folder and compare its SHA-256 too. An initial hash records a baseline. It cannot by itself authenticate the source. Different storage ETags are not reliable proof of a mismatch.

### C. Decrypt and restore locally

Reference manuals for [GnuPG](https://gnupg.org/gph/en/manual.html) and [PostgreSQL restore](https://www.postgresql.org/docs/18/app-pgrestore.html). Use **PowerShell 7**, with one fresh terminal per attempt. The drill requires Docker Desktop to be running and the official PostgreSQL 18 image.

This drill creates an isolated PostgreSQL 18 database without published ports, host database credentials or external networking. Docker also holds a temporary dump inside the disposable container. Allow sufficient Docker memory for the dump, tables, indexes and working space. The temporary plaintext file on your computer is sensitive. Use an encrypted disk and keep it out of cloud sync. Do not use an online decryption service.

```powershell
$drill = 'ibf-drill-' + [guid]::NewGuid().ToString('N')
$plain = Join-Path $PWD ($drill + '.dump')
gpg --no-symkey-cache --pinentry-mode loopback --output $plain --decrypt $file.FullName
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $plain)) { throw 'Decryption failed' }
```

Enter the passphrase privately when prompted. Stop on any integrity warning or unsupported option. With older GnuPG versions use a current installation. A partial output file is not usable.

```powershell
function Invoke-DrillDocker {
    & docker @args
    if ($LASTEXITCODE -ne 0) { throw 'Docker or PostgreSQL failed. Stop the drill.' }
}
$instance = Invoke-DrillDocker run --detach --rm --network none --name $drill --tmpfs /var/lib/postgresql -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=restore_check postgres:18
if ($instance -notmatch '^[a-f0-9]{64}$') { throw 'Missing isolated container ID' }
$ready = $false
foreach ($attempt in 1..60) {
    docker exec $instance pg_isready -h 127.0.0.1 -U postgres -d restore_check *> $null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 1
}
if (!$ready) { throw 'Local database not ready' }
Invoke-DrillDocker cp $plain "${instance}:/tmp/db.dump"
Invoke-DrillDocker exec $instance psql -X -U postgres -d restore_check -v ON_ERROR_STOP=1 -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public'
$restore = @'
set -eu
cd /tmp
pg_restore --list db.dump > full.list
grep -q ' TABLE DATA public invoices ' full.list
grep -q ' TABLE DATA drizzle __drizzle_migrations ' full.list
awk '!($4 == "SCHEMA" && $5 == "-" && $6 == "public")' full.list > restore.list
pg_restore --single-transaction --exit-on-error --no-owner --no-acl --use-list=restore.list -U postgres -d restore_check db.dump
'@
Invoke-DrillDocker exec $instance sh -c ($restore.Replace("`r",""))
```

The temporary trust setting is only for this throwaway container with networking disabled. Never reuse it on a shared database. The extension supplies search indexes. The list filter skips only creation of the already existing public schema.

### D. Prove the restored data is usable

```powershell
$checks = @'
SELECT current_database(), current_setting('server_version');
SELECT count(*) AS migrations FROM drizzle.__drizzle_migrations;
SELECT count(*) AS invoices FROM public.invoices;
SELECT count(*) AS businesses FROM public.businesses;
SELECT count(*) AS invalid_indexes FROM pg_index WHERE NOT indisvalid;
SELECT count(*) AS orphan_invoices FROM public.invoices i
LEFT JOIN public.businesses b ON b.id=i.business_id WHERE b.id IS NULL;
SELECT count(*) AS user_triggers FROM pg_trigger WHERE NOT tgisinternal;
SELECT count(*) AS public_sequences FROM information_schema.sequences WHERE sequence_schema='public';
'@
Invoke-DrillDocker exec $instance psql -X -U postgres -d restore_check -v ON_ERROR_STOP=1 -c $checks
```

- Expect `restore_check`, a nonempty migration history for an initialized installation, zero invalid indexes and zero orphan invoices. Empty invoice counts are possible for a new business. Compare counts, triggers and sequences with known records **at the backup date**, not today's totals. Stop if known records are missing.
- To inspect a specific record privately, run the following in the same window. Substitute a known invoice number, keeping the SQL quotes. Check the expected business and date. Avoid sharing output. For financial recovery also compare line items, tax, total, payment history and original records before relying on it.

```powershell
Invoke-DrillDocker exec -it $instance psql -X -U postgres -d restore_check
```

```sql
BEGIN READ ONLY;
SELECT business_id, invoice_number, lifecycle_status, finalized_at
FROM public.invoices WHERE invoice_number = 'YOUR-INVOICE-NUMBER';
ROLLBACK;
```

Type `\q` to exit. A successful drill proves that particular file can be read and restored. It does not prove the source contained every expected record or recover accounts and documents automatically.

### E. Finish the drill

Record the date, run number, filename, byte count, hash, elapsed time and result privately. Keep personal records and passwords out of the log. For practice only, remove the disposable container and plaintext after inspection. In a real incident preserve the isolated evidence until reconciled.

```powershell
if ($drill -cnotmatch '^ibf-drill-[a-f0-9]{32}$') { throw 'Check the drill name' }
if ($instance -match '^[a-f0-9]{64}$') {
    $actual = docker inspect --format '{{.Name}}' $instance
    if ($LASTEXITCODE -ne 0 -or $actual -ne "/$drill") { throw 'Verify container identity' }
    Invoke-DrillDocker stop $instance
}
if ($plain -eq (Join-Path $PWD ($drill + '.dump')) -and (Test-Path -LiteralPath $plain)) {
    Remove-Item -LiteralPath $plain
}
```

Confirm the named container disappeared from Docker Desktop. If you lost the shell, identify the exact drill by name before removing it and its matching plaintext. Clear the clipboard if used. Retain or remove the local encrypted download according to your private recovery policy. Leave the remote archives alone. Ordinary deletion cannot guarantee secure erasure.

### F. When the missing item is real

| Problem | Recovery path |
| --- | --- |
| A recent deletion or missing sign-in | In Neon check the [available branch history](https://neon.com/docs/introduction/branching), preview a point before the incident and recover to a separate branch first. The encrypted dump excludes managed Auth. A user profile cannot restore credentials. |
| Older database loss | Use the drill to inspect a good snapshot. Follow [incident reconciliation](#incident-recovery) before any live change. Identify later valid writes and intentional deletions. Never import the entire dump over a live database. |
| Missing PDF | Inspect versions in the private document bucket first. If the invoice survives, open it and choose **Print Invoice (System Dialog) → Save as PDF**. Check amounts, seller, buyer, date and number. Label it as regenerated. It may differ from the original. |
| Missing logo or signature | Recover a version or upload a replacement for future use. Old references can still break. No independent document backup exists. |
| Lost passphrase or damaged archive | Recheck the matching vault generation and download. Try another verified file or Neon history. Without its original passphrase an encrypted archive cannot be recovered this way. |

For a real replacement, keep the original and restored databases separate. Verify role grants, extensions, Auth identities, migration compatibility and application access before planning any switch. Rehearse against a private copy, secure approval, preserve rollback and check sign-in, billing, reports and the next backup afterward. The local drill database is never a deployment target.

## Release engineering

[Hosting and jobs](#hosting-render-and-scheduled-jobs) · [Roles](#database-roles) · [Migration](#database-migrations-production) · [Preflight](#pre-flight-audit-queries) · [PDF archive](#pdf-archival-runbook-api-008) · [Monitoring](#monitoring--alerting-opt-001) · [Backup policy](#backup-and-restore-opt-002)

Use the checklists above for routine releases. The following procedures cover setup, schema changes and failure handling. Apply them only to an approved target. For financial and tenant isolation rules see [database design](ARCHITECTURE.md#database-and-integrity).

**Release sequence.** Identify environment and commit → verify CI and review → check migration compatibility → rehearse on Staging → confirm a recoverable backup → obtain release approval → deploy manually → verify and record. Record the previous deploy ID and changes to configuration privately. Rolling back application code does not undo a migration or restore a credential.

**Toolchain.** Use Node 24.x from [.nvmrc](../.nvmrc) and pnpm 11.9.0 from [package.json](../package.json). Install with `pnpm install --frozen-lockfile`. Compare the build log with those versions. Public Next.js values are compiled into the bundle, so rebuild after changing them. Keep credentials server-side.

Before a change, retain the current configuration privately and verify that it can be restored. Retired pilot resources are unavailable for rollback. Follow [database role setup](#database-roles), match Auth to the database, and verify sign-in, storage and Redis isolation. Set payment details through Super Admin in that database. Use synthetic data outside Production. Stop on failure before switching another environment. Never share owner credentials with the running app.

### Neon Auth signup

For every target, enable **Sign-up with Email** and **Verify at Sign-up**. Select **Verification code** only. The signup form accepts a six-digit code and cannot complete a link-only confirmation. Keep Neon Auth responsible for these messages. Allow localhost only for Development and runner E2E. For hosted services, verify the matching HTTPS origin and password reset redirect.

Before activation, use an approved test inbox to verify signup, resend and successful entry of the newest code. Keep verification enabled throughout.

## Everyday flow
1. Work happens on a branch (never directly on `main`).
2. Open a pull request. GitHub runs **five required checks**: Quality gates (typecheck, lint ratchet, migration-history check, tests, production build), Dependency audit, Real-Postgres integration tests, E2E staging configuration, and Playwright E2E Suite (the PR built and started on the runner against a test database).
3. Merge only when **all checks are green on the latest commit**. After every new push, wait for all of them again.
4. Only after separate deployment approval, manually deploy the reviewed commit from `main` (build `pnpm install --frozen-lockfile && pnpm build`, start `node_modules/.bin/next start`: Next runs directly, without an extra pnpm process, to save memory on the 512 MB instance).

## Hosting (Render) and scheduled jobs
- **Render web services** share a workspace allowance. Check live usage, plan limits and region in Render. Keep Staging suspended between rehearsals. Expect cold starts.
- **Environment variables** live in the Render service settings. Never set `SKIP_ENV_VALIDATION` there: on Render it is ignored anyway (`RENDER=true`), and the server refuses to start if a required variable is missing.
- **Release tag for Sentry**: taken from `RENDER_GIT_COMMIT`; the environment name from `NEXT_PUBLIC_SENTRY_ENVIRONMENT` (`staging` on Staging, `production` on Production).
- **Search indexing**: crawling and indexing are disabled by default. To publish the marketing sitemap and allow indexing of public pages, set `SEO_INDEXING_ENABLED=true` on the intended Render production service and rebuild. Leave it unset on test and pilot services.
- **E-mail**: Brevo's HTTPS API (Render Free blocks SMTP ports). Keep Staging delivery disabled until sandbox and approved-recipient controls are verified. Never substitute a Production key. Neon Auth handles authentication mail separately. Customer e-mails are switched off for the pilot (`lib/config/features.ts`).
- **Scheduled jobs** (`lib/cron/schedules.ts`), called by cron-job.org with the header `Authorization: Bearer <CRON_SECRET>`:
  - `GET /api/cron/retry-invoice-archival`, daily **20:00 UTC** (01:30 IST);
  - `GET /api/cron/daily-notifications`, daily **03:30 UTC** (09:00 IST).
  Both reply **202** at once and finish the work in the background (cron-job.org gives up after 30 s). Check the completion logs before retrying. If cron-job.org is down, use GitHub → Actions → **Run cron job now (manual)** (`.github/workflows/run-cron-now.yml`, secrets `CRON_APP_URL` + `CRON_SECRET`).

## What the gates mean
- **Typecheck / tests / db:check / build**: must pass.
- **Lint ratchet**: the number of lint problems may not go up (baseline in `scripts/ci/lint-baseline.json`). When you fix some, run `pnpm lint:ratchet --update` and commit the lower baseline.
- **Dependency audit** (`scripts/ci/audit-gate.mjs`): **blocking**. Any high/critical advisory fails the PR unless it is in `security/audit-allowlist.json` with a reason and an expiry date (`docs/security/dependencies.md`). An expired entry fails too; an entry that is no longer reported is printed as `STALE` and should be removed.
- Start with `pnpm verify`. For the separate coverage, Knip, audit, build, real PostgreSQL and browser checks follow the [testing guide](TESTING.md).
- **Local production build:** `pnpm build` on your PC needs a public HTTPS app address, because the build checks `NEXT_PUBLIC_APP_URL`. Use a placeholder that is never served: `NEXT_PUBLIC_APP_URL=https://bm-local.test pnpm build` (PowerShell: `$env:NEXT_PUBLIC_APP_URL='https://bm-local.test'; pnpm build`).

## Database roles

1. Check the Neon project and branch first. All four databases use the name `neondb`. A role name alone cannot identify an environment.
   On a **new, empty project only**, connect to `neondb` as its owner. Confirm the current database, user and existing roles first. If these roles already exist, verify their effective privileges and skip creation. Never reset existing passwords as part of setup.

   ```sql
   SELECT current_database(), current_user;
   SELECT rolname FROM pg_roles WHERE rolname IN ('bizfolio_app', 'bizfolio_migration', 'bizfolio_backup');
   ```

   Before the first migration, run the following as owner on the confirmed fresh target. The migration login needs database CREATE for the Drizzle ledger schema and schema CREATE for application objects.

   ```sql
   BEGIN;
   CREATE ROLE bizfolio_app LOGIN;
   CREATE ROLE bizfolio_migration LOGIN;
   REVOKE CREATE ON SCHEMA public FROM PUBLIC;
   GRANT CONNECT ON DATABASE neondb TO bizfolio_app, bizfolio_migration;
   GRANT CREATE ON DATABASE neondb TO bizfolio_migration;
   GRANT USAGE ON SCHEMA public TO bizfolio_app;
   GRANT USAGE, CREATE ON SCHEMA public TO bizfolio_migration;
   COMMIT;
   ```

   Only for a fresh Production project, also run the following as owner before applying table grants.

   ```sql
   BEGIN;
   CREATE ROLE bizfolio_backup LOGIN;
   GRANT CONNECT ON DATABASE neondb TO bizfolio_backup;
   GRANT USAGE ON SCHEMA public TO bizfolio_backup;
   COMMIT;
   ```

   Set unique passwords for the new logins privately and save their URLs in the corresponding vault. Verify application and backup logins lack CREATE on both the database and public schema, administrative memberships and Neon Auth access. Stop if those checks fail.

2. Use the pooled `bizfolio_app` URL as `DATABASE_URL` and the matching direct `bizfolio_migration` URL as `DATABASE_URL_UNPOOLED` for migrations. Use the Neon TLS options. Drizzle rejects a missing direct URL or mismatched pair. Keep owner, migration and backup credentials out of the deployed app.
3. After migrations succeed on a fresh database, run [the scoped grants](../scripts/ops/database-role-grants.sql) in the Neon SQL Editor as `bizfolio_migration` on that exact database. Then verify the application connection and seed tax rates. Review grants when adding tables. There are no default grants on future tables.
4. The grants cover the 18 application tables. When `bizfolio_backup` exists, they also give it read access to the application tables and Drizzle ledger. The scheduled backup includes only `public` and `drizzle`. Recover managed Auth independently using available Neon history.
5. Owner connections are rejected in CI. Use the [isolated E2E verifier](TESTING.md#replacing-a-test-target) for synthetic signup confirmation.

## Database migrations (production)
Use GitHub → Actions → **Production DB migration (manual)** only for an authorized schema change. Inspect SQL and rollback options first. Never run a migration to test a secret.
1. Plan the release so the running app and the database schema stay compatible between the deploy and the manual migration. Use separate releases for incompatible changes or schedule a maintenance window.
2. Create a fresh Neon backup branch of the active production branch.
3. Run the workflow from `main` with **backup branch created** set to `yes` and **confirm** set to `MIGRATE`. The designated reviewer approves the job in the `production-migrations` environment.
4. The job reads `PRODUCTION_MIGRATION_DATABASE_URL` from that environment. Use the direct `bizfolio_migration` URL for the active production database.
5. Verify the run succeeded. Restore from the backup branch only as a last resort.

## Rules for migration files
- Generate with `pnpm db:generate`; commit the SQL AND the snapshot. Never hand-write snapshots; never use `db:push` on shared databases.
- `pnpm db:check` and `tests/unit/migrations.test.ts` fail CI if the history is inconsistent.

## Required GitHub settings (done in the GitHub website)
- Branch ruleset on `main`: require a pull request and require all five checks listed in Everyday flow.
- Review secret scanning, push protection and fork-PR approval in repository settings.
- Secrets and variables (migration, backup, cron fallback, E2E): check the corresponding [workflow files](../.github/workflows) for current names and scope.

### Hosted configuration

Review [required fields](ENVIRONMENT_VARIABLES.md#variable-reference) and their [sources](ENVIRONMENT_VARIABLES.md#where-settings-come-from). Keep the two GitHub environments separate. Production migrations require an owner review on main. Scheduled backups on main must be able to run unattended. A project name is insufficient to identify a database. Verify the endpoint, role and branch.

## State-column check constraints (DB-004)
Migration `0020_db004_state_check_constraints.sql` adds 10 CHECK constraints enforcing valid values across closed text columns in `payments`, `credit_notes`, `businesses`, `invoices`, and `subscription_requests`.

Because the migration runs `VALIDATE CONSTRAINT` within the migration transaction, **any existing row violating these constraints will cause the entire migration to fail and roll back**.

### Pre-flight audit queries
Run these 10 queries on production before applying migration `0020`. Each query MUST return `0`:

```sql
-- 1. payments.status
SELECT COUNT(*) FROM payments WHERE status NOT IN ('active', 'void');

-- 2. credit_notes.status
SELECT COUNT(*) FROM credit_notes WHERE status NOT IN ('draft', 'finalized', 'void');

-- 3. businesses.subscription_plan
SELECT COUNT(*) FROM businesses WHERE subscription_plan NOT IN ('trial', 'free', 'essentials', 'professional');

-- 4. businesses.subscription_status
SELECT COUNT(*) FROM businesses WHERE subscription_status NOT IN ('trial', 'active', 'past_due', 'grace_period', 'expired');

-- 5. businesses.default_invoice_template
SELECT COUNT(*) FROM businesses WHERE default_invoice_template NOT IN ('classic', 'modern', 'minimal', 'thermal');

-- 6. invoices.invoice_template
SELECT COUNT(*) FROM invoices WHERE invoice_template NOT IN ('classic', 'modern', 'minimal', 'thermal');

-- 7. subscription_requests.plan_name
SELECT COUNT(*) FROM subscription_requests WHERE plan_name NOT IN ('trial', 'free', 'essentials', 'professional');

-- 8. subscription_requests.billing_cycle
SELECT COUNT(*) FROM subscription_requests WHERE billing_cycle NOT IN ('monthly', 'yearly', 'manual_override');

-- 9. subscription_requests.payment_method
SELECT COUNT(*) FROM subscription_requests WHERE payment_method NOT IN ('upi_qr', 'bank_transfer', 'manual_override');

-- 10. subscription_requests.status
SELECT COUNT(*) FROM subscription_requests WHERE status NOT IN ('pending', 'approved', 'rejected');
```

### Remediation SQL (if violations are found)

Historical migration examples only. Never apply bulk changes from this guide to a live database. Review each affected tenant and finalized record, take a verified recovery point and rehearse an approved, scoped correction in isolation.
If any query returns a non-zero count, remediate legacy rows before migrating:
- **Businesses with invalid subscription status** (e.g. legacy `'cancelled'`):
  ```sql
  UPDATE businesses SET subscription_status = 'expired' WHERE subscription_status NOT IN ('trial', 'active', 'past_due', 'grace_period', 'expired');
  ```
- **Businesses or invoices with invalid templates** (e.g. unknown or empty strings):
  ```sql
  UPDATE businesses SET default_invoice_template = 'classic' WHERE default_invoice_template NOT IN ('classic', 'modern', 'minimal', 'thermal');
  UPDATE invoices SET invoice_template = 'classic' WHERE invoice_template NOT IN ('classic', 'modern', 'minimal', 'thermal');
  ```
- **Subscription requests with invalid status or overrides**:
  ```sql
  -- Inspect and map to closest valid domain value before re-running migration:
  SELECT id, plan_name, billing_cycle, payment_method, status FROM subscription_requests WHERE status NOT IN ('pending', 'approved', 'rejected');
  ```

## Document operations

### PDF Archival Runbook (API-008)
- **Claim ID rollout:** Apply migration `0039_cleanup03_archive_claim_id` before deploying the worker code that requires it. Prevent old and new archival workers from overlapping by pausing scheduled archival, stopping new document finalizations and letting in-flight work finish before switching. Resume archival after the new version is running.
- **Uncertain uploads:** Keep potentially published PDFs until you can reconcile them. With archival paused and in-flight workers drained, compare candidate object keys to the stored `pdf_storage_key` values in both tables before deleting any unreferenced object.
- **Re-queue an exhausted document:**
  ```sql
  UPDATE invoices
  SET archival_attempts = 0, archival_status = 'pending', archival_claimed_at = NULL, archival_claim_id = NULL
  WHERE id = '<uuid>' AND lifecycle_status = 'finalized' AND archival_status IN ('pending', 'failed')
    AND archival_attempts >= 5
    AND (archival_claimed_at IS NULL OR archival_claimed_at < now() - interval '5 minutes');
  -- Or for credit notes:
  UPDATE credit_notes
  SET archival_attempts = 0, archival_status = 'pending', archival_claimed_at = NULL, archival_claim_id = NULL
  WHERE id = '<uuid>' AND lifecycle_status = 'finalized' AND archival_status IN ('pending', 'failed')
    AND archival_attempts >= 5
    AND (archival_claimed_at IS NULL OR archival_claimed_at < now() - interval '5 minutes');
  ```
- **Pre-deploy backlog check:**
  ```sql
  SELECT count(*) FROM credit_notes WHERE lifecycle_status = 'finalized' AND pdf_storage_key IS NULL;
  ```
  *(Note: Each un-archived credit note will trigger a vendor render during the first cron sweeps, incurring vendor credits).*
- **Print stylesheet updates:**
  After modifying any Tailwind CSS class used by print views or templates, run:
  ```bash
  pnpm print-css:build
  ```
  and commit the generated `lib/pdf/print-stylesheet.generated.ts`.


### Invoice Display Preferences Migration (FE-001 · 0026)
- **Migration Details**: Migration `0026_fe001_invoice_display_prefs.sql` adds `invoice_display_prefs` to `businesses` (default `'{}'::jsonb`) and `display_prefs_snapshot` to `invoices` (nullable `jsonb`), each with `jsonb_typeof(...) = 'object'` check constraints.
- **Idempotency & Zero Downtime**: Uses `ADD COLUMN IF NOT EXISTS` and `DROP CONSTRAINT IF EXISTS ... ADD CONSTRAINT ...` within a single transaction. Safe to run against live databases without locking tables.
- **No Backfill Needed**: Pre-existing finalized invoices have `display_prefs_snapshot IS NULL`. The application layer (`resolveFinalizedDisplayPrefs`) deterministically maps `null` to statutory defaults.

## Monitoring & alerting (OPT-001)

### Uptime monitoring (UptimeRobot)
- **`GET /ping`** every **5 minutes**: answers 200 without touching the database or Redis, so it never wakes Neon or uses Upstash commands. It also keeps the Render service awake.
- **`GET /health-db`** every **6 hours**: checks the database only (10 s timeout, enough for a cold Neon wake); 200 `{"status":"ok"}` or 503 `{"status":"error"}`. Infrequent on purpose: each check wakes Neon and uses compute hours. It is public, so a real check runs **at most once every 10 minutes** per instance (1 minute after a failure); other requests get the last answer, so nobody can keep Neon awake by polling it (SVC-05).
- **Alert** after **2 failed checks**, to your Gmail (checklist 3.13).
- **`GET /api/health`** (database + Redis) is for **manual checks only** and is **private** (SVC-05): send `Authorization: Bearer <CRON_SECRET>` (otherwise 401). No monitor polls it; each call wakes Neon and uses an Upstash command. Its response:
  ```json
  {
    "status": "ok",
    "checks": {
      "database": "ok",
      "redis": "ok"
    }
  }
  ```
  - `"status": "ok"` / HTTP 200: Both PostgreSQL (Neon) and Redis (Upstash) answered within 10 s.
  - `"status": "error"` / HTTP 503: At least one dependency check failed or exceeded 10 s. The `checks` object indicates specifically which subsystem is degraded (`database` or `redis`).
  - The endpoint never exposes stack traces, credentials, environment variables, or hostnames.
- **Caching**: Results are memoized in module scope for **10 seconds** to prevent quota exhaustion or denial-of-service against Neon or Upstash. Any failed check logs `health-check` to server logs and Sentry once per computation (not on cached hits).

### Request correlation & logs
- **Request IDs**: Every server action (via `runValidatedHandler` in `lib/actions/_shared/create-action.ts`) and the API routes we own (`/api/health`, `/api/cron/retry-invoice-archival`, `/api/reports/export`, `/api/business/[id]/logo`) run inside a request context, so their error log lines carry `requestId` and their Sentry events carry the tag `request_id`. The Neon Auth routes under `/api/auth/**` are library-owned and not wrapped.
- **Incoming IDs**: the ID uses a valid `x-request-id` or generates a cryptographically secure UUID (`node:crypto`). On Render the server logs (Render dashboard → Logs) carry the same `requestId`.
- **Response header**: `/api/health`, the cron route and the report export return it as `x-request-id`. The logo route deliberately does not, because its responses are cached publicly for a year and the header would be frozen into every cached copy.

### Sentry alert rules (production)
Configure the following 6 alert rules in the production Sentry project:
1. **New issue in production**:
   - Filter: `event.environment:production` AND `is:unresolved`
   - Trigger: Alert on first seen / new unresolved issue.
2. **Archival exhausted backlog**:
   - Filter: `event.environment:production` AND `scope:archival-exhausted-summary`
   - Trigger: Documents have reached maximum archival attempts (5) without succeeding. Requires operational triage.
3. **Archival stale backlog**:
   - Filter: `event.environment:production` AND `scope:archival-stale-pending`
   - Trigger: after the nightly sweep, finalized documents are still pending/failed (under the attempt limit) more than 60 minutes after finalization. This is checked once a day at the end of the 20:00 UTC cron, so it reports what the sweep could not clear (deadline reached or renders failing); it is not a real-time alarm.
4. **Rate limiter unavailable (fail-open or fail-closed)**:
   - Filter: `event.environment:production` AND `scope:rate-limit-unavailable*` (logged by `lib/rate-limit/enforce.ts`).
   - Trigger: Upstash Redis is unreachable or timing out during rate limit evaluation.
5. **Health check degradation**:
   - Filter: `event.environment:production` AND `scope:health-check`
   - Trigger: `/api/health` dependency check failed (database or Redis unreachable or timing out). `/health-db` failures are only logged as warnings (no Sentry issue); UptimeRobot alerts on them.
6. **Cron monitor missed or failed**:
   - Filter: Sentry Cron Monitor `retry-invoice-archival` (registered with schedule `0 20 * * *`, matching `lib/cron/schedules.ts`).
   - Trigger: Missed check-in or execution error / timeout. *(Note: Created automatically on the first check-in).*
7. **Daily notifications cron missed or failed** (feature C):
   - No Sentry cron monitor (the free Sentry plan includes one, used by the archival job). Watched instead by cron-job.org failure e-mails (schedule `30 3 * * *` UTC = 09:00 IST, in `lib/cron/schedules.ts`) and by `notifications-cron` errors in Sentry.
   - Trigger: failed call or execution error. A missed day is caught up by the next run (BUG-01): it also creates the missed days' overdue, due-soon, GST and 31 March reminders (up to 7 days back, never twice; reminders whose date has passed are dropped). The last finished day is stored in `platform_settings` key `daily_notifications_last_run`. E-mails explicitly rejected by the provider can be retried by the next run (up to 3 tries within 3 days). Once dispatch starts, a lost provider response or database acknowledgment can leave delivery unknown. These items are never automatically resent and their in-app notifications remain available. Check the provider's delivery history before manually resending.

> Verify the intended rules in the existing Production Sentry project and review UptimeRobot separately ([release checklist, section 3](#3-check-existing-services)). Keep Staging events in their own project.

## Data requests: export and account closure (OPT-002a)

### How requests arrive
- **Data Export**: Generated self-serve by business owners via `GET /api/account/export`. Each export logs an audit row with `action = 'data_export'` (`AUDIT_EVENTS.business.data_export`) inside `audit_log`.
- **Account Closure**: Submitted self-serve by business owners via Settings → General → "Request account closure" modal. This creates an audit row with `action = 'account_closure_requested'` (`AUDIT_EVENTS.business.account_closure_requested`) containing the requester's IP, user agent, and optional reason, and automatically dispatches a notification email via Brevo to `SUPPORT_EMAIL`.

### SLAs and identity verification
- **Internal service target, subject to applicable deadlines**: Acknowledge and review closure requests within **5 business days**; complete operational processing within **30 days**.
- **Verification before action**:
  1. Verify the requester's email address matches the authenticated business owner (`users.role = 'owner'`).
  2. Verify that the submitted confirmation GSTIN strictly matches the active business record (`businesses.gstin`).
  3. Verify against `audit_log` to confirm the request timestamp and authenticity.

### Operational workflows

#### 1. Data export
- **Self-Serve**: The business owner downloads their complete JSON export directly from workspace Settings.
- **Support-Assisted**: If a business owner cannot access their account and requests an export via support:
  - Verify identity out-of-band via registered email and GSTIN certificate.
  - There is no operator export command. First, direct the owner to **Forgot password?** on the sign-in screen. Neon Auth sends a reset link to the login email. Once signed in, the owner can use Settings → General → Download your data. If that is impossible, a developer can produce the identical file by calling `loadDataExport(db, businessId)` from `lib/account/data-export.ts` in a one-off, read-only script, and send it only to the verified owner.

#### 2. Account closure

1. Verify the requesting owner and tenant against the audit record. Distinguish a closure request from a request for a data export.
2. Record scope, deadlines, dependencies and holds. Review the active policy, jurisdiction and record types before scheduling actions. Do not infer authorization to purge data from an expired subscription.
3. Restrict access through reviewed application controls. Account for team members, outstanding claims, invoices, credit notes, payments, storage versions and separately managed Auth identities.
4. Test any proposed data change on a disposable copy. Preserve finalized records, audit evidence and tenant integrity. Obtain explicit approval before irreversible action. Document retained items, reasons and review dates.
5. Confirm the outcome to the verified requester. Keep a closure record for reconciliation after restores.

## Backup and restore (OPT-002)

The [backup workflow](../.github/workflows/backup-db.yml) is active. The latest **verified** archive determines coverage. A schedule does not promise a recovery point.

### What protects the data
| Layer | What it covers | Kept for |
|---|---|---|
| **Neon history (Free plan)** | Restore the whole branch including managed Auth within available history (Neon console → Restore, or a branch from a past time) | Check the current Neon history window before relying on it |
| **Nightly encrypted dump** (`.github/workflows/backup-db.yml`) | Application data (`public`) and migration history (`drizzle`) only. Excludes `neon_auth`. Runs when enabled at 21:00 UTC (02:30 IST) | 7 daily + 4 weekly (Sunday) copies |
| **Invoice PDFs and logos** | Target private bucket `ibf-production` has versioning enabled. Check previous versions before recovery. Database dumps exclude object contents. | Versioning alone provides no independent backup |

- The dump is `pg_dump` (Postgres 18, custom format, compressed), checked for data entries for `invoices` and `__drizzle_migrations`, encrypted with gpg AES-256 using the `PRODUCTION_BACKUP_ENCRYPTION_PASSPHRASE` secret, and uploaded to the bucket selected by `BACKUP_S3_BUCKET` (`daily/`, `weekly/`). The plain copy never leaves the runner.
- Update the backup workflow's `PG_IMAGE` pin by inspecting the chosen [official PostgreSQL image](https://hub.docker.com/_/postgres) with `docker buildx imagetools inspect docker.io/library/postgres:<version>`. Verify the manifest includes `linux/amd64` and the client major is at least the Neon server major. Update the version and digest together, then verify a dump, encryption, decryption, and restore with dummy data before merging.
- The backup job checks that the configured direct URL connects as `bizfolio_backup` to `neondb`. When changing the credential, verify the Neon project and branch as well as the role and database.
- **Workflow gate**: the workflow only runs when the GitHub variable `BACKUPS_ENABLED` is `true`. Once on, a missing secret fails the run instead of skipping silently.
- Preserve the matching passphrase for each retained archive generation. A new secret cannot decrypt earlier files.
- Backup rotation is separate from record retention. See the [future proposal](proposals/LONG_TERM_DATA_RETENTION.md) before discussing longer-term options.

### Production backup access and rotation

Inspect the existing `production-backups` environment under GitHub Settings → Environments. Under **Selected branches and tags**, verify a single **Branch** rule for `main`. Leave required reviewers unset so the nightly run can start automatically. Keep control of changes to the backup workflow on `main` with trusted operators. The workflow checks the owner's GitHub account for manual runs and the user requesting a retry. A change of owner or owner login requires updating the workflow guard.

For an approved credential rotation, reconcile the six environment secrets referenced by [backup-db.yml](../.github/workflows/backup-db.yml): `PRODUCTION_BACKUP_DATABASE_URL_UNPOOLED`, `PRODUCTION_BACKUP_ENCRYPTION_PASSPHRASE`, `PRODUCTION_BACKUP_S3_ACCESS_KEY_ID`, `PRODUCTION_BACKUP_S3_SECRET_ACCESS_KEY`, `PRODUCTION_BACKUP_S3_REGION` and `PRODUCTION_BACKUP_S3_ENDPOINT`.

Only during an approved coordinated rotation, pause backups with `BACKUPS_ENABLED=false` and drain running jobs during the approved switch. Set **environment variable** `BACKUP_S3_BUCKET=ibf-production-backups` in GitHub Actions environment `production-backups`. Missing or different destinations fail before the dump. Check the branch restriction, restricted database grants and bucket key before re-enabling. Verify encrypted upload and isolated restore. Confirm the next scheduled run independently.

### Managed login recovery

[Neon instant restore](https://neon.com/docs/postgres/backup-restore/branch-restore) includes `neon_auth`. Check [Free history limits](https://neon.com/docs/introduction/plans) and the actual available recovery point under Backup & Restore. Preview the chosen time first. Prefer an isolated recovery branch and verify login with a controlled test account, matching application user IDs and business access before switching. Review sessions and password changes since the recovery point. A historical preview alone does not test sign-in.

Outside available history, preserve any surviving Auth branch. An application dump cannot recreate credentials or sessions. Restore app data separately and reconcile identities against verified surviving accounts before reopening access. If Auth is lost, stop and escalate for identity recovery. Never infer ownership from email alone.


### Practice drill with dummy data

Use a private, disposable Neon test project with two branches. The source should have the app schema and dummy records. Create an empty `restore_check` database in the destination branch and leave the source idle from the start of the dump through the comparison. Use the direct hostnames shown for those two branches and verify the project, branch and database in Neon before connecting.

1. In a Bash shell with the PostgreSQL 18 client and GnuPG, create a private workspace. Replace the host and role placeholders with the disposable branch values. Each PostgreSQL command prompts for that branch's password. Enter a separate test passphrase when GnuPG prompts.

   ```bash
   umask 077
   drill_dir=$(mktemp -d) || exit 1
   export PGSSLMODE=require

   pg_dump --schema=public --schema=drizzle -W --host='<test-source-direct-host>' --username='<test-source-role>' \
     --dbname=neondb --format=custom --no-owner --no-acl --file="$drill_dir/source.dump" &&
     gpg --symmetric --cipher-algo AES256 --output "$drill_dir/test.dump.gpg" "$drill_dir/source.dump" &&
     gpg --decrypt --output "$drill_dir/restore.dump" "$drill_dir/test.dump.gpg" &&
     cmp "$drill_dir/source.dump" "$drill_dir/restore.dump" &&
     psql -X -W --host='<test-restore-direct-host>' --username='<test-restore-role>' \
       --dbname=restore_check -v ON_ERROR_STOP=1 -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public' &&
     pg_restore --list "$drill_dir/restore.dump" > "$drill_dir/full.list" &&
     awk '!($4 == "SCHEMA" && $5 == "-" && $6 == "public")' "$drill_dir/full.list" > "$drill_dir/restore.list" &&
     pg_restore --use-list="$drill_dir/restore.list" -W --host='<test-restore-direct-host>' --username='<test-restore-role>' \
       --dbname=restore_check --exit-on-error --single-transaction --no-owner --no-acl "$drill_dir/restore.dump"
   ```

2. Require a successful exit from the entire command chain. If a restore attempt leaves a partial database, start the next attempt with a fresh empty test destination.
3. Run the SQL checks in [restore step 4](#restore-drill-every-3-months-never-over-production) against both the idle source and the restored database. Compare the counts and invoice numbering. Use the idle test source as the reference for this drill. The encrypted archive stays in the private workspace, so there is no bucket download.
4. Record the comparison result. Delete the temporary lists, the three dummy archive files and their temporary directory, then remove the two disposable branches when they are no longer needed.

### Restore (drill every 3 months, never over production)

Prefer the local Windows drill above. The alternate Bash procedure below requires a private authorized destination isolated from shared E2E, Development, Staging and Production. Use a fresh encrypted workspace, restrict permissions with `umask 077` and clean up plaintext after validation. [PostgreSQL restore reference](https://www.postgresql.org/docs/18/app-pgrestore.html).

1. Select a known-good archive and its matching credentials from the correct backup generation: `aws s3 cp --endpoint-url <BACKUP_S3_ENDPOINT> s3://<verified-source-bucket>/daily/<file>.dump.gpg .`
2. Decrypt in a terminal: `gpg --pinentry-mode loopback --decrypt --output db.dump <file>.dump.gpg`. It asks for the passphrase (do **not** add `--batch`: batch mode never asks, so decryption would fail).
3. For an authorized recovery into a private, access-restricted recovery project, use a new branch and an empty database named `restore_check`. Verify the direct host, database and restore owner. The scoped archive omits extension creation. Migration 0027 uses `public.gin_trgm_ops` for six search indexes. Install `pg_trgm` in the target's existing public schema first. Skip only the duplicate schema creation entry, keeping all objects in it. Stop if extension setup fails or the operator class is missing.

   ```bash
   # Set PGHOST and PGUSER to the approved recovery host and restore owner only.
   export PGSSLMODE=require
   psql -X -W -h "${PGHOST:?}" -U "${PGUSER:?}" -d restore_check -v ON_ERROR_STOP=1 \
     -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public' &&
   pg_restore --list db.dump > full.list &&
   awk '!($4 == "SCHEMA" && $5 == "-" && $6 == "public")' full.list > restore.list &&
   pg_restore -W -h "${PGHOST:?}" -U "${PGUSER:?}" --use-list=restore.list --exit-on-error --single-transaction --no-owner --no-acl --dbname=restore_check db.dump
   ```

   Check the exit status is **0** (`echo $?`). Without `--exit-on-error`, `pg_restore` skips failed objects (for example a missing constraint or guard trigger) and still finishes, so the data checks below could pass on an incomplete copy. If it fails, drop and re-create the empty database and try again; never continue on a partial restore.
4. Check with SQL, running the same queries on the **restored** database and on a **frozen reference** of the source.
   The live source keeps changing after the dump (new invoices, payments, sign-ups), so never compare with it directly.
   **Reference when available.** With authorization and sufficient Neon history, compare against a separate reference branch near the dump step. Record the step start and end in UTC. A dump captures a snapshot within that interval. Upload time is later. Do not assume history is still available. If no reference exists compare against archived totals and known records. Report any limits on completeness.

   - All counts match **and** both numbering queries return the same rows (every counter value and every
     business's newest invoice number): **pass**. A numbering difference is judged like a row difference below: a
     restored counter or number **behind** the reference is explained only by an invoice whose `finalized_at` is inside the step.
   - Rows **missing** from the restore whose `created_at` is before the "Dump the database" step: **fail**. The restore
     is incomplete; do not trust that backup and find out why.
   - Rows explained by `created_at` / `updated_at` inside the step: **pass**.
   - Anything else, for example an **extra** row in the restore (a delete leaves no timestamp, so its time cannot be
     checked): **inconclusive**. Repeat the drill at a quieter time; only a fail or a repeated unexplained difference
     counts against the backup.
   These checks cover application data only. Test managed login recovery separately.
   ```sql
   -- Compare against the source (six indexes when migration 0027 applied with pg_trgm).
   SELECT indexname FROM pg_indexes WHERE schemaname = 'public'
     AND indexdef LIKE '%gin_trgm_ops%' ORDER BY indexname;
   -- Application users, migration history and financial data.
   SELECT
     (SELECT count(*) FROM drizzle.__drizzle_migrations) AS migrations,
     (SELECT count(*) FROM users)             AS app_users,
     (SELECT count(*) FROM businesses)        AS businesses,
     (SELECT count(*) FROM invoices)          AS invoices,
     (SELECT count(*) FROM credit_notes)      AS credit_notes,
     (SELECT count(*) FROM payments)          AS payments,
     (SELECT count(*) FROM tax_rates)         AS tax_rates;
   -- Numbering: the counters and the newest invoice number of every business.
   SELECT business_id, period_key, counter_value FROM invoice_number_counters ORDER BY business_id, period_key;
   -- Newest by finalized_at: finalizing an old draft does not change its created_at.
   SELECT DISTINCT ON (business_id) business_id, invoice_number, finalized_at
     FROM invoices WHERE lifecycle_status = 'finalized' ORDER BY business_id, finalized_at DESC, invoice_sequence DESC;
   ```
5. Record the result (date, file, time taken). Only dispose of a confirmed practice target after verification. Keep incident copies until reconciliation is complete.

## Incident recovery

**Live recovery requires separate approval.** Use the local drill in section 12 for routine practice. Preserve the last good copy before another upload can rotate it out.

For a real incident (both paths: Neon history restore **and** restore from a dump):

1. **Stop all writes first, whichever path you take**, user and automated alike: **suspend the Render service** (Render → service → Suspend) and **pause both cron-job.org jobs**; do not run the manual cron workflow. Asking users to pause is not enough, because scheduled jobs would keep writing. Note the time. Anything written after the restore point and before this moment exists only in the pre-restore database.
2. **Keep the pre-restore database** until step 4 is done:
   - restore from a dump, or a **new branch created from a past time**: the original branch is untouched and is the pre-restore database;
   - **in-place restore** of the branch (Neon instant restore): Neon keeps the pre-restore state as a separate backup branch; find it in the branch list after restoring ([Neon instant restore](https://neon.com/docs/postgres/backup-restore/branch-restore)).
3. **Restore separately** to the chosen point: the Neon history restore if the problem is that recent, otherwise the latest good dump as above (exit status 0), and check it.
4. **Reconcile the gap** between the restore point and the moment writes stopped, comparing the restored copy with the pre-restore database:
   - **New or changed rows** exist only in the pre-restore database: list new sign-ups and account data (`users`, `businesses`, team invitations, subscription requests) as well as invoices, credit notes, payments, customers and products with `created_at` / `updated_at` after the restore point. Check each login against the separately preserved Auth state. Follow Managed login recovery above. **Decide for each one** whether it is a valid change (re-enter it) or part of the damage that caused the incident (leave it out; the restored value is the correct one). **Draft invoices and their line items:** compare them directly between the two databases rather than by timestamp (saving a draft does not always update its `updated_at`). Write the valid ones down here; they are **re-entered through the app after step 5, never with SQL**, so invoice numbering, seller snapshots, checks and the audit log stay correct.
   - **Deleted rows come back** in the restored copy (a deleted row leaves no timestamp to find). List rows present in the restored copy but missing from the pre-restore database for `businesses`, `users`, `customers`, draft `invoices` and draft `credit_notes`. Also check `audit_log` for `account_closure_requested` (and other deletions) after the restore point. **Review each listed row** with its audit trail: repeat only deletions that were intended (for example a processed account closure or a purged draft), so a closed account cannot be used again. Keep rows that disappeared **because of the incident itself**: restoring them is the point of the recovery. Finalized invoices and credit notes are never deleted (guard triggers), so they need no check.
5. **Configure the recovered service while it is suspended.** Keep the cron-job.org jobs paused until step 6 is done.
   - Render `DATABASE_URL` → the recovered database's **pooled** URL (the app);
   - if the recovered database is a **new branch**: Render `NEON_AUTH_BASE_URL` → that branch's **Auth URL** (each Neon branch has its own sign-in service), and add the Render address to that branch's trusted domains. An in-place restore keeps the same Auth URL.
   - In the active Neon Auth branch, verify **Revoke sessions on password reset** and the trusted Render origin before resuming.
   - GitHub → Settings → Environments → `production-backups` → environment secret `PRODUCTION_BACKUP_DATABASE_URL_UNPOOLED`. Set it to the recovered branch's **direct** URL for the read-only `bizfolio_backup` role on `neondb`. Verify the role, database and permissions on the recovered branch before updating the secret.
   - GitHub → Settings → Environments → `production-migrations` → environment secret `PRODUCTION_MIGRATION_DATABASE_URL`. Set it to the recovered branch's **direct** URL for the separate schema migration role. Keep the `main` branch restriction and reviewer approval in place. Updating the secret does not run a migration.
   - Verify both direct URLs target the same recovered Neon project, branch and database selected for the app. Keep the values in the password manager and the appropriate secret settings.
   - Run **Nightly database backup** once by hand. Check that the run is green and that a new encrypted archive appears in the private backup bucket.
6. **Validate and re-enter changes with access restricted.** Before resuming, use [Render inbound IP rules](https://render.com/docs/inbound-ip-rules) to admit only the operator and any pilot owners helping with recovery. If the current plan lacks those rules, keep the public service suspended until the team can enforce an equivalent restriction on all public entry points, including the `onrender.com` hostname. With the restriction in place, resume and verify that a connection from outside the allowlist is blocked. Keep automated jobs paused.
   - With an account and inbox you control, sign in in one browser and request and complete a password reset in another. Confirm the link opens the recovered Render service, the old password fails, and the new password works. Confirm the earlier session needs sign-in again once the app's cache expires (allow up to five minutes).
   - If any check fails, suspend the service immediately. Preserve the database used during the smoke test and reconcile any writes since resuming before attempting another restore.
   - Keep the access restriction in place while re-entering the valid changes from step 4 through the app. Re-enter previously issued documents in their original numbering order and compare their numbers against the pre-restore records. If the app assigns a different number, stop re-entry and resolve the mismatch before opening access. Remove the temporary access restriction and resume the cron-job.org jobs only after validation and re-entry are complete.

### Recovery expectations

Measure downtime from detection through verified access and reconciliation. Record drill timings separately from actual service recovery. The usable recovery point depends on the available Neon timeline or last unaffected, decryptable archive. There is no guaranteed six-hour history, daily recovery point or fixed time to restore. Check planned and missed runs and preserve an older clean copy before rotation.
