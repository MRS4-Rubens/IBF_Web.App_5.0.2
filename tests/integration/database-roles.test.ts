import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');

it('migrates an empty database as the restricted role and separates app, history and backup access', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`
      CREATE ROLE bizfolio_app LOGIN;
      CREATE ROLE bizfolio_migration LOGIN;
      REVOKE CREATE ON SCHEMA public FROM PUBLIC;
      GRANT USAGE, CREATE ON SCHEMA public TO bizfolio_migration;
      GRANT USAGE ON SCHEMA public TO bizfolio_app;
      DO $$ BEGIN EXECUTE format('GRANT CREATE ON DATABASE %I TO bizfolio_migration', current_database()); END $$;
      CREATE SCHEMA neon_auth;
      CREATE TABLE neon_auth.private_users (id int);
      CREATE TABLE public.unrelated (id int);
      SET ROLE bizfolio_migration;
      CREATE SCHEMA drizzle;
      CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text, created_at bigint);
    `);
    const journal = JSON.parse(read('drizzle/meta/_journal.json')) as { entries: { tag: string }[] };
    for (const { tag } of journal.entries) {
      for (const sql of read('drizzle/' + tag + '.sql').split('--> statement-breakpoint')) {
        if (sql.trim()) await pg.exec(sql);
      }
    }
    const grants = read('scripts/ops/database-role-grants.sql');
    await pg.exec(grants);
    await pg.exec('RESET ROLE; CREATE ROLE bizfolio_backup LOGIN; SET ROLE bizfolio_migration;');
    await pg.exec(grants);
    await pg.exec('RESET ROLE; SET ROLE bizfolio_app;');
    await pg.exec("INSERT INTO public.platform_settings (key,value) VALUES ('payee_config','{}')");
    await pg.exec("UPDATE public.platform_settings SET value = '{}' WHERE key = 'payee_config'");
    await pg.exec('SELECT * FROM public.invoices FOR UPDATE');
    await expect(pg.exec('CREATE TABLE public.denied (id int)')).rejects.toThrow(/permission denied/);
    await expect(pg.exec('DELETE FROM public.audit_log')).rejects.toThrow(/permission denied/);
    await expect(pg.exec('DELETE FROM public.platform_settings_history')).rejects.toThrow(/permission denied/);
    await expect(pg.exec('SELECT * FROM drizzle.__drizzle_migrations')).rejects.toThrow(/permission denied/);
    await expect(pg.exec('SELECT * FROM neon_auth.private_users')).rejects.toThrow(/permission denied/);
    await expect(pg.exec('SELECT * FROM public.unrelated')).rejects.toThrow(/permission denied/);
    await pg.exec('RESET ROLE; SET ROLE bizfolio_backup;');
    await pg.exec('SELECT * FROM public.invoices; SELECT * FROM drizzle.__drizzle_migrations;');
    await expect(pg.exec('DELETE FROM public.invoices')).rejects.toThrow(/permission denied/);
    await expect(pg.exec('SELECT * FROM neon_auth.private_users')).rejects.toThrow(/permission denied/);
    await expect(pg.exec('SELECT * FROM public.unrelated')).rejects.toThrow(/permission denied/);
    await pg.exec('RESET ROLE;');
    // Check each privilege separately. PostgreSQL treats a comma-separated list as "any".
    const writable = await pg.query<{ relname: string; privileges: string }>(`
      SELECT relname,
        concat_ws(',', CASE WHEN has_table_privilege('bizfolio_app', oid, 'INSERT') THEN 'insert' END,
                       CASE WHEN has_table_privilege('bizfolio_app', oid, 'UPDATE') THEN 'update' END,
                       CASE WHEN has_table_privilege('bizfolio_app', oid, 'DELETE') THEN 'delete' END) AS privileges
      FROM pg_class WHERE relnamespace = 'public'::regnamespace
        AND relkind = 'r' AND relowner = 'bizfolio_migration'::regrole
    `);
    expect(Object.fromEntries(writable.rows.map(row => [row.relname, row.privileges]))).toEqual({
      businesses: 'insert,update',
      users: 'insert,update',
      business_invitations: 'insert,update',
      customers: 'insert,update',
      products: 'insert,update',
      financial_years: 'insert,update',
      invoice_number_counters: 'insert,update',
      payments: 'insert,update',
      subscription_requests: 'insert,update',
      platform_settings: 'insert,update',
      invoices: 'insert,update,delete',
      invoice_line_items: 'insert,update,delete',
      credit_notes: 'insert,update,delete',
      credit_note_line_items: 'insert,update,delete',
      notifications: 'insert,update,delete',
      tax_rates: 'insert',
      audit_log: 'insert',
      platform_settings_history: 'insert',
    });
    const { rows } = await pg.query(`
      SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace
        AND relkind = 'r' AND relowner = 'bizfolio_migration'::regrole
        AND (NOT has_table_privilege('bizfolio_app', oid, 'SELECT')
          OR NOT has_table_privilege('bizfolio_backup', oid, 'SELECT')
          OR has_table_privilege('bizfolio_backup', oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
          OR has_table_privilege('bizfolio_app', oid, 'TRUNCATE'))
    `);
    expect(rows).toEqual([]);
  } finally {
    await pg.close();
  }
}, 60_000);
