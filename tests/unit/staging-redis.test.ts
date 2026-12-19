import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { Ratelimit } from '@upstash/ratelimit';
import { checkFeatureEnv, type EnvSource } from '@/lib/env';
import { stagingRedis } from '@/lib/rate-limit/upstash';

const call = vi.hoisted(() => vi.fn());
vi.mock('ioredis', () => ({ Redis: class { call = call; } }));

const issues = (source: EnvSource) => checkFeatureEnv(source).filter(i => i.group === 'rateLimit');
const staging = { RENDER: 'true', RENDER_SERVICE_NAME: 'ibf-staging' };
const url = 'redis://default:example@red-test:6379';
const rest = { UPSTASH_REDIS_REST_TOKEN: 'example', UPSTASH_REDIS_REST_URL: 'https://example.upstash.io' };

describe('Staging Redis', () => {
  it('requires isolated credentials and never falls back to Production', () => {
    const valid = { ...staging, STAGING_REDIS_INTERNAL_URL: url };
    expect(issues(valid)).toEqual([]);
    expect(issues({ ...staging, ...rest })).toHaveLength(1);
    expect(issues({ ...valid, ...rest })).toHaveLength(1);
    expect(issues({ ...valid, RENDER_SERVICE_NAME: 'invoice-bizfolio' })).toHaveLength(1);
    for (const invalid of ['redis://red-test:6379', url.replace('red-test', 'example.com'), 'bad']) {
      expect(issues({ ...staging, STAGING_REDIS_INTERNAL_URL: invalid })).toHaveLength(1);
    }
  });

  it('allows loopback in Development only outside Render', () => {
    const local = { ...rest, NODE_ENV: 'development', UPSTASH_REDIS_REST_URL: 'http://127.0.0.1:18079' };
    expect(issues(local)).toEqual([]);
    expect(issues({ ...local, RENDER: 'true' })).toHaveLength(1);
    expect(issues({ ...local, UPSTASH_REDIS_REST_URL: 'http://example.com' })).toHaveLength(1);
  });

  it('cleans Upstash flags and maps cached script hashes per native client', async () => {
    const redis = stagingRedis(url);
    const script = 'return KEYS[1]';
    const flagged = '#!lua flags=allow-key-locking\n' + script;
    const digest = (source: string) => createHash('sha1').update(source).digest('hex');
    call.mockResolvedValue('key');
    await redis.eval(flagged, ['key'], []);
    expect(call).toHaveBeenLastCalledWith('eval', script, 1, 'key');
    await redis.evalsha(digest(flagged), ['key'], []);
    expect(call).toHaveBeenLastCalledWith('evalsha', digest(script), 1, 'key');
    await stagingRedis(url).evalsha(digest(flagged), ['key'], []);
    expect(call).toHaveBeenLastCalledWith('evalsha', digest(flagged), 1, 'key');
  });

  it('forwards health, replay protection, and real sliding window commands', async () => {
    const redis = stagingRedis(url);
    call.mockResolvedValueOnce('PONG').mockResolvedValueOnce('OK').mockResolvedValueOnce(null);
    expect(await redis.ping()).toBe('PONG');
    expect(await redis.set('challenge', '1', { nx: true, ex: 45 })).toBe('OK');
    expect(call).toHaveBeenCalledWith('set', 'challenge', '1', 'nx', 'ex', 45);
    expect(await redis.set('challenge', '1', { nx: true, ex: 45 })).toBeNull();
    const limiter = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(1, '60 s') });
    call.mockResolvedValueOnce([0, 1]).mockResolvedValueOnce([-1, 1]);
    expect((await limiter.limit('test')).success).toBe(true);
    expect(call.mock.calls[3].slice(0, 3)).toEqual(['eval', expect.stringContaining('KEYS'), 2]);
    expect(call.mock.calls[3][1]).not.toContain('allow-key-locking');
    expect((await limiter.limit('test')).success).toBe(false);
    call.mockRejectedValueOnce(new Error('offline'));
    await expect(redis.ping()).rejects.toThrow('offline');
  });
});
