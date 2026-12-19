'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { AlertCircle, BadgeCheck } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useIsClient } from '@/lib/hooks/use-is-client';

import type { AdminConsoleProps, AdminTab } from './admin-console/types';
import { ConsoleHeader } from './admin-console/console-header';
import { KpiCards } from './admin-console/kpi-cards';
import { TabNav } from './admin-console/tab-nav';
import { OverviewTab } from './admin-console/overview-tab';

const PendingClaimsTab = dynamic(
  () => import('./admin-console/pending-claims-tab').then((m) => m.PendingClaimsTab),
);
const BusinessesTab = dynamic(
  () => import('./admin-console/businesses-tab').then((m) => m.BusinessesTab),
);
const UsersTab = dynamic(
  () => import('./admin-console/users-tab').then((m) => m.UsersTab),
);
const SettingsTab = dynamic(
  () => import('./admin-console/settings-tab').then((m) => m.SettingsTab),
);
const RejectClaimDialog = dynamic(
  () => import('./admin-console/reject-claim-dialog').then((m) => m.RejectClaimDialog),
  { ssr: false },
);
const ManageSubscriptionDialog = dynamic(
  () => import('./admin-console/manage-subscription-dialog').then((m) => m.ManageSubscriptionDialog),
  { ssr: false },
);
const ProofLightbox = dynamic(
  () => import('./admin-console/proof-lightbox').then((m) => m.ProofLightbox),
  { ssr: false },
);
const BusinessIdentityDialog = dynamic(
  () => import('./business-identity-dialog').then((m) => m.BusinessIdentityDialog),
  { ssr: false },
);
import { useCopyFeedback } from './admin-console/use-copy-feedback';
import { useBusinessDirectory } from './admin-console/use-business-directory';
import { useUserDirectory } from './admin-console/use-user-directory';
import { useClaimActions } from './admin-console/use-claim-actions';
import { useManageSubscription } from './admin-console/use-manage-subscription';
import { useProofViewer } from './admin-console/use-proof-viewer';
import { downloadBusinessesCsv } from './admin-console/businesses-csv';
import type { BusinessItem } from './admin-console/types';

export type { AdminConsoleProps };

