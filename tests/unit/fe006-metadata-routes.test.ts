import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import robots from '@/app/robots';
import sitemap from '@/app/sitemap';
import { PRIVATE_PATH_PREFIXES, siteOrigin } from '@/lib/seo/routes';

describe('FE-006: app/robots.ts and app/sitemap.ts metadata routes', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://ibf-staging.example.test');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('RENDER', 'true');
    vi.stubEnv('SEO_INDEXING_ENABLED', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('robots()', () => {
    it('returns disallow all rules for Render by default', () => {
      const result = robots();

      expect(result).toEqual({
        rules: {
          userAgent: '*',
          disallow: '/',
        },
      });
      expect(result.sitemap).toBeUndefined();
      expect(result.host).toBeUndefined();
    });

    it('keeps a local production build blocked even with the indexing flag', () => {
      vi.stubEnv('RENDER', undefined);
      vi.stubEnv('SEO_INDEXING_ENABLED', 'true');
      expect(robots()).toEqual({
        rules: {
          userAgent: '*',
          disallow: '/',
        },
      });
    });

    it('returns the allow/disallow matrix, sitemap, and host when Render opts in', () => {
      vi.stubEnv('SEO_INDEXING_ENABLED', 'true');
      const result = robots();
      const origin = siteOrigin();

      expect(result.host).toBe(origin);
      expect(result.sitemap).toBe(`${origin}/sitemap.xml`);

      const rules = Array.isArray(result.rules) ? result.rules[0] : result.rules;
      expect(rules.userAgent).toBe('*');
      expect(rules.allow).toEqual(['/', '/privacy', '/terms']);

      const disallowList = Array.isArray(rules.disallow) ? rules.disallow : [rules.disallow];
      for (const prefix of PRIVATE_PATH_PREFIXES) {
        expect(disallowList).toContain(prefix);
      }
      expect(disallowList).toHaveLength(PRIVATE_PATH_PREFIXES.length);
      // A public page must never be blocked by a private prefix rule.
      for (const publicPath of ['/privacy', '/terms']) {
        expect(disallowList.some((rule) => rule !== undefined && publicPath.startsWith(rule))).toBe(false);
      }
    });
  });

  describe('sitemap()', () => {
    it('returns an empty array on Render by default', () => {
      expect(sitemap()).toEqual([]);
    });

    it('lists only public pages on the configured Render origin after opt-in', () => {
      vi.stubEnv('SEO_INDEXING_ENABLED', 'true');
      const origin = siteOrigin();
      expect(origin).toBe('https://ibf-staging.example.test');
      const result = sitemap();

      expect(result).toHaveLength(3);

      expect(result[0]).toEqual({
        url: origin,
        changeFrequency: 'weekly',
        priority: 1,
      });

      expect(result[1]).toEqual({
        url: `${origin}/privacy`,
        changeFrequency: 'yearly',
        priority: 0.3,
      });

      expect(result[2]).toEqual({
        url: `${origin}/terms`,
        changeFrequency: 'yearly',
        priority: 0.3,
      });

      // No lastModified (keeps builds deterministic)
      for (const entry of result) {
        expect('lastModified' in entry).toBe(false);
      }
    });
  });
});

