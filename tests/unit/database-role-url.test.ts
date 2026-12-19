import { describe, expect, it } from 'vitest';
import { matchesDatabaseRole, migrationUrl } from '@/lib/db/role-url';
import { checkCoreEnv } from '@/lib/env';

const host = 'ep-fixture.ap-southeast-1.aws.neon.tech';
const pool = host.replace('fixture.', 'fixture-pooler.');
const app = 'postgresql://bizfolio_app:fixture@' + pool + '/neondb?sslmode=require&channel_binding=require';
const direct = app.replace(pool, host).replace('bizfolio_app', 'bizfolio_migration');
const backup = direct.replace('bizfolio_migration', 'bizfolio_backup');
const owner = app.replace('bizfolio_app', 'neondb_owner');
const appIssues = (url: string) => checkCoreEnv({ DATABASE_URL: url, RENDER: 'true' })
  .filter(issue => issue.group === 'database');

describe('database credentials by purpose', () => {
  it('accepts a matched pooled app and direct migration pair', () => {
    expect(appIssues(app)).toEqual([]);
    expect(migrationUrl({ DATABASE_URL: app, DATABASE_URL_UNPOOLED: direct })).toBe(direct);
    expect(migrationUrl({ DATABASE_URL_UNPOOLED: direct })).toBe(direct);
    expect(matchesDatabaseRole(backup, 'backup')).toBe(true);
    expect(matchesDatabaseRole(backup.replace(host, pool), 'backup')).toBe(false);
  });

  it('does not substitute app credentials when the migration credential is missing', () => {
    expect(() => migrationUrl({ DATABASE_URL: app })).toThrow('DATABASE_URL_UNPOOLED');
  });

  it.each([owner, direct, backup, app.replace(pool, host), app + '&user=neondb_owner',
    app.replace('require', 'disable'), app.replace('neondb', 'other'), 'postgres://user@localhost/db'])(
    'rejects invalid Render app credentials without disclosing their contents (%#)', url => {
      const issues = appIssues(url);
      expect(issues).toHaveLength(1);
      expect(JSON.stringify(issues)).not.toContain('fixture');
    });

  it.each([app, backup, owner.replace(pool, host), direct.replace(host, pool),
    direct.replace('fixture.', 'other.'), direct + '&host=other', direct + '&sslmode=disable'])(
    'rejects the wrong migration role, endpoint or overrides (%#)', url => {
      expect(() => migrationUrl({ DATABASE_URL: app, DATABASE_URL_UNPOOLED: url })).toThrow();
    });

  it('keeps only the approved shared workflow target working until cutover', () => {
    const legacy = {
      GITHUB_ACTIONS: 'true', E2E_TARGET: 'staging', E2E_CONFIRM_STAGING: 'yes-this-is-not-production',
      E2E_DB_HOST_ALLOWLIST: [host, pool].join(','), E2E_FORBIDDEN_DB_HOSTS: 'ep-other.aws.neon.tech',
      E2E_DATABASE_URL: owner, DATABASE_URL: owner, DATABASE_URL_UNPOOLED: owner.replace(pool, host),
    };
    expect(migrationUrl(legacy)).toBe(legacy.DATABASE_URL_UNPOOLED);
    for (const overrides of [{ RENDER: 'true' }, { E2E_TARGET: 'isolated' }, { E2E_DB_HOST_ALLOWLIST: '' },
      { GITHUB_ACTIONS: '' }, { E2E_FORBIDDEN_DB_HOSTS: pool }]) {
      expect(() => migrationUrl({ ...legacy, ...overrides })).toThrow();
    }
  });
});