export function AdminConsole({
  stats,
  pendingRequests,
  businesses,
  users,
  upiConfig,
  payeeMissing = false,
  payeeConfigIssue = null,
}: AdminConsoleProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [identityBusiness, setIdentityBusiness] = useState<BusinessItem | null>(null);
  const isMounted = useIsClient();

  const { copiedKey, failedKey, handleCopy } = useCopyFeedback();
  const bizDir = useBusinessDirectory(businesses);
  const userDir = useUserDirectory(users);
  const claims = useClaimActions();
  const manageSub = useManageSubscription({ startTransition: claims.startTransition });
  const proof = useProofViewer();

  const handleEditIdentityForBusiness = (businessId: string) => {
    const biz = businesses.find((b) => b.id === businessId);
    if (biz) {
      setIdentityBusiness(biz);
    }
  };

  const handleTabChange = (tab: AdminTab) => {
    setActiveTab(tab);
    claims.setClaimActionError(null);
  };

  const handleExportCsv = () => {
    downloadBusinessesCsv(bizDir.filteredBusinesses);
  };

  return (
    <div className="space-y-4">
      {/* 1. Sleek Command Header */}
      <ConsoleHeader
        isPending={claims.isPending}
        onRefresh={() => {
          claims.startTransition(() => {
            router.refresh();
          });
        }}
        onExportCsv={handleExportCsv}
        onViewPending={() => handleTabChange('pending')}
        pendingCount={pendingRequests.length}
      />

      {/* 2. Executive KPI Cards Grid */}
      <KpiCards
        stats={stats}
        pendingCount={pendingRequests.length}
        onSelectPendingTab={() => handleTabChange('pending')}
      />

      {/* 3. Modern Segmented Tab Navigation */}
      <TabNav
        activeTab={activeTab}
        onSelectTab={handleTabChange}
        pendingCount={pendingRequests.length}
        businessesCount={businesses.length}
        usersCount={users.length}
      />

      {claimActionErrorBanner(claims.claimActionError)}

      {failedKey && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs font-semibold text-destructive">
          Couldn&apos;t copy: your browser blocked the clipboard. Select the text and copy it by hand.
        </p>
      )}

      {/* 4. TAB CONTENT */}

      {/* TAB 1: OVERVIEW & ANALYTICS */}
      {activeTab === 'overview' && (
        <OverviewTab
          stats={stats}
          upiConfig={upiConfig}
          payeeConfigIssue={payeeConfigIssue}
          isMounted={isMounted}
          copiedKey={copiedKey}
          onCopy={handleCopy}
          onSelectTab={handleTabChange}
        />
      )}

      {/* TAB 2: PENDING CLAIMS VERIFICATION QUEUE */}
      {activeTab === 'pending' && (
        <PendingClaimsTab
          pendingRequests={pendingRequests}
          isPending={claims.isPending}
          copiedKey={copiedKey}
          onCopy={handleCopy}
          onOpenProof={proof.openProof}
          onApprove={claims.handleApprove}
          onReject={claims.setRejectingClaim}
        />
      )}

      {/* TAB 3: BUSINESSES DIRECTORY */}
      {activeTab === 'businesses' && (
        <BusinessesTab
          totalBusinessesCount={businesses.length}
          filteredBusinesses={bizDir.filteredBusinesses}
          paginatedBusinesses={bizDir.paginatedBusinesses}
          bizSearch={bizDir.bizSearch}
          bizStatusFilter={bizDir.bizStatusFilter}
          totalBizPages={bizDir.totalBizPages}
          safeBizPage={bizDir.safeBizPage}
          copiedKey={copiedKey}
          onCopy={handleCopy}
          onChangeBizSearch={bizDir.changeBizSearch}
          onChangeBizStatusFilter={bizDir.changeBizStatusFilter}
          onToggleBizSort={bizDir.toggleBizSort}
          onSetBizPage={bizDir.setBizPage}
          onExportCsv={handleExportCsv}
          onOpenManageBiz={manageSub.handleOpenManageBiz}
        />
      )}

      {/* TAB 4: PLATFORM USERS */}
      {activeTab === 'users' && (
        <UsersTab
          totalUsersCount={users.length}
          filteredUsers={userDir.filteredUsers}
          paginatedUsers={userDir.paginatedUsers}
          userSearch={userDir.userSearch}
          roleFilterOptions={userDir.roleFilterOptions}
          effectiveRoleFilter={userDir.effectiveRoleFilter}
          totalUserPages={userDir.totalUserPages}
          safeUserPage={userDir.safeUserPage}
          copiedKey={copiedKey}
          onCopy={handleCopy}
          onChangeUserSearch={userDir.changeUserSearch}
          onChangeUserRoleFilter={userDir.changeUserRoleFilter}
          onSetUserPage={userDir.setUserPage}
          onEditIdentity={handleEditIdentityForBusiness}
        />
      )}

      {/* TAB 5: GATEWAYS & SETTINGS */}
      {activeTab === 'settings' && (
        <SettingsTab
          payeeMissing={payeeMissing}
          upiConfig={upiConfig}
          payeeConfigIssue={payeeConfigIssue}
          copiedKey={copiedKey}
          onCopy={handleCopy}
          isPending={claims.isPending}
          startTransition={claims.startTransition}
        />
      )}

      {/* ========================================================================= */}
      {/* MODAL 1: REJECT CLAIM DIALOG */}
      {/* ========================================================================= */}
      {claims.rejectingClaim && (
        <RejectClaimDialog
          rejectingClaim={claims.rejectingClaim}
          onClose={() => claims.setRejectingClaim(null)}
          isPending={claims.isPending}
          startTransition={claims.startTransition}
        />
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: MANAGE BUSINESS SUBSCRIPTION & HISTORICAL LEDGER */}
      {/* ========================================================================= */}
      {manageSub.selectedBiz && (
        <ManageSubscriptionDialog
          selectedBiz={manageSub.selectedBiz}
          onClose={() => manageSub.setSelectedBiz(null)}
          isPending={claims.isPending}
          bizHistory={manageSub.bizHistory}
          bizHistoryPage={manageSub.bizHistoryPage}
          loadingHistory={manageSub.loadingHistory}
          overridePlan={manageSub.overridePlan}
          overrideStatus={manageSub.overrideStatus}
          overrideEndsAt={manageSub.overrideEndsAt}
          overrideReason={manageSub.overrideReason}
          onChangeReason={manageSub.setOverrideReason}
          overrideError={manageSub.overrideError}
          isSaveDisabled={manageSub.isSaveDisabled}
          onChangePlan={manageSub.setOverridePlan}
          onChangeStatus={manageSub.setOverrideStatus}
          onChangeEndsAt={manageSub.changeEndsAt}
          onSetPresetDate={manageSub.handleSetPresetDate}
          onSetGracePeriod={manageSub.handleSetGracePeriod}
          onSaveOverride={manageSub.handleSaveOverride}
          onSetBizHistoryPage={manageSub.setBizHistoryPage}
          onViewProof={(requestId, businessName, utr) =>
            proof.openProof({ id: requestId, businessName, paymentReference: utr })
          }
          onCopy={handleCopy}
          copiedKey={copiedKey}
        />
      )}

      {/* ========================================================================= */}
      {/* MODAL 2B: BUSINESS IDENTITY (GSTIN / STATE) CORRECTION DIALOG */}
      {/* ========================================================================= */}
      {identityBusiness && (
        <BusinessIdentityDialog
          business={{
            id: identityBusiness.id,
            legalName: identityBusiness.legalName,
            gstin: identityBusiness.gstin,
            stateCode: identityBusiness.stateCode,
            panNeedsCorrection: identityBusiness.panNeedsCorrection,
          }}
          open={!!identityBusiness}
          onOpenChange={(open) => {
            if (!open) setIdentityBusiness(null);
          }}
          onSaved={() => {
            setIdentityBusiness(null);
            claims.startTransition(() => {
              router.refresh();
            });
          }}
        />
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: SCREENSHOT LIGHTBOX MODAL (SEC-003) */}
      {/* ========================================================================= */}
      {proof.proofViewer && (
        <ProofLightbox
          proofViewer={proof.proofViewer}
          onClose={proof.closeProof}
          onRetry={proof.openProof}
          onImageError={() => {
            proof.setProofViewer((current) => {
              if (!current || current.status !== 'ready' || current.requestId !== proof.proofViewer?.requestId) return current;
              return {
                ...current,
                status: 'error',
                message: 'This secure link has expired or could not be loaded. Click Try again to load a fresh one.',
              };
            });
          }}
        />
      )}

      {/* Approve Claim Confirmation Dialog */}
      <ConfirmDialog
        open={!!claims.approvingClaimId}
        onOpenChange={(open) => {
          if (!open) claims.setApprovingClaimId(null);
        }}
        title="Approve payment claim?"
        category="money"
        icon={BadgeCheck}
        description="Approve this manual payment claim and activate the subscription immediately?"
        confirmLabel="Approve claim"
        onConfirm={claims.handleConfirmApprove}
      />
    </div>
  );
}

function claimActionErrorBanner(error: string | null) {
  if (!error) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-lg bg-destructive/10 border border-destructive/20 p-4 text-sm text-destructive font-medium animate-shake"
    >
      <AlertCircle className="size-5 shrink-0 mt-0.5" />
      <span>{error}</span>
    </div>
  );
}
