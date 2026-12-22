# Long-term data retention and financial-year exports

> **Design proposal only.** No scheduled purge, cold archive or automatic year-end closure is approved. This document contains no executable deletion procedure. For recovery today use the [operator guide](../APPLICATION_OPERATIONS_GUIDE.md#12-check-download-and-practise-recovery).

## Current boundary

Nightly encrypted archives contain application data and migration history. Seven daily and four Sunday copies cover short-term database recovery. Neon manages sign-in records separately. Production object versioning can help recover individual documents. It cannot replace a separately protected archive or recover a deleted bucket. A reprint can differ from the issued file.

## Decisions before implementation

- Inventory records per business and financial year, including original invoices, credit notes, payments, audit trails, attachments, signatory assets and links to earlier years. Determine who owns and can request each export.
- Obtain current advice on each obligation, retention trigger, extensions, privacy limits and disputes. Record the basis, reviewer, applicable dates and holds per class. Never derive one universal purge date from an invoice date or a fixed age.
- Define acceptable recovery time and loss, file fidelity, encryption key custody, independent copies, access logging, provider costs and an exit procedure. Assess immutable storage separately before enabling irreversible retention.
- Revisit when actual storage growth, export demand, policy changes or a new customer commitment justifies the work. No calendar date alone enables deletion.

## Candidate workflow

1. **Inventory.** Authorize the tenant and date range on the server. Capture a consistent snapshot identifier and cross-year links. Keep the live ledger available.
2. **Assemble.** Use resumable background batches with bounded memory, idempotent checkpoints and cancellation. Stream large files instead of holding a ZIP in a web request. Mark missing assets and regenerated copies explicitly.
3. **Package.** Include readable documents, structured exports, schema version, row counts and a manifest with cryptographic hashes. Encrypt per approved policy. Deliver via time-limited authenticated access and record the recipient.
4. **Prove recovery.** Restore to a separate target without app credentials. Verify hashes, totals, tax splits, numbering, foreign keys, sample documents, readable signatures and cross-year relationships. Test interrupted exports, expired links, wrong keys and cross-tenant denial.
5. **Review disposition separately.** Export success grants no deletion rights. Require current authority, verified copies, a hold check, owner approval and an independently tested recovery plan. Retain the source on any uncertainty.

## Engineering constraints

Benchmark indexes and batch size before considering partitioning. A proposed year partition must preserve tenant keys, uniqueness, triggers, audit evidence and references from later years. Do not detach partitions as a shortcut. Model storage growth using measured bytes per year plus versions, replicas and export staging. Document how a restore would reapply intentional removals and prevent expired access from returning.

A future change needs its own reviewed design, migrations, access tests, rehearsal, operator guide and rollback criteria. Do not include this proposal in the migration pipeline.
