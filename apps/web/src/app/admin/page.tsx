'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Banknote, CheckCircle2, ShieldAlert, Users } from 'lucide-react';
import { apiFetch, formatDateTime, formatKobo } from '@/lib/api-client';
import { AdminShell } from '@/components/layouts/AdminShell';
import { Button, Card, ErrorBanner, LoadingSkeleton, StatCard, StatusBadge } from '@/components/ui/primitives';

interface AdminOverviewDto {
  totalUsers: number;
  totalVerifiedUsers: number;
  totalUnverifiedUsers: number;
  totalKycApprovedUsers: number;
  totalActiveSalaryAccounts: number;
  totalConfirmedSalaryMinor: string;
  totalSalaryReceipts: number;
  latestReconciliation: {
    id: string;
    checkedWallets: number;
    checkedTransfers: number;
    mismatchCount: number;
    status: string;
    createdAt: string;
  } | null;
}

function AdminOverviewContent() {
  const [data, setData] = useState<AdminOverviewDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<AdminOverviewDto>('/api/admin/overview');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingSkeleton rows={4} />;
  if (error || !data) return <ErrorBanner message={error ?? 'Failed to load overview'} onRetry={load} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-ink">Platform Overview</h2>
          <p className="text-sm text-ink-muted">Authoritative user, KYC, salary, and reconciliation metrics.</p>
        </div>
        <Link href="/admin/payin">
          <Button>
            <Banknote className="h-4 w-4" />
            Sandbox Salary Pay-In
          </Button>
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Registered Customers" value={String(data.totalUsers)} icon={<Users className="h-5 w-5" />} />
        <StatCard
          label="Email Verified"
          value={String(data.totalVerifiedUsers)}
          subtext={`Unverified: ${data.totalUnverifiedUsers}`}
          icon={<CheckCircle2 className="h-5 w-5" />}
        />
        <StatCard
          label="KYC Approved / Active Accts"
          value={`${data.totalKycApprovedUsers} / ${data.totalActiveSalaryAccounts}`}
          icon={<ShieldAlert className="h-5 w-5" />}
        />
        <StatCard
          label="Total Confirmed Salary"
          value={formatKobo(data.totalConfirmedSalaryMinor)}
          subtext={`${data.totalSalaryReceipts} receipt(s)`}
          icon={<Banknote className="h-5 w-5" />}
        />
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-ink">Latest Provider Reconciliation</h3>
          {data.latestReconciliation && <StatusBadge status={data.latestReconciliation.status} />}
        </div>
        {data.latestReconciliation ? (
          <p className="mt-2 text-sm text-ink-muted">
            Checked {data.latestReconciliation.checkedWallets} wallet(s) and {data.latestReconciliation.checkedTransfers}{' '}
            transfer(s) · Mismatches: <strong>{data.latestReconciliation.mismatchCount}</strong> ·{' '}
            {formatDateTime(data.latestReconciliation.createdAt)}
          </p>
        ) : (
          <p className="mt-2 text-sm text-ink-subtle">No reconciliation runs recorded yet.</p>
        )}
      </Card>
    </div>
  );
}

export default function AdminDashboardPage() {
  return (
    <AdminShell title="Admin Overview">
      <AdminOverviewContent />
    </AdminShell>
  );
}
