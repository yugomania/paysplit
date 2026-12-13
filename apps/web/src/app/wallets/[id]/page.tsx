'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, ArrowUpRight, Trash2 } from 'lucide-react';
import { apiFetch, formatDateTime, formatKobo } from '@/lib/api-client';
import { AppShell, useAuthUser } from '@/components/layouts/AppShell';
import {
  Button,
  Card,
  ConfirmDialog,
  ErrorBanner,
  Input,
  LoadingSkeleton,
  Modal,
  StatCard,
  StatusBadge,
} from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

interface WalletDetailDto {
  wallet: {
    id: string;
    name: string;
    category: string;
    targetMinor: string | null;
    description: string | null;
    availableMinor: string;
    pendingMinor: string;
    totalAllocatedMinor: string;
    totalMovedToSalaryMinor: string;
    targetProgressPercent: number | null;
  };
  linkedRule: {
    id: string;
    name: string;
    method: string;
    value: string;
    priority: number;
    status: string;
  } | null;
  recentActivity: Array<{
    id: string;
    reference: string;
    kind: string;
    description: string;
    createdAt: string;
  }>;
}

function WalletDetailContent() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuthUser();
  const { toast } = useToast();

  const [data, setData] = useState<WalletDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [moveOpen, setMoveOpen] = useState(false);
  const [moveAmount, setMoveAmount] = useState('');
  const [moving, setMoving] = useState(false);

  const [delOpen, setDelOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<WalletDetailDto>(`/api/wallets/${params.id}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load wallet');
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleMove(e: React.FormEvent) {
    e.preventDefault();
    setMoving(true);
    try {
      await apiFetch(`/api/wallets/${params.id}/move-to-salary`, {
        method: 'POST',
        body: JSON.stringify({ amountNaira: moveAmount, idempotencyKey: `ui_wts_${crypto.randomUUID()}` }),
      });
      toast('success', 'Funds moved back to your salary account.');
      setMoveOpen(false);
      setMoveAmount('');
      await load();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Move failed');
    } finally {
      setMoving(false);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    try {
      await apiFetch(`/api/wallets/${params.id}`, { method: 'DELETE' });
      toast('success', 'Wallet deleted.');
      router.push('/wallets');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Unable to delete wallet');
      setDelOpen(false);
    } finally {
      setDeleting(false);
    }
  }

  if (loading) return <LoadingSkeleton rows={4} />;
  if (error || !data) return <ErrorBanner message={error ?? 'Wallet not found'} onRetry={load} />;

  const w = data.wallet;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/wallets" className="rounded-sm border border-surface-border bg-surface p-2 text-ink-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h2 className="text-xl font-semibold text-ink">{w.name}</h2>
            <p className="text-xs text-ink-subtle">{w.category}{w.description ? ` · ${w.description}` : ''}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            disabled={user.kycStatus !== 'APPROVED' || BigInt(w.availableMinor) <= 0n}
            onClick={() => setMoveOpen(true)}
          >
            <ArrowUpRight className="h-4 w-4" />
            Move to Salary
          </Button>
          <Button variant="danger" size="sm" onClick={() => setDelOpen(true)}>
            <Trash2 className="h-4 w-4" />
            Delete
          </Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Available Balance" value={formatKobo(w.availableMinor)} subtext="Informational goal — unlocked" />
        <StatCard label="Total Allocations Received" value={formatKobo(w.totalAllocatedMinor)} />
        <StatCard label="Moved Back to Salary" value={formatKobo(w.totalMovedToSalaryMinor)} />
      </div>

      {w.targetMinor && (
        <Card>
          <div className="flex items-center justify-between text-sm">
            <span className="font-medium text-ink">Informational Target Progress</span>
            <span className="font-semibold text-brand-600">{w.targetProgressPercent ?? 0}%</span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
            <div className="h-full rounded-full bg-brand-500" style={{ width: `${w.targetProgressPercent ?? 0}%` }} />
          </div>
          <p className="mt-2 text-xs text-ink-subtle">Target: {formatKobo(w.targetMinor)}</p>
        </Card>
      )}

      <Card>
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-ink">Linked Split Rule</h3>
          {data.linkedRule ? (
            <Link href={`/rules/${data.linkedRule.id}`} className="text-xs font-medium text-brand-600 hover:underline">
              Configure rule →
            </Link>
          ) : (
            <Link href={`/rules?destinationType=WALLET&destinationId=${w.id}`} className="text-xs font-medium text-brand-600 hover:underline">
              Create split rule →
            </Link>
          )}
        </div>
        {data.linkedRule ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-sm bg-surface-muted p-3 text-sm">
            <div>
              <p className="font-medium text-ink">{data.linkedRule.name}</p>
              <p className="text-xs text-ink-subtle">
                Priority {data.linkedRule.priority} ·{' '}
                {data.linkedRule.method === 'FIXED'
                  ? formatKobo(data.linkedRule.value)
                  : `${Number(data.linkedRule.value) / 100}%`}
              </p>
            </div>
            <StatusBadge status={data.linkedRule.status} />
          </div>
        ) : (
          <p className="mt-2 text-sm text-ink-muted">No split rule is linked to this wallet yet.</p>
        )}
      </Card>

      <Card>
        <h3 className="mb-3 text-base font-semibold text-ink">Wallet Activity</h3>
        {data.recentActivity.length === 0 ? (
          <p className="py-4 text-sm text-ink-subtle">No wallet movements recorded yet.</p>
        ) : (
          <div className="divide-y divide-surface-divider">
            {data.recentActivity.map((a) => (
              <div key={a.id} className="flex items-center justify-between py-2.5 text-sm">
                <div>
                  <p className="font-medium text-ink">{a.description}</p>
                  <p className="text-xs text-ink-subtle">{a.reference}</p>
                </div>
                <span className="text-xs text-ink-subtle">{formatDateTime(a.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Modal open={moveOpen} onOpenChange={setMoveOpen} title="Move Funds to Salary Account">
        <form onSubmit={handleMove} className="space-y-4">
          <p className="text-xs text-ink-muted">Available in wallet: {formatKobo(w.availableMinor)}</p>
          <Input
            label="Amount (NGN)"
            type="number"
            min="1"
            step="0.01"
            required
            value={moveAmount}
            onChange={(e) => setMoveAmount(e.target.value)}
          />
          <div className="flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => setMoveOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={moving}>
              Move to Salary Account
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={delOpen}
        onOpenChange={setDelOpen}
        title="Delete Wallet"
        description="Are you sure you want to delete this wallet? Wallets with non-zero balances or pending transactions cannot be deleted."
        confirmLabel="Delete Wallet"
        danger
        loading={deleting}
        onConfirm={handleDelete}
      />
    </div>
  );
}

export default function WalletDetailPage() {
  return (
    <AppShell title="Wallet Details">
      <WalletDetailContent />
    </AppShell>
  );
}
