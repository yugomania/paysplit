'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, Users } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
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

interface BeneficiaryDto {
  id: string;
  name: string;
  category: string;
  bankCode: string;
  bankName: string;
  maskedAccountNumber: string;
  accountName: string;
  narration: string | null;
  linkedRule: {
    id: string;
    name: string;
    method: string;
    value: string;
    priority: number;
    status: string;
  } | null;
}

interface BankItem {
  code: string;
  name: string;
}

const BEN_CATEGORIES = ['Family', 'Personal', 'Rent', 'Utilities', 'Education', 'Bills', 'Other'] as const;

function BeneficiariesContent() {
  const { user } = useAuthUser();
  const { toast } = useToast();

  const [list, setList] = useState<BeneficiaryDto[]>([]);
  const [banks, setBanks] = useState<BankItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Family');
  const [bankCode, setBankCode] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [resolvedName, setResolvedName] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [narration, setNarration] = useState('');

  const [withRule, setWithRule] = useState(false);
  const [ruleName, setRuleName] = useState('');
  const [ruleMethod, setRuleMethod] = useState<'FIXED' | 'PERCENTAGE'>('FIXED');
  const [ruleValue, setRuleValue] = useState('');
  const [rulePriority, setRulePriority] = useState('2');
  const [activateRule, setActivateRule] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [bData, bankData] = await Promise.all([
        apiFetch<BeneficiaryDto[]>('/api/beneficiaries'),
        apiFetch<BankItem[]>('/api/banks'),
      ]);
      setList(bData);
      setBanks(bankData);
      if (bankData.length > 0 && !bankCode) setBankCode(bankData[0]!.code);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load beneficiaries');
    } finally {
      setLoading(false);
    }
  }, [bankCode]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleLookup() {
    if (!bankCode || accountNumber.length !== 10) return;
    setResolving(true);
    setResolvedName(null);
    try {
      const res = await apiFetch<{ accountName: string }>(
        `/api/banks/resolve?bankCode=${encodeURIComponent(bankCode)}&accountNumber=${encodeURIComponent(accountNumber)}`,
      );
      setResolvedName(res.accountName);
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Account lookup failed');
    } finally {
      setResolving(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const selectedBank = banks.find((b) => b.code === bankCode);
    if (!selectedBank) return;
    setSaving(true);
    try {
      await apiFetch('/api/beneficiaries', {
        method: 'POST',
        body: JSON.stringify({
          name,
          category,
          bankCode: selectedBank.code,
          bankName: selectedBank.name,
          accountNumber,
          ...(narration.trim() ? { narration: narration.trim() } : {}),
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
      toast('success', withRule ? 'Beneficiary and split rule saved!' : 'Beneficiary saved!');
      setOpen(false);
      setName('');
      setAccountNumber('');
      setResolvedName(null);
      setNarration('');
      setWithRule(false);
      await load();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Failed to add beneficiary');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <LoadingSkeleton rows={3} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-ink">External Beneficiaries</h2>
          <p className="text-sm text-ink-muted">
            External bank recipients verified via provider name enquiry or synthetic assessment fixtures (
            <code>1000000001</code>–<code>1000000006</code>). Simulated transfer outcomes do not settle real bank funds.
          </p>
        </div>
        <Button onClick={() => setOpen(true)}>
          <Plus className="h-4 w-4" />
          Add Beneficiary
        </Button>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      {list.length === 0 ? (
        <EmptyState
          title="No beneficiaries yet"
          description="Add an external bank recipient to route automated salary transfers."
          icon={<Users className="h-6 w-6" />}
          action={<Button onClick={() => setOpen(true)}>Add Beneficiary</Button>}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((b) => (
            <Link key={b.id} href={`/beneficiaries/${b.id}`}>
              <Card className="h-full transition-colors hover:border-brand-500/50">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-base font-semibold text-ink">{b.name}</p>
                    <span className="mt-1 inline-block rounded-full bg-surface-muted px-2 py-0.5 text-[11px] text-ink-muted">
                      {b.category}
                    </span>
                  </div>
                  {b.linkedRule && <StatusBadge status={b.linkedRule.status} />}
                </div>
                <div className="mt-4 space-y-1 text-sm">
                  <p className="font-medium text-ink">{b.accountName}</p>
                  <p className="text-xs text-ink-muted">
                    {b.bankName} · <span className="tabular-nums">{b.maskedAccountNumber}</span>
                  </p>
                </div>
                <p className="mt-3 text-xs text-ink-subtle">
                  {b.linkedRule ? `Rule: ${b.linkedRule.name} (P${b.linkedRule.priority})` : 'No split rule attached'}
                </p>
              </Card>
            </Link>
          ))}
        </div>
      )}

      <Modal open={open} onOpenChange={setOpen} title="Add External Beneficiary">
        <form onSubmit={handleCreate} className="space-y-4">
          <Input label="Beneficiary label" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mom Allowance" />
          <Select label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
            {BEN_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <Select label="Bank" value={bankCode} onChange={(e) => { setBankCode(e.target.value); setResolvedName(null); }}>
            {banks.map((b) => (
              <option key={b.code} value={b.code}>
                {b.name}
              </option>
            ))}
          </Select>
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Input
                label="10-digit account number"
                required
                maxLength={10}
                value={accountNumber}
                onChange={(e) => { setAccountNumber(e.target.value.replace(/\D/g, '')); setResolvedName(null); }}
                placeholder="0123456789"
              />
            </div>
            <Button type="button" variant="outline" loading={resolving} disabled={accountNumber.length !== 10} onClick={handleLookup}>
              Verify
            </Button>
          </div>
          {resolvedName && (
            <p className="rounded-sm bg-success-bg px-3 py-2 text-xs font-medium text-success">
              {/sandbox/i.test(resolvedName) ? 'Simulated account name' : 'Verified account name'}: {resolvedName}
            </p>
          )}
          <Input label="Optional narration" value={narration} onChange={(e) => setNarration(e.target.value)} placeholder="Monthly support" />

          <label className="flex items-center gap-2 text-sm font-medium text-ink">
            <input type="checkbox" checked={withRule} onChange={(e) => setWithRule(e.target.checked)} />
            Save Beneficiary and Create Split Rule
          </label>

          {withRule && (
            <div className="space-y-3 rounded-sm border border-surface-border bg-surface-muted p-3.5">
              <Input label="Rule name" required value={ruleName} onChange={(e) => setRuleName(e.target.value)} />
              <div className="grid grid-cols-2 gap-3">
                <Select label="Method" value={ruleMethod} onChange={(e) => setRuleMethod(e.target.value as 'FIXED' | 'PERCENTAGE')}>
                  <option value="FIXED">Fixed (NGN)</option>
                  <option value="PERCENTAGE">Percentage (%)</option>
                </Select>
                <Input label="Value" type="number" min="0.01" step="0.01" required value={ruleValue} onChange={(e) => setRuleValue(e.target.value)} />
              </div>
              <Input label="Priority (1–10)" type="number" min={1} max={10} required value={rulePriority} onChange={(e) => setRulePriority(e.target.value)} />
              {user.kycStatus === 'APPROVED' && (
                <label className="flex items-center gap-2 text-xs text-ink-muted">
                  <input type="checkbox" checked={activateRule} onChange={(e) => setActivateRule(e.target.checked)} />
                  Activate rule immediately
                </label>
              )}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {withRule ? 'Save & Create Rule' : 'Save Beneficiary'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function BeneficiariesPage() {
  return (
    <AppShell title="Beneficiaries">
      <BeneficiariesContent />
    </AppShell>
  );
}
