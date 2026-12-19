import { Redis, type Requester } from '@upstash/redis';
import { rewriteCommand } from './redis-script-compat';
import { Redis as NativeRedis } from 'ioredis';
import { Ratelimit } from '@upstash/ratelimit';
import { getRateLimitEnv } from '@/lib/env';
import {
  EMAIL_BURST_LIMIT,
  EMAIL_BURST_WINDOW,
  EMAIL_DAILY_CAP_PER_BUSINESS,
  EMAIL_DAILY_WINDOW,
} from '@/lib/email/send-policy';
import { lazyLimiter, type RateLimiter } from './lazy-limiter';

export type { RateLimiter } from './lazy-limiter';
export { getClientIp } from './client-ip';

let redisInstance: Redis | undefined;

/** Keep the SDK's command serialization and sliding-window Lua scripts on both transports. */
export function stagingRedis(url: string): Redis {
  const shaMap = new Map<string, string>();
  const native = new NativeRedis(url, {
    lazyConnect: true,
    connectTimeout: 1500,
    commandTimeout: 1800,
    maxRetriesPerRequest: 0,
    autoResendUnfulfilledCommands: false,
  });
  return new Redis({
    async request<T>({ body, path }: Parameters<Requester['request']>[0]) {
      const normalized = rewriteCommand(body, shaMap);
      if (path?.length || !Array.isArray(normalized) || !normalized.length ||
          !normalized.every(arg => typeof arg === 'string' || typeof arg === 'number')) {
        throw new Error('Unsupported Redis command format');
      }
      const [command, ...args] = normalized;
      if (typeof command !== 'string') throw new Error('Invalid Redis command');
      return { result: await native.call(command, ...args) as T };
    },
  });
}

/** Lazily construct one shared client per server process. */
export function getRedis(): Redis {
  if (redisInstance === undefined) {
    const env = getRateLimitEnv();
    redisInstance = 'STAGING_REDIS_INTERNAL_URL' in env
      ? stagingRedis(env.STAGING_REDIS_INTERNAL_URL)
      : new Redis({ url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN });
  }
  return redisInstance;
}

/**
 * Centrally tunable auth rate-limiting parameters.
 */
const LOGIN_IP_LIMIT = 30;
const LOGIN_IP_WINDOW = '15 m';
const LOGIN_EMAIL_LIMIT = 10;
const LOGIN_EMAIL_WINDOW = '15 m';
const SIGNUP_IP_LIMIT = 3;
const SIGNUP_IP_WINDOW = '1 h';
const RECOVERY_IP_LIMIT = 10;
const RECOVERY_IP_WINDOW = '15 m';
const RECOVERY_EMAIL_LIMIT = 3;
const RECOVERY_EMAIL_WINDOW = '15 m';

// AUTH-002: Dedicated limiters for auth boundaries and server actions
export const loginIpLimiter: RateLimiter = lazyLimiter(
  () => new Ratelimit({ redis: getRedis(), limiter: Ratelimit.slidingWindow(LOGIN_IP_LIMIT, LOGIN_IP_WINDOW), prefix: '@upstash/ratelimit:auth-login-ip' }),
);

export const loginEmailLimiter: RateLimiter = lazyLimiter(
  () => new Ratelimit({ redis: getRedis(), limiter: Ratelimit.slidingWindow(LOGIN_EMAIL_LIMIT, LOGIN_EMAIL_WINDOW), prefix: '@upstash/ratelimit:auth-login-email' }),
);

export const signupIpLimiter: RateLimiter = lazyLimiter(
  () => new Ratelimit({ redis: getRedis(), limiter: Ratelimit.slidingWindow(SIGNUP_IP_LIMIT, SIGNUP_IP_WINDOW), prefix: '@upstash/ratelimit:auth-signup-ip' }),
);

export const recoveryIpLimiter: RateLimiter = lazyLimiter(
  () => new Ratelimit({ redis: getRedis(), limiter: Ratelimit.slidingWindow(RECOVERY_IP_LIMIT, RECOVERY_IP_WINDOW), prefix: '@upstash/ratelimit:auth-recovery-ip' }),
);

export const recoveryEmailLimiter: RateLimiter = lazyLimiter(
  () => new Ratelimit({ redis: getRedis(), limiter: Ratelimit.slidingWindow(RECOVERY_EMAIL_LIMIT, RECOVERY_EMAIL_WINDOW), prefix: '@upstash/ratelimit:auth-recovery-email' }),
);

// sensitiveActionLimiter: 20 requests per 60 seconds (for finalizing invoices, sending emails, recording payments)
export const sensitiveActionLimiter: RateLimiter = lazyLimiter(
  () => new Ratelimit({ redis: getRedis(), limiter: Ratelimit.slidingWindow(20, '60 s'), prefix: '@upstash/ratelimit:sensitive', timeout: 2000 }),
);

// exportLimiter: 10 requests per 300 seconds (for Excel export — heavier operations)
export const exportLimiter: RateLimiter = lazyLimiter(
  () => new Ratelimit({ redis: getRedis(), limiter: Ratelimit.slidingWindow(10, '300 s'), prefix: '@upstash/ratelimit:export', timeout: 2000 }),
);

// API-011: Outbound customer email burst and daily cap limiters
export const emailBurstLimiter: RateLimiter = lazyLimiter(
  () => new Ratelimit({ redis: getRedis(), limiter: Ratelimit.slidingWindow(EMAIL_BURST_LIMIT, EMAIL_BURST_WINDOW), prefix: '@upstash/ratelimit:email-burst' }),
);

export const emailDailyCapLimiter: RateLimiter = lazyLimiter(
  () => new Ratelimit({ redis: getRedis(), limiter: Ratelimit.slidingWindow(EMAIL_DAILY_CAP_PER_BUSINESS, EMAIL_DAILY_WINDOW), prefix: '@upstash/ratelimit:email-daily' }),
);

/**
 * Helper to check rate limit and return retry-after in seconds
 */
export async function checkRateLimit(limiter: RateLimiter, identifier: string): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const { success, reset, reason } = await limiter.limit(identifier);
  // @upstash/ratelimit silently allows a request when its internal timeout elapses. Surface that as an outage so the
  // caller's explicit fail-open / fail-closed policy applies.
  if (reason === 'timeout') throw new Error('Rate limiter timed out');
  const retryAfterSeconds = Math.max(1, Math.ceil((reset - Date.now()) / 1000));
  return { allowed: success, retryAfterSeconds };
}
