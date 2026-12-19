/**
 * scripts/ci/migrate-staging.ts
 *
 * Runs database migrations against the isolated staging database branch.
 * Enforces strict safety assertions:
 *   - E2E_CONFIRM_STAGING must equal 'yes-this-is-not-production'
 *   - The direct URL must identify the approved staging database
 *
 * Executed via:
 *   pnpm e2e:migrate-staging
 */

import { execSync } from 'node:child_process';
import { getStagingMigrationUrl, loadE2eEnv } from '../../e2e/support/env';

function runStagingMigration(): void {
  console.log('[migrate-staging] Loading environment and performing safety checks...');

  const databaseUrl = getStagingMigrationUrl(loadE2eEnv(process.env));

  console.log('[migrate-staging] Safety checks passed. The direct URL matches the configured staging target.');
  console.log('[migrate-staging] Running drizzle-kit migrate...');

  const migrationEnv: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_URL_UNPOOLED: databaseUrl,
  };

  try {
    execSync('pnpm drizzle-kit migrate', {
      env: migrationEnv,
      stdio: 'inherit',
    });
    console.log('[migrate-staging] Database migration completed successfully.');
  } catch {
    console.error('[migrate-staging] ERROR: Migration failed.');
    process.exit(1);
  }
}

runStagingMigration();

