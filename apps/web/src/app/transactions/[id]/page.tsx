'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Download } from 'lucide-react';
import { apiFetch, formatDateTime, formatKobo } from '@/lib/api-client';
import { AppShell } from '@/components/layouts/AppShell';
import { Button, Card, ErrorBanner, LoadingSkeleton, StatusBadge } from '@/components/ui/primitives';

interface TxDetailDto {
  id: string;
  reference: string;
  type: string;
  description: string;
  source: string;
  destination: string;
  amountMinor: string;
  feeMinor: string;
  currency: string;
  status: string;
  providerReference: string | null;
  executionId: string | null;
  failureReason: string | null;
  nextStep: string | null;
  createdAt: string;
}

function TransactionDetailContent() {
  const params = useParams<{ id: string }>();
  const [tx, setTx] = useState<TxDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<TxDetailDto>(`/api/transactions/${params.id}`);
      setTx(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load transaction');
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingSkeleton rows={3} />;
  if (error || !tx) return <ErrorBanner message={error ?? 'Transaction not found'} onRetry={load} />;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/transactions" className="rounded-sm border border-surface-border bg-surface p-2 text-ink-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h2 className="text-lg font-semibold text-ink">{tx.description}</h2>
            <p className="font-mono text-xs text-ink-subtle">{tx.reference}</p>
          </div>
        </div>
        {tx.status === 'SUCCEEDED' ? (
          <a href={`/api/transactions/${tx.id}/receipt`} download>
            <Button size="sm">
              <Download className="h-4 w-4" />
              Download PDF Receipt
            </Button>
          </a>
        ) : (
          <Button size="sm" variant="outline" disabled>
            Receipt Available When Succeeded
          </Button>
        )}
      </div>

      <Card>
        <div className="flex items-center justify-between border-b border-surface-divider pb-4">
          <p className="tabular-nums text-3xl font-semibold text-ink">{formatKobo(tx.amountMinor)}</p>
          <StatusBadge status={tx.status} />
        </div>

        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-ink-subtle">Type</dt>
            <dd className="font-medium text-ink">{tx.type}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-subtle">Date & Time</dt>
            <dd className="font-medium text-ink">{formatDateTime(tx.createdAt)}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-subtle">Source</dt>
            <dd className="font-medium text-ink">{tx.source}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-subtle">Destination</dt>
            <dd className="font-medium text-ink">{tx.destination}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-subtle">Fee</dt>
            <dd className="tabular-nums font-medium text-ink">{formatKobo(tx.feeMinor)}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-subtle">Provider Reference</dt>
            <dd className="font-mono text-xs text-ink">{tx.providerReference ?? 'Internal Ledger'}</dd>
          </div>
        </dl>

        {(tx.failureReason || tx.nextStep) && (
          <div className="mt-4 rounded-sm bg-surface-muted p-3 text-xs text-ink-muted">
            {tx.failureReason && <p className="font-medium text-danger">Reason: {tx.failureReason}</p>}
            {tx.nextStep && <p className="mt-1">Next step: {tx.nextStep}</p>}
          </div>
        )}
      </Card>
    </div>
  );
}

export default function TransactionDetailPage() {
  return (
    <AppShell title="Transaction Details">
      <TransactionDetailContent />
    </AppShell>
  );
}
