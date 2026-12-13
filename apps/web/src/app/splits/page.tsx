'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { History } from 'lucide-react';
import { apiFetch, formatDateTime, formatKobo } from '@/lib/api-client';
import { AppShell } from '@/components/layouts/AppShell';
import { Card, EmptyState, ErrorBanner, LoadingSkeleton, StatusBadge } from '@/components/ui/primitives';

interface SplitSummaryDto {
  id: string;
  executionReference: string;
  trigger: 'AUTOMATIC' | 'MANUAL';
  salaryAmountMinor: string;
  totalAllocatedMinor: string;
  walletAllocatedMinor: string;
  beneficiaryTransferredMinor: string;
  pendingMinor: string;
  remainingMinor: string;
  status: string;
  createdAt: string;
}

function SplitsContent() {
  const [rows, setRows] = useState<SplitSummaryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<SplitSummaryDto[]>('/api/splits');
      setRows(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load split history');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingSkeleton rows={4} />;
  if (error) return <ErrorBanner message={error} onRetry={load} />;

  return (
    <div className="space-y-4">
      {rows.length === 0 ? (
        <EmptyState
          title="No split executions yet"
          description="Automatic splits run when a salary credit is confirmed, or you can run a manual split from the Dashboard."
          icon={<History className="h-6 w-6" />}
        />
      ) : (
        <div className="space-y-3">
          {rows.map((e) => (
            <Link key={e.id} href={`/splits/${e.id}`}>
              <Card className="transition-colors hover:border-brand-500/50">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-ink">
                      {e.trigger} Split · Salary Base {formatKobo(e.salaryAmountMinor)}
                    </p>
                    <p className="text-xs text-ink-subtle">{formatDateTime(e.createdAt)}</p>
                  </div>
                  <StatusBadge status={e.status} />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 border-t border-surface-divider pt-3 text-xs sm:grid-cols-4">
                  <div>
                    <span className="text-ink-subtle">Wallets</span>
                    <p className="tabular-nums font-semibold text-ink">{formatKobo(e.walletAllocatedMinor)}</p>
                  </div>
                  <div>
                    <span className="text-ink-subtle">Beneficiaries</span>
                    <p className="tabular-nums font-semibold text-ink">{formatKobo(e.beneficiaryTransferredMinor)}</p>
                  </div>
                  <div>
                    <span className="text-ink-subtle">Pending</span>
                    <p className="tabular-nums font-semibold text-ink">{formatKobo(e.pendingMinor)}</p>
                  </div>
                  <div>
                    <span className="text-ink-subtle">Remaining</span>
                    <p className="tabular-nums font-semibold text-ink">{formatKobo(e.remainingMinor)}</p>
                  </div>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export default function SplitsPage() {
  return (
    <AppShell title="Split Execution History">
      <SplitsContent />
    </AppShell>
  );
}
