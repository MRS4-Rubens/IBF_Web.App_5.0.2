type Source = Readonly<Record<string, string | undefined>>;
type Purpose = 'app' | 'migration' | 'backup';

const roles = { app: 'bizfolio_app', migration: 'bizfolio_migration', backup: 'bizfolio_backup' };
const allowedOptions = new Set(['sslmode', 'channel_binding', 'connect_timeout', 'application_name']);

function endpoint(url: URL) {
  return url.hostname.toLowerCase().replace(/^([^.]+)-pooler(?=\.)/, '$1');
}

/** Validate without opening a connection or including a credential in any error. */
export function matchesDatabaseRole(value: string, purpose: Purpose, env: Source = {}): boolean {
  try {
    const url = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.username || !url.hostname ||
        !url.pathname.slice(1) || url.hash || /\s/.test(value)) return false;
    const options = [...url.searchParams.keys()];
    if (options.some(key => !allowedOptions.has(key)) || new Set(options).size !== options.length) return false;
    const user = decodeURIComponent(url.username);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase());
    if (local && env.RENDER !== 'true' && purpose !== 'backup' && !env.E2E_TARGET) {
      return (purpose === 'app' || env.GITHUB_ACTIONS !== 'true') && user !== 'neondb_owner' &&
        (!user.startsWith('bizfolio_') || user === roles[purpose]);
    }
    if (!url.password || url.pathname !== '/neondb' || (url.port && url.port !== '5432') ||
        !/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/i.test(url.hostname) ||
        !['require', 'verify-full', 'verify-ca'].includes(url.searchParams.get('sslmode') ?? '')) return false;

    // Remove at the shared runner cutover. Never applies to Render or isolated E2E.
    const allowed = (env.E2E_DB_HOST_ALLOWLIST ?? '').toLowerCase().split(',').map(host => host.trim());
    const forbidden = (env.E2E_FORBIDDEN_DB_HOSTS ?? '').toLowerCase().split(',')
      .map(host => host.trim().replace(/^([^.]+)-pooler(?=\.)/, '$1')).filter(Boolean);
    const sharedRunner = env.GITHUB_ACTIONS === 'true' && env.E2E_TARGET === 'staging' &&
      env.E2E_CONFIRM_STAGING === 'yes-this-is-not-production' && env.RENDER !== 'true' &&
      env.DATABASE_URL === env.E2E_DATABASE_URL && !!env.E2E_DATABASE_URL &&
      allowed.includes(url.hostname.toLowerCase()) && forbidden.length > 0 && !forbidden.includes(endpoint(url)) &&
      purpose !== 'backup';
    if (sharedRunner && user === 'neondb_owner' && env.E2E_DATABASE_URL &&
        new URL(env.E2E_DATABASE_URL).username === user) {
      return purpose === 'app' ? value === env.E2E_DATABASE_URL :
        endpoint(new URL(env.E2E_DATABASE_URL)) === url.hostname.toLowerCase();
    }
    return user === roles[purpose] && (endpoint(url) !== url.hostname.toLowerCase()) === (purpose === 'app');
  } catch {
    return false;
  }
}

export function migrationUrl(env: Source): string {
  const direct = env.DATABASE_URL_UNPOOLED?.trim();
  if (!direct || !matchesDatabaseRole(direct, 'migration', env)) {
    throw new Error('DATABASE_URL_UNPOOLED must be a direct migration connection (bizfolio_migration on Neon).');
  }
  if (env.DATABASE_URL) {
    if (!matchesDatabaseRole(env.DATABASE_URL, 'app', env)) throw new Error('Invalid application database connection.');
    const app = new URL(env.DATABASE_URL);
    const migration = new URL(direct);
    if (endpoint(app) !== endpoint(migration) || app.pathname !== migration.pathname ||
        (app.port || '5432') !== (migration.port || '5432')) {
      throw new Error('Application and migration database targets must match.');
    }
  }
  return direct;
}
