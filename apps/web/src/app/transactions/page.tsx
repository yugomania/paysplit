'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeftRight, Search } from 'lucide-react';
import { apiFetch, formatDateTime, formatKobo } from '@/lib/api-client';
import { AppShell } from '@/components/layouts/AppShell';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Input,
  LoadingSkeleton,
  Select,
  StatusBadge,
} from '@/components/ui/primitives';

interface TxItem {
  id: string;
  reference: string;
  type: string;
  description: string;
  destination: string;
  amountMinor: string;
  status: string;
  createdAt: string;
}

function TransactionsContent() {
  const [items, setItems] = useState<TxItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page), limit: '15' });
      if (q.trim()) qs.set('q', q.trim());
      if (type) qs.set('type', type);
      if (status) qs.set('status', status);
      const res = await apiFetch<{ items: TxItem[]; total: number }>(`/api/transactions?${qs.toString()}`);
      setItems(res.items);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load transactions');
    } finally {
      setLoading(false);
    }
  }, [page, q, type, status]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-5">
      <Card>
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="sm:col-span-2">
            <Input
              label="Search reference or description"
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
              placeholder="e.g. sal_ or Rent"
            />
          </div>
          <Select label="Type" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}>
            <option value="">All types</option>
            <option value="SALARY_RECEIVED">Salary Received</option>
            <option value="WALLET_ALLOCATION">Wallet Allocation</option>
            <option value="WALLET_TO_SALARY">Wallet to Salary</option>
            <option value="BENEFICIARY_TRANSFER">Beneficiary Transfer</option>
            <option value="TRANSFER_REVERSAL">Transfer Reversal</option>
          </Select>
          <Select label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            <option value="SUCCEEDED">Succeeded</option>
            <option value="PENDING">Pending</option>
            <option value="PROCESSING">Processing</option>
            <option value="UNCERTAIN">Uncertain</option>
            <option value="FAILED">Failed</option>
            <option value="REVERSED">Reversed</option>
          </Select>
        </div>
      </Card>

      {error && <ErrorBanner message={error} onRetry={load} />}

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No transactions found"
          description="Try clearing your search or filters, or check back after a salary credit."
          icon={<ArrowLeftRight className="h-6 w-6" />}
          action={
            (q || type || status) && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => { setQ(''); setType(''); setStatus(''); setPage(1); }}
              >
                <Search className="h-3.5 w-3.5" />
                Reset Filters
              </Button>
            )
          }
        />
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-surface-border bg-surface-muted text-xs text-ink-subtle">
                <tr>
                  <th className="px-4 py-3 font-medium">Description</th>
                  <th className="px-4 py-3 font-medium">Reference</th>
                  <th className="px-4 py-3 font-medium">Destination</th>
                  <th className="px-4 py-3 font-medium">Amount</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-divider">
                {items.map((t) => (
                  <tr key={t.id} className="hover:bg-surface-muted/50">
                    <td className="px-4 py-3 font-medium text-ink">
                      <Link href={`/transactions/${t.id}`} className="hover:text-brand-600">
                        {t.description}
                      </Link>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-ink-subtle">{t.reference}</td>
                    <td className="px-4 py-3 text-xs text-ink-muted">{t.destination}</td>
                    <td className="tabular-nums px-4 py-3 font-semibold text-ink">{formatKobo(t.amountMinor)}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={t.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-ink-subtle">{formatDateTime(t.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between border-t border-surface-divider px-4 py-3 text-xs text-ink-muted">
            <span>
              Showing {items.length} of {total}
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <Button size="sm" variant="outline" disabled={page * 15 >= total} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

export default function TransactionsPage() {
  return (
    <AppShell title="Transaction History">
      <TransactionsContent />
    </AppShell>
  );
}
