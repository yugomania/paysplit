'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, Copy, Download, Play, Plus, Wallet } from 'lucide-react';
import { apiFetch, formatDate, formatKobo } from '@/lib/api-client';
import { AppShell, useAuthUser } from '@/components/layouts/AppShell';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
  Modal,
  StatusBadge,
} from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

interface DashboardDto {
  onboarding: {
    emailVerified: boolean;
    profileCompleted: boolean;
    kycStatus: string;
    isSimulatedKyc: boolean;
    salaryAccountStatus: string;
    hasWallet: boolean;
    hasActiveRule: boolean;
  };
  salaryAccount: {
    status: string;
    accounts: Array<{ bankCode: string; bankName: string; accountNumber: string; accountName: string }>;
    expectedDayOfMonth: number | null;
    nextExpectedSalaryDate: string | null;
    nextExpectedSplitDate: string | null;
  } | null;
  balances: {
    salaryAvailableMinor: string;
    salaryRemainingMinor: string;
    inFlightMinor: string;
    totalWalletsMinor: string;
  };
  periodMetrics: {
    salaryReceivedMinor: string;
    totalAllocatedMinor: string;
  };
  wallets: Array<{
    id: string;
    name: string;
    category: string;
    availableMinor: string;
    targetMinor: string | null;
    targetProgressPercent: number | null;
  }>;
  recentExecutions: Array<{
    id: string;
    trigger: string;
    salaryAmountMinor: string;
    totalAllocatedMinor: string;
    remainingMinor: string;
    status: string;
    createdAt: string;
  }>;
  recentTransactions: Array<{
    id: string;
    reference: string;
    type: string;
    description: string;
    amountMinor: string;
    status: string;
    createdAt: string;
  }>;
  runNowEligible: boolean;
}

interface RunPreviewDto {
  availableMinor: string;
  totalPlannedMinor: string;
  remainingMinor: string;
  previewToken?: string;
  items: Array<{
    ruleId: string;
    ruleName: string;
    destinationLabel: string;
    priority: number;
    requestedMinor: string;
    status: string;
  }>;
}

