import { existsSync } from 'node:fs';
import { defineConfig } from 'drizzle-kit';
import { migrationUrl } from './lib/db/role-url';

// Offline schema commands never load local secrets or require database access.
const offline = ['check', 'generate', 'up'].includes(process.argv[2] ?? '');
if (!offline && !process.env.CI && !process.env.RENDER && existsSync('.env.local')) {
  process.loadEnvFile('.env.local');
}

export default defineConfig({
  schema: './lib/db/schema/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: offline ? '' : migrationUrl(process.env),
  },
  strict: true,
  verbose: true,
});
