# Invoice BizFolio review rules

## Focus on the pilot

Explain the impact on a shop owner and suggest the smallest safe fix in plain English.
Prioritize financial errors, lost records, unauthorized access, data leaks and broken
workflows. Respect the small pilot's cost limits and the provider decisions in
[the application operations guide](../docs/APPLICATION_OPERATIONS_GUIDE.md). Flag a concrete safety or
correctness issue before proposing a new service or extra infrastructure.

## Protect financial records and business boundaries

- Store money as integer paise and use the helpers in `lib/money.ts`. Flag
  floating-point money arithmetic and inconsistent rounding.
- Scope customer, product, invoice and credit-note lookups and joins to
  `business_id`. Use the ownership checks in `lib/actions/_shared/ownership.ts`.
  Return the same `NOT_FOUND` result for missing records and another business's records.
- Protect finalized invoices and credit notes, their line items and historical
  snapshots. Check the database guards as well as application code.
- Keep applied SQL migrations unchanged. Review new migrations for safe rollout,
  preserved `bm_guard_*` triggers, check constraints and composite business foreign keys.

## Protect accounts and customer data

- Preserve authentication rate limits, login challenges and neutral account errors.
  Keep signup confirmation code-only with six digits. Keep OTP sign-in blocked.
- Keep forwarded visitor IP trust off. Read application configuration through
  `lib/env.ts`. Use the shared logger and Sentry redaction. Flag secrets, tokens,
  credentials, full email addresses, GSTINs or bank details in logs and error responses.
- Keep customer invoice emails and payment reminders disabled until explicitly enabled.

## Review workflows and tests

- Require minimal workflow permissions and full commit pins for third-party actions.
  Flag `pull_request_target`, secrets exposed to forks, and secrets printed in logs.
- Check that browser tests and migrations validate the intended test destination
  before connecting. Backup uploads must contain only encrypted data.
- Check that regression tests still exercise the behavior they claim. Question weakened
  assertions, skipped safety checks and mocks that bypass the relevant logic.
- Review generated changes alongside their sources. Check dependency pins, lockfiles
  and migration metadata when they affect correctness or security. Leave formatting
  to the existing linters.
