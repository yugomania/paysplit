'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { apiFetch, formatDateTime, formatKobo } from '@/lib/api-client';
import { AdminShell } from '@/components/layouts/AdminShell';
import { Card, ErrorBanner, LoadingSkeleton, StatCard, StatusBadge } from '@/components/ui/primitives';

interface AdminUserDetailDto {
  user: { id: string; email: string; firstName: string; lastName: string; phone: string | null; emailVerifiedAt: string | null };
  kyc: { status: string; provider: string; idType: string | null; maskedId: string | null } | null;
  salaryAccount: { providerWalletRef: string; status: string } | null;
  payinEligible: boolean;
  ineligibilityReason: string | null;
  balances: { salaryAvailableMinor: string; inFlightMinor: string; totalWalletsMinor: string };
  salaryCredits: Array<{ id: string; providerTxRef: string; amountMinor: string; netMinor: string; status: string; createdAt: string }>;
  wallets: Array<{ id: string; name: string; category: string; availableMinor: string }>;
  beneficiaries: Array<{ id: string; name: string; bankName: string; maskedAccountNumber: string }>;
  splitRules: Array<{ id: string; name: string; destinationType: string; method: string; value: string; priority: number; status: string }>;
  splitExecutions: Array<{ id: string; trigger: string; salaryAmountMinor: string; totalAllocatedMinor: string; status: string; createdAt: string }>;
}

function AdminUserDetailContent() {
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<AdminUserDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<AdminUserDetailDto>(`/api/admin/users/${params.id}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load user details');
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingSkeleton rows={4} />;
  if (error || !data) return <ErrorBanner message={error ?? 'User not found'} onRetry={load} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/admin/users" className="rounded-sm border border-surface-border bg-surface p-2 text-ink-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h2 className="text-xl font-semibold text-ink">
              {data.user.firstName} {data.user.lastName}
            </h2>
            <p className="text-xs text-ink-subtle">
              {data.user.email} · {data.user.phone ?? 'No phone'} · KYC: {data.kyc?.maskedId ?? 'N/A'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={data.user.emailVerifiedAt ? 'EMAIL_VERIFIED' : 'UNVERIFIED'} />
          <StatusBadge status={data.kyc?.status ?? 'NOT_STARTED'} />
          <StatusBadge status={data.salaryAccount?.status ?? 'NOT_PROVISIONED'} />
          <StatusBadge status={data.payinEligible ? 'ELIGIBLE' : 'INELIGIBLE'} />
        </div>
      </div>

      {!data.payinEligible && data.ineligibilityReason && <ErrorBanner message={`Ineligible for pay-in: ${data.ineligibilityReason}`} />}

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Salary Balance" value={formatKobo(data.balances.salaryAvailableMinor)} />
        <StatCard label="In-Flight" value={formatKobo(data.balances.inFlightMinor)} />
        <StatCard label="Total Wallets" value={formatKobo(data.balances.totalWalletsMinor)} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h3 className="mb-3 text-base font-semibold text-ink">Wallets ({data.wallets.length})</h3>
          {data.wallets.length === 0 ? (
            <p className="text-sm text-ink-subtle">None</p>
          ) : (
            <div className="divide-y divide-surface-divider text-sm">
              {data.wallets.map((w) => (
                <div key={w.id} className="flex justify-between py-2">
                  <span>{w.name} ({w.category})</span>
                  <span className="tabular-nums font-semibold">{formatKobo(w.availableMinor)}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card>
          <h3 className="mb-3 text-base font-semibold text-ink">Beneficiaries ({data.beneficiaries.length})</h3>
          {data.beneficiaries.length === 0 ? (
            <p className="text-sm text-ink-subtle">None</p>
          ) : (
            <div className="divide-y divide-surface-divider text-sm">
              {data.beneficiaries.map((b) => (
                <div key={b.id} className="flex justify-between py-2">
                  <span>{b.name}</span>
                  <span className="text-xs text-ink-muted">{b.bankName} {b.maskedAccountNumber}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Card>
        <h3 className="mb-3 text-base font-semibold text-ink">Split Rules ({data.splitRules.length})</h3>
        <div className="divide-y divide-surface-divider text-sm">
          {data.splitRules.map((r) => (
            <div key={r.id} className="flex items-center justify-between py-2.5">
              <span>
                P{r.priority} · {r.name} ({r.destinationType}) ·{' '}
                {r.method === 'FIXED' ? formatKobo(r.value) : `${Number(r.value) / 100}%`}
              </span>
              <StatusBadge status={r.status} />
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <h3 className="mb-3 text-base font-semibold text-ink">Salary Payment History ({data.salaryCredits.length})</h3>
        {data.salaryCredits.length === 0 ? (
          <p className="text-sm text-ink-subtle">No salary receipts recorded.</p>
        ) : (
          <div className="divide-y divide-surface-divider text-sm">
            {data.salaryCredits.map((c) => (
              <div key={c.id} className="flex items-center justify-between py-2.5">
                <div>
                  <Link href={`/admin/transactions/${c.id}`} className="font-mono text-xs font-semibold text-brand-600 hover:underline">
                    {c.providerTxRef}
                  </Link>
                  <p className="text-xs text-ink-subtle">{formatDateTime(c.createdAt)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="tabular-nums font-semibold">{formatKobo(c.netMinor)}</span>
                  <StatusBadge status={c.status} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <h3 className="mb-3 text-base font-semibold text-ink">Split Executions ({data.splitExecutions.length})</h3>
        <div className="divide-y divide-surface-divider text-sm">
          {data.splitExecutions.map((e) => (
            <div key={e.id} className="flex items-center justify-between py-2.5">
              <div>
                <p className="font-medium">{e.trigger} · {formatKobo(e.salaryAmountMinor)} (Allocated {formatKobo(e.totalAllocatedMinor)})</p>
                <p className="text-xs text-ink-subtle">{formatDateTime(e.createdAt)}</p>
              </div>
              <StatusBadge status={e.status} />
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

export default function AdminUserDetailPage() {
  return (
    <AdminShell title="User Inspection">
      <AdminUserDetailContent />
    </AdminShell>
  );
}
