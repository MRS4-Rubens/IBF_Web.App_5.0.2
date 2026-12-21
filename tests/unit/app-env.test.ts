import { describe, expect, it } from 'vitest';
import { appEnv, type EnvSource } from '@/lib/env';

function parse(source: EnvSource) {
  return appEnv.parse(source);
}

describe('appEnv NEXT_PUBLIC_APP_URL', () => {
  it('uses the configured Render origin and normalizes a trailing slash', () => {
    const outcome = parse({
      NODE_ENV: 'production',
      RENDER: 'true',
      NEXT_PUBLIC_APP_URL: 'https://ibf-staging.example.test/',
    });
    expect(outcome).toEqual({ ok: true, value: { NEXT_PUBLIC_APP_URL: 'https://ibf-staging.example.test' } });
  });

  it('requires an explicit URL in production on Render and in CI', () => {
    expect(parse({ NODE_ENV: 'production', RENDER: 'true', RENDER_EXTERNAL_URL: 'https://ibf-staging.example.test' }).ok).toBe(false);
    expect(parse({ NODE_ENV: 'production', SKIP_ENV_VALIDATION: '1' }).ok).toBe(false);
  });

  it.each(['http://ibf-staging.example.test', 'https://localhost:3000', 'https://ibf-staging.example.test/path'])(
    'rejects invalid Render origin %s even with the CI bypass set',
    (url) => {
      expect(parse({
        NODE_ENV: 'production',
        RENDER: 'true',
        SKIP_ENV_VALIDATION: '1',
        NEXT_PUBLIC_APP_URL: url,
      }).ok).toBe(false);
    },
  );

  it('accepts the explicit loopback URL for isolated CI builds', () => {
    expect(parse({
      NODE_ENV: 'production',
      SKIP_ENV_VALIDATION: '1',
      NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
    })).toEqual({ ok: true, value: { NEXT_PUBLIC_APP_URL: 'http://localhost:3000' } });
  });

  it('keeps the localhost default in development', () => {
    expect(parse({ NODE_ENV: 'development' })).toEqual({
      ok: true,
      value: { NEXT_PUBLIC_APP_URL: 'http://localhost:3000' },
    });
  });
});
