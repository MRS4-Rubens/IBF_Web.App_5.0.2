# Invoice BizFolio architecture

[System](#system-overview) · [Code map](#code-map) · [Requests](#requests-and-forms) · [Access](#identity-and-access) · [Data](#database-and-integrity) · [Billing](#billing-and-tax) · [Files](#documents-and-storage) · [UI](#interface-and-performance) · [Operations](#service-reliability) · [Build](#build-configuration-decisions-opt-003)

## System overview

A browser sends an authenticated request to Next.js. Server code establishes the user, authorized business and permitted operation before accessing business records. PostgreSQL stores the structured invoice. The PDF is a separate representation that may be archived later. Restoring rows does not recover file bytes or a missing Neon Auth identity.

```mermaid
flowchart TD
  Browser -->|Pages and actions| App[Next.js]
  Scheduler[Scheduled jobs] -->|Authenticated HTTP| App
  App -->|Session| Auth[Neon Auth]
  App -->|Challenge verification| Challenge[Cloudflare Turnstile]
  App -->|Rate limit| Redis
  App -->|Drizzle and pooled role| DB[(PostgreSQL)]
  App -->|Render| PDF[Cloudflare Browser Rendering]
  App -->|Documents| Files[IDrive document bucket]
  App -->|App mail| Brevo
  App -->|Errors and check-ins| Sentry
  DB -->|Restricted export| Backup[GitHub Actions]
  Backup -->|Encrypted archive| Archive[Separate backup bucket]
```

**Trace an invoice.** Follow the form into a server action, check tenant access, then inspect the transaction that allocates the number and freezes the financial record. For a missing PDF, first distinguish an unavailable file from a missing invoice. See [recovery](APPLICATION_OPERATIONS_GUIDE.md#12-check-download-and-practise-recovery) before changing stored data.

**Where to find procedures.** [Development](DEVELOPMENT.md) covers setup and commands. [Testing](TESTING.md) covers isolation and regression checks. [Environment configuration](ENVIRONMENT_VARIABLES.md) owns field names and destinations. [Operations](APPLICATION_OPERATIONS_GUIDE.md) covers releases and incidents.

### Service boundaries

Each environment has its own Neon project and matching private IDrive document bucket. Check the project even when the branch is named `production`. The app connects through the pooled application role. Schema changes use a separate direct migration connection. Reserve owner access for administration. Neon Auth manages sign-in. Brevo handles application mail. The Super Admin panel stores payment instructions in the environment database.

Render runs Production and on-demand Staging. Production uses Upstash REST, Staging uses authenticated internal Render Key Value, and local runners use disposable or local Redis proxies. Turnstile protects hosted login and Cloudflare renders hosted PDFs. Sentry reports errors. UptimeRobot checks reachability. The scheduler calls Production jobs separately, so verify completion after an HTTP 202.

GitHub Actions exports the public and drizzle schemas with the backup role into a separate encrypted archive bucket. Neon history protects managed authentication within its available window. Production document versions support file recovery within the original bucket. Losing the entire bucket can lose original files.

## Code map

### Folder reference

| Folder | Purpose | Introduced in |
|---|---|---|
| `app/(marketing)`, `app/(auth)`, `app/(app)`, `app/(admin)` | Page routes, grouped by access level. Not modified by backend phases except to wire in real data. | Existing (v0) |
| `app/api/` | Route Handlers for true external HTTP endpoints only (webhooks, health checks). Rare — most things are Server Actions instead. | Phase 1 (empty), used starting Phase 16+ |
| `lib/db/` | Drizzle ORM schema (`lib/db/schema/`) and the database client. The single source of truth for the data model. | Phase 2 |
| `scripts/` | CI, staging and benchmark scripts (`scripts/ci`, `scripts/perf`). One-off data scripts go in `scripts/ops/` when needed; they must be idempotent and deleted after use. | Phase 8 |
| `scripts/perf/` | Performance benchmark harnesses (`export-benchmark.ts`) and first-load JS bundle measurement (`first-load-js.mjs`). | Phase 8 / Phase 4 (PERF-002, PERF-005) |
| `lib/auth/` | Neon Auth / Better Auth setup and session helpers. | Phase 3 |
| `lib/account/` | DPDP data export (`data-export.ts`: business-scoped JSON streamed in pages, storage keys / archival internals / auth ids omitted). The closure request action lives in `lib/actions/account/request-account-closure.ts`. | Phase 4 (OPT-002a) |
| `lib/audit/` | Append-only audit trail logger (`log.ts`), request context extractor (`request-context.ts`), and profile diff generator (`profile-diff.ts`). | Phase 4 (DB-007) |
| `lib/business/` | Business profile helpers, logo resolution, and statutory identity lock checks. | Phase 5 & Phase 4 (AUTH-004) |
| `lib/config/` | App-wide configuration (`contact.ts` for support & feedback recipient emails, `payee.ts` for subscription payments from the database setting `platform_settings.payee_config`). | Phase 4 |
| `lib/credit-notes/` | Pure credit-note maths (`derivation.ts`: remaining creditable quantities/amounts, statutory rupee rounding). Transactional finalize/void logic lives in the server actions under `lib/actions/credit-notes/`. | Phase 12 |
| `lib/hooks/` | Reusable React client hooks (`use-is-client.ts`). | Phase 4 (FE-002) |
| `lib/actions/` | Server Actions, grouped into one subfolder per business domain (`customers/`, `products/`, `invoices/`, `credit-notes/`, `payments/`, `reports/`, `business/`, `account/`). Each domain folder contains the create/read/update actions for that domain. `_shared/` holds the common wrapper every action uses for validation and error handling — see Phase 4. | Phase 4 (`_shared`), then per domain in later phases |
| `lib/validations/` | Zod schemas that validate input before it reaches a Server Action. One file per domain, matching `lib/actions/`. | Phase 5 onward |
| `lib/gst/` | The GST tax calculation engine — pure functions only, no database or UI code. This is the most important folder in the app for correctness; keep it isolated and testable. | Phase 8 |
| `lib/gst/units.ts` | The official, government-fixed list of GST Unit Quantity Codes (UQC), used for product unit-of-measurement selection and (in later phases) invoice line items. This is a closed list — do not add codes that aren't officially recognized by CBIC. | Phase 7 |
| `lib/invoices/` | Invoice-numbering logic (financial-year-aware sequencing). Kept separate from `lib/actions/invoices/` because numbering is a pure rule, not a database action. | Phase 9 |
| `lib/invoices/status.ts` | PURE, live-computed invoice status. The 'overdue' state is intentionally never written to the database to avoid relying on cron jobs; it is computed fresh on every read by comparing the locked due_date against the current date. | Phase 13 |
| `lib/actions/payments/` | Contains payment recording actions. Overpayment checks and 'fully paid' status determination directly factor in finalized credit notes reducing the actual amount owed. | Phase 13 (updated Phase 12) |
| `lib/actions/credit-notes/` | Server Actions for Credit Notes (create draft, finalize, list, get, delete draft). Numbering strictly adheres to CGST Rule 53 (<= 16 chars, FY-aware, sequential). | Phase 12 |
| `lib/actions/reports/` | Reporting and dashboard stat Server Actions. Figures factor in finalized credit notes. | Phase 14 & Phase 12 |
| `lib/reports/period.ts` | Centralized logic for computing date ranges (This Month, Financial Year). Shared groundwork to ensure Phase 15's Excel export logic reuses exact same bounds. | Phase 14 |
| `lib/pdf/` | Currently contains `number-to-words.ts`, `open-signed-pdf.ts`, `archival-html.ts`, `archival-document.ts`, and `html-to-pdf-provider.ts` (swappable provider; Cloudflare Browser Rendering since LAUNCH-L7, requests queued 10.5 s apart for the free plan) and `pdf-fonts.ts` (embeds the TeX Gyre Schola font so PDFs look the same on any renderer). | Phase 10 & 11 / Phase 4 (P3-WRAPUP) |
| `lib/storage/` | iDrive e2 (S3-compatible) client for archiving finalized invoice and credit note PDFs, archival claim orchestration, and Sentry cron monitor integration. | Phase 11 & Phase 12 / Phase 4 (OPT-001) |
| `lib/storage/signature.ts` | Authorised signature storage helpers (pure Data URI loader, unreferenced retention check, and deletion). | SIG-A |
| `lib/security/` | Upload validation with magic-byte checks and storage keys (`upload.ts`, server-only: uses `node:crypto`), the browser-safe size helper (`upload-limits.ts`), and signed tokens. | Phase 11 / Phase 4 (SEC-002, PERF-005) |
| `lib/security/signature-image.ts` | Pure server-side authorised signature PNG validation (8-byte PNG header, RGBA colour type 6, exact 3:1 ratio, 300-1500px width). | SIG-A |
| `lib/excel/` | ExcelJS-based export logic for the monthly ITR/GST export. Populates Sales Register and GSTR-1 CDNR sheets with finalized credit notes. | Phase 15 & Phase 12 |
| `lib/email/` | Mailer backed by the Brevo HTTPS API (`lib/email/mailer.ts`; Render Free blocks SMTP ports) and email templates (`lib/email/templates/`). Customer e-mails (invoices, reminders) are switched off for the pilot (`CUSTOMER_EMAILS_ENABLED` in `lib/config/features.ts`). Note that email attachments always come from Phase 11's archived PDF (never generated fresh). This makes the archival step in Phase 11 a hard dependency for emailing invoices. | Phase 16 |
| `lib/rate-limit/` | Redis rate limiting via the environment-specific adapter, applied to sensitive Server Actions and export routes. | Phase 17 |
| `lib/money.ts` | Shared money utilities: paise↔rupee conversion (rupeesToPaise, paiseToRupees) and Indian currency formatting (formatPaiseAsInr). All monetary amounts in this app are stored as integer paise — this file is the single source of truth for converting between storage and display. Used by product pricing (Phase 7) and will be used by the GST tax engine and invoice line items (Phase 8+). | Phase 7 |
| `lib/observability/` | Observability utilities: request context via `AsyncLocalStorage` (`request-context.ts`), shallow health probe (`health.ts`), Sentry runtime config (`sentry-config.ts`), and PII/data redaction (`sentry-redaction.ts`). | Phase 18 / Phase 4 (OPT-001) |
| `lib/pagination/` | Keyset (seek) pagination cursor encoding/decoding and validation (`keyset.ts`). | Phase 4 (PERF-001) |
| `lib/payments/` | Payment status recalculation, UPI URI builder (`upi-intent.ts`), and server-side SVG QR code generator (`upi-qr.ts`). | Phase 13 / Phase 4 (FE-005) |
| `lib/pickers/` | Customer and product picker types and search query helpers (`types.ts`). | Phase 4 (PERF-001) |
| `lib/seo/` | Canonical routing tables (`routes.ts`) defining public marketing paths, private app prefixes, and site origin resolution for metadata/robots/sitemap. | Phase 4 (FE-006) |
| `lib/subscriptions/` | Entitlements, plan pricing, trial calculations, directory counts, and subscription claim error classification. | Phase 4 (API-010, DB-005) |
| `lib/time/` | Request-time capture helper (`request-time.ts`) for hydration parity across dynamic time displays. | Phase 4 (FE-002) |
| `types/` | Shared TypeScript types used across more than one domain (e.g., a shared `Money` or `TaxBreakdown` type). Domain-specific types that are only used within one folder can stay local to that folder instead. | Phase 2 onward |
| `components/` | UI components (existing, from v0). Not restructured by backend phases. | Existing (v0) |
| `components/app/settings/account-data-section.tsx` | Client component under Settings -> General managing DPDP data export downloads and account-closure request dialog. | Phase 4 (OPT-002a) |

### Naming conventions

- Files: kebab-case (`invoice-numbering.ts`, not `invoiceNumbering.ts`)
- Functions and variables: camelCase
- Types and React components: PascalCase
- Each domain's Server Actions file is named after the action it performs where possible (e.g., `lib/actions/customers/create-customer.ts`) rather than one giant `actions.ts` file per domain — this keeps files small and easy for an AI agent to open and edit without pulling in unrelated code.
- Settings profile completion sets the initial `business_id` required for all other operations.
- The active UI mirrors the current navigation state using `usePathname()`.

### Domain Modules Implemented

Customer Management (Phase 6) and Product/HSN Catalog (Phase 7) follow the Server Action and Form Conventions established in Phases 4-5 exactly — see `lib/actions/customers/*.ts` and `lib/actions/products/*.ts` as additional reference examples alongside `lib/actions/customers/create-customer.ts`.

### Decision guide — "where does my code go?"

- Is it something the user sees or clicks? → `app/` or `components/`
- Is it triggered by a user action and touches the database? → `lib/actions/{domain}/`
- Is it validating the shape of input data? → `lib/validations/`
- Is it a pure calculation with no side effects (tax math, numbering rules)? → `lib/gst/` or `lib/invoices/`
- Is it talking to an external service (storage, email, rate limiting)? → its own `lib/{service}/` folder
- Is it a type used in more than one place? → `types/`

### Why this structure

The [test reports](reports/) preserve historical results. For current procedures see the [operations guide](APPLICATION_OPERATIONS_GUIDE.md).

## Requests and forms

### Server Actions and HTTP routes

This app uses Next.js Server Actions as the default way pages talk to the backend (form submissions, button clicks, data mutations). A Route Handler (`app/api/.../route.ts`) is only created when something outside a browser session needs to hit an HTTP endpoint directly — for example, a scheduled job from cron-job.org (`/api/cron/*`), the uptime checks, or a future payment provider's webhook. If you're unsure which to use: if a logged-in user triggers it from the UI, it's a Server Action in `lib/actions/`. If an external service calls it, it's a Route Handler in `app/api/`.

### Server Action Convention (established Phase 4)

All Server Actions in this app share a consistent envelope and error-handling pattern using wrappers defined in `lib/actions/_shared/create-action.ts`.

- **ActionResult<T> Envelope**: Every action returns a unified `{ success: true, data: T } | { success: false, error: ... }` shape. This ensures UI code can always safely check `.success` first without needing custom `try/catch` blocks for expected failures, and prevents raw server errors from ever leaking to the client.
- **ActionError vs. System Errors**: If an action throws an `ActionError` (from `lib/actions/_shared/errors.ts`), it is treated as a safe, expected business error (e.g. "This invoice is already finalized"). Its `.message` will be shown to the user VERBATIM. Any other error (a database crash, a null pointer, a plain `Error`) is treated as an unexpected system fault. It will be replaced with a generic fallback message for the user, but the real error and stack trace will be fully logged server-side for debugging.
- **Strict Wrapper Requirement**: All new Server Actions from Phase 5 onward MUST use `createAction` or `createAuthenticatedAction` from `lib/actions/_shared/create-action.ts`. Do not write a new `try/catch`-based action from scratch — if the existing wrapper doesn't fit a new situation, extend the wrapper itself rather than bypassing it.
- **Business Logic Scope**: This wrapper handles input validation (via Zod), authentication (via `getCurrentAppUser`), and error safety generically. It deliberately does NOT enforce business-specific rules like "the current user's business_id must be set" — each domain action is responsible for its own such checks (e.g., via `ActionError`) since not every action necessarily requires one.
- **Revalidation**: `revalidatePath()`/`revalidateTag()` calls after a mutation are the responsibility of each individual action, not this shared wrapper, since different actions affect different pages.
- **`'use server'` export rule (Step-1)**: a file starting with `'use server'` may export ONLY server actions (`createAuthenticatedAction`/`createAction` results or `async` functions) plus type-only exports. Constants, Zod schemas and re-export lists crash every page that loads the module ("A 'use server' file can only export async functions"). Put schemas in `lib/validations/` and constants in a plain module. Enforced in CI by `tests/unit/use-server-exports.test.ts`.

**Example Usage**: (See `lib/actions/customers/create-customer.ts` for the complete canonical live example)

```typescript
import { z } from 'zod';
import { createAuthenticatedAction } from '@/lib/actions/_shared/create-action';
import { ActionError } from '@/lib/actions/_shared/errors';

const myActionSchema = z.object({
  name: z.string().min(1, 'Name is required'),
});

export const myDomainAction = createAuthenticatedAction(myActionSchema, async (input, context) => {
  if (input.name === 'forbidden') {
    throw new ActionError('This name is not allowed for business reasons.', { code: 'FORBIDDEN_NAME' });
  }
  // context.appUser is guaranteed to be populated here
  return { id: 123, savedName: input.name, byUser: context.appUser.id };
}, 'my-domain-action');
```

### Form Convention (established Phase 5)

Data-entry forms in this app use React Hook Form combined with the same Zod schemas used server-side, so validation logic is written once and shared between client and server.

- Each domain gets one Zod schema in lib/validations/{domain}.ts (e.g., businessProfileSchema), used BOTH as the RHF resolver (via @hookform/resolvers/zod) on the client for instant feedback, AND inside the matching Server Action on the server for real enforcement — never trust client-side validation alone.
- The client form component calls useForm({ resolver: zodResolver(schema), defaultValues: ... }).
- On submit, the form calls the Server Action directly with the validated data, then checks the returned ActionResult: on success, show a simple inline success message and let revalidatePath (called inside the action) refresh the underlying data; on failure with fieldErrors present, map each field's first error message into RHF's setError(fieldName, { message }) so it displays inline under that exact field; on failure without fieldErrors (a general ActionError), show the message in a general error banner at the top of the form.
- Pages that display a form are split into an async Server Component (e.g., app/(app)/settings/page.tsx) that fetches the current real data, and a 'use client' component that receives that data as defaultValues props and handles the interactive form — this keeps data-fetching on the server and interactivity on the client, matching the pattern already established in Phase 3's auth pages.
- No toast/notification library has been introduced for this — use simple inline success/error banners with existing UI primitives, since introducing new UI dependencies is out of scope for backend-focused phases.

### Server Action Error-Handling Contract (API-005)

All Server Actions must adhere to the standardized error handling contract to guarantee zero information leakage, deterministic user feedback, and single-point structured logging:

1. **Business rule violations**:
   - Thrown explicitly as `throw new ActionError(<static safe message>, { code: '...' })`.
   - Message is displayed verbatim to the end user. Must never interpolate raw exception details.

2. **Known database constraint violations**:
   - Mapped deterministically using `toThrowable(error, mappings)` and `PgConstraintMapping` definitions in `lib/actions/_shared/pg-constraint-mappings.ts`.
   - If a known constraint is matched (e.g., unique GSTIN violation `businesses_gstin_unique`), it maps to a user-safe `ActionError` with structured `fieldErrors` (e.g. `{ gstin: ['...'] }`) and a specific business error code.

3. **Concurrency and lock conflicts**:
   - Lock timeouts (`55P03`), statement timeouts (`57014`), deadlocks (`40P01`), and serialization failures (`40001`) are automatically caught and converted by `toThrowable` (via `toBusyActionError`) to an `ActionError('The server is busy processing another request for this business. Please retry.', { code: 'BUSY' })`.

4. **Unexpected system errors**:
   - Any unknown error (unmapped Postgres error, disk/driver failure, type error) MUST NOT be swallowed or masked with an ad-hoc `ActionError`.
   - Rethrown untouched via `throw toThrowable(error, mappings)`.
   - Caught exclusively at the top level by `createAuthenticatedAction` in `lib/actions/_shared/create-action.ts`, which logs it once via `logError(scope, error, { expected: false })` (with Sentry capture in production) and returns a generic fallback response with code `'INTERNAL_ERROR'` to the client.

5. **Third-party / external service failures**:
   - Failures communicating with external services (e.g., the Brevo e-mail API, Cloudflare Browser Rendering, IDrive e2) must be logged once at the callsite via `logError(scope, toLoggableError(err), context)`.
   - Throw a static, user-safe `ActionError('We could not send the email. Please try again.', { code: 'EMAIL_SEND_FAILED' })`. Never interpolate `err.message` or vendor payloads into the user-facing message.

6. **Forbidden practices**:
   - No `console.error`, `console.warn`, or `console.log` anywhere in action code.
   - No bare `catch {}` or `catch (err) {}` that silently swallows or re-wraps errors without rethrowing or logging.
   - Never interpolate dynamic/raw database messages into `ActionError` (e.g. `new ActionError(error.message)`).

#### How to add a new database constraint mapping

When a new database constraint requires user-friendly UI mapping:
1. Add the database constraint name as a constant in `lib/db/constraint-names.ts` under `DB_CONSTRAINTS`.
2. Define a `PgConstraintMapping` in `lib/actions/_shared/pg-constraint-mappings.ts` (matching the constraint name, error code `23505`, target form field, user-facing error message, and `ActionError` code).
3. Pass the mapping array as the second argument to `toThrowable(error, MAPPINGS)` in the action's catch block.

### Route-level boundaries (FE-003)

- **Boundary Hierarchy & Resilience Architecture**:
  - `global-error.tsx` (root): Last line of defence replacing the HTML document for root layout crashes.
  - `app/(app)/error.tsx` & `app/(admin)/error.tsx`: Segment-level Client Component boundaries wrapping page content while preserving the persistent AppShell / AdminShell (AppSidebar, AppTopbar).
  - *Inline Error Precedence*: Server Action failures continue to return structured `ActionResult` and pages display inline error alerts (e.g. "Failed to load dashboard data."). Error boundaries act strictly as the safety net for unhandled exceptions during React rendering.
- **Layout Error Scope Limitation (Next.js App Router Invariant)**:
  - A segment's `error.tsx` catches errors thrown by that segment's *children* (page components and nested route subtrees). It does NOT catch errors thrown inside the same segment's `layout.tsx`. Any unhandled failure in `(app)/layout.tsx` or `(admin)/layout.tsx` bubbles up to the root `global-error.tsx`.
- **Zero Information Leakage in Error UI**:
  - Error views ([components/app/route-error-view.tsx](../components/app/route-error-view.tsx)) NEVER display raw `error.message` or `error.stack` to users. Only user-safe, static copy is rendered alongside the opaque `error.digest` reference hash.
  - Sentry reporting executes automatically via `Sentry.captureException(error, { tags: { error_boundary: scope, digest: error.digest } })` in a `useEffect` hook without causing re-render loops.
  - Server Component retry uses `startTransition(() => { router.refresh(); reset(); })` to trigger a server-side data re-fetch rather than merely unmounting the client boundary.
- **Loading Skeleton Inheritance Rule**:
  - In Next.js App Router, `loading.tsx` wraps its route segment AND all nested descendant routes in a Suspense boundary.
  - *Mandatory Nested Overrides*: Any new nested route created under list segments (`invoices/`, `customers/`, `products/`) that renders a form or detail view MUST supply its own shape-correct `loading.tsx` (e.g. `invoices/new/loading.tsx` with `FormPageSkeleton`, `invoices/[id]/loading.tsx` with `DetailPageSkeleton`). Without this, the parent's table list skeleton will flash during navigation to forms and detail screens.
- **Deterministic Accessible Skeletons ([components/app/skeletons/page-skeletons.tsx](../components/app/skeletons/page-skeletons.tsx))**:
  - Skeletons are pure Server Components with zero database, authentication, or server action dependencies.
  - Strictly deterministic static arrays (no `Math.random`, `Date.now`, or `new Date()`) to eliminate hydration mismatches.
  - Built to WCAG 2.2 AA accessibility standards: wrapping shells use `role="status"`, `aria-busy="true"`, `aria-live="polite"`, and `<span className="sr-only">` announcements.
  - `Skeleton` elements handle reduced-motion preferences (`prefers-reduced-motion: reduce`).
- **Branded Not-Found Policy**:
  - Root `app/not-found.tsx`: Renders a standalone full-page view for non-existent routes outside the authenticated app shell.
  - App `app/(app)/not-found.tsx`: Renders inside the `(app)` layout so that invocations of `notFound()` (such as missing customers or products) keep the sidebar and topbar navigation intact.
- **Development-Only Test Harnesses**:
  - `app/(app)/dev-boundary-test/page.tsx` and `app/(admin)/admin/dev-boundary-test/page.tsx` provide test harnesses to simulate server render errors (`?mode=server`), client render errors (`?mode=client`), delayed navigation (`?mode=slow`), and a gallery preview of all skeletons (`?mode=skeletons`).
  - Both test harnesses enforce `if (process.env.NODE_ENV === 'production') notFound();` and return 404 in production builds.

## Identity and access

### Platform admin authorization (AUTH-001)

- **Policy Model (`lib/auth/admin-policy.ts`)**: Pure evaluation function `evaluatePlatformAdmin(user, allowlist)`. A session matches platform admin rights if either:
  1. The user's server-generated `user.id` is present in `PLATFORM_ADMIN_USER_IDS` (`via: 'user_id'`). Server-generated IDs cannot be squatted or pre-registered.
  2. The user's email is present in `PLATFORM_ADMIN_EMAILS` (case-insensitive) AND `user.emailVerified === true` (`via: 'verified_email'`). Unverified sessions claiming an allowlisted email are strictly denied (`reason: 'email_unverified'`).
- **Single Gate (`lib/auth/admin.ts`)**: Centralizes `getPlatformAdminDecision()`, `requirePlatformAdmin()` (throws typed `ActionError('Unauthorized: Access denied.', { code: 'UNAUTHORIZED_ACCESS' })` and logs the reason server-side without leaking emails or verification states to users), and `isPlatformAdmin()`.
- **Action Guard (`requirePlatformAdmin: true`)**: `createAuthenticatedAction` accepts `{ requirePlatformAdmin?: boolean }`. When enabled, authorization runs immediately after session identity lookup, before rate limiting and before handler invocation.
- **Client Leakage Prevention**: Platform admin allow-lists are never exposed to the client or embedded in page payloads. The admin console settings panel displays static configuration guidance rather than environment strings.
- **Neon Auth E-mail Verification Configuration**: In Neon Console (Settings -> Auth -> "Sign-up with Email" and "Verify at Sign-up"), enable email verification. The verification link method requires a custom SMTP/email provider configured in Neon Auth. When verification is active, signup returns `{ notice: 'Account created. Please check your e-mail to verify your address, then log in.' }` rather than an immediate active session.

### Role-based access control (AUTH-003)

- **Application Roles**: Backed by PostgreSQL enum `roleEnum` (`'owner' | 'staff'`, default `'owner'`) in `lib/db/schema/enums.ts` and mirrored in `lib/auth/rbac.ts` (`APP_ROLES`).
- **Enforcement Point (`createAuthenticatedAction`)**: Accepts `options.roles` (an array of `AppRole`, convention: `roles: OWNER_ONLY`). When specified, authorization executes inside the wrapper and fails closed.
- **Evaluation Order**: In `createAuthenticatedAction`, authorization and guards run in strict sequence:
  1. `getCurrentAppUser()`: server-authoritative DB row resolution (`appUser.role`).
  2. **Role Authorization (`options.roles`)**: runs immediately after `appUser` check. Denied calls fail fast with `ActionError('You do not have permission to do this. Please ask the account owner to perform this action.', { code: 'FORBIDDEN_ROLE' })`.
  3. Platform admin check (`options.requirePlatformAdmin`).
  4. Subscription suspension guard (`options.requireActiveSubscription`).
  5. Rate limiting (`options.rateLimit`).
  6. Handler execution.
  *Note:* Denied role requests do NOT consume rate-limit tokens, touch business entities in the DB, or call external services.
- **`OWNER_ONLY` Convention**: Owner-only actions specify `{ roles: OWNER_ONLY }` where `OWNER_ONLY = ['owner'] as const satisfies readonly AppRole[]`.
- **Classification Source of Truth & AST Drift Guard**: `lib/auth/action-permissions.ts` exports `ACTION_ACCESS`, mapping every action scope to its access classification. The AST drift guard (`tests/unit/action-permissions.test.ts`) walks the TypeScript AST in CI: **every new action MUST be added to `lib/auth/action-permissions.ts`; CI fails otherwise**.
- **Action Access Classification Matrix**:

| Scope Name | Access Category | Enforcement Mechanism |
|---|---|---|
| `save-business-profile` | `owner` | `createAuthenticatedAction(..., { roles: OWNER_ONLY })` |
| `upload-business-logo` | `owner` | `createAuthenticatedAction(..., { roles: OWNER_ONLY })` |
| `remove-business-logo` | `owner` | `createAuthenticatedAction(..., { roles: OWNER_ONLY })` |
| `upload-business-signature` | `owner` | `createAuthenticatedAction(..., { roles: OWNER_ONLY })` |
| `remove-business-signature` | `owner` | `createAuthenticatedAction(..., { roles: OWNER_ONLY })` |
| `save-invoice-settings` | `owner` | `createAuthenticatedAction(..., { roles: OWNER_ONLY })` |
| `void-payment` | `owner` | `createAuthenticatedAction(..., { roles: OWNER_ONLY })` |
| `void-credit-note` | `owner` | `createAuthenticatedAction(..., { roles: OWNER_ONLY })` |
| `finalize-credit-note` | `owner` | `createAuthenticatedAction(..., { roles: OWNER_ONLY })` |
| `submit-payment-claim` | `owner` | `createAuthenticatedAction(..., { roles: OWNER_ONLY })` |
| `get-business-subscriptions` | `owner-or-platform-admin` | In-handler check: `isPlatformAdmin()` or (`context.appUser.business_id === input.business_id && evaluateRoleAccess(context.appUser.role, OWNER_ONLY).allowed`) |
| `get-admin-dashboard-stats` | `platform-admin` | `createAuthenticatedAction(..., { requirePlatformAdmin: true })` |
| `get-all-businesses` | `platform-admin` | `createAuthenticatedAction(..., { requirePlatformAdmin: true })` |
| `get-all-users` | `platform-admin` | `createAuthenticatedAction(..., { requirePlatformAdmin: true })` |
| `get-pending-requests` | `platform-admin` | `createAuthenticatedAction(..., { requirePlatformAdmin: true })` |
| `process-subscription-claim` | `platform-admin` | `createAuthenticatedAction(..., { requirePlatformAdmin: true })` |
| `update-business-subscription` | `platform-admin` | `createAuthenticatedAction(..., { requirePlatformAdmin: true })` |
| `list-tax-rates` | `public` | `createAction` (unauthenticated) |
| `save-invoice-draft` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `delete-invoice-draft` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `finalize-invoice` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `get-invoice` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `list-invoices` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `get-next-sequence` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `get-archived-pdf-url` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `email-invoice` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `send-payment-reminder` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `record-payment` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `list-payments` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `save-credit-note-draft` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `delete-credit-note-draft` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `get-credit-note` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `list-credit-notes` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `get-credit-note-form-data` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `get-archived-credit-note-pdf-url` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `create-customer` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `update-customer` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `deactivate-customer` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `reactivate-customer` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `list-customers` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `create-product` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `update-product` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `deactivate-product` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `reactivate-product` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `list-products` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `send-feedback` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `get-dashboard-stats` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `get-export-data` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `get-gstr1-data` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `get-itr-data` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `get-recent-invoices` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `get-sales-by-financial-year` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `get-sales-by-period` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `get-top-customers` | `any-member` | `createAuthenticatedAction` (no `roles` option) |
| `get-top-products` | `any-member` | `createAuthenticatedAction` (no `roles` option) |

- **Route Handlers Authorization Note**:
  - `/api/reports/export`: any authenticated member of the business.
  - `/api/business/[id]/logo`: public by design (referenced on customer PDF invoices and payment gateways).
  - `/api/cron/*`: Bearer authenticated (CRON_SECRET).
- **Requirements for Future Team-Invite Feature**:
  1. Invites may only create `staff` users (owners cannot be provisioned via invite).
  2. Seat limits must be enforced using `getPlanEntitlements().teamUserLimit`.
  3. Only an `owner` may send team invites or alter member roles.
  4. At least one `owner` must always remain associated with a business (an owner cannot downgrade themselves to staff if they are the sole owner).
  5. All role assignment, invite, and membership changes must be audit-logged in `audit_log` (DB-007).

### Proxy / route protection (AUTH-005)

- **Layering**: `proxy.ts` (Next 16 middleware) redirects unauthenticated requests on the protected prefixes in
  `config.matcher` to `/login`. Layouts/pages (`getCurrentAppUser()`/`requirePlatformAdmin`) and every action
  (`createAuthenticatedAction`) enforce the session again; the proxy is defence in depth, never the only check.
- **Server Action skip**: only requests where `isServerActionRequest()` (`lib/auth/proxy-policy.ts`) is true skip
  the auth middleware: `POST` + `next-action` header + `text/plain` or `multipart/form-data` body. The header
  alone is client-controlled and is NOT sufficient.
- **Matcher = folders**: the matcher lists exactly one `/<folder>/:path*` per top-level folder under `app/(app)`
  and `app/(admin)`, enforced by `tests/unit/proxy-policy.test.ts`. Adding a new top-level app page folder without
  adding its prefix fails CI.
- **Dev-only routes**: `dev-boundary-test` pages 404 in production (`notFound()`); the former `dev-sentry-test`
  route was removed (AUTH-005).

### Security headers & CSP rollout (SEC-001)

#### 1. HTTP Security Headers Table

| Header | Value | Scope | Purpose |
|---|---|---|---|
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` | Production only (all routes) | Forces HTTPS for 2 years across domain and subdomains. |
| `X-Content-Type-Options` | `nosniff` | Global (all routes) | Prevents MIME-type sniffing of uploaded images/documents. |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Global (all routes) | Protects user privacy while retaining origin on cross-site requests. |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` | Global (all routes) | Disables unused browser sensor/device APIs. |
| `X-Frame-Options` | `DENY` | Global (all routes) | Prevents clickjacking across the app. |
| `Content-Security-Policy` | `frame-ancestors 'none'; base-uri 'self'; object-src 'none'` | Global (all routes) | Enforced baseline for framing, base URI, and plugin restrictions. |
| `Content-Security-Policy-Report-Only` | Full application policy | Global (all routes) | Shows violations in browser developer tools without blocking user flows. |

#### 2. Two CSP Layers

1. **Enforced Baseline**: `frame-ancestors 'none'; base-uri 'self'; object-src 'none'`. Safe to enforce immediately across all application pages as no legitimate page is framed or uses `<base>`/plugins. Combined with `X-Frame-Options: DENY`, this reliably prevents clickjacking even in legacy browsers that ignore `frame-ancestors` in report-only mode.
2. **Full Policy as Report-Only (`Content-Security-Policy-Report-Only`)** covers scripts, styles, fonts, images, and network connections. The app omits CSP reporting destinations because browser-generated reports can include credential-bearing URLs and bypass SDK scrubbing. `CSP_MODE` in `config/security-headers.mjs` controls whether the full policy is enforced.

#### 3. Allow-List Debt

The current policy contains documented debt that should be retired before full enforcement:
1. ~~`https://api.qrserver.com`~~: **retired (SEC-03)**. The UPI QR is generated locally as a `data:` SVG since FE-005, so the host was removed from `img-src`.
2. `https://fonts.googleapis.com` and `https://fonts.gstatic.com`: Loaded via `@import` in invoice templates 1–4. To be replaced with self-hosted Lora webfonts matching `app/layout.tsx`.
3. `'unsafe-inline'`: Required for inline styles and Next.js bootstrap scripts. Retained until the nonce phase.

#### 4. Rollout Plan

1. **Step 1 (Current)**: Keep the full policy in Report-Only mode (`CSP_MODE = 'report-only'`).
2. **Step 2**: Exercise the app in an isolated test environment and review CSP violations in the browser console with dummy data.
3. **Step 3**: Resolve allow-list debts (`api.qrserver.com` retired in SEC-03; still to do: self-host print template fonts).
4. **Step 4**: Flip `CSP_MODE` to `'enforce'` in a dedicated pull request after the isolated browser checks show that the intended flows work.
5. **Step 5**: Introduce per-request cryptographically secure nonces in `proxy.ts` to retire `'unsafe-inline'` for scripts.

#### 6. HSTS Notes

- `includeSubDomains`: Enforces HTTPS across all subdomains. Ensure no subdomains of the apex domain rely exclusively on plain HTTP before deploying to production.
- `preload`: Indicates consent for inclusion in the Chrome/browser HSTS preload list. The token remains inert until the domain is manually submitted to [hstspreload.org](https://hstspreload.org). Do not submit without an explicit platform governance decision, as preload inclusion cannot be quickly reversed.

### Payment evidence access (SEC-003)

- **Storage Isolation & Scoping**:
  Uploaded payment screenshot evidence files are stored under `payment-screenshots/<businessId>/<uuid>.<ext>` with `Content-Disposition: attachment` and `Cache-Control: private, no-store`.
- **Zero URL Leakage Policy**:
  Signed download URLs are never sent in emails, never recorded in server logs, and never embedded in page props or React Server Component (RSC) serialization payloads. Browser-facing APIs and payloads carry boolean `hasScreenshot` only.
- **On-Demand Short-Lived Access (`getClaimScreenshotUrl`)**:
  Platform administrators obtain secure access strictly on demand via the platform-admin-only Server Action `getClaimScreenshotUrl({ requestId })`. It returns a short-lived (5-minute / 300-second) presigned URL with `forceDownload: true`.
- **Defense in Depth Prefix Guard**:
  `getClaimScreenshotUrl` strictly verifies that the stored key starts with `payment-screenshots/<request.business_id>/`. Any attempt to sign a key outside the claim's own business directory is rejected with `NOT_FOUND` and logged as a security alert.
- **Global Storage Expiry Ceiling**:
  `getSignedDownloadUrl` in `lib/storage/idrive.ts` enforces a strict ceiling of `MAX_SIGNED_URL_EXPIRY_SECONDS = 3600` (1 hour) and rejects non-integer, non-positive, or excessive expiries with `RangeError`, preventing inadvertent re-introduction of long-lived links.
- **Follow-up Controls**:
  Future hardening will introduce structured audit logging for every admin evidence view (DB-007) and a lifecycle retention policy for automatic deletion of older payment verification images.

### Social sign-in previews

The public Sign In and Sign Up modals intentionally show Google, LinkedIn, and Microsoft 365 as interactive previews. Preserve these buttons during UI maintenance. Activating one keeps the current form and its values in place and announces a provider-specific coming-soon message for five seconds. A new click restarts the timer. Closing the dialog or switching forms clears it.

Email and password are the available authentication method. Enable social authentication only as a separate implementation with provider configuration and verified sign-in, sign-up, and account-linking flows.

## Database and integrity

For changes to tenant-linked tables, check the ownership rules here before writing a migration. Historical migration 0020 refers to a retired deployment guide. Its [pre-flight SQL and remediation instructions](APPLICATION_OPERATIONS_GUIDE.md#pre-flight-audit-queries) now live in Operations. Never edit an applied migration to update a comment.

### Concurrency and lock order (established Phase 1 / API-002, extended API-003)

To prevent duplicate or gapped statutory sequence numbers (CGST Rule 46/53), race conditions leading to overpayment or double voiding, and stale payment status updates under concurrent operations:

1. **Global Lock-Order Contract:**
   All transactional modifications must acquire locks in the strict hierarchical sequence:
   `users (identity, first-time setup only) ; invoice -> credit-note -> payment -> business (FOR NO KEY UPDATE in invoice finalize, FOR SHARE in credit-note finalize, FOR UPDATE in profile/identity/logo/subscription flows) -> financial_years -> invoice_number_counters`
   Never acquire an earlier lock after a later one in the same transaction (rule: "never take a document lock after a business lock").
   *Business Row Lock (API-010 / AUTH-004):* `lockBusinessRow(tx, businessId)` acquires `FOR NO KEY UPDATE` for quota/entitlement serialization; `finalizeDraftInvoiceInTransaction` uses `lockBusinessRow` (`FOR NO KEY UPDATE`): exclusive among finalizers so the monthly quota count is serialized (API-010), and conflicting with profile identity/logo edits (`FOR UPDATE`) so a finalized invoice never carries a GSTIN or logo that changed concurrently (AUTH-004). Do not weaken it to `FOR SHARE`: shared locks let concurrent finalizers read the same quota count and overshoot the limit (regression fixed on PR #4, proven by `tests/realdb/api010-quota-trial.test.ts`). `finalizeDraftCreditNoteInTransaction` acquires the same `FOR SHARE` on the business row (Step-0) so credit-note seller snapshots, including `logo_storage_key_snapshot`, serialize with profile and logo edits.
   *Note on Archival Claims (API-008):* Archival claims are single-row UPDATEs outside any document transaction; they hold no other lock; batch claims use SKIP LOCKED; targeted claims wait. Draft-save actions lock only the specific document they edit (`FOR UPDATE`).

2. **Pure Transactional Modules (`lib/invoices/*-tx.ts`):**
   Transaction bodies are extracted into pure, side-effect-free library modules (`finalizeDraftInvoiceInTransaction`, `finalizeDraftCreditNoteInTransaction`, `recordPaymentInTransaction`, `voidPaymentInTransaction`, and `voidCreditNoteInTransaction`).
   - Server Actions (`finalize-invoice.ts`, `finalize-credit-note.ts`, `record-payment.ts`, `void-payment.ts`, `void-credit-note.ts`) act as thin wrappers handling authorization, rate limiting, retry execution, post-commit revalidations, and non-blocking background tasks.
   - The invoice row is locked `FOR UPDATE` as the first data statement of every document-altering transaction. Waiters block until earlier transactions commit, then re-evaluate committed state before mutating counters or balances.
   - For void transactions (`void-payment-tx.ts`, `void-credit-note-tx.ts`), the document is peeked without locking to find the associated `invoice_id`, the invoice row is locked first, and then the child record (`payments` or `credit_notes`) is locked `FOR UPDATE`. This strictly maintains the `invoice -> credit-note -> payment` lock hierarchy and avoids deadlocks.
   - All state updates are self-guarding (e.g., `WHERE ... AND lifecycle_status = 'draft'` or `status = 'active'` with `.returning()` and an exactly-one-row check). Concurrent duplicate attempts fail fast without corrupting state or polluting statutory audit logs.

3. **Unified Payment Status Calculation (`lib/invoices/payment-status.ts`):**
   All four status writers (`recordPaymentInTransaction`, `voidPaymentInTransaction`, `voidCreditNoteInTransaction`, `finalizeDraftCreditNoteInTransaction`) invoke `recomputePaymentStatus(tx, lockedInvoice)`.
   - Ad-hoc inline SQL sums and scattered status updates are forbidden.
   - `netBill = max(0, grand_total - active_credit_notes)`
   - Status rules: `netBill === 0` -> `'paid'` (fully credited); `active_paid === 0` -> `'unpaid'`; `active_paid >= netBill` -> `'paid'`; otherwise `'partially_paid'`.
   - Under row lock, payments exceeding remaining balance (`netBill - active_paid`) are rejected with clear INR formatting.

4. **Strict Monetary and Calendar Validation:**
   - Rupee amounts are validated via exact decimal regex (`RUPEE_AMOUNT_PATTERN`) and converted to integer paise (`parseRupeesToPaise`) without float multiplication, rejecting values with >2 decimals (e.g. `0.004`), values < ₹0.01, or values exceeding schema bounds.
   - Calendar dates are verified with strict Gregorian day-count checking (`isValidIsoDate`), preventing JavaScript Date roll-over bugs (e.g. `2026-02-31`). Payment dates are bounded to `invoice_date <= payment_date <= today_IST`.

5. **Transaction Resilience & Fail-Fast Timing:**
   - Transactions begin with `await setLocalLockTimeout(tx)` (`SET LOCAL lock_timeout = '8000ms'`) so waiters fail fast rather than hanging serverless invocations.
   - Transactions are wrapped in `withTransactionRetry` to automatically retry transient deadlocks (`40P01`) and serialization failures (`40001`) with exponential backoff and jitter. Lock timeouts (`55P03`) and exhausted retries map to safe, user-friendly `BUSY` ActionErrors.

6. **Post-Commit Side Effects:**
   `revalidatePath`, PDF archival, email dispatch, and user notifications occur strictly **after** transaction commit, ensuring external side-effects only run for the winner and never cache stale uncommitted state.

7. **Document Immutability & Seller Snapshots (COMP-001):**
   - **Snapshot Model**: Upon finalization, legal documents (`invoices` and `credit_notes`) freeze the complete seller profile into immutable snapshot columns (`seller_name_snapshot`, `seller_trade_name_snapshot`, `seller_address_snapshot` (jsonb), `seller_state_code_snapshot`, `seller_phone_snapshot`, `seller_alternate_phone_snapshot`, `seller_email_snapshot`, `seller_nature_of_business_snapshot`, `seller_pan_snapshot`, `seller_bank_snapshot` (jsonb), `terms_snapshot`, `logo_storage_key_snapshot`, `seller_gstin_snapshot`, and `seller_snapshot_source`).
   - **Resolution Rule**: Pure function `resolveSellerDetails(doc, liveBusiness)` strictly governs presentation. If snapshot is present, the document renders exclusively from snapshot data (never live data). If the document is a draft and snapshot is absent, it renders from live business data. If the document is finalized but snapshot is absent or corrupt, it throws `SellerSnapshotError` (`SELLER_SNAPSHOT_MISSING` / `SELLER_SNAPSHOT_CORRUPT`) rather than silently falling back to live business data.
   - **Seller Snapshot Source & Backfill**: The `seller_snapshot_source` column tracks provenance (`'captured_at_finalization'` vs `'backfilled_from_profile'`). Legacy finalized rows backfilled in migration `0018` are flagged `'backfilled_from_profile'`, documenting the known imperfection that they reflect profile state at migration time rather than original finalization time.
   - **Invoice Date Policy (`INVOICE_BACKDATE_WINDOW_DAYS = 30`)**: Invoices cannot be dated in the future in IST. Backdating is restricted to a 30-day window from the latest finalized invoice within the same financial year series. Backdating across financial years requires explicit user confirmation (`confirm_cross_financial_year: true`); without confirmation, `INVOICE_DATE_CROSS_FY` is returned and no changes are committed.
   - **Logo Retention Rule**: S3/storage objects referenced by `logo_storage_key_snapshot` in any finalized invoice or credit note are retained permanently. `deleteLogoObjectIfUnreferenced` verifies whether an old logo key is referenced in document snapshots before deleting from storage. The logo route `/api/business/[id]/logo?k=` serves historical snapshot logo keys only if referenced by a document of that business, returning immutable cache headers. Lifecycle order (Step-0): upload = upload new object → locked DB swap + audit (commit) → `deleteLogoObjectIfUnreferenced(previousKey)`; remove = locked DB clear + audit (commit) → `deleteLogoObjectIfUnreferenced(previousKey)`. Storage is never deleted before the DB commit, and the reference check always runs after commit. A failed swap deletes only the never-committed new object.

### State-column domains (DB-004)

- **Single Source of Truth**: All closed-set domain strings (subscription plans, subscription statuses, invoice templates, record lifecycle statuses, subscription request statuses, billing cycles, and payment methods) are defined as `as const` tuples and type guards in `lib/db/domain-values.ts`.
- **Derivation Hierarchy**:
  1. `lib/db/domain-values.ts`: Pure constants and TypeScript string unions.
  2. `lib/db/schema/*`: Schema columns narrowed with `text(...).$type<DomainType>()` and bound to database `CHECK (col IN (...))` constraints using `inList()` from `lib/db/schema/_check-helpers.ts`.
  3. `lib/validations/*`: Zod enums constructed directly via `z.enum(TUPLE)`.
  4. Domain logic: Pure type guards (e.g. `isOneOf`) and derived application types.
- **Enforced Constraints (10 total across 5 tables)**:
  - `payments`: `payments_status_valid` (`status IN ('active', 'void')`).
  - `credit_notes`: `credit_notes_status_valid` (`status IN ('draft', 'finalized', 'void')`).
  - `businesses`:
    - `businesses_subscription_plan_valid` (`subscription_plan IN ('trial', 'free', 'essentials', 'professional')`).
    - `businesses_subscription_status_valid` (`subscription_status IN ('trial', 'active', 'past_due', 'grace_period', 'expired')`).
    - `businesses_default_invoice_template_valid` (`default_invoice_template IN ('classic', 'modern', 'minimal', 'thermal')`).
  - `invoices`: `invoices_invoice_template_valid` (`invoice_template IN ('classic', 'modern', 'minimal', 'thermal')`).
  - `subscription_requests`:
    - `subscription_requests_plan_name_valid` (`plan_name IN ('trial', 'free', 'essentials', 'professional')`).
    - `subscription_requests_billing_cycle_valid` (`billing_cycle IN ('monthly', 'yearly', 'manual_override')`).
    - `subscription_requests_payment_method_valid` (`payment_method IN ('upi_qr', 'bank_transfer', 'manual_override')`).
    - `subscription_requests_status_valid` (`status IN ('pending', 'approved', 'rejected')`).
- **Purpose**:
  1. **Prevent Entitlement Mis-Resolution**: Prevents arbitrary or corrupt plan values from being stored, which could otherwise silently fall back or grant unearned tiers in `resolveBusinessPlan`.
  2. **Audit Integrity & Invariant Preservation**: Prevents invalid status transitions or unsupported lifecycle values in statutory accounting records (`invoices`, `credit_notes`, `payments`).
  3. **UI Consistency**: Guarantees templates and subscription claims stay within supported design systems and workflows.
- **Migration & Rollback**: Added via migration `0020_db004_state_check_constraints.sql` using idempotent `DROP CONSTRAINT IF EXISTS` followed by `ADD CONSTRAINT ... NOT VALID` and `VALIDATE CONSTRAINT` in a single transaction. Legacy bad rows abort the entire migration cleanly without leaving partial or invalid state.

### Index conventions (DB-005)

1. **No Standalone Low-Cardinality Indexes**:
   Do not create standalone single-column indexes on low-cardinality columns (e.g. status, lifecycle_status, flags). Postgres planner ignores them in favor of sequential scans, but maintenance overhead slows write paths. Always lead composite indexes with `business_id` (e.g. `(business_id, lifecycle_status, invoice_date)` or `(business_id, is_active)`).
2. **Partial Index Predicate Alignment**:
   Partial indexes must replicate the query predicate literally so the query planner matches them. Specifically, `invoices_archival_retry_idx` (`WHERE archival_status IN ('pending', 'failed') AND archival_attempts < 5`) is coupled directly to the archival retry cron query predicate in `app/api/cron/retry-invoice-archival/route.ts`. API-008 must update the index definition and the cron query together if the predicate changes.
3. **Migration Locking & Index Creation Policy**:
   Indexes are created using plain `CREATE INDEX` in migrations (not `CONCURRENTLY`) because Drizzle migrator runs within transaction blocks where `CONCURRENTLY` is illegal. Current tables are compact and index builds complete in milliseconds. If a production table ever grows large, operators should create the index manually using `CREATE INDEX CONCURRENTLY` in advance, then ship an idempotent `CREATE INDEX IF NOT EXISTS` migration.
4. **Name Coupling with Application Error Handling**:
   The partial unique index `subscription_requests_one_pending_per_biz` (`UNIQUE (business_id) WHERE status = 'pending'`) enforces at most one pending claim per business at the database level. It is name-coupled to `lib/subscriptions/claim-errors.ts` via the exported constant `PENDING_CLAIM_INDEX_NAME` so constraint violation `23505` is deterministically classified as `PENDING_CLAIM_EXISTS` and mapped to user-friendly messaging.

### Database connection pool & singleton (DB-006)

- **Pure Pool Configuration (`lib/db/pool-config.ts`)**: Bounded connection parameters (`max: 5`, `idleTimeoutMillis: 10_000`, `connectionTimeoutMillis: 15_000`) and the non-throwing idle error handler `attachPoolErrorHandler` live in a pure module decoupled from driver imports and I/O.
- **Process-wide `globalThis` Singleton**: `lib/db/client.ts` stores the database instance on `globalThis.__billMatrixDb`. In Next.js dev mode, HMR re-evaluates modules on file edits; anchoring the singleton to `globalThis` prevents leaking a new Pool (and accumulating dead connections) on every code reload. Production behavior is identical to a module singleton.
- **Transaction Concurrency & Non-Starvation Rule**: The pool is bounded to 5 connections. Inside `db.transaction(async (tx) => { ... })` callbacks, **never use the global `db` or `getDb()`** — always use the scoped `tx`. Using the global `db` inside an open transaction attempts to acquire a second connection, which under concurrent load will deadlock and exhaust the pool. All 13 transaction sites in `lib/actions/` strictly follow this rule.

### Audit trail (DB-007)

- **Append-Only Database Enforcement**:
  The `audit_log` table is append-only at the PostgreSQL engine level. Two triggers (`bm_audit_log_guard` row-level trigger on UPDATE/DELETE, and `bm_audit_log_guard_truncate` statement-level trigger on TRUNCATE) execute `bm_guard_audit_log()`, raising SQLSTATE `55000` (`BM_AUDIT_APPEND_ONLY`). Both triggers are configured with `ENABLE ALWAYS` so they cannot be bypassed even if `session_replication_role` is set to `replica`.
- **Centralized Event Registry & Single Writer (`lib/audit/log.ts`)**:
  All audit log entries are defined in the pure `AUDIT_EVENTS` registry. The `writeAudit(tx, params)` function is the single sanctioned writer in the application; no ad-hoc `insert(auditLog)` calls exist anywhere in the codebase. Metadata is validated against strict schema limits (no nested arrays/objects, bounds on strings/numbers/booleans).
- **Atomic "No Audit, No Action" Contract**:
  Every audit record is written inside the same database transaction as the underlying business mutation, directly following the guarded change. If the audit insert fails (e.g. invalid foreign keys or schema violations), the entire transaction aborts and rolls back. Audit errors are never caught or swallowed. Because `withTransactionRetry` re-runs the entire transaction upon transient deadlocks or serialization errors, rolled-back audit records are automatically discarded with the failed transaction attempt, preventing duplicate entries.
- **Pure Transaction Modules & Request Context Capture (`lib/audit/request-context.ts`)**:
  Transaction functions (`lib/invoices/*-tx.ts`) remain completely pure and free of Next.js runtime dependencies (`next/headers`, `next/navigation`). Client network context (`ip`, `user_agent`) is resolved upstream in Server Actions using `getAuditRequestContext()` and passed down into transaction parameters.
- **Sensitive Data & Profile Diff Policy (`lib/audit/profile-diff.ts`)**:
  Audit records must never persist full bank accounts, passwords, tokens, or unredacted personal details. For profile updates, `buildProfileAuditChanges()` records field value changes only for non-sensitive business fields (`legal_name`, `trade_name`, `gstin`, `state_code`), records bank accounts as masked `bank_account_last4`, and captures personal contact info (addresses, email, phone) strictly as boolean presence flags in `changed_fields`.
- **Foreign Key Retention Policy (`NO ACTION`)**:
  `audit_log.business_id` and `audit_log.user_id` maintain standard foreign keys without cascading deletes (`ON DELETE NO ACTION`). A business or user with recorded audit history cannot be hard-deleted from the database (violating FK `23503`), guaranteeing an immutable evidentiary audit trail for statutory compliance under Indian GST and IT rules.
- **Known Limitations & Operational Context**:
  1. *Database Superuser/Owner Override*: While `ENABLE ALWAYS` prevents application sessions from disabling triggers, a Postgres superuser or Neon database owner can drop triggers. Enforcing true write-once-read-many (WORM) storage or dedicated audit sinks is tracked as an infrastructure ops item.
  2. *Authentication / Login Events*: The `audit_log` table requires `business_id NOT NULL`, meaning pre-tenant authentication events (logins, failed passwords) are logged via application logging/Sentry rather than `audit_log`.
  3. *Client IP Forensics*: `x-forwarded-for` and `x-real-ip` headers provide best-effort client IP attribution behind reverse proxies/CDNs, subject to edge network trust boundaries (SEC-005).

Pool limits belong to `lib/db/pool-config.ts`. The connection deadline includes queueing and compute wake-up. Idle pool errors are reported under `db-pool`. Keep the runtime pooled and give migration and backup jobs their own direct credentials. See [roles](APPLICATION_OPERATIONS_GUIDE.md#database-roles).

### Database integrity guards (DB-001)
- CHECK constraints reject negative money, zero/negative payments, non-positive quantities, and finalized invoices/credit notes missing their number, finalization time or date.
- Triggers make FINALIZED invoices and credit notes immutable: only payment status, archive/PDF fields (`archival_claimed_at` on invoices; `archival_status, archival_attempts, archived_at, archival_claimed_at` on credit notes), email counters (invoices) and void/PDF fields (credit notes) may change; finalized records cannot be deleted; their line items cannot be inserted, updated or deleted. Drafts stay fully editable.
- The guards use an ALLOW-LIST. A new column on invoices/credit_notes is immutable after finalization by default. If a future feature must write a new column on a finalized record, add a migration that replaces `bm_guard_invoices()` / `bm_guard_credit_notes()` with the column added to `mutable_cols`, and update `tests/integration/db001-immutability.test.ts`.
- Finalize code must update line items BEFORE flipping the invoice to `finalized`.
- Emergency maintenance on a finalized record is a deliberate, manual act by the database owner (backup branch first, then temporarily `ALTER TABLE ... DISABLE TRIGGER`, then re-enable). TRUNCATE is not guarded by row triggers.

### Tenant (business) isolation guards (DB-002)
- `UNIQUE (business_id, id)` exists on customers, products, invoices and credit_notes. Composite foreign keys `invoices_customer_same_biz`, `credit_notes_invoice_same_biz` and `payments_invoice_same_biz` make it impossible for an invoice, credit note or payment to point at another business's customer/invoice.
- Line items: triggers `bm_invoice_line_items_tenant` / `bm_credit_note_line_items_tenant` reject a product that belongs to another business.
- Status: the three composite foreign keys are VALIDATED (DB-002 part B). The three older single-column keys (`invoices_customer_id_customers_id_fk`, `credit_notes_original_invoice_id_invoices_id_fk`, `payments_invoice_id_invoices_id_fk`) were removed because the composite keys also guarantee existence. The two product keys on line items are intentionally kept.
- If the audit queries ever return rows, treat it as a data-leak incident: stop, quarantine the rows, and inform the affected businesses.

### Tenant isolation rules for server actions (API-001)
- Never load a customer or product by id alone. Use `findOwnedCustomer` / `assertOwnedCustomer` / `assertOwnedProducts` from `lib/actions/_shared/ownership.ts`, or write `and(eq(x.id, id), eq(x.business_id, businessId))`.
- Every join of `customers` or `products` must include `eq(<table>.business_id, invoices.business_id)` in its ON condition.
- Return the same NOT_FOUND for "not yours" and "does not exist" so ids cannot be probed.
- `tests/unit/tenant-scoping.test.ts` fails CI when an unscoped customer/product lookup or join is added; do not add exceptions to it.
- These application checks complement the database guards from DB-002 (composite foreign keys, line-item triggers).

### Rule for new tenant-linked columns (DB-002 part B)
- A new column that points at another business-owned table must be declared with a composite foreign key `(business_id, <column>) -> <table> (business_id, id)` (the target table needs `UNIQUE (business_id, id)`), plus an ownership check in the server action (`lib/actions/_shared/ownership.ts`).
- If a migration is ever blocked by `*_same_biz` during VALIDATE, a cross-business row exists: treat it as a data-leak incident (stop, quarantine, inform the affected businesses); never drop the constraint to make the migration pass.

## Billing and tax

### Financial years (DB-008)

- **Current FY is computed, never stored**: `getCurrentFinancialYearLabel(now)` / `isCurrentFinancialYearLabel`
  in `lib/invoices/financial-year.ts` derive it from today's IST date. Dashboard and Settings use these.
- **Rollover is insert-or-select only**: `getOrCreateCurrentFinancialYear(tx, businessId, referenceDate)`
  returns (creating if missing) the FY row for a document's date and never updates any row, so it takes no
  locks on other FY rows (removes the cross-FY deadlock) and back-dated documents cannot change the current FY.
- **`financial_years.is_current` is deprecated**: never read or written (CI guard
  `tests/unit/db008-is-current-deprecated.test.ts`); scheduled to be dropped in Phase 4 cleanup.
- **FY dates** are always written with `formatIstDateAsIso(...)` (IST calendar dates), never `toISOString()`.

### Entitlements & quota policy (API-010)

1. **Invoice Quota Rule**: Quota counts only FINALIZED invoices whose `invoice_date` lies within the IST calendar month containing the `invoice_date` of the invoice being finalized (`countFinalizedInvoicesInMonthOf`). Drafts never count toward quota; draft creation is free and uncounted.
2. **Authoritative Lock**: Quota is enforced strictly at finalization time inside `finalizeDraftInvoiceInTransaction` under the tenant's business row lock (`lockBusinessRow` via `FOR NO KEY UPDATE`), preventing race conditions where concurrent finalizations at 29/30 could bypass limits. Unlimited tiers bypass the count query entirely.
3. **Customer & Product Quotas (Policy P1)**: Customer and product limits count ALL tenant rows (active + deactivated) because deactivated records remain referenced by historical and current document selectors. Quota evaluation and insertion execute atomically within a single transaction under `lockBusinessRow`. Reactivation actions perform no quota check.
4. **Subscription Suspension Guard**: A suspended business is strictly read-only. `createAuthenticatedAction` supports `{ requireActiveSubscription: true }`, performing a fast pre-check before rate limiting and handler invocation.
5. **Suspension Exemptions (Policy P2)**: The following are strictly exempt from suspension enforcement:
   - All read operations (`list-*`, `get-*`)
   - Statutory PDF fetches (`getArchivedPdfUrl`, `getArchivedCreditNoteUrl`)
   - Subscription resolution and payment submission (`submit-payment-claim`) to restore good standing
   - User feedback (`send-feedback`)
   - Platform admin actions (an admin's business status never locks administrative capabilities)
6. **Trial Expiration (Fail-Closed)**: A subscription in `trial` status with a `NULL` `trial_ends_at` timestamp resolves to `tier: 'free'` and `effectiveStatus: 'expired'` with 0 days remaining. Migration `0024_api010_trial_end_backfill` backfills legacy NULL trial timestamps to `created_at + 14 days`.

### Place of supply & totals integrity (COMP-003)

- **Place of Supply Authority**:
  - The Place of Supply (`place_of_supply_state_code`) explicitly selected and saved on the draft is the sole authoritative value used for GST calculation (inter-state IGST vs intra-state CGST+SGST) at finalization (`resolveDraftPlaceOfSupply`).
  - The customer's registered state is a UI-only convenience default; it is never read to determine the statutory tax head during finalization.
  - A missing, null, or invalid Place of Supply aborts finalization with `INVALID_PLACE_OF_SUPPLY`. Silent fallbacks to the seller's state or the customer's state are forbidden.
  - Place of Supply state codes are validated against the statutory `INDIAN_GST_STATES` registry via `isValidStateCode`.
- **Totals Integrity Guard (`assertDraftTotalsMatch`)**:
  - During `finalizeDraftInvoiceInTransaction`, the authoritative tax recalculation is compared against all six totals saved on the draft (`subtotal_paise`, `total_cgst_paise`, `total_sgst_paise`, `total_igst_paise`, `total_tax_paise`, and `grand_total_paise` rounded to whole rupees via `roundToRupeePaise`).
  - If any discrepancy exists between the draft totals approved by the user and the authoritative recalculation, the transaction aborts with `DRAFT_TOTALS_MISMATCH` before any modifications occur. No sequence number is consumed, no invoice number is allocated, and no line items are modified.
- **Quantity Precision Parity**:
  - `invoice_line_items.quantity` is stored as `numeric(10,3)`. Draft tax calculations normalise line-item quantities via `toStoredQuantity` (`Number(quantity.toFixed(3))`) to guarantee exact mathematical parity between the draft's saved totals and the finalized recalculation.

### Business identity and statutory locking (AUTH-004)

- **GSTIN Squatting Prevention & Error Mapping**:
  - Uniqueness is guaranteed by PostgreSQL constraint `businesses_gstin_unique` on `businesses.gstin`.
  - When a unique violation (`23505`) occurs on `businesses_gstin_unique` during either onboarding or profile edit, `isGstinUniqueViolation` maps the raw database error to `ActionError` with code `GSTIN_ALREADY_REGISTERED` and a field error on `gstin`: *"This GSTIN is already registered on Invoice BizFolio. If you own it, contact support with proof of ownership."*
  - The action rejects duplicate registration without exposing internal tenant IDs or allowing unauthenticated GSTIN enumeration.
- **Idempotent First-Time Setup**:
  - `saveBusinessProfileInTransaction` locks the authenticated user's row (`users ... FOR UPDATE`) before resolving `user.business_id`.
  - Pre-transaction session snapshots (`context.appUser.business_id`) are never used to decide create-vs-update.
  - Concurrent first-time submissions serialize on the user row: the first commit creates the business, financial year, and links the user; subsequent parallel submissions detect the populated `business_id` and idempotently update the newly provisioned tenant.
- **Identity Lock Rules**:
  - A business's statutory identity (`gstin` and `state_code`) is permanently locked once any invoice of that business is finalized (`hasFinalizedInvoices`).
  - Draft invoices do not lock identity; owners may freely correct GSTIN and state while only drafts exist.
  - When an identity change is attempted after finalization, the transaction rejects with `IDENTITY_LOCKED` and field errors under `gstin` and `state_code`: *"GSTIN and registered state cannot be changed after invoices have been finalized. Please contact support@billmatrix.in to request a change."*
  - Non-identity profile fields (legal name, address, phone, email, bank details) remain editable and save normally.
  - Permitted identity changes write an audit row to `audit_log` with action `business_identity_changed` capturing `previous` and `next` identities.
- **Finalize / Profile Serialization**:
  - `finalizeDraftInvoiceInTransaction` acquires `FOR NO KEY UPDATE` on the business row (`lockBusinessRow`) before capturing the seller snapshot (`captureSellerSnapshot`).
  - Profile identity edits acquire `FOR UPDATE` on the business row.
  - In PostgreSQL, `FOR NO KEY UPDATE` (and `FOR SHARE`, used by credit-note finalize) conflict with `FOR UPDATE` on the same row: a finalizing document will never snapshot a GSTIN or state that was concurrently modified in a profile update.
- **Platform Admin Override**:
  - Action `adminUpdateBusinessIdentity` (`requirePlatformAdmin: true`) allows platform administrators to legally correct a business's GSTIN and state even after invoices have been finalized.
  - Requires a mandatory explanation of at least 10 characters (`reason`).
  - Executes under row lock, verifies state/GSTIN prefix consistency, checks duplicate uniqueness, and writes an immutable audit record with action `business_identity_changed_by_admin` containing the reason, previous/next identity, and `had_finalized_invoices`.
- **Support Runbook**:
  - **Never edit `businesses.gstin` or `businesses.state_code` using raw SQL**.
  - Always invoke `adminUpdateBusinessIdentity` (or the future admin console panel) so a statutory audit log entry is preserved with the support ticket reason.
- **Known Limitations & Future Roadmap**:
  - GSTIN ownership is currently unverified at registration time. In a future phase, ownership verification should be enforced via OTP dispatched to the authorized GST-portal-registered email or via a licensed GSP (GST Suvidha Provider) API prior to permitting document finalization.
  - An administrative UI panel in `app/(admin)/admin` for `adminUpdateBusinessIdentity` is planned as a follow-up.

### Money storage & limits (DB-003)

- **Canonical unit**: integer paise (₹1 = 100 paise).
- **Database representation**: Postgres `bigint` (int8) with Drizzle `{ mode: 'number' }` on all document money columns (27 total across `invoices`, `credit_notes`, `payments`, `invoice_line_items`, `credit_note_line_items`).
- **Catalog prices**: `products.default_sale_price_paise` remains `integer` (int4) because it is bounded by Zod at ₹99,99,999.99 (999,999,999 paise < 2^31). Subscription request amounts remain `integer` for the same reason.
- **JavaScript safety**: bounded by `Number.MAX_SAFE_INTEGER` (9,007,199,254,740,991 paise ≈ ₹90,071 crore). Enforced by database CHECK constraints (`*_paise_js_safe`).
- **Business limits**: defined centrally in `lib/money-limits.ts`. Invoices are capped at ₹99,99,99,999.99 (9,999,999,999 paise, ~₹100 crore) grand total, ₹99,99,999.99 unit price, 9,999,999.999 quantity, and 200 line items.
- **Defense-in-depth**: enforced at (1) Zod schema on input, (2) `lib/gst/calculate.ts` pure math engine (throws `MoneyLimitError`), (3) `calculateInvoiceTaxOrActionError` mapping to user-visible `ActionError` (`AMOUNT_LIMIT_EXCEEDED`), (4) database CHECK constraints.

### Input validation and money maths (API-006)

- **Exact Integer Arithmetic**:
  - Decimal strings are parsed to exact integer quantities (milli-units: `q * 1000`) and integer paise (`rupees * 100`).
  - No floating-point arithmetic is permitted on the pricing or calculation path. `Math.round(x * 100)` and float multiplications are strictly eliminated.
  - Half-up rounding is implemented via exact BigInt integer division (`multiplyMilliByPaiseRoundHalfUp`, `percentOfPaiseRoundHalfUp`).
- **Single Source of Truth for Limits (`lib/validations/limits.ts`)**:
  - Active preset reflects the database column capacity (`BIGINT` preset post-DB-003):
    - `MAX_UNIT_PRICE_PAISE`: 999,999,999 (₹99,99,999.99)
    - `MAX_DOCUMENT_TOTAL_PAISE`: 999,999,999,999 (~₹100 crore)
    - `MAX_QUANTITY`: 9,999,999.999 (at 3 decimal places)
    - `MAX_LINE_ITEMS`: 200 items per invoice or credit note
  - Document-level ceiling is asserted both at Zod schema refinement and during draft saving via `assertTaxResultWithinCeiling`.
- **Browser and Server Calculation Parity (`lib/invoices/line-math.ts`)**:
  - `buildTaxLineInput` and `buildPreviewTaxLineInput` provide identical calculation input construction on both the server and client.
  - Interactive preview calculations in `invoice-form.tsx` share identical exact integer arithmetic with the server-side GST tax engine.
- **Statutory GST Rate Validity (`lib/gst/tax-rate-validity.ts`)**:
  - Rate percentages are validated against statutory active GST rate schedules as of the document/invoice date (`isTaxRateEffectiveOn`).
- **Mod-36 GSTIN Checksum Verification (`lib/gst/gstin.ts`)**:
  - Customer and business GSTINs enforce the 15-character Mod-36 checksum algorithm per Section 22 of the CGST Act.
- **Bounded Reporting and Export Ranges (`lib/validations/export.ts`)**:
  - Date ranges are bounded to at most 366 days (`EXPORT_MAX_RANGE_DAYS`) with `startDate <= endDate`.
  - Export file generation (`app/api/reports/export/route.ts` and report actions) receives validated range inputs only.

### UPI payment QR (FE-005)

To prevent leaking customer payment amounts, subscription plans, business identity, and administrative Virtual Payment Addresses (VPA) to third-party endpoints, all UPI QR codes and payment URIs are generated locally on the server.

#### 1. Zero External QR Providers
- Under no circumstances may payment payloads, UPI URIs, or payee parameters be dispatched to third-party image generation services (e.g. `api.qrserver.com`, `chart.googleapis.com`, `quickchart.io`).
- CI guard tests in `tests/unit/fe005-guards.test.ts` statically scan `app/`, `components/`, and `lib/` to enforce zero references to external QR generation domains.

#### 2. Dependency Isolation & Server-Only Generation
- The `qrcode` package is pinned as a server dependency (`qrcode@1.5.4` and devDependency `@types/qrcode@1.5.6`).
- `qrcode` must never be imported into client components (`'use client'`). All QR rasterization/vectorization happens on the server during Server Component rendering or Server Actions.
- QR codes are generated as SVG data URLs (`data:image/svg+xml;charset=utf-8,...`) via `QRCode.toString(uri, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 })` in `lib/payments/upi-qr.ts`. SVG format is preferred over base64 raster PNGs for performance, scalability, and smaller payload footprints.

#### 3. Canonical UPI Intent URI Formulation (NPCI Compliant)
- Defined in `lib/payments/upi-intent.ts` via `buildUpiPaymentUri(options)`.
- Follows the NPCI UPI Linking Specifications: `upi://pay?pa=<vpa>&pn=<payee>&am=<amount>&cu=INR&tn=<note>`.
- **Query Parameter Encoding**: Encoded using standard `encodeURIComponent`, converting spaces to `%20` (never `+`), ensuring compatibility across Indian UPI apps (Google Pay, PhonePe, Paytm, BHIM, CRED).
- **Payee Name (`pn`)**: Uses the saved UPI display name (`upiConfig.upiName`). The account holder name (`accName`) applies to bank transfers.
- **Amount Formatting (`am`)**: Converted from integer paise to rupees with exactly 2 decimal places (`paise / 100`, fixed to 2 decimals, e.g. `399.00`, `3499.00`).
- **Transaction Note (`tn`)**: Capped at 50 characters to prevent rejection by bank UPI switches.
- **Single Source of Pricing Truth**: Checkout options derive amounts exclusively from `PLAN_PRICING` in `lib/subscriptions/entitlements.ts`. Client components receive the pre-calculated `upiPayments` map keyed by `${plan}:${cycle}`.

### UTGST labels (COMP-UTGST)

- **What exists**:
  - `lib/gst/indian-states.ts` exports `UTGST_STATE_CODES` and `stateTaxLabel(code)`, which returns `'UTGST'` or `'SGST'`.
    - The codes are `04`, `26`, `31`, `35` and `38`: the Union Territories without a legislature.
    - Delhi, Puducherry and J&K keep SGST.
  - The maths and stored values are unchanged: the `sgst_*` columns hold either SGST or UTGST.
  - **Where the label comes from:**
    - Invoice templates 1–4 and `components/app/credit-notes/credit-note-print-view.tsx` use the seller state the document already uses (the frozen seller snapshot for finalized documents).
    - The invoice form cards, the credit-note form and the dashboard use the business state.
    - Reports and Excel headers use the neutral "SGST/UTGST".
- **Rule**: never hard-code "SGST" as the label of the state-tax half on a document or money screen; use `stateTaxLabel(sellerStateCode)`.
- **Enforced by**:
  - `tests/unit/comp-utgst-documents.test.ts`;
  - `tests/unit/gst-calculate.test.ts`;
  - `tests/unit/perf002b-xlsx-golden.test.ts` (Excel headers).

  See also `docs/GST_COMPLIANCE_NOTES.md`.

### Plan changes between paid plans (feature G1)

- **Rule** (`lib/subscriptions/plan-change.ts` `computePlanPurchase`, PURE): what an approved paid claim buys, from the business's LOCKED row at approval time:
  - `new`: nothing paid is running (trial, free, expired, suspended, or an ended plan) → the cycle starts now;
  - `renewal`: the same paid plan is running → the cycle is added after the current expiry (unchanged behaviour);
  - `upgrade` / `downgrade`: a different paid plan is running → its unused time is converted BY VALUE (at the prices of the cycle being bought, `PLAN_PRICING`) into time on the new plan, using exact BigInt maths rounded down. The new plan starts now, and the paid cycle is added on top. There are no refunds and no partial payments; the claim amount stays the list price.
- **Where**:
  - `process-request.ts` (approve) uses it under the business row lock, and the approve audit metadata records `plan_change` (`kind`, `from_plan`, `unused_ms`, `credited_ms`);
  - `get-pending-requests.ts` returns `currentPlan` and `planChange` (an estimate; approval recomputes it) for the admin console.
- **Why**: before this, approval always extended from the current expiry, whatever the plan. Essentials with 300 days left plus one paid month of Professional would have given 300 days and a month of Professional.
- **Enforced by**:
  - `tests/unit/plan-change.test.ts` (kinds, prices per cycle, rounding never gains value, no overflow);
  - `tests/integration/api009-subscription-integrity.test.ts` test 8 (upgrade + downgrade through the action, admin figures, audit);
  - `tests/realdb/api009-double-approval.test.ts` 1b (8 concurrent upgrade approvals convert exactly once).

## Documents and storage

### Archival Strategy (Phase 11 / API-008)

Archival of finalized invoices and credit notes executes reliably on serverless environments using Next.js 16 `after()` scheduling:
- **Serverless-Safe Execution:** Post-finalize archival is decoupled from HTTP responses using `after()` (`scheduleArchival`), allowing background worker tasks to complete after server action response dispatch without blocking user interactions.
- **Atomic Claim with Lease:** `claimDocumentById` and `claimBatch` assign a new `archival_claim_id`, stamp `archival_claimed_at` and increment `archival_attempts` in one update. Refresh, publication, failure and refund require the matching business, document and claim ID and a lease younger than five minutes.
- **Config Error Attempt Refund:** Transient infrastructure misconfigurations (e.g., missing or invalid `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_API_TOKEN`, detected via `EnvConfigError`) automatically refund the attempt count (`refundAttempt`) and clear the lease, preventing environment misconfigurations from exhausting retry quotas.
- **PDF Publication:** Each upload uses a unique object key. Downloads follow the stored `pdf_storage_key`. When the conditional database update confirms a worker has lost the claim, the worker deletes only its own upload. If the database result is uncertain, it keeps the object because the update may have committed.
- **Lifecycle Tracking:** Both `invoices` and `credit_notes` track `archival_status`, `archival_attempts`, `archived_at`, `archival_claimed_at` and `archival_claim_id`, with partial retry indexes (`*_archival_retry_idx`).
- **Batch Sweep Cron:** `/api/cron/retry-invoice-archival` operates with `maxDuration = 300`, concurrency 2, and a soft deadline (200s). It processes pending/failed invoices and credit notes sequentially in chronological order using `FOR UPDATE SKIP LOCKED`.
- **Sentry Observability:** Emits structured alerts when any document reaches 5 failed attempts (`scope: 'archival-exhausted'`) and when a sweep identifies an exhausted backlog (`scope: 'archival-exhausted-summary'`), transmitting only IDs and attempt counts with zero PII or vendor tokens.
- **In-Process Static HTML Rendering (ARCH-PDF):** Archival HTML is rendered in-process via `buildArchivalHtml` (`react-dom/server.edge`'s `renderToStaticMarkup`); no public or internal render routes or tokens exist. The generated HTML embeds a statically compiled print stylesheet (`lib/pdf/print-stylesheet.generated.ts`, built via `pnpm print-css:build`), eliminating dynamic runtime reads. `app/globals.css` excludes `docs/`, `tests/`, `e2e/`, `scripts/`, `drizzle/` and all `*.md` from Tailwind source detection so prose and test files can never alter shipped or archival CSS.
- Future proposal only — [Long-term data retention](proposals/LONG_TERM_DATA_RETENTION.md). No automatic year-end purge is implemented.

### Upload Validation & Storage Security (SEC-002)

All file uploads (payment screenshots, business logos, user feedback attachments) are strictly validated through the centralized pure security helper `lib/security/upload.ts`:

- **Decoupled Client Trust**: Client-declared MIME types, extensions, and file sizes are treated as unverified hints and are never used for storage keys, Content-Type headers, or validation decisions.
- **Magic Byte Inspection**: The true MIME type and canonical extension (`png`, `jpg`, `webp`, `pdf`) are derived solely by inspecting file magic bytes (`readUInt8`).
- **Pre-Decode Size Guards**: Base64 strings are bounded by character length prior to memory allocation (`maxBase64Chars`), and decoded buffer sizes are strictly enforced.
- **Server-Generated UUID Keys**: Storage object keys are constructed as `<prefix>/<uuid>.<ext>` using cryptographically random UUIDs (`buildUploadKey`), completely removing user input (such as payment reference numbers or transaction IDs) from storage paths.
- **Content-Disposition & Forced Download**: User-supplied uploads are stored with `Content-Disposition: attachment`. Signed URLs generated for evidence inspection (e.g. platform admin reviewing payment receipts) explicitly enable `forceDownload: true` (`ResponseContentDisposition: attachment`), preventing user-uploaded files from rendering directly as active HTML/SVG documents in administrator browsers.
- **Invoice & Credit Note PDFs**: System-generated invoice and credit note PDF downloads intentionally omit `forceDownload` to preserve inline browser PDF viewing.

### Invoice display preferences (FE-001)

- **Server-rendered Account-level Preferences**:
  Invoice display preferences (`discEnabled`, `showHsn`, `showNextNo`, `showSignatory`, `enableFixedRows`, `fixedRowsCount`, `defaultGst`) are persisted at the business account level in `businesses.invoice_display_prefs` (`jsonb NOT NULL DEFAULT '{}'::jsonb`, guarded by `CHECK (jsonb_typeof(invoice_display_prefs) = 'object')`).
- **Server-Side Rendering & Hydration Parity**:
  Preferences are server-rendered during initial HTML generation, completely eliminating the client-side layout shift and hydration flicker previously caused by reading `localStorage` (`bm_invoice_settings`) in `useEffect`. All four invoice templates and `InvoicePrintView` accept strongly-typed `displayPrefs: InvoiceDisplayPrefs` props and are completely free of client storage side effects and `useEffect` state updates.
- **Finalized Document Immutability & Snapshotting**:
  When an invoice is finalized (`lib/invoices/finalize-invoice-tx.ts`), the business's current display preferences are snapshotted directly onto the invoice row in `invoices.display_prefs_snapshot` via `captureDisplayPrefsSnapshot(business.invoice_display_prefs)`.
- **Database Trigger Guard (`bm_guard_invoices`)**:
  The PostgreSQL row-level immutability trigger `bm_guard_invoices()` enforces an allow-list of mutable columns (`mutable_cols`) on finalized invoices. Because `display_prefs_snapshot` is omitted from `mutable_cols`, any subsequent attempt to mutate or overwrite the snapshot on a finalized invoice raises SQLSTATE `55000` (`BM_IMMUTABLE_RECORD`).
- **Legacy Invoices & Runtime Fallback Guarantee**:
  Finalized invoices created before migration 0026 have `display_prefs_snapshot IS NULL`. `resolveFinalizedDisplayPrefs(invoice.display_prefs_snapshot)` safely falls back to statutory default values (`DEFAULT_INVOICE_DISPLAY_PREFS`), preserving legal document reproducibility without requiring table-wide historical backfills.
- **Legacy Browser Migration**:
  For businesses with legacy display settings previously saved in browser `localStorage`, the settings page displays `<LegacyDisplayPrefsImport />` (subscribed via `useSyncExternalStore`). Users can import them with one click via the `importLegacyDisplayPrefs` Server Action (restricted to owners with active subscriptions), which safely clears browser storage on completion.

### Archival render security (SEC-004)

*Retired under ARCH-PDF:* Archival HTML is now rendered in-process via `buildArchivalHtml` (`react-dom/server.edge`'s `renderToStaticMarkup`) and passed directly as static HTML to the PDF generation vendor. External render routes (`/api/invoices/[id]/archival-render`, `/api/credit-notes/[id]/archival-render`), v2 signing tokens (`ARCHIVAL_SIGNING_SECRET`), and Redis single-use replay guards have been completely removed.

### PDF downloads & no native dialogs (P3-WRAPUP)

- **What exists**:
  - `openSignedPdf(getUrl, fallbackMessage)` in `lib/pdf/open-signed-pdf.ts` opens the new tab synchronously inside the click, then navigates it to the signed URL. On failure it closes the tab and returns an error message. This stops popup blockers from swallowing downloads.
  - `components/ui/confirm-dialog.tsx` (built on `@base-ui/react/alert-dialog`) replaces native confirmations.
- **Rules**:
  - Never call `window.alert`, `window.confirm` or `window.prompt`; use `ConfirmDialog` or an inline message.
  - Open signed PDFs with `openSignedPdf`.
- **Enforced by**: `tests/unit/p3-wrapup-guards.test.ts`.

### Authorised signature (SIG-A)

- **What exists**:
  - `lib/security/signature-image.ts`: pure server-side validation enforcing PNG signature, IHDR dimensions, RGBA colour type 6 (transparent background), exact 3:1 aspect ratio (width = 3 * height), and width bounded to 300–1500 pixels.
  - `lib/storage/signature.ts`: storage helpers providing `loadSignatureDataUri` (returns inline `data:image/png;base64,...` or null on failure), `isSignatureKeyReferenced` (checks invoice/credit note snapshot references), and `deleteSignatureObjectIfUnreferenced` (lifecycle cleanup after DB commit).
  - Server Actions `uploadBusinessSignature` and `removeBusinessSignature` (`lib/actions/business/upload-signature.ts`, `lib/actions/business/remove-signature.ts`): owner-only mutations available on all subscription plans.
  - Frozen snapshot columns: `signature_storage_key` on `businesses`, and `signature_storage_key_snapshot` on `invoices` and `credit_notes` (migration `drizzle/0028_sig_a_authorised_signature.sql`).
  - In-process archival render (`lib/pdf/archival-document.ts`), finalized invoice page (`app/(app)/invoices/[id]/page.tsx`), and credit note fetch (`lib/actions/credit-notes/get-credit-note.ts`) load and pass embedded `signature_data_uri`.
- **Rules**:
  - Private storage only: storage keys follow `signatures/<businessId>/<uuid>.png` with `Content-Disposition: attachment` and `Cache-Control: private, no-store`.
  - Zero public URL: authorised signatures are never exposed via a public HTTP route handler or signed URL. Documents embed the image strictly as an in-memory base64 Data URI on the server.
  - Document immutability: upon finalization, `captureSellerSnapshot` freezes `signature_storage_key` into `signature_storage_key_snapshot`. PostgreSQL triggers `bm_guard_invoices()` / `bm_guard_credit_notes()` reject any mutation of snapshot columns (SQLSTATE 55000).
  - Permanent retention: old signature storage objects referenced by any finalized invoice or credit note snapshot are retained permanently.
  - Available on all plans: unlike logo branding, authorised signature is available to free, trial, and paid tiers without entitlement barriers. Suspended businesses are read-only (Policy P2), so both actions use `requireActiveSubscription: true`.
  - Naming compliance: named "Authorised signature" everywhere. Never referred to as "digital signature" (DSC under IT Act 2000).
  - Part B pending: the settings upload screen (3:1 crop box, paper background made transparent, browser-side blue/black ink check), the draft and new-invoice preview, and rendering the signature in templates 1-4 and the credit note (when "Authorised Signatory Section" is on). A draw-your-signature option may follow later.
- **Enforced by**:
  - `tests/unit/sig-a-signature-image.test.ts` (PNG parsing, RGBA alpha, 3:1 ratio, min/max bounds);
  - `tests/unit/sig-a-actions.test.ts` (RBAC owner check, suspended-business block, upload validation, audit logging, unreferenced cleanup);
  - `tests/unit/sig-a-seller-snapshot.test.ts` (seller snapshot capture, resolution for finalized and draft documents);
  - `tests/unit/sig-a-guards.test.ts` (no public URL construction, no signature route, no entitlement check, suspended-business block, zero "digital signature" mentions);
  - `tests/integration/sig-a-signature-snapshot.test.ts` (PGlite finalization freeze, trigger immutability enforcement, scoped reference checks);
  - `tests/unit/archival-document.test.ts` (the signature Data URI reaches the invoice and credit-note views).

## Interface and performance

### High-Density ERP UI Specifications (Strict Freeze)

To maximize data visibility and prevent table horizontal blowout on financial records, the platform follows high-density ERP standards (analogous to QuickBooks, Zoho Books, and Tally). These tokens are intentional design decisions and must NOT be altered by automated touch-target audits:
- **Table Row Action Buttons:** Explicitly locked to `size-7.5` (30×30px) with `gap-1` and `size-3.5` icons (`app/(app)/invoices/client.tsx`). Compliant with WCAG 2.5.8 Exception for tabular and inline controls.
- **Sidebar Collapse Toggle:** Explicitly locked to `size-6` (24×24px) at `-right-3` with `size-3.5` chevron icon (`components/app/app-sidebar.tsx`).
- **Invoice Line-Item Actions:** Delete button locked to `size-7` (28×28px) with `size-3.5` icon; drag handle locked to `20×24px` with universal touch-drag gesture (`components/app/invoices/invoice-form.tsx`).

### React render purity & hydration (FE-002)

- **Hydration Gate Pattern (`useIsClient`)**:
  - `lib/hooks/use-is-client.ts` exports `useIsClient()`, backed by `useSyncExternalStore(emptySubscribe, () => true, () => false)`.
  - Returns `false` on the server and during client hydration render, and `true` immediately afterwards.
  - Replaces all legacy `const [mounted, setMounted] = useState(false); useEffect(() => setMounted(true), [])` patterns across portals, chart containers, and modal mount gates, eliminating cascading re-renders and hydration mismatch warnings without disabling React Compiler memoization.
- **Request-Time Prop Pattern (`lib/time/request-time.ts`)**:
  - For components displaying dynamic time calculations (e.g. subscription days remaining, lifecycle progress bars), Server Components capture render time once via `getRequestTimeMs()` and forward it as a typed `nowMs` prop.
  - Prevents impure `Date.now()` calls during client component rendering and preserves deterministic parity between SSR HTML and browser hydration.
- **Previous Value in State Pattern (No Effect Syncing)**:
  - Synchronizing state to route changes or props (e.g. mobile navigation drawer auto-close on `pathname` change, modal plan resets on `isOpen` transition) uses React's canonical "previous value in state" pattern during render:
    `const [prevProp, setPrevProp] = useState(prop); if (prop !== prevProp) { setPrevProp(prop); setState(...); }`.
  - Eliminates `react-hooks/set-state-in-effect` violations and prevents redundant render passes.
- **Tri-State Responsive Sidebar Preference**:
  - `sidebar:collapsed` cookie preference is tri-state: `true` (explicitly collapsed), `false` (explicitly expanded), or `null` (no user choice recorded).
  - When unset (`null`), tablet portrait viewports (`768px <= width < 1024px`) automatically show the 68px icon rail via `useSyncExternalStore` listening to `window.matchMedia('(min-width: 768px) and (max-width: 1023px)')`.
  - User toggles always override viewport defaults and persist explicitly to the cookie.
- **Display dates are always India time (`formatIstDate` / `formatIstTime`, `lib/invoices/ist-date.ts`)**:
  - Never call `toLocaleDateString` / `toLocaleTimeString` in rendered code: the server renders in UTC and the browser in the user's zone, so a timestamp near midnight prints different days on each side (React hydration error #418, first seen on the admin claims queue) and briefly shows the wrong date.
  - The formatters pin `timeZone: 'Asia/Kolkata'` with the `en-IN` locale, so server and browser output is identical and GST documents (including server-rendered archival PDFs) always show the Indian date. Enforced by `tests/unit/ist-date-display.test.ts`.

### List screens & pagination (PERF-001)

- **Zero OFFSET Keyset Architecture**:
  All entity listing screens (`invoices`, `credit-notes`, `customers`, `products`) enforce keyset (seek) pagination with a hard ban on SQL `OFFSET`. Forward pagination seeks `(column, id) < (cursor_val, cursor_id)` (or `>` for ascending), fetching `limit + 1` rows to detect whether a next page exists without scanning or sorting subsequent table pages.
- **Opaque, Validated Cursors (`lib/pagination/keyset.ts`)**:
  Cursors are opaque, base64url-encoded JSON payloads strictly validated by Zod schema (`v: 1, k: 'ts' | 'name', t: string, id: uuid`). Timestamps preserve PostgreSQL microseconds (`created_at::text`), completely eliminating boundary skips, duplicate row drift, and pagination instability during concurrent data creation.
- **Server-Driven URL Search Parameters (`lib/invoices/list-params.ts`)**:
  All list filters (search query `q`, `status`, `month`, `year`, `inactive`, `kind`) live as first-class URL search parameters. Filter updates drive `router.replace` with debounced transitions, keeping pages fully shareable, bookmarkable, and refresh-safe while rendering presentational server-rendered components.
- **Picker Defenses & Scope Lookups (`lib/pickers/types.ts`)**:
  `InvoiceForm` never loads entire `customers` or `products` tables into browser memory. Customer and product selections are powered by dedicated, debounced Server Actions (`searchCustomerOptions`, `searchProductOptions`) returning bounded, active-only rows prioritized by prefix matching.
- **Btree & Trigram Indexing Hardening (Migration 0027)**:
  Every keyset ordering path is backed by composite multi-column btree indexes (`(business_id, created_at, id)`, `(business_id, name, id)`). Text searches (`name`, `gstin`, `hsn_sac_code`, `invoice_number`) are accelerated by PostgreSQL GIN trigram indexes (`gin_trgm_ops`) with guarded extension registration.
- **Safety Bounds on Non-Paginated Relations**:
  Per-invoice payments lookup (`listPayments`) enforces a strict defensive `.limit(200)` cap to prevent unbounded memory allocation while preserving statutory accounting records.

### Accessibility (FE-004)

Invoice BizFolio targets WCAG 2.1 AA. The automated suite checks selected routes. Automated accessibility audits run in CI using axe-core (`@axe-core/playwright`), and violations must never increase (`e2e/a11y-baseline.json` must only ratchet downwards towards zero).

#### 1. Contrast Rules (Normal text ≥ 4.5:1, Large text ≥ 3:1)
- **Zero Text Opacity**: Never reduce readable text color using Tailwind alpha modifiers (e.g. `text-muted-foreground/50`, `text-muted-foreground/60`, `text-muted-foreground/80`, `text-muted-foreground/90`). Use solid `text-muted-foreground` directly (5.51:1 on white `#ffffff`, 4.90:1 on `bg-muted` `#f1f5f9`). Opacity modifiers remain permissible only on non-text SVG icon glyphs and input placeholders.
- **Green Text (`--success-text`)**: Defined in `app/globals.css` as `--success-text: oklch(0.47 0.12 162);` and mapped via `@theme { --color-success-text: var(--success-text); }`. Replaces `text-success` whenever rendered as text on light or tinted backgrounds (6.28:1 on white, 5.50:1 on `bg-success-subtle`).
- **Standardized Shade Ratios**:
  - `emerald-700` (≥ 4.87:1 on light/tinted surfaces) replaces `emerald-600` (3.65:1) across monetary sums, "Reconciled" status badges, active indicators, and landing metrics.
  - White text on green backgrounds must use `bg-emerald-700` (5.36:1) instead of `bg-emerald-600`.
  - Amber text on light backgrounds or badge tints (`bg-amber-500/10` or `bg-amber-50`) must use `text-amber-800` (5.66:1) instead of `text-amber-600` or `text-amber-700`.
  - Amber buttons and badges with white text must use `bg-amber-700` (5.03:1) instead of `bg-amber-500`. Text-bearing elements must never apply `animate-pulse` as pulsing opacity drops contrast below statutory thresholds.
  - Small red text on destructive/alert tints must use `text-red-700` (≥ 5.33:1) instead of `text-destructive` or `text-red-600`.
  - Neutral text on light marketing surfaces must use `text-zinc-600` or `text-slate-600` (≥ 5.0:1) instead of `text-zinc-400` or `text-slate-400`.

#### 2. Form Labelling & Programmatic Associations
- Visible form labels must be explicitly tied to their input or control using React `useId()` and matching `<label htmlFor={id}>` / `<input id={id}>`.
- Label-styled headings above complex groups, star rating groups, or button selectors must be rendered as semantic `<div>` elements rather than unassociated `<label>` tags to prevent axe-core `label` violations.
- Form controls without visible labels (e.g. line-item grid inputs per row, search bars, preset filters) must carry explicit, localized `aria-label` attributes (e.g. `Quantity, line ${idx + 1}`, `Rate, line ${idx + 1}`, `Filter by invoice status`).

#### 3. Accessible Dialogs & Modals (`ConfirmDialog`)
- **Zero Native Browser Prompts**: All destructive, statutory, or stateful actions strictly prohibit `window.confirm()` or `confirm()`. Replaced everywhere with `ConfirmDialog` (`components/ui/confirm-dialog.tsx`).
- **Base UI Architecture**: `ConfirmDialog` is built on `@base-ui/react/alert-dialog` (`AlertDialog.Root`, `Portal`, `Backdrop`, `Viewport`, `Popup`, `Title`, `Description`), enforcing accessible `role="alertdialog"`, programmatic focus restoration, and Escape handling.
- **Tone & Default Focus**: Destructive dialogs (`tone="destructive"`) default initial focus to the "Cancel" action button to prevent accidental invocation via Enter.
- **Custom Modals**: All bespoke modal popups (subscription upgrade prompts, voiding dialogs, admin verification consoles) are migrated to `@base-ui/react/dialog` to ensure compliant focus trapping, screen reader announcing, and portal rendering.

#### 4. Keyboard Navigation & Line Item Reordering
- In invoice and credit note editors (`components/app/invoices/invoice-form.tsx`), every line item table row provides accessible keyboard reordering buttons (`Move line N up` / `Move line N down`) positioned adjacent to drag handles.
- Boundary states are programmatically disabled (first row cannot move up; last row cannot move down).
- Focus persistence is preserved after reordering via `requestAnimationFrame` and `element.focus()`.

#### 5. Live Regions & Asynchronous Feedback
- Asynchronous status updates and success notifications must be announced to assistive tech via `role="status"` (`aria-live="polite"`).
- Dynamic server and client error banners must carry `role="alert"` (`aria-live="assertive"`). Static validation text must not use live regions.

### Report & dashboard performance (PERF-002)

To maintain high responsiveness and strict bounded memory consumption under large tenant transaction volumes (thousands of invoices and credit notes):

#### 1. Aggregate Queries with Grouped Joins Rule
- Summary cards and reporting aggregates (such as `getDashboardStats` in `lib/actions/reports/get-dashboard-stats.ts`) must **never** compute per-row remaining balances or overdue statuses via correlated scalar subqueries (`SELECT ... WHERE invoice_id = ...`) or post-query in-memory JavaScript loops.
- Correlated subqueries in Drizzle/Postgres lead to $O(N)$ execution subplans, table scans, and risk column shadowing bugs where unqualified column names (e.g. `id`) resolve to the subquery table instead of the outer query.
- Aggregates must use a single set-based SQL query joining pre-grouped derived tables on `payments` and `credit_notes`:
  - Payments subquery groups by `invoice_id` filtering `WHERE business_id = ${businessId} AND status = 'active'`.
  - Credit notes subquery groups by `original_invoice_id` filtering `WHERE business_id = ${businessId} AND lifecycle_status = 'finalized' AND status = 'active'`.
  - Outer query computes `remaining = greatest(0, i.grand_total_paise - coalesce(p.paid, 0) - coalesce(c.credited, 0))` and `is_overdue = (i.payment_status = 'overdue' OR (i.due_date IS NOT NULL AND i.due_date < ${todayIso}::date))`.
  - Final aggregation computes `outstanding`, `overdue_count`, and `overdue_amount` using `filter (where ...)` clauses in a single round-trip with zero Postgres `SubPlan`s.

#### 2. Streamed Excel Exports (`xlsxStreamResponse` + `WorkbookWriter`, PERF-002b)
- Report downloads (`app/api/reports/export/route.ts`) must never buffer the entire compressed `.xlsx` file into a Node.js `Buffer` or `ArrayBuffer` in memory prior to sending HTTP response headers, and must never hold the whole workbook model in memory either.
- Every builder in `lib/excel/` (`writeGstr1Workbook`, `writeHsnWorkbook`, `writeSalesRegisterWorkbook`, `writeItrReportWorkbook`) is an `XlsxWriter`: `(data, stream) => Promise<void>`. Each one uses `createStreamingWorkbook(stream)` from `lib/excel/streaming-workbook.ts`, which wraps `ExcelJS.stream.xlsx.WorkbookWriter` with `useStyles: true`, `useSharedStrings: true` and DEFLATE level 6 (same file structure and size as the old in-memory writer).
- Rules for writing a builder:
  - Write rows **top-down**. Compute totals first (or accumulate them while writing data rows) and write the totals row after the data. Never go back to an earlier row: once committed it is gone from memory.
  - Set `sheet.columns` (and freeze panes, via `addWorksheet(name, { views })` - the streaming sheet has no `views` setter) before committing the first row.
  - `header:` in a column definition is written into **row 1**. If the sheet has a title block above its real header row (HSN Summary, Sales Register sheets, ITR month-wise schedule), pass `columnsWithoutHeaders(columns)` and write the header row explicitly, or the headers overwrite the business name.
  - Commit each data row with `commitDataRow(row, index)`; every 2,000 rows it yields to the event loop so archiver can compress and flush output to the client. Finish each sheet with `sheet.commit()` and the file with `await workbook.commit()`.
- `xlsxStreamResponse(write, fileName)` in `lib/excel/xlsx-response.ts` runs the writer into a Node `stream.PassThrough` exposed as a Web stream (`Readable.toWeb`), so HTTP 200 headers (`Content-Disposition`, `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Cache-Control: no-store`) go out immediately and bytes flow while later rows are still being produced.
- If writing fails part-way (including a synchronous throw), the stream is destroyed via `.destroy(err)` and logged via `logError`, so the browser sees a failed download rather than a truncated file.
- Regression guard: `tests/unit/perf002b-xlsx-golden.test.ts` builds every report from `tests/fixtures/excel-report-fixtures.ts` and compares a full dump (sheet names, frozen panes, merges, column widths, row heights, cell values, number formats, styles) against `tests/unit/__snapshots__/xlsx-golden/*.json`. Those files were recorded from the old in-memory builders after a cell-by-cell parity test between old and new builders passed; a changed snapshot means the report a CA receives has changed.

#### 3. Route Timeout & Range Caps
- `app/api/reports/export/route.ts` specifies `export const maxDuration = 60;` to ensure serverless runtimes do not terminate valid large export jobs prematurely.
- Export date ranges are strictly validated and capped at 366 days (`EXPORT_MAX_RANGE_DAYS` in `lib/validations/export.ts` from API-006) to prevent denial-of-service via unbounded temporal queries.

#### 4. Synthetic Stress Benchmark
- A synthetic load benchmark script is maintained at `scripts/perf/export-benchmark.ts` (`pnpm perf:export-benchmark`), synthesizing 100,000 line items (10,000 B2B invoices + 5,000 B2CS + 5,000 CDNR credit notes) and streaming the GSTR-1 workbook through `writeGstr1Workbook` into a byte-counting sink. It exits non-zero if peak RSS exceeds 512 MB or total time exceeds 45 s.
- **Benchmark Results (100k items, GSTR-1)**:
  - Before PERF-002 (`writeBuffer()` + `new Uint8Array` copy): 6.4 s total, **peak RSS 1,959 MB** (at the 2 GB function memory limit).
  - After PERF-002 (streamed `xlsx.write` of the in-memory workbook): 6.5 s total (build 0.7 s, write 5.8 s), 3.95 MB file, **peak RSS 1,469 MB**.
  - After PERF-002b (`WorkbookWriter`, rows committed as written): **5.2 s total, 3.94 MB file, peak RSS ~250-262 MB** (Windows dev machine, Node 22, several runs). About 89 MB of that is the synthetic 100k-row dataset itself, which is in memory before writing starts; peak JS heap is ~96 MB. Memory now grows with the input data only, not with the size of the generated workbook.

#### 5. Admin business directory counts
- `lib/subscriptions/business-directory.ts` (`listBusinessesWithCounts`, called by the platform-admin action `get-all-businesses.ts`) counts invoices and users per business with pre-grouped derived tables joined on business id. It is deliberately not in a `'use server'` module because it has no authorization of its own.

#### 6. Guard: no column interpolation inside raw SQL subqueries
- Drizzle renders a column in a select WITHOUT its table name (`"id"`, `"business_id"`). Inside a raw `(select ... where x = ${table.col})` the bare name binds to the INNER table, silently breaking the correlation. Before PERF-002 this made the dashboard ignore every payment and credit note (outstanding/overdue overstated) and the admin directory show 0 invoices and 0 users for every business.
- `tests/unit/perf002-sql-guards.test.ts` fails on any `sql` template containing `(select` plus a `${table.column}` interpolation. Use grouped derived tables (`db.select(...).groupBy(...).as('alias')` + `leftJoin`) or explicit SQL aliases.

### Production metadata & SEO (FE-006)

- **What exists**:
  - `lib/seo/routes.ts`:
    - `PUBLIC_MARKETING_PATHS` = `/`, `/privacy`, `/terms`;
    - `PRIVATE_PATH_PREFIXES` = every `proxy.ts` matcher prefix plus `/api`, `/login`, `/signup`;
    - `siteOrigin()`, which reads `NEXT_PUBLIC_APP_URL`;
    - `isIndexableDeployment()` requires a Render production build with `SEO_INDEXING_ENABLED=true`. The default keeps the pilot and CI builds out of the sitemap and disallows crawling.
  - `app/robots.ts` and `app/sitemap.ts`. On production they allow only the public paths and list them in the sitemap. On every other deployment they return `Disallow: /` and an empty sitemap.
  - `app/manifest.ts`.
  - `app/opengraph-image.tsx` and `app/twitter-image.tsx`: 1200×630 preview images with no external fonts.
  - Per-page canonical links.
  - `robots: { index: false, follow: false }` in the `(app)`, `(admin)` and `(auth)` layouts.
  - The root layout reads the site address at build time, so `next build` needs `NEXT_PUBLIC_APP_URL`. CI uses a placeholder.
- **Rules**:
  - A new protected top-level route goes into the `proxy.ts` matcher, and `PRIVATE_PATH_PREFIXES` must then list it.
  - Never hard-code the domain; use `siteOrigin()`.
  - No `dangerouslySetInnerHTML` in `app/` or `components/`.
- **Enforced by**:
  - `tests/unit/fe006-seo-routes.test.ts` (keeps the matcher and the prefixes in sync);
  - `tests/unit/fe006-metadata-routes.test.ts`;
  - `tests/unit/fe006-metadata-guards.test.ts`.

### Client bundle hygiene & lazy loading (PERF-005)

- **What exists**:
  - **Browser-safe helpers split out of server modules:**
    - `lib/security/upload-limits.ts` (`maxBase64Chars`). The client Zod schemas use it instead of `lib/security/upload.ts`.
    - `lib/invoices/list-period.ts` (`defaultListPeriod`). The invoices client uses it instead of the drizzle-based `lib/invoices/list-filters.ts`.
  - **Lazy loading with `next/dynamic` (`ssr: false`):**
    - `components/app/dashboard-chart-lazy.tsx` loads recharts, with a placeholder of the same height.
    - `components/app/invoices/invoice-form/invoice-preview-modal-lazy.tsx` loads all four print templates. It is rendered only while the preview or its upgrade prompt is open.
  - **Auth client:** the Neon auth client is imported inside `handleSignOut` in `components/app/app-sidebar.tsx`.
  - **Measuring:** `pnpm perf:first-load` (`scripts/perf/first-load-js.mjs`) prints gzip first-load JS per route after a build. It does not enforce budgets.
- **Rules**:
  - A `'use client'` file must never import, directly or transitively, any of: `drizzle-orm`, `lib/db/schema`, `node:*`, a database driver, or `lib/security/upload.ts`.
  - Put shared pure helpers in a dependency-free module.
  - Load heavy, rarely used UI (charts, print previews) lazily.
- **Enforced by**: `tests/unit/perf005-client-bundle-guards.test.ts`, which fails with the full import chain.

## Service reliability

### Rate Limiting Policy (established Phase 17, hardened SEC-005)

Server Actions and route handlers use the Redis adapter in `lib/rate-limit/upstash.ts`. Production connects through Upstash REST. Staging uses the authenticated internal connection and the script compatibility layer in `lib/rate-limit/redis-script-compat.ts`. Never substitute Production credentials when a test connection fails.

#### 1. Default Action Limiter
Every authenticated Server Action (`createAuthenticatedAction`) is automatically protected by a default rate limiter unless explicitly overridden:
- **Ceiling**: 120 requests per 60 seconds sliding window.
- **Key Scheme**: `default:<scopeName>:<appUser.id>` (isolated per action per user).
- **Outage Policy**: `fail-open` with scope `'action-default'`. If Redis is down, legitimate business operations continue unobstructed, and an outage alert is logged at most once per minute per scope.

#### 2. Explicit Action Limiters and Outage Policies
Actions with distinct risk profiles declare an explicit `rateLimit` option in `createAuthenticatedAction` or `createAction`. The `outage` property is required by the TypeScript compiler:

| Action Scope | Limiter | Window / Cap | Key Prefix / Scheme | Outage Policy | Reasoning |
|---|---|---|---|---|---|
| `email-invoice` | `emailBurstLimiter` | 5 req / 60 s | `email-invoice:<userId>` | `fail-closed` | Third-party cost amplification (Brevo daily e-mail quota) |
| `send-payment-reminder` | `emailBurstLimiter` | 5 req / 60 s | `payment-reminder:<userId>` | `fail-closed` | Outbound external communication; prevents spam |
| `send-feedback` | `sensitiveActionLimiter` | 20 req / 60 s | `feedback:<userId>` | `fail-closed` | External support webhook / email integration |
| `submit-payment-claim` | `sensitiveActionLimiter` | 20 req / 60 s | `submit-payment-claim:<userId>` | `fail-closed` | Prevents administrative spam & screenshot processing |
| `upload-business-logo` | `sensitiveActionLimiter` | 20 req / 60 s | `upload-logo:<userId>` | `fail-closed` | Heavy I/O & cloud storage write bandwidth |
| `remove-business-logo` | `sensitiveActionLimiter` | 20 req / 60 s | `remove-logo:<userId>` | `fail-closed` | Mutation on cloud storage objects & business records |
| `upload-business-signature` | `sensitiveActionLimiter` | 20 req / 60 s | `upload-signature:<userId>` | `fail-closed` | Heavy I/O & cloud storage write bandwidth |
| `remove-business-signature` | `sensitiveActionLimiter` | 20 req / 60 s | `remove-signature:<userId>` | `fail-closed` | Mutation on cloud storage objects & business records |
| `get-claim-screenshot-url` | `sensitiveActionLimiter` | 20 req / 60 s | `claim-screenshot:<userId>` | `fail-closed` | Sensitive cryptographic signature generation |
| `finalize-invoice` | `sensitiveActionLimiter` | 20 req / 60 s | `finalize-invoice:<userId>` | `fail-open` | Database-only statutory billing; must not block invoicing |
| `finalize-credit-note` | `sensitiveActionLimiter` | 20 req / 60 s | `finalize-credit-note:<userId>` | `fail-open` | Database-only statutory billing; must not block credit notes |
| `void-credit-note` | `sensitiveActionLimiter` | 20 req / 60 s | `void-credit-note:<userId>` | `fail-open` | Database-only ledger adjustment |
| `record-payment` | `sensitiveActionLimiter` | 20 req / 60 s | `record-payment:<userId>` | `fail-open` | Database-only ledger adjustment |
| `void-payment` | `sensitiveActionLimiter` | 20 req / 60 s | `void-payment:<userId>` | `fail-open` | Database-only ledger adjustment |
| `save-business-profile` | `sensitiveActionLimiter` | 20 req / 60 s | `save-business-profile:<userId>` | `fail-open` | Database-only business record updates |
| `delete-invoice-draft` | `sensitiveActionLimiter` | 20 req / 60 s | `delete-invoice-draft:<userId>` | `fail-open` | Database-only draft cleanup |

*Opt-Out*: Actions may pass `rateLimit: false` to disable rate limiting entirely if explicitly justified (e.g., purely internal read-only sub-actions).

#### 3. Client IP Trust & Determination
`getClientIp(headersList)` uses one server-selected ingress policy. On Render, set the server-only `TRUSTED_CLIENT_IP_INGRESS=render-public` only after verifying every reachable path passes through the trusted public ingress and that ingress replaces the caller's `CF-Connecting-IP`. Confirm the policy before releasing, especially when adding a custom proxy, changing the Render service tier, or enabling private traffic. Next.js request headers alone cannot verify the immediate peer.

With the verified policy enabled, a single valid `CF-Connecting-IP` is normalized before use. Lists, local addresses, pseudo-IPv4 and the shared Cloudflare Worker address fall back to `'unknown'`. `X-Forwarded-For`, `True-Client-IP` and other forwarding hints never select a rate-limit bucket. With no opt-in, all forwarded identity is ignored.

#### 4. Unknown IP Rule
When the visitor IP is unknown, email sign-in uses the account email counter after the bounded body read. Sign-in requests without a usable email and other IP-limited operations, including public logo requests, use a shared fallback. Check those shared limits before release. People behind the same router can share a verified IP counter while login and recovery keep their separate email counters and authenticated actions keep their user counters.

On Render, password sign-in also requires a Cloudflare Turnstile proof through both the login Server Action and the public Auth route. The server checks the `login` action, the hostname from `NEXT_PUBLIC_APP_URL`, and atomic one-time use in Redis. The verification request sends the widget secret and proof only. The public Auth route reads the proof from `X-Login-Challenge-Token` and strips it before forwarding to Neon Auth. The proof header and form field names match the existing telemetry redaction rule for token fields.

Before releasing this change to Render, verify the browser flow on a disposable service. Set the widget hostname to match its app URL, `NEXT_PUBLIC_LOGIN_TURNSTILE_SITE_KEY` at build time, and `LOGIN_TURNSTILE_SECRET_KEY` privately on the server. Render builds require both keys so a missing configuration cannot roll out. With neither key on non-Render CI, ordinary runner tests keep their own isolated path. Dedicated auth tests mock the verifier and replay store.

#### 5. Timeout-as-Outage Rule
`checkRateLimit` catches Upstash's default silent-allow behavior on timeout (`reason === 'timeout'`) and throws an explicit error (`Rate limiter timed out`). This ensures that `enforceRateLimit` treats timeouts as service outages and strictly executes the action's chosen `outage` policy (`fail-open` or `fail-closed`). Limiters enforce a 2000 ms timeout (`timeout: 2000`).

#### 6. Public Asset Limiting (`/api/business/[id]/logo`)
The public logo image route is protected by `publicAssetLimiter`:
- **Ceiling**: 300 requests per 60 seconds per IP.
- **Policy**: Requests with an unknown visitor IP use the shared `logo:unknown` bucket. The limiter fails open if Redis is unavailable.
- **Headers**: 429 and 503 responses carry `Retry-After: <seconds>` and `Cache-Control: no-store` to prevent caching of rejection responses.

#### 7. How to Add a New Limiter
1. Export the limiter definition from `lib/rate-limit/limiters.ts` using `lazyLimiter(() => new Ratelimit({ ... }))`.
2. For Server Actions: Pass `options.rateLimit: { limiter, keyPrefix, outage: 'fail-closed' | 'fail-open' }`. The TypeScript compiler enforces the `outage` field.
3. For Route Handlers: Resolve the client IP via `getClientIp(request.headers)`, invoke `await enforceRateLimit({ limiter, identifier, policy, scope })`, and return appropriate 429/503 responses with `Cache-Control: no-store` and `Retry-After`.

#### 8. Report-Only Items (Technical Debt Tracking)
- **Direct `checkRateLimit` callers in Route Handlers**: `/api/reports/export` still invokes `checkRateLimit` directly without passing through `enforceRateLimit`, meaning it lacks throttled outage logging and formal `fail-open` fallback.
- **Shared Limiter Prefix**: `send-payment-reminder` uses key prefix `'payment-reminder'`, isolated from `'email-invoice'`.

### Monitoring & Logging (established Phase 18, hardened ARCH-005, extended OPT-001)

Sentry is the live observability implementation behind `lib/actions/_shared/logger.ts`'s `logError()` function and application request monitoring.
- **Request IDs (`AsyncLocalStorage`)**: `lib/observability/request-context.ts` exports `runWithRequestId`, `currentRequestId` and `requestIdFromHeaders` (a valid `x-request-id` matching `^[A-Za-z0-9:_-]{1,128}$`, otherwise `randomUUID()`). Every server action runs inside it via `runValidatedHandler` (`lib/actions/_shared/create-action.ts`), and so do our API routes (`/api/health`, `/api/cron/retry-invoice-archival`, `/api/cron/daily-notifications`, `/api/reports/export`, `/api/account/export`, `/api/business/[id]/logo`). The library handles its own request context for `/api/auth/**`.
- **Structured server logging**: `logError` / `logWarn` in `lib/actions/_shared/logger.ts` write one JSON line per event with a `requestId` field when a request context exists.
- **Sentry tagging**: `logError` adds the tag `request_id` to captured events; `logWarn` adds `requestId` to the breadcrumb data.
- **Health endpoint**: `GET /api/health` (`app/api/health/route.ts`, logic in `lib/observability/health.ts` -> `getHealthStatus()`) is private (SVC-05: `Authorization: Bearer <CRON_SECRET>`, else 401, checked by `verifyCronRequest`), runs `select 1` and an Upstash `ping` in parallel with 10 s timeouts (a cold Neon wake takes ~2.3 s), caches the result for 10 s, and returns 200 `{"status":"ok","checks":{"database":"ok","redis":"ok"}}` or 503 with `"status":"error"` and the failing check marked `"error"`. No error text, hostnames or versions are exposed. Uptime monitors use the public `GET /ping` (no database) and `GET /health-db` (`getDatabaseHealth()`: database only, 10 s timeout, a real check at most every 10 minutes per instance, 1 minute after a failure, concurrent requests share one check), so public polling cannot keep Neon awake.
- **Cron monitoring**: the archival cron wraps the sweep in `Sentry.withMonitor(ARCHIVAL_CRON_MONITOR_SLUG, ..., ARCHIVAL_CRON_MONITOR_CONFIG)` (`lib/storage/archival-monitor.ts`; slug `retry-invoice-archival`, crontab `0 20 * * *` UTC, check-in margin 30 min, max runtime 10 min). It only checks in after the `CRON_SECRET` check passes; `tests/unit/opt001-cron-monitor.test.ts` keeps the schedule equal to `lib/cron/schedules.ts` (the job list cron-job.org follows). The route replies 202 at once and runs the sweep in the background (`lib/cron/run-in-background.ts`).
- **Stale-archive warning**: at the end of each sweep, `lib/storage/archival-sweep.ts` counts finalized documents still pending/failed (under the attempt limit) more than `ARCHIVAL_STALE_PENDING_MINUTES` (60) after finalization and sends a Sentry warning tagged `scope: archival-stale-pending`. It runs once a day with the cron; it is not a real-time alarm.
- **Request Error Capture (`onRequestError`)**: `instrumentation.ts` exports `onRequestError = Sentry.captureRequestError`, automatically capturing unhandled errors from React Server Components (RSC) rendering, Route Handlers, and proxy routing into Sentry.
- **Per-Runtime Initialization**: Sentry configuration is resolved via `lib/observability/sentry-config.ts` separately for each runtime (`nodejs`, `edge`, and `client`). Server runtimes prefer `SENTRY_DSN` with a fallback to `NEXT_PUBLIC_SENTRY_DSN`. The client uses `NEXT_PUBLIC_SENTRY_DSN` exclusively. The server runtimes attach a runtime tag (`initialScope: { tags: { runtime } }`). `environment` comes from `NEXT_PUBLIC_SENTRY_ENVIRONMENT` (`test` or `production` on Render at build time), with `NODE_ENV` as the fallback. `release` is `RENDER_GIT_COMMIT`, which `next.config.mjs` inlines for browser events.
- **Sensitive Data Scrubber (Edge-Safe)**: All events pass through `beforeSend` and `beforeSendTransaction` using `scrubSentryEvent` from `lib/observability/sentry-redaction.ts`. It performs case-insensitive key-based redaction for PII/secrets (GSTIN, email, phone, account numbers, IFSC, UTR, PAN, UPI, passwords, tokens, auth headers) and ordered value-based pattern replacement on free text (emails, GSTIN, IFSC, PAN, Bearer tokens, query param secrets). It features ancestor-based cycle detection, depth capping (12), and fails closed (drops the event on scrubber failure rather than throwing into the request path). Structural Sentry fields and numeric business fields (e.g. `*_paise`) survive unscrubbed.
- **Expected Error Breadcrumbs**: Expected business errors (`ActionError`s where `meta.expected === true`) represent normal, user-recoverable domain conditions. `lib/actions/_shared/logger.ts` records them as info breadcrumbs (`category: 'expected-error'`) rather than capturing Sentry exception issues, preventing issues and alerts from being flooded.
- **Client Initialization & Idempotency**: Due to a Next.js 16 + Turbopack auto-import issue, `<SentryInit />` (`components/sentry-init.tsx`) is mounted in `app/layout.tsx` to dynamically import `instrumentation-client.ts`. To prevent double initialization when loaded both by Next's loader and `<SentryInit />`, client initialization is guarded with `Sentry.getClient() === undefined`.
- **Direct `process.env` Exception (ARCH-002 / ARCH-005)**: Direct reads of `process.env` are restricted across the codebase to `lib/env.ts` (validated at boot). As an explicit exception, configuration entry points that execute during framework bootstrap before standard modules load are permitted to read `process.env` directly: `next.config.mjs`, `instrumentation.ts`, and `instrumentation-client.ts`. The helper modules under `lib/observability/*` remain pure functions and never access `process.env`.
- **Build-Time Source Map Uploads**: `next.config.mjs` configures `withSentryConfig` using `SENTRY_ORG`, `SENTRY_PROJECT`, and `SENTRY_AUTH_TOKEN`, with `RENDER_GIT_COMMIT` as the release. If the upload variables are missing on a Render build (`RENDER=true`), the build logs a warning and continues without uploading source maps.
- **Global Error Boundary**: `app/global-error.tsx` captures top-level React rendering errors and reports them via `Sentry.captureException`.
- **Alerting**: Alerting rules are configured directly in the Sentry dashboard, not in code.

### Outbound customer e-mail (API-011)

- **Claim-First / Send-Second / Compensate-on-Failure**: E-mail sending is non-idempotent and external. Actions acquire an invoice row lock in PostgreSQL (`claimInvoiceEmailInTransaction` / `claimReminderInTransaction`), validate eligibility and cooldowns, atomically advance counters/timestamps, and commit before initiating outbound HTTP requests. If subsequent daily-cap checks, storage fetches, or the mailer (Brevo) dispatch fail, compensating release transactions (`releaseInvoiceEmailClaim` / `releaseReminderClaim`) safely restore timestamps and decrement counters.
- **Lock-Order Conformance**: Email and reminder transactions acquire locks exclusively on the invoice row (`invoices FOR UPDATE`). They introduce no new lock tiers and never acquire subsequent-tier locks (no `credit_notes`, `payments`, or `businesses FOR UPDATE`).
- **Separation of Semantics**: Document delivery and payment follow-ups are tracked distinctly. Invoice deliveries mutate only `emailed_at` and `email_send_count`. Payment reminders mutate only `last_reminder_at` and `reminder_count`.
- **Layered Abuse Controls**:
  - Per-user burst protection via the Redis adapter (`emailBurstLimiter`: 5 req/min) partitioned under distinct action key prefixes (`email-invoice` vs `payment-reminder`).
  - Per-invoice cooldowns enforced authoritatively in Postgres: 60 seconds anti-double-click guard for invoice delivery, 24 hours cooldown for payment reminders.
  - Per-business daily cap (`emailDailyCapLimiter`: 50 emails/day combined across deliveries and reminders) evaluated with a `fail-closed` outage policy.
  - Sender identity verification: non-paid tiers (trial and free) strictly require `emailVerified === true` on the authenticated session. Suspended accounts cannot send customer emails.
- **Trigger Allow-List Contract**: Under `bm_guard_invoices()`, finalized invoices freeze all columns except an explicit mutable allow-list. Any column written after finalization (`reminder_count`, `last_reminder_at`) must be added to `mutable_cols` in the active trigger definition.
- **Observability & Error Sanitization**: External provider error details are logged server-side exactly once per failure via `logError('customer-email', ...)` without leaking raw provider strings, customer emails, or secrets to client-facing `ActionError` instances.

### Health endpoint, request IDs & cron monitoring (OPT-001)

See “Monitoring & Logging” above and the [monitoring procedure](APPLICATION_OPERATIONS_GUIDE.md#monitoring--alerting-opt-001). Check the existing Production and Staging Sentry projects separately. UptimeRobot checks Production availability. Verify scheduled jobs and backups independently.
- **Rules**:
  - New API routes we own wrap their handler in `runWithRequestId(requestIdFromHeaders(request.headers), ...)`.
  - Do not set `x-request-id` on publicly cached responses (see the logo route).
  - `/api/health` stays a cheap probe.
- **Enforced by**:
  - `tests/unit/opt001-request-context.test.ts`;
  - `tests/unit/opt001-health.test.ts`;
  - `tests/unit/opt001-cron-monitor.test.ts`;
  - `tests/unit/opt001-archival-sweep.test.ts`;
  - `tests/integration/api008-archival-claims.test.ts` (the stale-archive query).

### Data export & account closure requests (OPT-002a)

- **What exists**:
  - **Data export:** `GET /api/account/export` (`app/api/account/export/route.ts`).
    - Owner only, rate limited by `exportLimiter`, and audited as `business/data_export`.
    - Allowed even when the subscription has lapsed.
    - Returns compact JSON **streamed** by `streamDataExport` in `lib/account/data-export.ts` (API-02): the business, users, customers, products, financial years, invoices and credit notes (each with nested line items), payments and subscription requests, in that order. Large sections are read in keyset pages of 500 rows by `(created_at, id)` (cursor kept as Postgres text, so microseconds are exact), so a big business never sits in memory at once. The first chunk is read before answering (an early database failure is a JSON 500); a failure later aborts the download and is logged as `account-data-export-stream`.
    - Storage-key columns, archival internals and `auth_user_id` are omitted. `audit_log` and the invoice counters are not exported.
  - **Closure request:** `requestAccountClosureAction` (`lib/actions/account/request-account-closure.ts`).
    - Owner only, rate limited by `sensitiveActionLimiter`, and requires the owner to type the GSTIN.
    - Refuses a second request within 30 days.
    - Writes `business/account_closure_requested` to `audit_log`, then emails `SUPPORT_EMAIL`. An email failure is logged, not fatal.
  - **UI:** `components/app/settings/account-data-section.tsx` (Settings → General).
  - **Privacy policy:** section 3 states the retention rules.
- **Rules**:
  - Closure never deletes data in code. Support processes it by hand, following the runbook in `docs/APPLICATION_OPERATIONS_GUIDE.md`.
  - Review the [retention proposal](proposals/LONG_TERM_DATA_RETENTION.md) before any retention change. The closure request itself authorizes no purge.
  - Any new table holding business data must be added to the export, and any new secret-like column to the export's omission rules.
- **Enforced by**:
  - `tests/unit/opt002a-data-export.test.ts`;
  - `tests/integration/opt002a-data-export.test.ts` (tenant isolation);
  - `tests/unit/opt002a-export-route.test.ts`;
  - `tests/unit/opt002a-account-closure.test.ts`;
  - `tests/unit/opt002a-guards.test.ts`.

### Notifications (feature C)

- **What**: in-app notifications (the bell in the top bar) plus e-mail (a daily summary at ~09:00 IST, urgent items at once) for: invoices that became overdue / are due in 3 days, GSTR-1/GSTR-3B normal due dates (3 days before, monthly or QRMP by state), the 31 March year-end note, trial/plan expiry, payment claim approved/rejected, a member joining, your own role changing, and a document PDF that failed every archival attempt. All plans, including the trial.
- **Where**:
  - Table `notifications` (migration `drizzle/0037_notifications.sql`): one row per RECIPIENT, unique `(user_id, business_id, dedupe_key)`; CHECKs on kind/category/e-mail state, internal links only (`/...`, never `//`), text lengths. Also `users.notification_prefs` (jsonb object) and `businesses.gst_filing_frequency` (`monthly` | `quarterly` | `not_filing` | NULL).
  - `lib/notifications/`: `catalog.ts` (kind → category → roles: money = everyone, gst = owner + CA, account and team = owner; personal items like "your role changed" go to that person), `messages.ts` (all wording + dedupe keys, pure), `gst-calendar.ts` (pure), `plan-reminders.ts` (pure), `prefs.ts` (tolerant parsing + `wantsEmail`), `notify.ts` (insert with ON CONFLICT DO NOTHING; `notifyInTransaction` uses a SAVEPOINT so a notification failure never blocks the business action), `deliver.ts` (e-mail queue), `daily.ts` (the job), `schedule.ts` (`after()` send for urgent items).
  - Cron `/api/cron/daily-notifications` (`30 3 * * *` UTC), the same `CRON_SECRET` check as the archival cron (`lib/cron/verify-cron-request.ts`), wrapped in `Sentry.withMonitor('daily-notifications')`.
  - Reading the bell: `GET /api/notifications` (`lib/notifications/list.ts`), a plain route and deliberately NOT a server action — Next.js runs server actions one at a time per tab, so background polling through an action queued in front of the user's own actions (E2E: a refresh landed mid-typing in the payment form).
  - Actions (access level `'self'`: any role, only the caller's own rows): `mark-notifications-read`, `get-notification-settings`, `save-notification-preferences`; `save-gst-filing-frequency` is owner-only and audited (`business.gst_filing_frequency_change`).
  - UI: `components/app/notifications/notification-bell.tsx` (polls every 2 min while visible and on focus), Settings → Notifications (`components/app/settings/notifications-tab/`).
- **Rules**:
  - Never told twice: every event has a stable `dedupe_key`; re-running the job or retrying a transaction is a no-op.
  - Missed days are caught up (BUG-01): `platform_settings` key `daily_notifications_last_run` (`{ "date": "YYYY-MM-DD" }`, IST) holds the last day the job finished for every business. The next run also covers each day after it, at most 7 days including today (`catchUpDaysIso` in `lib/notifications/dates.ts`), with the same dedupe keys that day would have used, worded for today ("became overdue on 6 Dec", "due tomorrow"). "Due soon" items for invoices already due and GST reminders whose due date has passed are skipped. The first run ever covers today only. A usable record only moves forward; an unusable one (unreadable, an impossible date, or a future date after a clock change) is replaced by compare-and-set. When a business fails, the record becomes the day before the first covered day instead of today, so the next run retries those days, also after a failed first-ever run. Trial/plan reminders need no catch-up (the next reminder still comes; "has ended" shows for 3 days).
  - E-mail queue: rows are claimed with `UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED)` (state `sending`, attempts + 1); success → `sent`; failure → `pending` again, `failed` after 3 tries; a claim older than 15 minutes is re-taken; nothing older than 3 days is e-mailed. At send time the person's current address, membership and choices are re-checked (otherwise `skipped`). The mailer still receives an idempotency key (hash of the row ids), but Brevo has no documented equivalent, so it is not sent (`lib/email/mailer.ts`). The row claim prevents two runs sending the same rows **at the same time**; it does not cover a lost reply: if Brevo accepts a message but the response never arrives (timeout, network drop), the rows go back to `pending` and the retry can send that e-mail **again**. Accepted for the pilot (an occasional duplicate notification, never a duplicate invoice or payment).
  - Event notifications are created INSIDE the business transaction (so a rolled-back approval tells no one) and e-mailed only after commit.
  - GST reminders only for `registration_type = 'regular'`; composition dealers get none. Government date extensions are not known (the normal date is shown). Suspended businesses get nothing from the daily job.
  - Retention: rows older than 90 days are deleted by the daily job.
- **Enforced by**: `tests/integration/notifications.test.ts` (roles, amounts, GST/trial/plan, idempotency, e-mail queue, self-scoped actions), notification assertions in `tests/integration/{api009-subscription-integrity,ca-role,team-invites}.test.ts`, `tests/unit/notifications-rules.test.ts`, `tests/unit/notifications-cron.test.ts`, `tests/unit/notification-bell-format.test.ts`, `tests/unit/action-permissions.test.ts` (`'self'` must scope to `context.appUser.id`), E2E `e2e/specs/11-notifications.spec.ts` and the bell step in `09-ca.spec.ts`.

## Build configuration decisions (OPT-003)

- TypeScript target ES2022 affects type-checking only; browser output is controlled by Next.js/SWC and its browserslist.
- Node: .nvmrc is the exact version (local and CI; set the same major on Render); package.json engines is "24.x"; a unit test keeps the majors equal. Upgrading Node = change both in one PR.
- Images: plain `<img>` is deliberate (data/blob URLs, expiring signed URLs, print templates); no next/image, so no images config. If next/image is ever added for remote images, configure images.remotePatterns at that time.
- Not used, on purpose: output: 'standalone' (Render runs `next start` from the normal build); Renovate (Dependabot already configured in .github/dependabot.yml); experimental.serverActions.allowedOrigins (only needed if a proxy/CDN in front of the app changes the Host header; re-check if one is ever added).

- **Framework pins**: `next` and `eslint-config-next` are pinned to the same exact version (currently 16.4.5)
  and upgraded together. Security patch releases of Next.js are applied promptly, ahead of feature work.
- **Sentry**: stays on `@sentry/nextjs` 10.x until a dedicated v11 migration. `withSentryConfig` is imported
  from `@sentry/nextjs/config` (the v11-compatible entry point).
- **Build-only tooling**: `shadcn` is a devDependency pinned exactly (4.10.0). Its CSS (`shadcn/tailwind.css`)
  is compiled into `lib/pdf/print-stylesheet.generated.ts`, so upgrading it can change archived invoice styling:
  any upgrade must regenerate the stylesheet and be reviewed as a visual change.
- **Line endings**: `.gitattributes` pins generated, byte-compared files to LF on every OS.

See [dependency policy](./security/dependencies.md) for pins, overrides and current audit procedures. Use [the testing guide](TESTING.md) for coverage and unused-code checks.
