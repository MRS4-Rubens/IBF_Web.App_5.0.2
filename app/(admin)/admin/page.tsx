import type { Metadata } from 'next';

import { AdminConsole } from './admin-console';
import { getAdminDashboardStats } from '@/lib/actions/subscriptions/get-admin-dashboard-stats';
import { getPendingRequests } from '@/lib/actions/subscriptions/get-pending-requests';
import { getAllBusinesses } from '@/lib/actions/subscriptions/get-all-businesses';
import { getAllUsers } from '@/lib/actions/subscriptions/get-all-users';
import { getAuthoritativePayeeConfig, describePayeeProblems } from '@/lib/config/payee';
import { logWarn } from '@/lib/actions/_shared/logger';

export const metadata: Metadata = {
  title: 'Platform Admin Console',
};

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  // 1. Trigger Server Actions and payee config in parallel
  const [statsRes, pendingRes, businessesRes, usersRes, payee] = await Promise.all([
    getAdminDashboardStats({}),
    getPendingRequests({}),
    getAllBusinesses({}),
    getAllUsers({}),
    getAuthoritativePayeeConfig(),
  ]);

  // 2. Error handling if any action fails
  if (!statsRes.success || !pendingRes.success || !businessesRes.success || !usersRes.success) {
    return (
      <div className="w-full">
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/5 p-6 text-rose-700 dark:text-rose-400">
          <h2 className="text-lg font-bold">Failed to load administrative console</h2>
          <p className="mt-2 text-sm leading-relaxed">
            You do not have access to this page.
          </p>
        </div>
      </div>
    );
  }

  const stats = statsRes.data;
  const pendingRaw = pendingRes.data;
  const businessesRaw = businessesRes.data;
  const usersRaw = usersRes.data;

  // 3. Serialize pending requests date columns to ISO strings
  const pendingRequests = pendingRaw.map((req) => ({
    ...req,
    createdAt: req.createdAt.toISOString(),
  }));

  // 4. Serialize date columns to ISO strings
  const businessesProp = businessesRaw.map((b) => ({
    ...b,
    subscriptionEndsAt: b.subscriptionEndsAt ? b.subscriptionEndsAt.toISOString() : null,
    createdAt: b.createdAt.toISOString(),
  }));

  const usersProp = usersRaw.map((u) => ({
    ...u,
    createdAt: u.createdAt.toISOString(),
  }));

  // 5. Resolve payee details. FAIL CLOSED: never fabricate values; the console shows a notice instead.
  const upiConfig = payee.status === 'configured' ? payee.config : null;
  const payeeMissing = payee.status === 'unavailable' &&
    payee.problems[0]?.reason === 'missing' && payee.problems[0].name === 'PLATFORM_SETTINGS';
  const payeeConfigIssue =
    payee.status === 'configured' ? null
      : payee.problems[0]?.reason === 'unreadable' ? 'Cannot read payment settings. Retry before editing'
      : payeeMissing
        ? 'No payment details saved yet' : describePayeeProblems(payee.problems);
  if (payeeConfigIssue !== null) {
    logWarn('admin:payee-config', `Payee configuration problems: ${payeeConfigIssue}`);
  }

  return (
    <div className="w-full">
      <AdminConsole
        stats={stats}
        pendingRequests={pendingRequests}
        businesses={businessesProp}
        users={usersProp}
        upiConfig={upiConfig}
        payeeMissing={payeeMissing}
        payeeConfigIssue={payeeConfigIssue}
      />
    </div>
  );
}
