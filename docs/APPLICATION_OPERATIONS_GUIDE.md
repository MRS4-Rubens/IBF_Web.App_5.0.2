# Invoice BizFolio application operations guide

[Start and maintain the app](#11-operator-reference) · [Check and restore backups](#12-check-download-and-practise-recovery) · [Staging](#6-verify-staging-on-demand) · [Release](#7-release-to-production) · [Engineering procedures](DEPLOYMENT.md)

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
- [ ] Run the applicable local checks. Follow the [isolated runner instructions](E2E_SETUP.md) for browser testing. The check called **E2E staging configuration** targets `ibf-e2e`, never the hosted Staging app.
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
- [ ] Follow the [deployment procedure](DEPLOYMENT.md). Keep Production auto-deploy off. A merge alone does not authorize deployment. Apply migrations in the reviewed order and manually deploy only the approved revision.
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
| Quarterly | Practice a restore in isolation using the [recovery procedure](DEPLOYMENT.md). Record the backup used, elapsed time and validation results. |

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
| Automated journeys | Separate checkout, private `.env.e2e.local` loaded only into Playwright | Port 3100 locally, 3000 on CI. [E2E setup](E2E_SETUP.md) covers the 17 runner settings. |
| Rehearse | Render → ibf-staging → Environment | 26 saved keys at review. Use internal Redis, test Turnstile, PDF and Sentry. No Brevo delivery. Suspend after testing. |
| Release | Render → invoice-bizfolio → Environment | 30 saved keys at review. Upstash and Brevo enabled. Check the approved commit and keep automatic deploys off. |
| Scheduled backups and migrations | GitHub → Settings → Environments | Separate main-only environments. The backup runs unattended. Migrations need approval. |
| Find a failure | Render events and logs, Sentry issues, UptimeRobot, Actions and cron-job.org | Start with the affected environment, time, revision and request ID. Avoid copying personal data. |

Counts are a snapshot. A correctly named key can still have the wrong value. Compare destinations privately, then verify the actual feature.

### Get or replace settings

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
| Older database loss | Use the drill to inspect a good snapshot. Follow [incident reconciliation](DEPLOYMENT.md#backup-and-restore-opt-002) before any live change. Identify later valid writes and intentional deletions. Never import the entire dump over a live database. |
| Missing PDF | Inspect versions in the private document bucket first. If the invoice survives, open it and choose **Print Invoice (System Dialog) → Save as PDF**. Check amounts, seller, buyer, date and number. Label it as regenerated. It may differ from the original. |
| Missing logo or signature | Recover a version or upload a replacement for future use. Old references can still break. No independent document backup exists. |
| Lost passphrase or damaged archive | Recheck the matching vault generation and download. Try another verified file or Neon history. Without its original passphrase an encrypted archive cannot be recovered this way. |

For a real replacement, keep the original and restored databases separate. Verify role grants, extensions, Auth identities, migration compatibility and application access before planning any switch. Rehearse against a private copy, secure approval, preserve rollback and check sign-in, billing, reports and the next backup afterward. The local drill database is never a deployment target.
