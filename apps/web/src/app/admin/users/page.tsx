'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api-client';
import { AdminShell } from '@/components/layouts/AdminShell';
import { Button, Card, ErrorBanner, Input, LoadingSkeleton, Select, StatusBadge } from '@/components/ui/primitives';

interface AdminUserRow {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  emailVerified: boolean;
  kycStatus: string;
  salaryAccountStatus: string;
  payinEligible: boolean;
  ineligibilityReason: string | null;
}

function AdminUsersContent() {
  const [items, setItems] = useState<AdminUserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState('');
  const [eligible, setEligible] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page), limit: '20' });
      if (q.trim()) qs.set('q', q.trim());
      if (eligible) qs.set('eligible', eligible);
      const res = await apiFetch<{ items: AdminUserRow[]; total: number }>(`/api/admin/users?${qs.toString()}`);
      setItems(res.items);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load users');
    } finally {
      setLoading(false);
    }
  }, [page, q, eligible]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-5">
      <Card>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Input
              label="Search by name, email, or user ID"
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
              placeholder="ada@example.com"
            />
          </div>
          <Select label="Pay-In Eligibility" value={eligible} onChange={(e) => { setEligible(e.target.value); setPage(1); }}>
            <option value="">All users</option>
            <option value="true">Eligible only</option>
            <option value="false">Ineligible only</option>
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
                  <th className="px-4 py-3">KYC Status</th>
                  <th className="px-4 py-3">Salary Account</th>
                  <th className="px-4 py-3">Pay-In Eligibility</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-divider">
                {items.map((u) => (
                  <tr key={u.id} className="hover:bg-surface-muted/50">
                    <td className="px-4 py-3">
                      <Link href={`/admin/users/${u.id}`} className="font-semibold text-ink hover:text-brand-600">
                        {u.firstName} {u.lastName}
                      </Link>
                      <p className="text-xs text-ink-subtle">{u.email}</p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={u.kycStatus} />
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={u.salaryAccountStatus} />
                    </td>
                    <td className="px-4 py-3">
                      {u.payinEligible ? (
                        <StatusBadge status="ELIGIBLE" />
                      ) : (
                        <span className="text-xs text-danger">{u.ineligibilityReason}</span>
                      )}
                    </td>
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

export default function AdminUsersPage() {
  return (
    <AdminShell title="Manage Users">
      <AdminUsersContent />
    </AdminShell>
  );
}
