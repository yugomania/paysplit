'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { apiFetch, formatDateTime, formatKobo } from '@/lib/api-client';
import { AppShell } from '@/components/layouts/AppShell';
import { Card, ErrorBanner, LoadingSkeleton, StatCard, StatusBadge } from '@/components/ui/primitives';

interface SplitDetailDto {
  execution: {
    id: string;
    executionReference: string;
    trigger: string;
    salaryAmountMinor: string;
    totalAllocatedMinor: string;
    walletAllocatedMinor: string;
    beneficiaryTransferredMinor: string;
    pendingMinor: string;
    remainingMinor: string;
    status: string;
    createdAt: string;
  };
  items: Array<{
    id: string;
    ruleName: string;
    destinationType: string;
    destinationLabel: string;
    priority: number;
    requestedMinor: string;
    actualMinor: string;
    feeMinor: string;
    status: string;
    reason: string | null;
    ledgerTxReference: string | null;
    transferReference: string | null;
  }>;
}

function SplitDetailContent() {
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<SplitDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<SplitDetailDto>(`/api/splits/${params.id}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load split details');
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingSkeleton rows={4} />;
  if (error || !data) return <ErrorBanner message={error ?? 'Execution not found'} onRetry={load} />;

  const e = data.execution;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/splits" className="rounded-sm border border-surface-border bg-surface p-2 text-ink-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h2 className="text-xl font-semibold text-ink">{e.trigger} Split Breakdown</h2>
            <p className="text-xs text-ink-subtle">
              Ref: {e.executionReference} · {formatDateTime(e.createdAt)}
            </p>
          </div>
        </div>
        <StatusBadge status={e.status} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Salary Amount" value={formatKobo(e.salaryAmountMinor)} />
        <StatCard label="Allocated to Wallets" value={formatKobo(e.walletAllocatedMinor)} />
        <StatCard label="Transferred to Beneficiaries" value={formatKobo(e.beneficiaryTransferredMinor)} />
        <StatCard label="Remaining in Salary Account" value={formatKobo(e.remainingMinor)} />
      </div>

      <Card>
        <h3 className="mb-3 text-base font-semibold text-ink">Rule Allocation Outcomes</h3>
        <div className="divide-y divide-surface-divider">
          {data.items.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <div className="space-y-0.5">
                <p className="font-semibold text-ink">
                  P{item.priority} · {item.ruleName} → {item.destinationLabel} ({item.destinationType})
                </p>
                <p className="text-xs text-ink-subtle">
                  Requested: {formatKobo(item.requestedMinor)} · Actual: {formatKobo(item.actualMinor)}
                  {item.transferReference ? ` · Transfer Ref: ${item.transferReference}` : ''}
                  {item.ledgerTxReference ? ` · Ledger Ref: ${item.ledgerTxReference}` : ''}
                </p>
                {item.reason && <p className="text-xs text-danger">{item.reason}</p>}
              </div>
              <StatusBadge status={item.status} />
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

export default function SplitDetailPage() {
  return (
    <AppShell title="Split Execution Details">
      <SplitDetailContent />
    </AppShell>
  );
}
