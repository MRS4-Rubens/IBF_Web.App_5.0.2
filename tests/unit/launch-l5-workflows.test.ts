import fs from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

// LAUNCH-L5 (docs/APPLICATION_OPERATIONS_GUIDE.md 2.7, 2.8): guards on the backup and E2E workflows.

const read = (file: string) => fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');

describe('LAUNCH-L5 nightly backup workflow', () => {
  const wf = read('.github/workflows/backup-db.yml');

  it('runs at 21:00 UTC (02:30 IST) and has a manual button', () => {
    expect(wf).toContain("cron: '0 21 * * *'");
    expect(wf).toContain('workflow_dispatch:');
  });

  it('keeps repository access read-only and has no pull-request trigger', () => {
    expect(wf).toMatch(/permissions:\s*\n\s*contents: read/);
    expect(wf).not.toContain('pull_request');
  });

  const scheduledContext = {
    repository: 'MRS4-Rubens/IBF_Web.App_5.0.2',
    repository_id: '1425928972',
    repository_owner_id: '295435884',
    ref: 'refs/heads/main',
    event_name: 'schedule',
    event: { repository: { fork: false } },
    run_attempt: '1',
    actor_id: '100',
    triggering_actor: 'scheduled-actor',
  };
  const owner = { actor_id: '295435884', triggering_actor: 'MRS4-Rubens' };
  const manual = { event_name: 'workflow_dispatch', ...owner };

  function canBackUp(overrides: Partial<typeof scheduledContext>, enabled = 'true') {
    const condition = wf.match(/^    if: >-\r?\n((?: {6,}[^\r\n]+\r?\n)+)/m)?.[1];
    if (!condition) throw new Error('Backup job authorization condition not found');

    // Evaluate the checked-in boolean expression without starting a workflow or resolving secrets.
    return runInNewContext(condition.trim(), {
      github: { ...scheduledContext, ...overrides },
      vars: { BACKUPS_ENABLED: enabled },
    }, { timeout: 1000 });
  }

  it.each([
    { name: 'automatic schedule without the owner as actor', context: {}, allowed: true },
    { name: 'owner manual run', context: manual, allowed: true },
    { name: 'owner manual retry', context: { ...manual, run_attempt: '2' }, allowed: true },
    { name: 'owner retry of an automatic run', context: { run_attempt: '2', triggering_actor: owner.triggering_actor }, allowed: true },
    { name: 'another account requesting a manual run', context: { ...manual, actor_id: '200', triggering_actor: 'other-user' }, allowed: false },
    { name: 'manual run without matching stable owner ID', context: { ...manual, actor_id: '200' }, allowed: false },
    { name: 'another account retrying the owner’s run', context: { ...manual, run_attempt: '2', triggering_actor: 'other-user' }, allowed: false },
    { name: 'another account retrying an automatic run', context: { run_attempt: '2' }, allowed: false },
    { name: 'owner retry of another account’s manual run', context: { ...manual, run_attempt: '2', actor_id: '200' }, allowed: false },
    { name: 'owner manual run from a feature branch', context: { ...manual, ref: 'refs/heads/feature' }, allowed: false },
    { name: 'schedule from another branch', context: { ref: 'refs/heads/feature' }, allowed: false },
    { name: 'manual run from a tag named main', context: { ...manual, ref: 'refs/tags/main' }, allowed: false },
    { name: 'fork', context: { event: { repository: { fork: true } } }, allowed: false },
    { name: 'same repository after a future rename', context: { repository: 'MRS4-Rubens/future-name' }, allowed: true },
    { name: 'different repository with the current name', context: { repository_id: '123' }, allowed: false },
    {
      name: 'different repository reusing the old name',
      context: { repository: 'MRS4-Rubens/previous-repository-name', repository_id: '123' },
      allowed: false,
    },
    { name: 'same repository after ownership transfer', context: { repository_owner_id: '123' }, allowed: false },
    { name: 'manual dispatch from a different repository', context: { ...manual, repository_id: '123' }, allowed: false },
    { name: 'manual dispatch after transfer', context: { ...manual, repository_owner_id: '123' }, allowed: false },
    { name: 'push event', context: { event_name: 'push' }, allowed: false },
  ])('enforces the backup job guard for $name', ({ context, allowed }) => {
    expect(canBackUp(context)).toBe(allowed);
  });

  it('requires the explicit backup enable switch', () => {
    expect(canBackUp({}, 'false')).toBe(false);
    expect(canBackUp(manual, '')).toBe(false);
  });

  it('uses dedicated production backup environment secret names without legacy fallback', () => {
    expect(wf).toMatch(/^    environment: production-backups\r?$/m);
    expect(Array.from(wf.matchAll(/\bsecrets\.([A-Z0-9_]+)/g), ([, name]) => name).sort()).toEqual([
      'PRODUCTION_BACKUP_DATABASE_URL_UNPOOLED',
      'PRODUCTION_BACKUP_ENCRYPTION_PASSPHRASE',
      'PRODUCTION_BACKUP_S3_ACCESS_KEY_ID',
      'PRODUCTION_BACKUP_S3_ENDPOINT',
      'PRODUCTION_BACKUP_S3_REGION',
      'PRODUCTION_BACKUP_S3_SECRET_ACCESS_KEY',
    ]);
  });

  it('fails loudly when enabled but a secret is missing (no silent skip)', () => {
    expect(wf).toContain('::error::Backups are enabled but these secrets are missing');
  });

  it('dumps with Postgres 18, checks the dump, encrypts with AES-256 and shreds the plain copy before upload', () => {
    expect(wf).toContain('PG_IMAGE: postgres:18');
    expect(wf).toContain('docker run --rm --user "$(id -u):$(id -g)" -e PGURL=');
    const dump = wf.match(/sh -c 'pg_dump ([^']+)'/)?.[1];
    expect(dump?.match(/--schema=\S+/g)).toEqual(['--schema=public', '--schema=drizzle']);
    expect(wf).toContain("grep -q ' TABLE DATA public invoices '");
    expect(wf).toContain("grep -q ' TABLE DATA drizzle __drizzle_migrations '");
    expect(wf).toContain('--symmetric --cipher-algo AES256');
    expect(wf).toContain('shred -u "$RUNNER_TEMP/backup/db.dump"');
    const encryptAt = wf.indexOf('- name: Encrypt');
    const uploadAt = wf.indexOf('- name: Upload');
    expect(encryptAt).toBeGreaterThan(0);
    expect(uploadAt).toBeGreaterThan(encryptAt);
    // Only the encrypted file is ever uploaded.
    expect(wf.match(/aws s3 cp [^\n]*\n\s*"\$RUNNER_TEMP\/backup\/[^"]+"/g)?.every((line) => line.includes('db.dump.gpg'))).toBe(true);
  });

  it('prepares pg_trgm before restoring scoped archives in the Windows drill and both alternate recovery procedures', () => {
    const docs = read('docs/APPLICATION_OPERATIONS_GUIDE.md');
    const restores = docs.split('CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public').slice(1);
    expect(restores).toHaveLength(3);
    for (const procedure of restores) {
      const steps = procedure.split('```')[0];
      expect(steps).toContain('$4 == "SCHEMA" && $5 == "-" && $6 == "public"');
      expect(steps).toMatch(/pg_restore .*--use-list=.*restore\.list/);
      expect(steps).toContain('--exit-on-error');
    }
  });

  it('requires the new backup destination before dumping', () => {
    expect(wf).toContain("S3_BUCKET: ${{ vars.BACKUP_S3_BUCKET }}");
    expect(wf).toMatch(/if \[ "\$S3_BUCKET" != "ibf-production-backups" \]; then[^]*?exit 1\s+fi[^]*?sh -c 'pg_dump /);
  });

  const backupKey = (prefix: string, day: number) =>
    `${prefix}/bizfolio-2026-12-${String(day).padStart(2, '0')}T2100Z.dump.gpg`;
  const page = (keys: string[], next?: string) => ({
    KeyCount: keys.length,
    Contents: keys.map((Key) => ({ Key })),
    IsTruncated: next !== undefined,
    ...(next === undefined ? {} : { NextContinuationToken: next }),
  });

  function runPrune(pages: Record<string, unknown[]>) {
    const script = wf.match(/node <<'NODE'\r?\n([\s\S]*?)\r?\n\s+NODE\r?\n/)?.[1];
    if (!script) throw new Error('Retention step not found');
    const removed: string[] = [];
    const listings: Array<{ Prefix: string; ContinuationToken?: string }> = [];
    const errors: string[] = [];
    const exitSignal = new Error('retention exited');
    let exitCode = 0;
    const execFileSync = (command: string, args: string[]) => {
      expect(command).toBe('aws');
      expect(args).toContain('https://backup.example.invalid');
      if (args[0] === 's3api' && args[1] === 'list-objects-v2') {
        expect(args).toContain('--no-paginate');
        const request = JSON.parse(args[args.indexOf('--cli-input-json') + 1]);
        expect(request.Bucket).toBe('dummy-backups');
        listings.push(request);
        const response = pages[request.Prefix]?.shift();
        if (response instanceof Error) throw response;
        return typeof response === 'string' ? response : JSON.stringify(response);
      }
      expect(args.slice(0, 3)).toEqual(['s3', 'rm', '--only-show-errors']);
      removed.push(args[3]);
      return '';
    };
    try {
      runInNewContext(script, {
        require: (name: string) => {
          expect(name).toBe('node:child_process');
          return { execFileSync };
        },
        console: { log: () => {}, error: (message: string) => errors.push(message) },
        process: {
          env: { S3_BUCKET: 'dummy-backups', S3_ENDPOINT: 'https://backup.example.invalid' },
          exit: (code: number) => {
            exitCode = code;
            throw exitSignal;
          },
        },
      }, { timeout: 1000 });
    } catch (error) {
      if (error !== exitSignal) throw error;
    }
    return { exitCode, removed, listings, errors };
  }

  it('finishes both inventories and removes only old daily and weekly archives across pages', () => {
    const daily = Array.from({ length: 9 }, (_, i) => backupKey('daily', i + 1));
    const weekly = Array.from({ length: 5 }, (_, i) => backupKey('weekly', i + 1));
    const result = runPrune({
      'daily/': [page([...daily.slice(0, 4), 'daily/read me.txt'], 'second-page'),
        page([...daily.slice(4), `daily/nested/${daily[0].split('/')[1]}`])],
      'weekly/': [page(weekly)],
    });
    expect(result.exitCode).toBe(0);
    expect(result.listings).toEqual([
      { Bucket: 'dummy-backups', Prefix: 'daily/' },
      { Bucket: 'dummy-backups', Prefix: 'daily/', ContinuationToken: 'second-page' },
      { Bucket: 'dummy-backups', Prefix: 'weekly/' },
    ]);
    expect(result.removed).toEqual([daily[0], daily[1], weekly[0]].map((key) => `s3://dummy-backups/${key}`));
  });

  it('accepts a successful empty inventory without deleting anything', () => {
    const result = runPrune({
      'daily/': [{ KeyCount: 0, IsTruncated: false }],
      'weekly/': [page(['weekly/unrelated.txt'])],
    });
    expect(result.exitCode).toBe(0);
    expect(result.removed).toEqual([]);
  });

  it.each([
    ['command failed after a page', [page([backupKey('weekly', 1)], 'next'), new Error('list failed')], 3],
    ['truncated page omitted a token', [{ ...page([backupKey('weekly', 1)]), IsTruncated: true }], 2],
    ['response count did not match', [{ ...page([backupKey('weekly', 1)]), KeyCount: 2 }], 2],
    ['repeated continuation token', [page([backupKey('weekly', 1)], 'next'), page([backupKey('weekly', 2)], 'next')], 3],
    ['partial JSON', ['{"Contents":['], 2],
    ['unexpected prefix', [page([backupKey('daily', 1)])], 2],
  ])('fails before any deletion when the weekly inventory is incomplete (%s)', (_case, weeklyPages, expectedListings) => {
    const result = runPrune({
      'daily/': [page(Array.from({ length: 8 }, (_, i) => backupKey('daily', i + 1)))],
      'weekly/': weeklyPages,
    });
    expect(result.exitCode).toBe(1);
    expect(result.removed).toEqual([]);
    expect(result.listings).toHaveLength(expectedListings);
    expect(result.errors).toEqual(['::error::Backup inventory failed for weekly. No backups were removed.']);
  });
});

describe('LAUNCH-L5 E2E workflow runs the app on the runner', () => {
  const wf = read('.github/workflows/e2e.yml');

  it('builds and starts the pull request on localhost and waits for /ping', () => {
    expect(wf).toContain('E2E_BASE_URL: http://localhost:3000');
    expect(wf).toContain('run: pnpm build');
    expect(wf).toContain('nohup pnpm start');
    expect(wf).toContain('http://localhost:3000/ping');
  });

  it('no longer depends on Vercel previews, the bypass secret or Mailosaur', () => {
    for (const gone of ['wait-for-preview', 'neon-auth-trusted-origin', 'E2E_VERCEL_BYPASS_SECRET', 'MAILOSAUR', 'preview_url']) {
      expect(wf).not.toContain(gone);
    }
    expect(fs.existsSync(path.resolve(process.cwd(), 'e2e/specs/07-mailbox-verification.spec.ts'))).toBe(false);
  });

  it('confirms e-mail via the test database and uses only fake PDF / e-mail / storage keys', () => {
    expect(wf).toContain('E2E_VERIFY_MODE: db');
    expect(wf).toContain('BREVO_API_KEY: e2e-placeholder-brevo-key');
    expect(wf).toContain('CLOUDFLARE_ACCOUNT_ID: e2e-placeholder-not-a-real-account');
    expect(wf).toContain('IDRIVE_E2_ENDPOINT: https://s3.e2e.example.invalid');
  });

  it('keeps payee details out of runtime configuration and workflow environments', () => {
    for (const source of [wf, read('.github/workflows/ci.yml'), read('.env.example'), read('lib/config/payee.ts')]) {
      expect(source).not.toMatch(/ADMIN_(?:UPI|BANK)_/);
    }
    expect(read('lib/config/payee.ts')).not.toContain('process.env');
  });

  it('generates fresh cookie and cron secrets every run (masked, never stored)', () => {
    expect(wf).toContain('openssl rand -hex 32');
    expect(wf).toContain('::add-mask::$cookie');
    expect(wf).not.toMatch(/NEON_AUTH_COOKIE_SECRET:\s*\$\{\{\s*secrets\./);
  });

  it('keeps verifier access out of the app and never selects legacy database secrets', () => {
    expect(wf).not.toMatch(/secrets\.E2E_(STAGING|ISOLATED)_/);
    expect(wf).toContain('E2E_TARGET: isolated');
    expect(wf.split('\n').filter(line => line.trim() === 'E2E_DB_HOST_ALLOWLIST: ${{ vars.IBF_E2E_DB_HOST_ALLOWLIST }}')).toHaveLength(2);
    expect(wf.split('\n').filter(line => line.trim() === 'E2E_SHARED_DB_HOSTS: ${{ vars.E2E_SHARED_DB_HOSTS }}')).toHaveLength(2);
    expect(wf).toContain('E2E_DB_HOST_ALLOWLIST E2E_SHARED_DB_HOSTS E2E_FORBIDDEN_DB_HOSTS');
    expect(wf).not.toContain('vars.E2E_DB_HOST_ALLOWLIST');
    expect(wf.match(/E2E_VERIFIER_PASSWORD: /g)).toHaveLength(1);
    expect(wf).toMatch(/Run Playwright E2E suite\s+env:\s+E2E_VERIFIER_PASSWORD: /);
  });

  it('keeps the fork guard, read-only permissions and one-run-at-a-time on the isolated test database', () => {
    expect(wf).toContain('github.repository == github.event.pull_request.head.repo.full_name');
    expect(wf).toMatch(/permissions:\s*\n\s*contents: read\s*\n/);
    expect(wf).toContain('cancel-in-progress: false');
    expect(wf).not.toContain('pull_request_target');
  });

  it('CI-01: fails (not skips) when the E2E secrets are missing on a same-repo PR or manual run', () => {
    const check = wf.slice(wf.indexOf('- name: Check staging configuration'), wf.indexOf('  e2e:'));
    expect(check).toContain('::error::E2E is not configured');
    expect(check).toMatch(/configured=false" >> "\$GITHUB_OUTPUT"\s*\n\s*exit 1/);
    expect(check).not.toContain('::notice::');
  });
});
