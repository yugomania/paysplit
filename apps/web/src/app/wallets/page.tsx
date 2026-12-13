'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, Wallet } from 'lucide-react';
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

interface WalletListItem {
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
  linkedRule: {
    id: string;
    name: string;
    method: 'FIXED' | 'PERCENTAGE';
    value: string;
    priority: number;
    status: string;
  } | null;
}

const CATEGORIES = ['Savings', 'Emergency', 'Rent', 'Bills', 'Education', 'Travel', 'Investment', 'Other'] as const;

function WalletsContent() {
  const { user } = useAuthUser();
  const { toast } = useToast();
  const [wallets, setWallets] = useState<WalletListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>('Savings');
  const [targetNaira, setTargetNaira] = useState('');
  const [description, setDescription] = useState('');

  const [withRule, setWithRule] = useState(false);
  const [ruleName, setRuleName] = useState('');
  const [ruleMethod, setRuleMethod] = useState<'FIXED' | 'PERCENTAGE'>('PERCENTAGE');
  const [ruleValue, setRuleValue] = useState('');
  const [rulePriority, setRulePriority] = useState('1');
  const [activateRule, setActivateRule] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<WalletListItem[]>('/api/wallets');
      setWallets(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load wallets');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/wallets', {
        method: 'POST',
        body: JSON.stringify({
          name,
          category,
          ...(targetNaira.trim() ? { targetNaira: targetNaira.trim() } : {}),
          ...(description.trim() ? { description: description.trim() } : {}),
          ...(withRule
            ? {
                rule: {
                  name: ruleName || `${name} Split`,
                  method: ruleMethod,
                  allocationValue: ruleValue,
                  priority: Number(rulePriority),
                  activate: activateRule && user.kycStatus === 'APPROVED',
                },
              }
            : {}),
        }),
      });
      toast('success', withRule ? 'Wallet and split rule created!' : 'Wallet created!');
      setCreateOpen(false);
      setName('');
      setTargetNaira('');
      setDescription('');
      setWithRule(false);
      setRuleName('');
      setRuleValue('');
      await load();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Failed to create wallet');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <LoadingSkeleton rows={3} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-ink">Goal Wallets</h2>
          <p className="text-sm text-ink-muted">Organize internal salary allocations. Targets are informational and never lock funds.</p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          New Wallet
        </Button>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      {wallets.length === 0 ? (
        <EmptyState
          title="No wallets created yet"
          description="Create your first goal wallet (Rent, Emergency, Savings) and optionally attach a split rule."
          icon={<Wallet className="h-6 w-6" />}
          action={<Button onClick={() => setCreateOpen(true)}>Create Wallet</Button>}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {wallets.map((w) => (
            <Link key={w.id} href={`/wallets/${w.id}`}>
              <Card className="h-full transition-colors hover:border-brand-500/50">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-base font-semibold text-ink">{w.name}</p>
                    <span className="mt-1 inline-block rounded-full bg-surface-muted px-2 py-0.5 text-[11px] text-ink-muted">
                      {w.category}
                    </span>
                  </div>
                  {w.linkedRule && <StatusBadge status={w.linkedRule.status} />}
                </div>
                <p className="tabular-nums mt-4 text-2xl font-semibold text-ink">{formatKobo(w.availableMinor)}</p>
                {w.targetMinor && (
                  <div className="mt-3 space-y-1">
                    <div className="flex justify-between text-xs text-ink-subtle">
                      <span>Target {formatKobo(w.targetMinor)}</span>
                      <span>{w.targetProgressPercent ?? 0}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                      <div className="h-full rounded-full bg-brand-500" style={{ width: `${w.targetProgressPercent ?? 0}%` }} />
                    </div>
                  </div>
                )}
                <p className="mt-3 text-xs text-ink-subtle">
                  {w.linkedRule ? `Rule: ${w.linkedRule.name} (P${w.linkedRule.priority})` : 'No split rule attached'}
                </p>
              </Card>
            </Link>
          ))}
        </div>
      )}

      <Modal open={createOpen} onOpenChange={setCreateOpen} title="Create Goal Wallet">
        <form onSubmit={handleCreate} className="space-y-4">
          <Input label="Wallet name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rent Fund" />
          <Select label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <Input
            label="Optional target amount (NGN)"
            type="number"
            min="1"
            step="0.01"
            value={targetNaira}
            onChange={(e) => setTargetNaira(e.target.value)}
            placeholder="500000"
          />
          <Input
            label="Optional description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Annual apartment rent"
          />

          <label className="flex items-center gap-2 text-sm font-medium text-ink">
            <input
              type="checkbox"
              checked={withRule}
              onChange={(e) => setWithRule(e.target.checked)}
              className="h-4 w-4 rounded border-surface-border text-brand-500"
            />
            Save Wallet and Create Split Rule
          </label>

          {withRule && (
            <div className="space-y-3 rounded-sm border border-surface-border bg-surface-muted p-3.5">
              <Input
                label="Rule name"
                required
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="e.g. Monthly Rent Split"
              />
              <div className="grid grid-cols-2 gap-3">
                <Select label="Method" value={ruleMethod} onChange={(e) => setRuleMethod(e.target.value as 'FIXED' | 'PERCENTAGE')}>
                  <option value="PERCENTAGE">Percentage (%)</option>
                  <option value="FIXED">Fixed (NGN)</option>
                </Select>
                <Input
                  label={ruleMethod === 'PERCENTAGE' ? 'Percent (e.g. 20)' : 'Amount (NGN)'}
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={ruleValue}
                  onChange={(e) => setRuleValue(e.target.value)}
                />
              </div>
              <Input
                label="Priority (1 = highest, 10 = lowest)"
                type="number"
                min={1}
                max={10}
                required
                value={rulePriority}
                onChange={(e) => setRulePriority(e.target.value)}
              />
              {user.kycStatus === 'APPROVED' && (
                <label className="flex items-center gap-2 text-xs text-ink-muted">
                  <input type="checkbox" checked={activateRule} onChange={(e) => setActivateRule(e.target.checked)} />
                  Activate rule immediately
                </label>
              )}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {withRule ? 'Save Wallet & Create Rule' : 'Save Wallet'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function WalletsPage() {
  return (
    <AppShell title="Wallets">
      <WalletsContent />
    </AppShell>
  );
}
