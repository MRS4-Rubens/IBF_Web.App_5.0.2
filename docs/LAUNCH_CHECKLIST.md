# Invoice BizFolio launch and release checklist

Use this checklist for an existing installation. Record the date, operator, environment, commit and evidence for each release outside this file. An unchecked box is a check for the next release, not a request to recreate a service.

> **Stop if the target is unclear.** Do not replace Production settings to test a change, flush Production Redis, reset an existing database or delete a provider account. The [original pilot plan at 12a4b4f](https://github.com/MRS4-Rubens/BM_FixedApp_v7.1/blob/12a4b4fc827ca0f333eb1881bdff402b97ec48b3/docs/LAUNCH_CHECKLIST.md) preserves the original decision tables, cutover steps, pricing assumptions and sources for historical review only.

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

<details>
<summary>Completed L-series work referenced by code and tests</summary>

These entries describe the original implementation. Resource names and procedures here may be obsolete. Use sections 3–10 for current operations.

One launch-prep branch, one review, one PR. Never commit to `main` directly.

- [x] **2.1 Customer e-mails off (keep code):** *(done: PR #68, switch in `lib/config/features.ts`)* one switch; hide the **Email** and **Reminder** buttons in `components/app/invoices/invoice-detail.tsx`; guard `lib/actions/invoices/email-invoice.ts` and `send-payment-reminder.ts` so they refuse while off.
- [x] **2.2 Wording:** *(plan + landing: PR #68; privacy page: L3 PR)*
  - `lib/subscriptions/plan-catalog.ts`: Free + Essentials rows stop promising "E-mail invoices (PDF) and payment reminders"; Free says "Download and print invoice PDFs".
  - `components/landing/features-section.tsx`, `comparison-table.tsx`, `how-it-works.tsx`.
  - Privacy page: Resend → Brevo; add Render, UptimeRobot, cron-job.org; Neon and IDrive now in Singapore; Sentry EU.
- [x] **2.3 Sign-up verification code screen** (auth, high risk, built in Claude Code, not Antigravity): done in L4. After sign-up (and after a sign-in with an unconfirmed e-mail) the modal shows a 6-digit code box (server action → `auth.emailOtp.verifyEmail`), a "Resend code" button (`auth.sendVerificationEmail`, 3 per e-mail per 15 min, fail-closed, 30 s button cooldown) and the 15-minute expiry message (Neon docs). Wrong codes get one neutral message; verify uses the login limits (10 per e-mail per 15 min). Needs the Neon console setting in 3.x below (Verify at Sign-up ON, method Verification code). Live check: one real sign-up on the test Neon project.
- [x] **2.4 Render readiness:** *(done: L2 PR)*
  - Make `isEnvValidationSkipped` safe off Vercel (today it only checks `VERCEL_ENV`).
  - Sentry release from `RENDER_GIT_COMMIT` (`lib/observability/sentry-config.ts`, `next.config.mjs`); explicit environment via `NEXT_PUBLIC_SENTRY_ENVIRONMENT` (`test` / `production`, read at build time).
  - Remove `@vercel/analytics` (`app/layout.tsx`, `package.json`).
  - New routes: **`/ping`** (no database, no Redis) and **`/health-db`** (database check).
  - Sentry ignores errors from `/ping` and `/health-db`. Do **not** filter "Failed to fetch" until the month-1 review.
- [x] **2.5 Cron routes reply first:** *(done: L2 PR; schedules in `lib/cron/schedules.ts`, workflow `run-cron-now.yml`)* both `app/api/cron/*` routes check the secret, reply **202** immediately, then run the work with `after()`. The archive job stays inside `Sentry.withMonitor`; **remove** `Sentry.withMonitor` from daily-notifications. Delete the crons from `vercel.json`. Add a manual GitHub workflow "Run cron now".
- [x] **2.6 Bell Option C** *(done: PR #68)* in `components/app/notifications/notification-bell.tsx` (replace `REFRESH_MS = 120_000`).
- [x] **2.7 Backup workflow** `.github/workflows/backup-db.yml` *(done: L5)*: automatic at 21:00 UTC (02:30 IST), with owner-only manual runs from `main`. Postgres 18 `pg_dump` (custom format, compressed and checked for invoice and migration entries, excludes managed Auth) → encrypt (gpg AES-256) with `PRODUCTION_BACKUP_ENCRYPTION_PASSPHRASE` → upload to `ibf-production-backups` under `daily/` (+ `weekly/` on Sundays) → prune to 7 daily + 4 weekly. Set `BACKUPS_ENABLED=true` to enable the job (section 7). A missing secret fails the enabled run. Restore steps are in the workflow header.
- [x] **2.8 E2E workflow rewrite** `.github/workflows/e2e.yml` *(done: L5)*: build + `next start` on the runner (`http://localhost:3000`); Neon test database + its Neon Auth (new secret `E2E_NEON_AUTH_BASE_URL`); `E2E_VERIFY_MODE=db`; removed the Vercel preview lookup, trusted-domain script, `E2E_VERCEL_BYPASS_SECRET` and Mailosaur; every PR + manual button; fork-PR guard kept; fake Cloudflare/Brevo/IDrive keys. Redis: **local Redis + serverless-redis-http** service containers (empty every run) behind `scripts/ci/upstash-local-proxy.ts`, which removes the Upstash-only `allow-key-locking` script flag (PR #76). `lib/env.ts` accepts its `http://localhost` address only when validation is skipped, never on Render. The runner app sets `SKIP_ENV_VALIDATION=1` because production validation rejects `http://localhost` (never possible on Render).
- [x] **2.9 E-mail provider swap:** *(done: L3 PR; `lib/email/mailer.ts`, Brevo HTTPS API)* Resend → **Brevo web API** in `lib/email/resend.ts` / `send-customer-email.ts`; rename env vars (e.g. `BREVO_API_KEY`, `EMAIL_FROM`).
- [x] **2.10 Brand clean-up:** *(done: L2 PR; production now refuses to boot without `NEXT_PUBLIC_SUPPORT_EMAIL`)* `lib/config/contact.ts` fallback `support@billmatrix.in`; `.env.example` "Bill Matrix" → Invoice BizFolio, matching section 4 (fake values only).
- [x] **2.11 Docs:** *(done: L6)* `docs/DEPLOYMENT.md`: removed the 8-year Object Lock, 7-day PITR, RPO ≤ 5 min and weekly-dump claims; now describes Render, cron-job.org, UptimeRobot (`/ping`, `/health-db`), the nightly encrypted backup + restore drill, honest recovery targets, and the 7 PR checks. `docs/e2e-staging-setup.md` rewritten for the runner-based E2E. `README.md` env table, background jobs and deploy sections updated.
- [x] **2.12 Tests + gate:** *(done in every L-PR)* tests for every item; snapshots updated; `pnpm typecheck && pnpm lint:ratchet && pnpm knip && pnpm test && pnpm build` (+ `pnpm print-css:build` if UI changed); line endings checked (CRLF → LF) before each commit.

</details>

## 3. Check existing services

- [ ] Compare the target against the private infrastructure register. Confirm the app URL, Neon project, Auth origin, document bucket, Redis service and monitoring environment all agree.
- [ ] Keep localhost disabled in Production Neon Auth. Verify the intended origin, signup codes and session revocation after password reset. Neon Auth handles authentication mail separately from Brevo.
- [ ] Verify the target's Turnstile hostname and Cloudflare PDF credentials. Use approved test recipients for Staging mail. Keep external delivery disabled until the applicable controls are verified.
- [ ] **3.9 Sentry.** Check the separate Staging and Production projects, environment labels, build settings and alert recipients. Check the Production archival monitor without recreating the retired Test environment.
- [ ] **3.12 Scheduled jobs.** Check the last successful `retry-invoice-archival` and `daily-notifications` runs in cron-job.org. Confirm their Production origin. Use the [manual fallback](../.github/workflows/run-cron-now.yml) only for an approved recovery or retry.
- [ ] **3.13 UptimeRobot.** Review Production availability and alert delivery. A green uptime check does not prove a backup or scheduled job ran.

## 4. Prepare Development and isolated E2E

- [ ] Follow the [environment table](../README.md#environment-variables) and [template](../.env.example). Start the Development Redis pair and proxy if needed. Keep the local files private.
- [ ] Run the applicable local checks. Follow the [isolated runner instructions](e2e-staging-setup.md) for browser testing. The check called **E2E staging configuration** targets `ibf-e2e`, never the hosted Staging app.
- [ ] Confirm the allowlist contains only the isolated database pair. Keep the shared and forbidden host lists populated. Legacy host entries are exclusions. Keep the signup verifier and direct migration credentials out of the running app.

## 5. Handle credentials

- [ ] Use the matching Bitwarden environment folder. Keep owner, migration, application and backup access separate. Use the pooled application URL at runtime and direct migration access only for schema work.
- [ ] Keep secrets out of Git, screenshots, logs and `NEXT_PUBLIC_*`. Rebuild after changing public build-time settings. Never bypass environment validation on Render.
- [ ] If a credential is exposed, rotate it and update its consumers together. Verify the replacement and revoke the exposed value. Keep rollback material private.
- [ ] Set the six payment fields through Super Admin in the intended database. Use synthetic payment details outside Production. Do not add payment environment variables.

## 6. Verify Staging on demand

- [ ] Check remaining shared Render hours, the target service and the intended revision. Resume only Staging. Confirm the service is running that revision before testing.
- [ ] Use synthetic records, controlled inboxes and Staging credentials. Check signup, wrong or expired codes, resend, password reset, team invitations, admin access and separation of users' rate limits.
- [ ] Check dashboard and invoice speed, bulk import, report export and account data export. Inspect memory use and browser CSP reports. Test form behaviour on a real phone.
- [ ] **MONEY-01** — Reject a custom invoice format without `{FY}`. Accept `INV/{FY}/{SEQ:4}`.
- [ ] **MONEY-02** — Editing a selected customer's GSTIN should clear the selection and retain the entered GSTIN on the finalized invoice.
- [ ] **MONEY-04** — Reject credit-note prefixes longer than six characters and check the number preview.
- [ ] Finalize a synthetic invoice and credit note. Check archive status, private download from `ibf-staging`, printing and regeneration. Verify customer email and WhatsApp behaviour against the current feature flags.
- [ ] Confirm that a normal user cannot open Super Admin pages. Verify that password reset revokes old sessions and team invitation acceptance requires a verified email. Test rate limits from separate networks.
- [ ] Verify the payment claim and approval flow with synthetic details, feedback routing, notifications and the Staging Sentry environment. Keep search indexing disabled.
- [ ] If testing scheduled operations, use an isolated test harness. Check duplicate notification protection, archival retry and alerting without firing Production jobs or invalidating live credentials.
- [ ] Verify that the notification bell updates after navigation and refocus. Review CSP violations before proposing enforcement in a separate change. Check robots and sitemap behaviour against the intended indexing setting.
- [ ] Record failures and **suspend Staging after the session**, including after a failed test. Confirm suspension in Render.

## 7. Release to Production

- [ ] Review the [legal launch checklist](LEGAL_LAUNCH_CHECKLIST.md), release blockers, applicable feature flags, support address, indexing decision and current recovery options.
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
