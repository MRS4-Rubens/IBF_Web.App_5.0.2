import { chromium, expect } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { assertSafeTarget, loadE2eEnv } from '../support/env';
import { resetAuthRateLimits } from '../support/rate-limits';
import { z } from 'zod';
import { syntheticPayee } from '../../tests/synthetic-payee';
import { markEmailVerified, queryRows } from '../support/db';
import { e2eExtraHttpHeaders } from '../support/http-headers';
import { gotoApp, waitForAppUrl } from '../support/navigation';

export default async function globalSetup(): Promise<void> {
  const env = loadE2eEnv(process.env);
  assertSafeTarget(env);

  // 1. Reset rate limits if explicitly allowed
  await resetAuthRateLimits(env);

  // 2. Prepare auth storage directory
  const authDir = path.resolve(process.cwd(), 'e2e/.auth');
  if (!fs.existsSync(authDir)) {
    fs.mkdirSync(authDir, { recursive: true });
  }

  // Same headers as playwright.config.ts.
  const extraHTTPHeaders = e2eExtraHttpHeaders();

  // 3. Ensure persistent admin account
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    baseURL: env.E2E_BASE_URL,
    extraHTTPHeaders,
  });
  const page = await context.newPage();

  const adminStoragePath = path.join(authDir, 'admin.json');

  // After login the app redirects to /dashboard; a user without a business (the platform admin has none) is
  // then sent on to /settings. Any of these means the session was established.
  const signedInUrl = /\/(dashboard|admin|settings)(?:[/?#]|$)/;

  const login = async (timeout: number): Promise<boolean> => {
    await gotoApp(page, '/?auth=login');
    await page.locator('#login-email').fill(env.E2E_ADMIN_EMAIL);
    await page.locator('#login-password').fill(env.E2E_ADMIN_PASSWORD);
    await page.locator('form button[type="submit"]').click();
    try {
      await waitForAppUrl(page, signedInUrl, timeout);
      return true;
    } catch {
      return false;
    }
  };

  try {
    const loggedIn = await login(8_000);

    if (!loggedIn) {
      // Credentials rejected, account missing, or account exists but is unverified. Signing up an existing
      // account is rejected by the auth service and is harmless; the verification step below handles both.
      console.log(`[E2E Global Setup] Admin login failed. Signing up the E2E admin (no-op if it already exists).`);
      await gotoApp(page, '/?auth=signup');
      await page.locator('#signup-owner').fill('Platform Super Admin');
      await page.locator('#signup-email').fill(env.E2E_ADMIN_EMAIL);
      await page.locator('#signup-pass').fill(env.E2E_ADMIN_PASSWORD);
      await page.locator('#signup-confirm').fill(env.E2E_ADMIN_PASSWORD);
      await page.locator('#terms').check();
      await page.locator('form button[type="submit"]').click();
      if (process.env.E2E_TARGET === 'isolated') {
        // A pending-button check can pass before the request starts. Confirm a visible outcome first.
        const alert = page.getByRole('dialog').getByRole('alert');
        const outcomes = [
          page.getByRole('heading', { name: 'Confirm your e-mail' }).waitFor({ timeout: 45_000 }),
          waitForAppUrl(page, signedInUrl, 45_000),
          alert.waitFor({ timeout: 45_000 }),
        ];
        try {
          await Promise.any(outcomes);
        } catch {
          throw new Error('Disposable E2E admin signup did not show a result. Check the isolated Neon Auth endpoint and localhost setting.');
        }
        if (await alert.isVisible()) {
          const message = await alert.innerText();
          const category = /origin|localhost|trusted domain/i.test(message) ? 'origin or domain'
            : /password/i.test(message) ? 'password'
            : /already|exist/i.test(message) ? 'existing account'
            : /signup|sign-up|sign up|disabled/i.test(message) ? 'signup'
            : /rate|too many/i.test(message) ? 'rate limit'
            : /email|e-mail/i.test(message) ? 'email'
            : 'authentication';
          // Auth messages can include account details, so report only the category.
          console.log(`[E2E Global Setup] Disposable admin signup showed an error in category: ${category}.`);
        }
      } else {
        await expect(page.getByRole('button', { name: /Creating account/i })).toHaveCount(0, { timeout: 45_000 });
      }
    }

    // Platform admin access by e-mail requires a VERIFIED e-mail (lib/auth/admin-policy.ts). Make sure it is
    // verified on every run (idempotent), then sign in again so the session carries emailVerified=true.
    if (env.E2E_VERIFY_MODE === 'db') {
      await markEmailVerified(env.E2E_ADMIN_EMAIL, env);
      await context.clearCookies();
      if (!(await login(20_000))) {
        throw new Error('Admin login failed after marking the e-mail verified. Check E2E_ADMIN_PASSWORD.');
      }
    } else if (!loggedIn) {
      throw new Error(`Admin is not signed in and E2E_VERIFY_MODE=${env.E2E_VERIFY_MODE} cannot verify it automatically.`);
    }

    // Verify /admin accessibility
    const adminResponse = await gotoApp(page, '/admin');
    const adminStatus = adminResponse ? adminResponse.status() : 200;
    const currentUrl = page.url();

    if (adminStatus === 403 || !currentUrl.includes('/admin')) {
      throw new Error(
        `Admin account logged in successfully, but access to /admin was forbidden (HTTP ${adminStatus}, URL: ${currentUrl}). Action required: the app under test must list the E2E admin email (the E2E_ADMIN_EMAIL value) in PLATFORM_ADMIN_EMAILS. In CI, .github/workflows/e2e.yml sets it from the E2E_ADMIN_EMAIL secret; when running locally, add it to the app's environment and restart the app.`,
      );
    }

    // Only bootstrap an empty test database through the authenticated admin form.
    // Never replace existing settings, including malformed records.
    if (process.env.GITHUB_ACTIONS === 'true' && env.E2E_BASE_URL === 'http://localhost:3000' &&
        process.env.DATABASE_URL === env.E2E_DATABASE_URL && env.E2E_VERIFY_MODE === 'db') {
      const rows = await queryRows('SELECT key FROM platform_settings WHERE key = $1', ['payee_config'],
        z.object({ key: z.string() }), env);
      if (rows.length === 0) {
        await page.getByRole('button', { name: 'Gateways & Settings' }).click();
        await page.getByRole('button', { name: 'Edit Payment Details' }).click();
        const fields = {
          'upi-id': syntheticPayee.upiId, 'upi-name': syntheticPayee.upiName,
          'bank-name': syntheticPayee.bankName, 'acc-name': syntheticPayee.accName,
          'acc-no': syntheticPayee.accNo, 'acc-no-confirm': syntheticPayee.accNo, ifsc: syntheticPayee.ifsc,
        };
        for (const [id, value] of Object.entries(fields)) {
          const field = page.locator('#payee-' + id);
          await expect(field).toHaveValue('');
          await field.fill(value);
        }
        await page.locator('form[data-create-only="true"]').getByRole('button', { name: 'Save Payee Details' }).click();
        await expect(page.getByText(syntheticPayee.upiId, { exact: true })).toBeVisible({ timeout: 15_000 });
      }
    }

    // Save admin storage state for subsequent specs
    await context.storageState({ path: adminStoragePath });
  } finally {
    await context.close();
    await browser.close();
  }
}

