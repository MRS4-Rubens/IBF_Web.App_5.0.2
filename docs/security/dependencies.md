# Invoice BizFolio dependency security and maintenance

This document defines the dependency management, vulnerability auditing, override rules, and patching strategy for Invoice BizFolio (SEC-007).

---

## 1. Pinned Authentication Stack: `@neon/auth@0.9.0` (Decision D5)

### Why It Is Pinned
The application pins `@neon/auth` at `0.9.0`, the successor to the deprecated Neon SDK. The reviewed lockfile selects Better Auth 1.7.30. Neon hosts the authentication server. A local package audit cannot establish the hosted server version.

Three version-specific overrides keep the SDK and Better Auth on one compatible core instance. Neon uses Better Auth’s exact `@better-auth/utils` 0.5.2 and `better-call` 1.4.6. Better Auth uses Neon's `jose` 6.2.5. Without alignment TypeScript infers `emailOtp` as unknown. Check these constraints, the resolved core instances and the real SDK tests on every upgrade. The server uses silent SDK logging to avoid emitting provider request details.

### Upgrade checklist
Upgrading this dependency must be handled as an independent, thoroughly evaluated engineering task. It cannot be performed via automated Dependabot bumps or casual upgrades. A prospective upgrade requires:
- Auditing the upstream changelog and breaking changes.
- Verifying whether `patches/@neon__auth.patch` is still required or if upstream provides native Next.js Server Component support.
- Re-testing all critical authentication flows:
  - User login, logout, and password management.
  - Sign-up email verification and onboarding.
  - Silent session refresh via proxy/middleware and Server Actions.
  - Platform administrator authorization guards (`isPlatformAdmin`, `requirePlatformAdmin`).
  - Full Playwright E2E suite (`pnpm e2e`).

---

## 2. The Neon Auth Patch (`patches/@neon__auth.patch`)

### What It Changes
In `@neon/auth` `0.9.0`, `createNextRequestContext` in `dist/next/server/index.js` attempts to call `cookieStore.set(name, value, options)` unconditionally during request context initialization. In Next.js Server Components, cookies are read-only and attempting to call `cookieStore.set` throws a runtime error.

The patch ignores only the Next.js read-only cookie mutation error. It rethrows unexpected errors. Verify the adapter with synthetic provider responses and both read-only and writable cookie stores.

### Consequences and Guarantees
- **Server Components**: Session refresh cookies cannot be written to the response during a Server Component render pass. The session data is read and verified safely without throwing.
- **Proxy / Middleware & Server Actions**: Cookie mutation is supported in Route Handlers and Server Actions; session tokens continue to be refreshed and persisted in those contexts.

### How to Check Upstream Compatibility
When evaluating a new release of `@neon/auth`:
1. Inspect `dist/next/server/index.js` (or equivalent build output) inside `node_modules/@neon/auth/`.
2. Check how `createNextRequestContext` handles `setCookie` when invoked within Server Components.
3. If upstream catches cookie mutation errors or isolates Server Component cookie reading from cookie writing, the patch can be removed from `pnpm-workspace.yaml`. Otherwise, the patch must be ported or regenerated.

---

### Retired UI peer

The new SDK no longer brings in Neon Auth UI or the Daveyplate UI packages. We removed their unused peer `@tanstack/react-query` and its Knip exception.

## 3. Transitive Dependency Overrides (`pnpm-workspace.yaml`)

### Resolve from the manifest, then verify the lockfile

Use [workspace policy](../../pnpm-workspace.yaml) for selectors and [the lockfile](../../pnpm-lock.yaml) for installed resolutions. A range permits a newer resolution. Check the parent with `pnpm why <package>` before changing it. Prefer a maintained parent upgrade over extending overrides. A forced major version requires compatibility tests for the actual consuming API.

