import { Client } from 'pg';
import { matchesDatabaseRole } from '../../lib/db/role-url';
import { Pool } from '@neondatabase/serverless';
import { z } from 'zod';
import { assertSafeTarget, loadE2eEnv, E2eSafetyError, type E2eEnv } from './env';

/**
 * Postgres returns BIGINT columns (all *_paise money columns) as strings to avoid precision loss. Parse them
 * strictly into safe integers for assertions; a non-integer or out-of-range value fails the schema.
 */
export const bigintPaise = z
  .union([z.string().regex(/^-?\d+$/, 'must be an integer string'), z.number().int()])
  .transform((value) => Number(value))
  .refine((value) => Number.isSafeInteger(value), 'must be a safe integer');

let poolInstance: Pool | null = null;

function getPool(env: E2eEnv): Pool {
  if (!poolInstance) {
    assertSafeTarget(env);
    poolInstance = new Pool({
      connectionString: env.E2E_DATABASE_URL,
    });
  }
  return poolInstance;
}

/**
 * Executes a parameterized SQL SELECT query and parses the resulting rows with a Zod schema.
 * Rejects any non-SELECT statement to uphold the read-only invariant.
 */
export async function queryRows<T>(
  sqlText: string,
  params: unknown[],
  schema: z.ZodType<T>,
  env: E2eEnv = loadE2eEnv(),
): Promise<T[]> {
  assertSafeTarget(env);

  const normalized = sqlText.trim().toUpperCase();
  if (!normalized.startsWith('SELECT') && !normalized.startsWith('WITH')) {
    throw new E2eSafetyError('queryRows may only execute read-only SELECT or WITH statements');
  }

  const pool = getPool(env);
  const client = await pool.connect();
  try {
    const result = await client.query(sqlText, params);
    const parsedRows: T[] = [];
    for (const row of result.rows) {
      const parsed = schema.safeParse(row);
      if (!parsed.success) {
        throw new Error(
          `DB row schema validation failed: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        );
      }
      parsedRows.push(parsed.data);
    }
    return parsedRows;
  } finally {
    client.release();
  }
}

/** Only the test process receives this password. Never reuse the app pool for verification. */
export function verifierHost(email: string, env: E2eEnv): string {
  assertSafeTarget(env);
  if (email !== 'e2e-admin@example.test' &&
      !/^e2e[+](local|[0-9]+)-[a-z0-9]+-[0-9a-f]{6}(-staff|-ca)?@example[.]test$/.test(email)) {
    throw new E2eSafetyError('Only synthetic E2E identities may be confirmed.');
  }
  if (!matchesDatabaseRole(env.E2E_DATABASE_URL, 'app', { E2E_TARGET: 'isolated' })) {
    throw new E2eSafetyError('Expected a pooled application role for isolated E2E.');
  }
  const host = new URL(env.E2E_DATABASE_URL).hostname.replace(/-pooler[.]/, '.');
  const hosts = (csv: string) => csv.toLowerCase().split(',').map(h => h.trim());
  if (!hosts(env.E2E_DB_HOST_ALLOWLIST).includes(host) || hosts(env.E2E_FORBIDDEN_DB_HOSTS).includes(host)) {
    throw new E2eSafetyError('Refusing an unapproved verification endpoint.');
  }
  return host;
}

export async function markEmailVerified(email: string, env: E2eEnv = loadE2eEnv()): Promise<void> {
  const host = verifierHost(email, env);
  const password = process.env.E2E_VERIFIER_PASSWORD;
  if (!password || process.env.E2E_TARGET !== 'isolated') {
    throw new E2eSafetyError('Isolated E2E verifier credentials required.');
  }
  const client = new Client({
    host, port: 5432, database: 'neondb', user: 'bizfolio_e2e_verifier', password,
    ssl: { rejectUnauthorized: true }, enableChannelBinding: true, connectionTimeoutMillis: 15000,
  });
  try {
    await client.connect();
    const result = await client.query('SELECT ibf_e2e.confirm_signup($1) AS verified', [email]);
    if (result.rows[0]?.verified !== true) throw new Error('Synthetic signup confirmation failed.');
  } finally {
    await client.end();
  }
}
