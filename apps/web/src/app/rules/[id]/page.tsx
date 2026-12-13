'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { apiFetch, formatDateTime, formatKobo } from '@/lib/api-client';
import { AppShell, useAuthUser } from '@/components/layouts/AppShell';
import {
  Button,
  Card,
  ConfirmDialog,
  ErrorBanner,
  Input,
  LoadingSkeleton,
  Select,
  StatusBadge,
} from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

interface RuleDetailDto {
  id: string;
  name: string;
  destinationType: string;
  destinationId: string;
  method: 'FIXED' | 'PERCENTAGE';
  value: string;
  priority: number;
  status: string;
  executionHistory: Array<{
    id: string;
    executionId: string;
    trigger: string;
    requestedMinor: string;
    actualMinor: string;
    status: string;
    reason: string | null;
    createdAt: string;
  }>;
}

function RuleDetailContent() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuthUser();
  const { toast } = useToast();

  const [rule, setRule] = useState<RuleDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [method, setMethod] = useState<'FIXED' | 'PERCENTAGE'>('FIXED');
  const [allocationValue, setAllocationValue] = useState('');
  const [priority, setPriority] = useState('1');
  const [saving, setSaving] = useState(false);

  const [delOpen, setDelOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<RuleDetailDto>(`/api/rules/${params.id}`);
      setRule(res);
      setName(res.name);
      setMethod(res.method);
      setAllocationValue(res.method === 'FIXED' ? String(Number(res.value) / 100) : String(Number(res.value) / 100));
      setPriority(String(res.priority));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load rule');
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch(`/api/rules/${params.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          method,
          allocationValue,
          priority: Number(priority),
        }),
      });
      toast('success', 'Rule updated.');
      await load();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Update failed');
    } finally {
      setSaving(false);
    }
  }

  async function handleActivate() {
    try {
      await apiFetch(`/api/rules/${params.id}/activate`, { method: 'POST', body: JSON.stringify({}) });
      toast('success', 'Rule activated.');
      await load();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Activation failed');
    }
  }

  async function handleDelete() {
    setDeleting(true);
    try {
      await apiFetch(`/api/rules/${params.id}`, { method: 'DELETE' });
      toast('success', 'Rule deleted (historical executions preserved).');
      router.push('/rules');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Delete failed');
      setDelOpen(false);
    } finally {
      setDeleting(false);
    }
  }

  if (loading) return <LoadingSkeleton rows={3} />;
  if (error || !rule) return <ErrorBanner message={error ?? 'Rule not found'} onRetry={load} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/rules" className="rounded-sm border border-surface-border bg-surface p-2 text-ink-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-semibold text-ink">{rule.name}</h2>
              <StatusBadge status={rule.status} />
            </div>
            <p className="text-xs text-ink-subtle">Destination Type: {rule.destinationType}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {rule.status === 'DRAFT' && (
            <Button size="sm" disabled={user.kycStatus !== 'APPROVED'} onClick={handleActivate}>
              Activate Rule
            </Button>
          )}
          <Button variant="danger" size="sm" onClick={() => setDelOpen(true)}>
            <Trash2 className="h-4 w-4" />
            Delete
          </Button>
        </div>
      </div>

      <Card>
        <h3 className="text-base font-semibold text-ink">Rule Configuration</h3>
        <form onSubmit={handleSave} className="mt-4 grid gap-4 sm:grid-cols-2">
          <Input label="Rule name" required value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="Priority (1–10)" type="number" min={1} max={10} required value={priority} onChange={(e) => setPriority(e.target.value)} />
          <Select label="Method" value={method} onChange={(e) => setMethod(e.target.value as 'FIXED' | 'PERCENTAGE')}>
            <option value="FIXED">Fixed (NGN)</option>
            <option value="PERCENTAGE">Percentage (%)</option>
          </Select>
          <Input
            label={method === 'FIXED' ? 'Amount (NGN)' : 'Percentage (%)'}
            type="number"
            min="0.01"
            step="0.01"
            required
            value={allocationValue}
            onChange={(e) => setAllocationValue(e.target.value)}
          />
          <div className="sm:col-span-2 flex justify-end">
            <Button type="submit" loading={saving}>
              Save Changes
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <h3 className="mb-3 text-base font-semibold text-ink">Rule Execution History</h3>
        {rule.executionHistory.length === 0 ? (
          <p className="py-4 text-sm text-ink-subtle">This rule has not executed yet.</p>
        ) : (
          <div className="divide-y divide-surface-divider">
            {rule.executionHistory.map((h) => (
              <Link key={h.id} href={`/splits/${h.executionId}`} className="flex items-center justify-between py-3 text-sm hover:bg-surface-muted/50">
                <div>
                  <p className="font-medium text-ink">
                    {h.trigger} · Requested {formatKobo(h.requestedMinor)} → Actual {formatKobo(h.actualMinor)}
                  </p>
                  <p className="text-xs text-ink-subtle">{formatDateTime(h.createdAt)}</p>
                  {h.reason && <p className="text-xs text-danger">{h.reason}</p>}
                </div>
                <StatusBadge status={h.status} />
              </Link>
            ))}
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={delOpen}
        onOpenChange={setDelOpen}
        title="Delete Split Rule"
        description="Deleting this rule stops future allocations while preserving all past execution records."
        confirmLabel="Delete Rule"
        danger
        loading={deleting}
        onConfirm={handleDelete}
      />
    </div>
  );
}

export default function RuleDetailPage() {
  return (
    <AppShell title="Rule Details">
      <RuleDetailContent />
    </AppShell>
  );
}
