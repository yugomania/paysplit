'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { apiFetch, formatDateTime, formatKobo } from '@/lib/api-client';
import { AppShell } from '@/components/layouts/AppShell';
import { Button, Card, ErrorBanner, Input, LoadingSkeleton, StatCard, StatusBadge } from '@/components/ui/primitives';

interface StatementDto {
  from: string;
  to: string;
  openingBalanceMinor: string;
  totalCreditsMinor: string;
  totalDebitsMinor: string;
  closingBalanceMinor: string;
  postedMovements: Array<{
    date: string;
    reference: string;
    kind: string;
    description: string;
    creditMinor: string;
    debitMinor: string;
    status: string;
  }>;
  pendingOrFailedTransfers: Array<{
    date: string;
    reference: string;
    description: string;
    amountMinor: string;
    status: string;
    failureReason: string | null;
  }>;
}

function StatementsContent() {
  const now = new Date();
  const firstOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);

  const [from, setFrom] = useState(firstOfMonth);
  const [to, setTo] = useState(today);
  const [stmt, setStmt] = useState<StatementDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fromIso = `${from}T00:00:00.000Z`;
  const toIso = `${to}T23:59:59.999Z`;

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<StatementDto>(
        `/api/statements?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}&format=json`,
      );
      setStmt(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate statement');
    } finally {
      setLoading(false);
    }
  }, [fromIso, toIso]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <Input label="From date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input label="To date" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            <Button variant="outline" onClick={load}>
              Refresh
            </Button>
          </div>
          <div className="flex gap-2">
            <a href={`/api/statements?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}&format=csv`} download>
              <Button variant="outline" size="sm">
                <Download className="h-4 w-4" />
                Download CSV
              </Button>
            </a>
            <a href={`/api/statements?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}&format=pdf`} download>
              <Button size="sm">
                <Download className="h-4 w-4" />
                Download PDF
              </Button>
            </a>
          </div>
        </div>
      </Card>

      {error && <ErrorBanner message={error} onRetry={load} />}

      {loading || !stmt ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Opening Balance" value={formatKobo(stmt.openingBalanceMinor)} />
            <StatCard label="Posted Credits" value={formatKobo(stmt.totalCreditsMinor)} />
            <StatCard label="Posted Debits" value={formatKobo(stmt.totalDebitsMinor)} />
            <StatCard label="Closing Balance" value={formatKobo(stmt.closingBalanceMinor)} subtext="Reconciled with ledger" />
          </div>

          <Card className="overflow-hidden p-0">
            <div className="border-b border-surface-border px-4 py-3">
              <h3 className="text-sm font-semibold text-ink">Posted Ledger Movements ({stmt.postedMovements.length})</h3>
            </div>
            {stmt.postedMovements.length === 0 ? (
              <p className="p-6 text-center text-sm text-ink-subtle">No posted movements in this period.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-surface-border bg-surface-muted text-xs text-ink-subtle">
                    <tr>
                      <th className="px-4 py-2.5">Date</th>
                      <th className="px-4 py-2.5">Reference</th>
                      <th className="px-4 py-2.5">Description</th>
                      <th className="px-4 py-2.5">Credit</th>
                      <th className="px-4 py-2.5">Debit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-divider">
                    {stmt.postedMovements.map((m) => (
                      <tr key={`${m.reference}-${m.kind}`}>
                        <td className="px-4 py-2.5 text-xs text-ink-subtle">{formatDateTime(m.date)}</td>
                        <td className="px-4 py-2.5 font-mono text-xs text-ink-muted">{m.reference}</td>
                        <td className="px-4 py-2.5 text-ink">{m.description}</td>
                        <td className="tabular-nums px-4 py-2.5 text-success">
                          {BigInt(m.creditMinor) > 0n ? formatKobo(m.creditMinor) : '—'}
                        </td>
                        <td className="tabular-nums px-4 py-2.5 text-ink">
                          {BigInt(m.debitMinor) > 0n ? formatKobo(m.debitMinor) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {stmt.pendingOrFailedTransfers.length > 0 && (
            <Card>
              <h3 className="mb-3 text-sm font-semibold text-ink">
                Pending / Failed Transfers (Excluded from Posted Balance)
              </h3>
              <div className="divide-y divide-surface-divider">
                {stmt.pendingOrFailedTransfers.map((p) => (
                  <div key={p.reference} className="flex items-center justify-between py-2.5 text-sm">
                    <div>
                      <p className="font-medium text-ink">{p.reference}</p>
                      <p className="text-xs text-ink-subtle">{formatDateTime(p.date)}</p>
                    </div>
                    <div className="text-right">
                      <p className="tabular-nums font-semibold text-ink">{formatKobo(p.amountMinor)}</p>
                      <StatusBadge status={p.status} />
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

export default function StatementsPage() {
  return (
    <AppShell title="Account Statements">
      <StatementsContent />
    </AppShell>
  );
}
