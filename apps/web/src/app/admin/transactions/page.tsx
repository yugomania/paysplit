'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch, formatDateTime, formatKobo } from '@/lib/api-client';
import { AdminShell } from '@/components/layouts/AdminShell';
import { Button, Card, ErrorBanner, Input, LoadingSkeleton, Select, StatusBadge } from '@/components/ui/primitives';

interface AdminTxRow {
  id: string;
  userEmail: string;
  userName: string;
  providerTxRef: string;
  netMinor: string;
  totalAllocatedMinor: string;
  remainingMinor: string;
  executionStatus: string | null;
  creditStatus: string;
  createdAt: string;
}

function AdminTransactionsContent() {
  const [items, setItems] = useState<AdminTxRow[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page), limit: '20' });
      if (q.trim()) qs.set('q', q.trim());
      if (status) qs.set('status', status);
      const res = await apiFetch<{ items: AdminTxRow[]; total: number }>(`/api/admin/transactions?${qs.toString()}`);
      setItems(res.items);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load transactions');
    } finally {
      setLoading(false);
    }
  }, [page, q, status]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-5">
      <Card>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Input
              label="Search user email, name, or provider reference"
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
            />
          </div>
          <Select label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All</option>
            <option value="SUCCESSFUL">Successful</option>
            <option value="PARTIALLY_COMPLETED">Partially Completed</option>
            <option value="PENDING">Pending</option>
            <option value="FAILED">Failed</option>
          </Select>
        </div>
      </Card>

      {error && <ErrorBanner message={error} onRetry={load} />}

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-surface-border bg-surface-muted text-xs text-ink-subtle">
                <tr>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Provider Ref</th>
                  <th className="px-4 py-3">Net Salary</th>
                  <th className="px-4 py-3">Allocated</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-divider">
                {items.map((t) => (
                  <tr key={t.id} className="hover:bg-surface-muted/50">
                    <td className="px-4 py-3">
                      <Link href={`/admin/transactions/${t.id}`} className="font-semibold text-ink hover:text-brand-600">
                        {t.userName}
                      </Link>
                      <p className="text-xs text-ink-subtle">{t.userEmail}</p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-ink-muted">{t.providerTxRef}</td>
                    <td className="tabular-nums px-4 py-3 font-semibold text-ink">{formatKobo(t.netMinor)}</td>
                    <td className="tabular-nums px-4 py-3 text-ink">{formatKobo(t.totalAllocatedMinor)}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={t.executionStatus ?? t.creditStatus} />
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
              <Button size="sm" variant="outline" disabled={page * 20 >= total} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

export default function AdminTransactionsPage() {
  return (
    <AdminShell title="Platform Salary Transactions">
      <AdminTransactionsContent />
    </AdminShell>
  );
}
