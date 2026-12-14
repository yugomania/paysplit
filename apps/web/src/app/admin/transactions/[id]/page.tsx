'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { apiFetch, formatDateTime, formatKobo } from '@/lib/api-client';
import { AdminShell } from '@/components/layouts/AdminShell';
import { Button, Card, ErrorBanner, LoadingSkeleton, StatCard, StatusBadge } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

interface AdminTxDetailDto {
  transaction: { id: string; providerTxRef: string; netMinor: string; status: string; createdAt: string };
  user: { id: string; email: string; name: string } | null;
  execution: { id: string; trigger: string; totalAllocatedMinor: string; remainingMinor: string; status: string } | null;
  items: Array<{
    id: string;
    ruleName: string;
    ruleMethod: string | null;
    ruleValue: string | null;
    ruleStatus: string | null;
    destinationType: string;
    destinationLabel: string;
    destinationMaskedDetail: string | null;
    priority: number;
    requestedMinor: string;
    actualMinor: string;
    status: string;
    reason: string | null;
    transfer: { providerTransferId: string | null; reference: string; status: string; failureReason: string | null } | null;
  }>;
}

function PaystackTestStatus({ reference, refresh }: { reference: string; refresh: () => Promise<void> }) {
  const [needsOtp, setNeedsOtp] = useState(false);
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  async function verify(finalize: boolean) {
    setBusy(true);
    try {
      const res = await apiFetch<{otpRequired: boolean; status: string}>(`/api/admin/transfers/${reference}/verify`, {
        method: 'POST', body: JSON.stringify(finalize ? { otp } : {}),
      });
      setNeedsOtp(res.otpRequired);
      toast('success', res.otpRequired ? 'Paystack requires an OTP.' : 'Paystack test status: ' + res.status);
      await refresh();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Could not verify transfer');
    } finally {
      setBusy(false);
      setOtp('');
    }
  }
  return <div className="flex flex-wrap items-center gap-2">
    <Button disabled={busy} onClick={() => void verify(false)}>Check Paystack test status</Button>
    {needsOtp && <>
      <input type="password" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
        aria-label="Paystack test OTP" placeholder="Test OTP" className="w-28 rounded border p-2"
        value={otp} onChange={e => setOtp(e.target.value)} />
      <Button disabled={busy || !/^\d{6}$/.test(otp)} onClick={() => void verify(true)}>Approve test payout</Button>
    </>}
  </div>;
}

function AdminTransactionDetailContent() {
  const params = useParams<{ id: string }>();
  const { toast } = useToast();
  const [data, setData] = useState<AdminTxDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [simulatingRef, setSimulatingRef] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<AdminTxDetailDto>(`/api/admin/transactions/${params.id}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load transaction details');
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSimulateOutcome(reference: string, outcome: 'SUCCEEDED' | 'FAILED' | 'REVERSED') {
    setSimulatingRef(reference);
    try {
      await apiFetch(`/api/admin/transfers/${encodeURIComponent(reference)}/simulate`, {
        method: 'POST',
        body: JSON.stringify({ outcome }),
      });
      toast('success', `Transfer ${reference} simulated as ${outcome}.`);
      await load();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Unable to simulate transfer outcome');
    } finally {
      setSimulatingRef(null);
    }
  }

  if (loading) return <LoadingSkeleton rows={4} />;
  if (error || !data) return <ErrorBanner message={error ?? 'Transaction not found'} onRetry={load} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/admin/transactions" className="rounded-sm border border-surface-border bg-surface p-2 text-ink-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h2 className="text-xl font-semibold text-ink">
              {data.user?.name ?? 'User'} ({data.user?.email ?? ''})
            </h2>
            <p className="font-mono text-xs text-ink-subtle">
              Ref: {data.transaction.providerTxRef} · {formatDateTime(data.transaction.createdAt)}
            </p>
          </div>
        </div>
        <StatusBadge status={data.execution?.status ?? data.transaction.status} />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Confirmed Salary" value={formatKobo(data.transaction.netMinor)} />
        <StatCard label="Total Allocated" value={formatKobo(data.execution?.totalAllocatedMinor ?? '0')} />
        <StatCard label="Remaining" value={formatKobo(data.execution?.remainingMinor ?? data.transaction.netMinor)} />
      </div>

      <Card>
        <h3 className="mb-3 text-base font-semibold text-ink">Allocation Outcomes</h3>
        {data.items.length === 0 ? (
          <p className="text-sm text-ink-subtle">No split rules executed for this salary receipt.</p>
        ) : (
          <div className="divide-y divide-surface-divider text-sm">
            {data.items.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <p className="font-semibold text-ink">
                    P{item.priority} · {item.ruleName} → {item.destinationLabel}
                  </p>
                  <p className="text-xs text-ink-subtle">
                    {item.destinationMaskedDetail ?? item.destinationType}
                    {item.ruleMethod && item.ruleValue
                      ? ` · Rule: ${item.ruleMethod === 'FIXED' ? formatKobo(item.ruleValue) : `${Number(item.ruleValue) / 100}%`}${item.ruleStatus ? ` (${item.ruleStatus})` : ''}`
                      : ''}
                    {' '}· Requested {formatKobo(item.requestedMinor)}
                    {item.transfer ? ` · Transfer ${item.transfer.reference}` : ''}
                  </p>
                  {item.reason && <p className="text-xs text-danger">{item.reason}</p>}
                </div>
                <div className="text-right space-y-1.5">
                  <p className="tabular-nums font-semibold text-ink">{formatKobo(item.actualMinor)}</p>
                  <StatusBadge status={item.status} />
                  {item.transfer?.reference.startsWith('pszen_') && (
                    <div>
                      {item.transfer.failureReason && <p className="text-sm text-danger">{item.transfer.failureReason}</p>}
                      <PaystackTestStatus reference={item.transfer.reference} refresh={load} />
                    </div>
                  )}
                  {item.transfer && item.transfer.providerTransferId?.startsWith('sim_trf_') && process.env.NODE_ENV !== 'production' && (
                    <div className="flex flex-wrap justify-end gap-1.5 pt-1">
                      {item.transfer.status !== 'SUCCEEDED' && item.transfer.status !== 'REVERSED' && (
                        <Button
                          size="sm"
                          variant="outline"
                          loading={simulatingRef === item.transfer.reference}
                          onClick={() => void handleSimulateOutcome(item.transfer!.reference, 'SUCCEEDED')}
                        >
                          Sim Succeed
                        </Button>
                      )}
                      {item.transfer.status === 'PENDING' && (
                        <Button
                          size="sm"
                          variant="outline"
                          loading={simulatingRef === item.transfer.reference}
                          onClick={() => void handleSimulateOutcome(item.transfer!.reference, 'FAILED')}
                        >
                          Sim Fail
                        </Button>
                      )}
                      {item.transfer.status === 'SUCCEEDED' && (
                        <Button
                          size="sm"
                          variant="outline"
                          loading={simulatingRef === item.transfer.reference}
                          onClick={() => void handleSimulateOutcome(item.transfer!.reference, 'REVERSED')}
                        >
                          Sim Reverse
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

export default function AdminTransactionDetailPage() {
  return (
    <AdminShell title="Salary Transaction Inspection">
      <AdminTransactionDetailContent />
    </AdminShell>
  );
}
