'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { GitBranch, Plus } from 'lucide-react';
import { apiFetch, formatKobo } from '@/lib/api-client';
import { AppShell, useAuthUser } from '@/components/layouts/AppShell';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Input,
  LoadingSkeleton,
  Modal,
  Select,
  StatusBadge,
} from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

interface RuleDto {
  id: string;
  name: string;
  destinationType: 'WALLET' | 'BENEFICIARY';
  destinationId: string;
  method: 'FIXED' | 'PERCENTAGE';
  value: string;
  priority: number;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED';
}

interface DestOption {
  id: string;
  name: string;
}

function RulesContent() {
  const { user } = useAuthUser();
  const { toast } = useToast();

  const [rules, setRules] = useState<RuleDto[]>([]);
  const [wallets, setWallets] = useState<DestOption[]>([]);
  const [bens, setBens] = useState<DestOption[]>([]);
  const [filter, setFilter] = useState<'ALL' | 'ACTIVE' | 'PAUSED' | 'DRAFT'>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [destType, setDestType] = useState<'WALLET' | 'BENEFICIARY'>('WALLET');
  const [destId, setDestId] = useState('');
  const [method, setMethod] = useState<'FIXED' | 'PERCENTAGE'>('PERCENTAGE');
  const [allocationValue, setAllocationValue] = useState('');
  const [priority, setPriority] = useState('1');
  const [saving, setSaving] = useState(false);
  const [handledDestinationLink, setHandledDestinationLink] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [rData, wData, bData] = await Promise.all([
        apiFetch<RuleDto[]>('/api/rules'),
        apiFetch<DestOption[]>('/api/wallets'),
        apiFetch<DestOption[]>('/api/beneficiaries'),
      ]);
      setRules(rData);
      setWallets(wData);
      setBens(bData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load split rules');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const destOptions = destType === 'WALLET' ? wallets : bens;

  useEffect(() => {
    if (loading || error || handledDestinationLink) return;
    const params = new URLSearchParams(window.location.search);
    const requestedType = params.get('destinationType');
    const requestedId = params.get('destinationId');
    setHandledDestinationLink(true);
    if (!requestedType && !requestedId) return;
    const options = requestedType === 'WALLET' ? wallets : requestedType === 'BENEFICIARY' ? bens : [];
    if (!requestedId || !options.some((option) => option.id === requestedId)) {
      toast('error', 'The requested split destination is unavailable. Select a valid destination manually.');
      return;
    }
    setDestType(requestedType as 'WALLET' | 'BENEFICIARY');
    setDestId(requestedId);
    setOpen(true);
  }, [loading, error, handledDestinationLink, wallets, bens, toast]);

  useEffect(() => {
    if (!handledDestinationLink) return;
    if (!destOptions.some((d) => d.id === destId)) {
      setDestId('');
    }
  }, [destOptions, destId, handledDestinationLink]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!destOptions.some((option) => option.id === destId)) {
      toast('error', 'Select a valid split destination.');
      return;
    }
    setSaving(true);
    try {
      await apiFetch('/api/rules', {
        method: 'POST',
        body: JSON.stringify({
          name,
          destinationType: destType,
          destinationId: destId,
          method,
          allocationValue,
          priority: Number(priority),
        }),
      });
      toast('success', 'Draft split rule created! Review and activate it when ready.');
      setOpen(false);
      setName('');
      setAllocationValue('');
      await load();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Failed to create rule');
    } finally {
      setSaving(false);
    }
  }

  async function handleActivate(id: string) {
    try {
      await apiFetch(`/api/rules/${id}/activate`, { method: 'POST', body: JSON.stringify({}) });
      toast('success', 'Rule activated.');
      await load();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Activation failed');
    }
  }

  async function handleTogglePause(r: RuleDto) {
    const next = r.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
    try {
      await apiFetch(`/api/rules/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status: next }) });
      toast('success', next === 'PAUSED' ? 'Rule paused.' : 'Rule resumed.');
      await load();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Update failed');
    }
  }

  if (loading) return <LoadingSkeleton rows={4} />;

  const destLabelMap = new Map<string, string>([
    ...wallets.map((w): [string, string] => [w.id, w.name]),
    ...bens.map((b): [string, string] => [b.id, b.name]),
  ]);

  const filtered = rules.filter((r) => filter === 'ALL' || r.status === filter);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-ink">Split Rules</h2>
          <p className="text-sm text-ink-muted">
            Rules execute in priority order (1 = highest). Percentage rules always use the original confirmed salary.
          </p>
        </div>
        <Button onClick={() => setOpen(true)} disabled={wallets.length === 0 && bens.length === 0}>
          <Plus className="h-4 w-4" />
          New Split Rule
        </Button>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      <div className="flex flex-wrap gap-2">
        {(['ALL', 'ACTIVE', 'PAUSED', 'DRAFT'] as const).map((tab) => (
          <Button key={tab} size="sm" variant={filter === tab ? 'primary' : 'outline'} onClick={() => setFilter(tab)}>
            {tab}
          </Button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No split rules in this view"
          description="Create a wallet or beneficiary first, then configure a fixed or percentage split rule."
          icon={<GitBranch className="h-6 w-6" />}
          action={
            wallets.length === 0 && bens.length === 0 ? (
              <Link href="/wallets">
                <Button size="sm">Create a Wallet First</Button>
              </Link>
            ) : (
              <Button size="sm" onClick={() => setOpen(true)}>
                Create Split Rule
              </Button>
            )
          }
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((r) => (
            <Card key={r.id} className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="rounded-sm bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">
                    P{r.priority}
                  </span>
                  <Link href={`/rules/${r.id}`} className="text-base font-semibold text-ink hover:text-brand-600">
                    {r.name}
                  </Link>
                  <StatusBadge status={r.status} />
                </div>
                <p className="text-xs text-ink-muted">
                  {r.destinationType}: <strong>{destLabelMap.get(r.destinationId) ?? r.destinationId}</strong> ·{' '}
                  {r.method === 'FIXED' ? `Fixed ${formatKobo(r.value)}` : `${Number(r.value) / 100}% of original salary`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {r.status === 'DRAFT' && (
                  <Button
                    size="sm"
                    disabled={user.kycStatus !== 'APPROVED'}
                    onClick={() => void handleActivate(r.id)}
                  >
                    Activate
                  </Button>
                )}
                {(r.status === 'ACTIVE' || r.status === 'PAUSED') && (
                  <Button size="sm" variant="outline" onClick={() => void handleTogglePause(r)}>
                    {r.status === 'ACTIVE' ? 'Pause' : 'Resume'}
                  </Button>
                )}
                <Link href={`/rules/${r.id}`}>
                  <Button size="sm" variant="ghost">
                    Details
                  </Button>
                </Link>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal open={open} onOpenChange={setOpen} title="Create Draft Split Rule">
        <form onSubmit={handleCreate} className="space-y-4">
          <Input label="Rule name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Monthly Rent" />
          <div className="grid grid-cols-2 gap-3">
            <Select label="Destination type" value={destType} onChange={(e) => { setDestType(e.target.value as 'WALLET' | 'BENEFICIARY'); setDestId(''); }}>
              <option value="WALLET">Wallet</option>
              <option value="BENEFICIARY">Beneficiary</option>
            </Select>
            <Select label="Destination" value={destId} onChange={(e) => setDestId(e.target.value)}>
              <option value="" disabled>Select a destination</option>
              {destOptions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Select label="Allocation method" value={method} onChange={(e) => setMethod(e.target.value as 'FIXED' | 'PERCENTAGE')}>
              <option value="PERCENTAGE">Percentage (%)</option>
              <option value="FIXED">Fixed (NGN)</option>
            </Select>
            <Input
              label={method === 'PERCENTAGE' ? 'Percent (e.g. 20)' : 'Amount (NGN)'}
              type="number"
              min="0.01"
              step="0.01"
              required
              value={allocationValue}
              onChange={(e) => setAllocationValue(e.target.value)}
            />
          </div>
          <Input
            label="Priority (1 = highest, 10 = lowest)"
            type="number"
            min={1}
            max={10}
            required
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
          />
          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving} disabled={!destId}>
              Save Draft Rule
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function RulesPage() {
  return (
    <AppShell title="Split Rules">
      <RulesContent />
    </AppShell>
  );
}