| Selector or family | Target | Rationale and regression check |
| --- | --- | --- |
| htmlparser2 8.0.2 → domutils | 4.1.2 | No 3.x fix for GHSA-42h4-gpjh-8xhf and GHSA-67qx-9g9r-35qr. Verify React Email plain-text conversion in `tests/unit/subscription-request-email.test.ts`. Remove the override when the parent resolves a patched release directly. |
| brace-expansion majors 1, 2, 5 | ^1.1.21, ^2.1.7, ^5.0.12 | Constrain parser versions. Verify glob matching and builds. |
| browserslist, baseline-browser-mapping | ^4.29.5, ^2.11.35 | Align browser data used by build tools. Check CSS and browser tests. |
| fast-uri 3, js-yaml 4 | ^3.1.9, ^4.3.3 | Keep URI and YAML parsers on reviewed floors (`js-yaml` fixes GHSA-2xrw-5p2q-h55j). Check tooling. |
| nanoid 3, postcss 8, source-map-js | ^3.3.20, ^8.5.34, ^1.2.2 | ID generation, CSS processing and source maps. Verify build and source map handling. |
| zod 4, hono | ^4.6.7, ^4.13.17 | Validation and request handling. Run schema and API tests. |
| cross-spawn 7 | ^7.1.1 | Command execution dependency. Check CI scripts on Windows and Linux. |
| archiver-utils 2.1.0 and 3.0.4 → glob | ^15.0.14 | Both consume the retained `glob.sync` API (fixes GHSA-c6wh-w8c3-cv3g, GHSA-hp5p-9wvv-f553, GHSA-c2rc-mfgr-7g6v, GHSA-ph72-6qx5-m2gq, GHSA-w4g8-mp59-hhc3). Test workbook exports. |
| exceljs 4.4.0 → unzipper | 0.12.5 | Keep streaming Parse support while removing the older file handling chain. Test workbook imports. |
| uuid below 11.1.1, minimatch 7 to below 11.0.25 | ^11.1.1, ^11.0.25 | Cross-major compatibility exceptions (`minimatch` also pulls `@isaacs/nonrecursive-glob-match` >= 1.1.11). Exercise ExcelJS UUID generation and matching. |
| glob 9 to below 15.0.14, esbuild below 0.25.0 | ^15.0.14, ^0.25.0 | Matching and build tooling (`@sentry/bundler-plugins` consumes the retained `glob` API). Exercise bundling and migration tooling. |
| Neon and Better Auth peer alignment | Exact versions in section 1 | Preserve shared type identity. Recheck against each new SDK. |

The patch is applied by pnpm during installation. Review the six build-script permissions separately when adding dependencies. A successful audit does not authorize a new lifecycle script.

## 4. The CI Audit Gate (`scripts/ci/audit-gate.mjs`)

### How CI Enforces Dependency Security
The `dependency-audit` job in `.github/workflows/ci.yml` runs:
```bash
node scripts/ci/audit-gate.mjs
```
The audit gate enforces:
1. Runs `pnpm audit --prod --json` (reads lockfile; zero production dependencies installed in CI).
2. Fails the build (exit code `1`) if any **High** or **Critical** production advisory is detected, unless it is actively allowlisted.
3. Validates that every allowlisted advisory is recorded in `security/audit-allowlist.json` with a valid package name, severity, valid expiry date (`YYYY-MM-DD`), and a substantive justification (>= 20 characters).
4. If an allowlist entry has expired (`today > expires`), it is immediately treated as **blocking**, failing the CI build.
5. Emits warnings for stale allowlist entries that no longer match any audit finding.
6. Moderate and Low severity advisories are summarized in the console output but are **not blocking**.

### Running the Audit Gate Locally
```bash
# Standard local audit run
node scripts/ci/audit-gate.mjs

# Using custom input JSON, allowlist, or reference date (for testing)
node scripts/ci/audit-gate.mjs --input audit.json --allowlist security/audit-allowlist.json --today 2026-11-08
```

### Exceptions and audit evidence

The [reviewed allowlist](../../security/audit-allowlist.json) has no entries. For an exception record the advisory ID, affected package, severity, rationale and expiry using the format accepted by the [gate](../../scripts/ci/audit-gate-core.mjs). Record the compensating control, owner and review date privately. Remove stale entries and never extend one without reassessment.

## 5. Repeatable review

The production-only check on 22 December 2026 (IST) during this documentation review reported zero advisories. This is a snapshot of registry results for the checked lockfile. It excludes hosted Neon internals and does not certify development tooling. Re-run the gate for each release. Compare with [pnpm audit](https://pnpm.io/cli/audit) without the production filter when reviewing build tools. Treat download or registry errors as an incomplete check. Retain the managed-service review milestone of 28 February 2027 separately.

## 6. Updating and rolling back

1. Inspect [Dependabot](../../.github/dependabot.yml). npm checks are monthly, group minor and patch updates and cap open requests at three. npm majors and the listed authentication families are excluded from routine version updates. GitHub Actions has a separate monthly group without that npm ignore list.
2. Review affected parents, changes to scripts and advisory ranges. Use Node 24.x and the package manager pinned in the manifest. Review manifest, workspace settings, patch and lockfile together. Do not edit generated resolutions manually.
3. Run a frozen install, audit, typecheck, lint, tests and build. Include the compatibility checks above and [isolated E2E](../TESTING.md#isolated-e2e) for authentication changes. Compare overrides with the resolved dependency graph before removing them.
4. If validation fails, stop the release. Revert the reviewed dependency change as a unit, reinstall from the last good lockfile and rerun checks. Recheck whether rollback reintroduces a known advisory.