function DashboardContent() {
  const { user } = useAuthUser();
  const { toast } = useToast();
  const [data, setData] = useState<DashboardDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [preview, setPreview] = useState<RunPreviewDto | null>(null);
  const [runIdempotencyKey, setRunIdempotencyKey] = useState<string>('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [runningSplit, setRunningSplit] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<DashboardDto>('/api/dashboard');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function openRunNow() {
    setLoadingPreview(true);
    setPreviewOpen(true);
    try {
      const prev = await apiFetch<RunPreviewDto>('/api/splits/run-now/preview', { method: 'POST', body: JSON.stringify({}) });
      setPreview(prev);
      setRunIdempotencyKey(`ui_${crypto.randomUUID()}`);
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Unable to preview split');
      setPreviewOpen(false);
    } finally {
      setLoadingPreview(false);
    }
  }

  async function confirmRunNow() {
    if (runningSplit || !preview) return;
    setRunningSplit(true);
    try {
      await apiFetch('/api/splits/run-now', {
        method: 'POST',
        body: JSON.stringify({
          confirmed: true,
          idempotencyKey: runIdempotencyKey || `ui_${crypto.randomUUID()}`,
          previewToken: preview.previewToken,
        }),
      });
      toast('success', 'Salary split executed!');
      setPreviewOpen(false);
      await load();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Split execution failed');
    } finally {
      setRunningSplit(false);
    }
  }

  function copyAcct(text: string) {
    void navigator.clipboard.writeText(text);
    toast('success', 'Account number copied to clipboard');
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-[1280px] px-4 py-8 sm:px-8">
        <LoadingSkeleton rows={5} />
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="mx-auto max-w-[1280px] px-4 py-8 sm:px-8">
        <ErrorBanner message={error ?? 'Failed to load dashboard'} onRetry={load} />
      </div>
    );
  }

  const primaryAcct = data.salaryAccount?.accounts[0];
  const onboardingIncomplete =
    !data.onboarding.profileCompleted ||
    data.onboarding.kycStatus !== 'APPROVED' ||
    data.onboarding.salaryAccountStatus !== 'ACTIVE';

  const formattedToday = new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date());

  return (
    <div className="pb-10">
      {/* Figma Dark Hero Header Band */}
      <section className="relative overflow-hidden bg-[#0a0f14] pb-20 pt-8 text-white">
        <div
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{
            background:
              'radial-gradient(60% 110% at 50% 0%, rgba(51, 167, 245, 0.22) 0%, rgba(10, 15, 20, 0) 75%)',
          }}
        />
        <div className="relative mx-auto flex max-w-[1280px] flex-wrap items-end justify-between gap-4 px-4 sm:px-8">
          <div>
            <h1 className="text-[28px] font-semibold tracking-tight text-white sm:text-[32px]">
              Welcome back, {user.firstName}!
            </h1>
            <p className="mt-1 text-sm text-[#98a2b3]">{formattedToday}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {data.runNowEligible && (
              <Button onClick={openRunNow}>
                <Play className="h-4 w-4" />
                Run Split Now
              </Button>
            )}
            <Link
              href="/statements"
              className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-white/20 bg-white/[0.06] px-4 text-sm font-medium text-white transition-colors hover:bg-white/[0.12]"
            >
              <Download className="h-4 w-4" />
              Export
            </Link>
            <Link href="/wallets">
              <Button>
                <Plus className="h-4 w-4" />
                Create Wallet
              </Button>
            </Link>
          </div>
        </div>
      </section>

      <div className="relative z-10 mx-auto -mt-12 max-w-[1280px] space-y-6 px-4 sm:px-8">
        {/* Figma 4 Summary Cards */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-[16px] border border-[#d9effe] bg-gradient-to-b from-[#f3faff] to-white p-5 shadow-card">
            <p className="text-xs font-medium text-[#464646]">Unallocated Salary</p>
            <p className="mt-2 text-[26px] font-semibold tracking-tight tabular-nums text-[#171918]">
              {formatKobo(data.balances.salaryAvailableMinor)}
            </p>
            <p className="mt-1.5 text-xs text-ink-subtle">
              In-flight: <span className="font-medium text-[#464646]">{formatKobo(data.balances.inFlightMinor)}</span>
            </p>
          </div>
          <div className="rounded-[16px] border border-[#d9effe] bg-gradient-to-b from-[#f3faff] to-white p-5 shadow-card">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#464646]">Salary Received (Month)</p>
              <Link href="/transactions" className="text-xs text-ink-subtle hover:text-brand-600" aria-label="View salary transactions">
                &rsaquo;
              </Link>
            </div>
            <p className="mt-2 text-[26px] font-semibold tracking-tight tabular-nums text-[#171918]">
              {formatKobo(data.periodMetrics.salaryReceivedMinor)}
            </p>
            <p className="mt-1.5 text-xs text-ink-subtle">Confirmed pay-ins only</p>
          </div>
          <div className="rounded-[16px] border border-[#d9effe] bg-gradient-to-b from-[#f3faff] to-white p-5 shadow-card">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#464646]">Split Allocation</p>
              <Link href="/rules" className="text-xs text-ink-subtle hover:text-brand-600" aria-label="View split rules">
                &rsaquo;
              </Link>
            </div>
            <p className="mt-2 text-[26px] font-semibold tracking-tight tabular-nums text-[#171918]">
              {formatKobo(data.periodMetrics.totalAllocatedMinor)}
            </p>
            <p className="mt-1.5 text-xs text-success font-medium">Settled &amp; wallet splits</p>
          </div>
          <div className="rounded-[16px] border border-[#d9effe] bg-gradient-to-b from-[#f3faff] to-white p-5 shadow-card">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#464646]">Total in Wallets</p>
              <Link href="/wallets" className="text-xs text-ink-subtle hover:text-brand-600" aria-label="View wallets">
                &rsaquo;
              </Link>
            </div>
            <p className="mt-2 text-[26px] font-semibold tracking-tight tabular-nums text-[#171918]">
              {formatKobo(data.balances.totalWalletsMinor)}
            </p>
            <p className="mt-1.5 text-xs text-ink-subtle">{data.wallets.length} active wallet(s)</p>
          </div>
        </div>

        {/* Onboarding Checklist Banner */}
        {onboardingIncomplete && (
          <Card className="border-brand-500/30 bg-brand-50/60">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-brand-900">Complete your PaySplit setup</p>
                <div className="flex flex-wrap gap-3 text-xs text-ink-muted">
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className={`h-3.5 w-3.5 ${data.onboarding.profileCompleted ? 'text-success' : 'text-ink-subtle'}`} />
                    1. Profile
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className={`h-3.5 w-3.5 ${data.onboarding.kycStatus === 'APPROVED' ? 'text-success' : 'text-ink-subtle'}`} />
                    2. KYC ({data.onboarding.kycStatus})
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className={`h-3.5 w-3.5 ${data.onboarding.salaryAccountStatus === 'ACTIVE' ? 'text-success' : 'text-ink-subtle'}`} />
                    3. Salary Account
                  </span>
                </div>
              </div>
              <Link
                href={
                  !data.onboarding.profileCompleted
                    ? '/onboarding/profile'
                    : data.onboarding.kycStatus !== 'APPROVED'
                      ? '/onboarding/kyc'
                      : '/salary-account'
                }
              >
                <Button size="sm">
                  Continue Setup
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </Link>
            </div>
          </Card>
        )}

      {/* Salary Collection Account + Next Expected Date */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-ink">Dedicated Salary Collection Account</h3>
            <StatusBadge status={data.salaryAccount?.status ?? 'NOT_STARTED'} />
          </div>
          {primaryAcct ? (
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <div>
                <p className="text-xs text-ink-subtle">Bank Name</p>
                <p className="mt-0.5 text-sm font-medium text-ink">{primaryAcct.bankName}</p>
              </div>
              <div>
                <p className="text-xs text-ink-subtle">Account Number</p>
                <div className="mt-0.5 flex items-center gap-2">
                  <span className="tabular-nums text-base font-semibold text-ink">{primaryAcct.accountNumber}</span>
                  <button
                    type="button"
                    onClick={() => copyAcct(primaryAcct.accountNumber)}
                    aria-label="Copy account number"
                    className="rounded-sm p-1 text-brand-600 hover:bg-brand-50"
                  >
                    <Copy className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div>
                <p className="text-xs text-ink-subtle">Account Name</p>
                <p className="mt-0.5 text-sm font-medium text-ink">{primaryAcct.accountName}</p>
              </div>
            </div>
          ) : (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-ink-muted">
                Provision your dedicated virtual account after KYC approval to receive salary pay-ins.
              </p>
              <Link href="/salary-account">
                <Button size="sm">Go to Salary Account</Button>
              </Link>
            </div>
          )}
        </Card>

        <Card>
          <h3 className="text-base font-semibold text-ink">Expected Schedule</h3>
          <p className="mt-1 text-xs text-ink-subtle">Informational only — splits run on confirmed pay-ins.</p>
          <div className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-ink-muted">Next expected salary</span>
              <span className="font-medium text-ink">{formatDate(data.salaryAccount?.nextExpectedSalaryDate)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-muted">Next expected split</span>
              <span className="font-medium text-ink">{formatDate(data.salaryAccount?.nextExpectedSplitDate)}</span>
            </div>
          </div>
          <Link href="/salary-account" className="mt-4 inline-block text-xs font-medium text-brand-600 hover:underline">
            Update expected salary date →
          </Link>
        </Card>
      </div>

      {/* Wallets Overview */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-base font-semibold text-ink">Goal Wallets</h3>
          <Link href="/wallets" className="text-xs font-medium text-brand-600 hover:underline">
            View all wallets →
          </Link>
        </div>
        {data.wallets.length === 0 ? (
          <EmptyState
            title="No goal wallets yet"
            description="Create a savings, rent, or emergency wallet to start routing part of your salary."
            icon={<Wallet className="h-6 w-6" />}
            action={
              <Link href="/wallets">
                <Button size="sm">Create Wallet</Button>
              </Link>
            }
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.wallets.slice(0, 6).map((w) => (
              <Link key={w.id} href={`/wallets/${w.id}`}>
                <Card className="transition-colors hover:border-brand-500/50">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-ink">{w.name}</span>
                    <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] text-ink-muted">{w.category}</span>
                  </div>
                  <p className="tabular-nums mt-2 text-lg font-semibold text-ink">{formatKobo(w.availableMinor)}</p>
                  {w.targetMinor && (
                    <div className="mt-3 space-y-1">
                      <div className="flex justify-between text-[11px] text-ink-subtle">
                        <span>Target: {formatKobo(w.targetMinor)}</span>
                        <span>{w.targetProgressPercent ?? 0}%</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                        <div
                          className="h-full rounded-full bg-brand-500"
                          style={{ width: `${w.targetProgressPercent ?? 0}%` }}
                        />
                      </div>
                    </div>
                  )}
                </Card>
              </Link>
            ))}
          </div>
        )}
      </div>

      {/* Recent Splits & Transactions */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-base font-semibold text-ink">Recent Split Executions</h3>
            <Link href="/splits" className="text-xs font-medium text-brand-600 hover:underline">
              View all →
            </Link>
          </div>
          {data.recentExecutions.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No split executions yet.</p>
          ) : (
            <div className="divide-y divide-surface-divider">
              {data.recentExecutions.map((e) => (
                <Link key={e.id} href={`/splits/${e.id}`} className="flex items-center justify-between py-3 hover:bg-surface-muted/50">
                  <div>
                    <p className="text-sm font-medium text-ink">
                      {e.trigger} Split · {formatKobo(e.totalAllocatedMinor)}
                    </p>
                    <p className="text-xs text-ink-subtle">{formatDate(e.createdAt)}</p>
                  </div>
                  <StatusBadge status={e.status} />
                </Link>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-base font-semibold text-ink">Recent Transactions</h3>
            <Link href="/transactions" className="text-xs font-medium text-brand-600 hover:underline">
              View all →
            </Link>
          </div>
          {data.recentTransactions.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No transactions yet.</p>
          ) : (
            <div className="divide-y divide-surface-divider">
              {data.recentTransactions.slice(0, 5).map((t) => (
                <Link key={t.id} href={`/transactions/${t.id}`} className="flex items-center justify-between py-3 hover:bg-surface-muted/50">
                  <div className="min-w-0 pr-3">
                    <p className="truncate text-sm font-medium text-ink">{t.description}</p>
                    <p className="text-xs text-ink-subtle">{t.reference}</p>
                  </div>
                  <div className="text-right">
                    <p className="tabular-nums text-sm font-semibold text-ink">{formatKobo(t.amountMinor)}</p>
                    <StatusBadge status={t.status} />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Run Now Modal */}
      <Modal
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        title="Run Split Now Preview"
        description="Review the planned priority-ordered allocations before confirming execution."
      >
        {loadingPreview || !preview ? (
          <LoadingSkeleton rows={2} />
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2 rounded-sm bg-surface-muted p-3 text-xs">
              <div>
                <p className="text-ink-subtle">Available</p>
                <p className="tabular-nums font-semibold text-ink">{formatKobo(preview.availableMinor)}</p>
              </div>
              <div>
                <p className="text-ink-subtle">Planned</p>
                <p className="tabular-nums font-semibold text-brand-600">{formatKobo(preview.totalPlannedMinor)}</p>
              </div>
              <div>
                <p className="text-ink-subtle">Remaining</p>
                <p className="tabular-nums font-semibold text-ink">{formatKobo(preview.remainingMinor)}</p>
              </div>
            </div>
            <div className="max-h-60 space-y-2 overflow-y-auto">
              {preview.items.map((item) => (
                <div key={item.ruleId} className="flex items-center justify-between rounded-sm border border-surface-border p-2.5 text-xs">
                  <div>
                    <p className="font-semibold text-ink">
                      P{item.priority} · {item.ruleName}
                    </p>
                    <p className="text-ink-subtle">{item.destinationLabel}</p>
                  </div>
                  <div className="text-right">
                    <p className="tabular-nums font-semibold text-ink">{formatKobo(item.requestedMinor)}</p>
                    <StatusBadge status={item.status} />
                  </div>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <Button variant="outline" onClick={() => setPreviewOpen(false)} disabled={runningSplit}>
                Cancel
              </Button>
              <Button loading={runningSplit} onClick={confirmRunNow}>
                Confirm & Execute Split
              </Button>
            </div>
          </div>
        )}
      </Modal>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <AppShell title="Dashboard" hideHeader>
      <DashboardContent />
    </AppShell>
  );
}
