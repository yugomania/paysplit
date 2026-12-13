'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { apiFetch, formatDateTime, formatKobo } from '@/lib/api-client';
import { AppShell } from '@/components/layouts/AppShell';
import {
  Button,
  Card,
  ConfirmDialog,
  ErrorBanner,
  Input,
  LoadingSkeleton,
  StatusBadge,
} from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

interface BeneficiaryDetailDto {
  beneficiary: {
    id: string;
    name: string;
    category: string;
    bankCode: string;
    bankName: string;
    maskedAccountNumber: string;
    accountName: string;
    narration: string | null;
  };
  linkedRule: {
    id: string;
    name: string;
    method: string;
    value: string;
    priority: number;
    status: string;
  } | null;
  transfers: Array<{
    id: string;
    reference: string;
    amountMinor: string;
    feeMinor: string;
    status: string;
    failureReason: string | null;
    createdAt: string;
  }>;
}

function BeneficiaryDetailContent() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { toast } = useToast();

  const [data, setData] = useState<BeneficiaryDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [narration, setNarration] = useState('');
  const [saving, setSaving] = useState(false);

  const [delOpen, setDelOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<BeneficiaryDetailDto>(`/api/beneficiaries/${params.id}`);
      setData(res);
      setName(res.beneficiary.name);
      setNarration(res.beneficiary.narration ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load beneficiary');
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch(`/api/beneficiaries/${params.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name, narration: narration.trim() || null }),
      });
      toast('success', 'Beneficiary updated.');
      await load();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Update failed');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    try {
      await apiFetch(`/api/beneficiaries/${params.id}`, { method: 'DELETE' });
      toast('success', 'Beneficiary removed (historical transfers preserved).');
      router.push('/beneficiaries');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Unable to delete beneficiary');
      setDelOpen(false);
    } finally {
      setDeleting(false);
    }
  }

  if (loading) return <LoadingSkeleton rows={4} />;
  if (error || !data) return <ErrorBanner message={error ?? 'Beneficiary not found'} onRetry={load} />;

  const b = data.beneficiary;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/beneficiaries" className="rounded-sm border border-surface-border bg-surface p-2 text-ink-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h2 className="text-xl font-semibold text-ink">{b.name}</h2>
            <p className="text-xs text-ink-subtle">
              {b.bankName} · {b.maskedAccountNumber} · {b.accountName}
            </p>
          </div>
        </div>
        <Button variant="danger" size="sm" onClick={() => setDelOpen(true)}>
          <Trash2 className="h-4 w-4" />
          Remove
        </Button>
      </div>

      <Card>
        <h3 className="text-base font-semibold text-ink">Edit Beneficiary</h3>
        <form onSubmit={handleUpdate} className="mt-4 grid gap-4 sm:grid-cols-2">
          <Input label="Label" required value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="Narration" value={narration} onChange={(e) => setNarration(e.target.value)} />
          <div className="sm:col-span-2 flex justify-end">
            <Button type="submit" loading={saving}>
              Save Changes
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-ink">Linked Split Rule</h3>
          {data.linkedRule ? (
            <Link href={`/rules/${data.linkedRule.id}`} className="text-xs font-medium text-brand-600 hover:underline">
              Configure rule →
            </Link>
          ) : (
            <Link href={`/rules?destinationType=BENEFICIARY&destinationId=${b.id}`} className="text-xs font-medium text-brand-600 hover:underline">
              Create split rule →
            </Link>
          )}
        </div>
        {data.linkedRule ? (
          <div className="mt-3 flex items-center justify-between rounded-sm bg-surface-muted p-3 text-sm">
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
          <p className="mt-2 text-sm text-ink-muted">No split rule linked.</p>
        )}
      </Card>

      <Card>
        <h3 className="mb-3 text-base font-semibold text-ink">Transfer History</h3>
        {data.transfers.length === 0 ? (
          <p className="py-4 text-sm text-ink-subtle">No transfers sent to this beneficiary yet.</p>
        ) : (
          <div className="divide-y divide-surface-divider">
            {data.transfers.map((t) => (
              <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <div>
                  <p className="font-medium text-ink">{t.reference}</p>
                  <p className="text-xs text-ink-subtle">{formatDateTime(t.createdAt)}</p>
                  {t.failureReason && <p className="text-xs text-danger">{t.failureReason}</p>}
                </div>
                <div className="text-right">
                  <p className="tabular-nums font-semibold text-ink">{formatKobo(t.amountMinor)}</p>
                  <StatusBadge status={t.status} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={delOpen}
        onOpenChange={setDelOpen}
        title="Remove Beneficiary"
        description="Removing this beneficiary deletes any linked split rule while preserving historical transfer records."
        confirmLabel="Remove Beneficiary"
        danger
        loading={deleting}
        onConfirm={handleDelete}
      />
    </div>
  );
}

export default function BeneficiaryDetailPage() {
  return (
    <AppShell title="Beneficiary Details">
      <BeneficiaryDetailContent />
    </AppShell>
  );
}
