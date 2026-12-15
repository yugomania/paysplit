'use client';

import React, { Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Banknote, ChevronDown, ExternalLink, RefreshCw } from 'lucide-react';
import { apiFetch, formatDateTime, formatKobo } from '@/lib/api-client';
import { AdminShell } from '@/components/layouts/AdminShell';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Input,
  LoadingSkeleton,
  StatusBadge,
} from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

interface EligibleUser {
  userId: string;
  email: string;
  name: string;
  providerWalletRef: string;
  activeRules: Array<{
    id: string;
    name: string;
    destinationType: string;
    destinationLabel: string;
    method: string;
    value: string;
    priority: number;
  }>;
}

interface PayinRunDto {
  id: string;
  targetUserId: string;
  amountMinor: string;
  reference: string;
  salaryCreditId: string | null;
  executionId: string | null;
  status: string;
  errorMessage: string | null;
  createdAt: string;
}

interface PayinResultDto {
  reference: string;
  providerTxId: string;
  amountMinor: string;
  status: string;
  execution: {
    status: string;
    totalAllocatedMinor: string;
    remainingMinor: string;
    items: Array<{
      id: string;
      ruleName: string;
      destinationType: string;
      destinationLabel: string;
      priority: number;
      requestedMinor: string;
      actualMinor: string;
      status: string;
      reason: string | null;
    }>;
  } | null;
}

interface SimulationDto {
  id: string;
  targetUserId: string;
  targetName: string;
  targetEmail: string;
  amountMinor: string;
  currency: string;
  reference: string;
  purpose: string;
  authorizationUrl: string | null;
  status: string;
  salaryCreditId: string | null;
  executionId: string | null;
  failureReason: string | null;
  completedAt: string | null;
  createdAt: string;
  execution: PayinResultDto['execution'];
}

function matchesEligibleCustomer(user: EligibleUser, query: string): boolean {
  const haystack = `${user.name} ${user.email}`.toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every((term) => haystack.includes(term));
}

function EligibleCustomerSelector({
  label, users, value, onChange, disabled, showWalletRef = false,
}: {
  label: string;
  users: EligibleUser[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  showWalletRef?: boolean;
}) {
  const [search, setSearch] = useState('');
  const [dropdownSearch, setDropdownSearch] = useState('');
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selected = users.find((user) => user.userId === value);
  const filtered = users.filter((user) => matchesEligibleCustomer(user, search));
  const matches = filtered.filter((user) => matchesEligibleCustomer(user, dropdownSearch));

  function selectCustomer(id: string) {
    onChange(id);
    setSearch('');
    setDropdownSearch('');
    setOpen(false);
    triggerRef.current?.focus();
  }

  function preventSearchSubmit(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') event.preventDefault();
  }

  return (
    <div className="min-w-0 space-y-2" onKeyDown={(event) => {
      if (event.key === 'Escape' && open) {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }}>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Input
            label={`Search ${label.toLowerCase()}s`}
            type="search"
            placeholder="Name or email..."
            autoComplete="off"
            value={search}
            disabled={disabled}
            onKeyDown={preventSearchSubmit}
            onChange={(event) => {
              setSearch(event.target.value);
              setDropdownSearch('');
              onChange('');
              setOpen(true);
            }}
          />
        </div>
        <Button type="button" size="sm" variant="outline" disabled={disabled || (!search && !dropdownSearch && !value)}
          onClick={() => {
            setSearch('');
            setDropdownSearch('');
            onChange('');
            setOpen(false);
          }}>
          Clear
        </Button>
      </div>
      <p className="text-xs text-ink-subtle" aria-live="polite">{filtered.length} eligible customers found</p>
      <label className="block text-sm font-medium text-ink" htmlFor={`${panelId}-trigger`}>{label}</label>
      <button
        ref={triggerRef}
        id={`${panelId}-trigger`}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-[10px] border border-[#d0d5dd] bg-surface px-3.5 py-2 text-left text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-50"
        onClick={() => setOpen((previous) => !previous)}
      >
        <span className="min-w-0 break-all">
          {selected ? `${selected.name} (${selected.email})` : 'Select a customer'}
          {selected && showWalletRef && <span className="block text-xs text-ink-subtle">{selected.providerWalletRef}</span>}
        </span>
        <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div id={panelId} className="space-y-2 rounded-[10px] border border-surface-divider bg-surface p-2">
          <Input
            label="Search within dropdown"
            type="search"
            placeholder="Name or email..."
            autoComplete="off"
            value={dropdownSearch}
            disabled={disabled}
            onKeyDown={preventSearchSubmit}
            onChange={(event) => {
              setDropdownSearch(event.target.value);
              onChange('');
            }}
          />
          <div className="max-h-56 overflow-y-auto" aria-label="Matching eligible customers">
            {matches.length === 0 ? (
              <p className="p-2 text-sm text-ink-subtle" role="status">No matching eligible customers.</p>
            ) : matches.map((user) => (
              <button key={user.userId} type="button" disabled={disabled}
                aria-pressed={value === user.userId}
                className="block w-full break-all rounded-md px-3 py-2 text-left text-sm text-ink hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                onClick={() => selectCustomer(user.userId)}>
                <span className="block font-medium">{user.name}</span>
                <span className="block text-xs text-ink-subtle">{user.email}</span>
                {showWalletRef && <span className="block text-xs text-ink-subtle">{user.providerWalletRef}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function AdminPayinContent() {
  const { toast } = useToast();
  const searchParams = useSearchParams();
  const simRefParam = searchParams.get('simRef') ?? '';

  const [eligibleUsers, setEligibleUsers] = useState<EligibleUser[]>([]);
  const [runs, setRuns] = useState<PayinRunDto[]>([]);
  const [simulations, setSimulations] = useState<SimulationDto[]>([]);
  const [simEnabled, setSimEnabled] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [amountNaira, setAmountNaira] = useState('200000');
  const [simAmountNaira, setSimAmountNaira] = useState('100000');
  const [zenithPayout, setZenithPayout] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [simSubmitting, setSimSubmitting] = useState(false);
  const [latestSim, setLatestSim] = useState<{ reference: string; authorizationUrl: string; amountMinor: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<PayinResultDto | null>(null);

  const loadSimulations = useCallback(async () => {
    try {
      const simRes = await apiFetch<{ enabled: boolean; simulations: SimulationDto[] }>('/api/admin/salary-simulation');
      setSimEnabled(simRes.enabled);
      setSimulations(simRes.simulations);
    } catch {
      setSimEnabled(false);
    }
  }, []);

  async function verifySalary(sim: SimulationDto) {
    if (verifyingId || !window.confirm(
      `Verify ${formatKobo(sim.amountMinor)} for ${sim.targetEmail} (${sim.reference})? A confirmed payment will credit this customer and run the active split rules. No new checkout will be created.`
    )) return;
    setVerifyingId(sim.id);
    try {
      const result = await apiFetch<{status: string}>('/api/admin/salary-simulation/verify', {
        method: 'POST', body: JSON.stringify({id: sim.id}),
      });
      if (result.status === 'COMPLETED') toast('success', 'Salary credited. Review the customer transactions and split details.');
      else toast('error', 'Checkout status: ' + result.status + '. Refresh this row before retrying.');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Unable to verify salary. Check this reference again later.');
    } finally {
      await loadSimulations();
      setVerifyingId(null);
    }
  }

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<{ eligibleUsers: EligibleUser[]; runs: PayinRunDto[] }>('/api/admin/payin');
      setEligibleUsers(res.eligibleUsers);
      setRuns(res.runs);
      setSelectedUserId((previous) =>
        res.eligibleUsers.some((user) => user.userId === previous) ? previous : '',
      );
      await loadSimulations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load pay-in console');
    } finally {
      setLoading(false);
    }
  }, [loadSimulations]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleInitSimulation(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUser || simSubmitting || submitting) return;
    setSimSubmitting(true);
    setError(null);
    setLatestSim(null);
    try {
      const res = await apiFetch<{
        reference: string;
        authorizationUrl: string;
        amountMinor: string;
      }>('/api/admin/salary-simulation', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: selectedUser.userId, amountNaira: simAmountNaira, zenithPayout }),
      });
      setZenithPayout(false);
      setLatestSim(res);
      toast('success', `Sandbox Salary Simulation ${res.reference} initialized.`);
      await loadSimulations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sandbox salary simulation initialization failed');
    } finally {
      setSimSubmitting(false);
    }
  }

  const selectedUser = eligibleUsers.find((u) => u.userId === selectedUserId) ?? null;
  function selectEligibleCustomer(id: string) {
    setSelectedUserId(id);
    setZenithPayout(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUser || submitting || simSubmitting) return;
    setSubmitting(true);
    setError(null);
    setLastResult(null);
    try {
      const res = await apiFetch<PayinResultDto>('/api/admin/payin', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: selectedUser.userId, amountNaira }),
      });
      setLastResult(res);
      toast('success', `Sandbox pay-in ${res.reference} processed!`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sandbox pay-in failed');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-6">
      <div className="rounded-sm border border-brand-500/30 bg-brand-50 px-4 py-3 text-xs text-brand-900">
        <strong>Sandbox Pay-In:</strong> Calls HePaid Test API (<code>POST /v1/wallets/&#123;wallet&#125;/credits</code>) and runs the
        standard <code>confirmSalaryCredit</code> + <code>executeSplit</code> ledger pipeline. No real money moves.
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      {simEnabled && eligibleUsers.length > 0 && (
        <Card className="border-brand-500/30 bg-brand-50/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-ink">Sandbox Salary Simulation (Paystack Test Checkout)</h2>
                <span className="rounded-full bg-accent-50 px-2.5 py-0.5 text-[11px] font-semibold text-accent-700">
                  SANDBOX ONLY
                </span>
              </div>
              <p className="mt-1 text-xs text-ink-muted">
                Creates an authorized salary simulation instruction and opens Paystack Test Checkout. After the signed
                Paystack webhook is verified, the double-entry ledger and automatic split engine execute. Disabled in
                production.
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => void loadSimulations()}>
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh Status
            </Button>
          </div>

          <form onSubmit={handleInitSimulation} className="mt-4 grid gap-4 sm:grid-cols-3 sm:items-end">
            <EligibleCustomerSelector label="Eligible test customer" users={eligibleUsers} value={selectedUserId}
              onChange={selectEligibleCustomer} disabled={simSubmitting || submitting} />
            <Input
              label="Simulated salary (NGN)"
              type="number"
              min="1"
              step="0.01"
              required
              value={simAmountNaira}
              onChange={(e) => setSimAmountNaira(e.target.value)}
            />
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={zenithPayout} disabled={!selectedUser || simSubmitting || submitting} onChange={e => setZenithPayout(e.target.checked)} />
              Use Paystack Test Mode for active Zenith 057 / 1000000001 rules on this checkout.
              Requires a separate Paystack test balance and may require OTP. Other rules are unchanged.
            </label>
            <Button type="submit" loading={simSubmitting} disabled={!selectedUser || submitting}>
              Initialize Sandbox Salary Simulation
            </Button>
          </form>

          {latestSim && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-brand-500/30 bg-white p-3 text-xs">
              <div>
                <p className="font-medium text-ink">
                  Instruction Ready: <code className="font-mono">{latestSim.reference}</code> (
                  {formatKobo(latestSim.amountMinor)})
                </p>
                <p className="mt-0.5 text-ink-muted">
                  Complete Paystack Test Checkout with the Success card option, then refresh status. If still pending, use Verify Paystack payment on that row.
                </p>
              </div>
              <a
                href={latestSim.authorizationUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-2 rounded-[10px] bg-brand-500 px-3.5 text-xs font-medium text-white hover:bg-brand-600"
              >
                Open Paystack Test Checkout
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          )}

          {simulations.length > 0 && (
            <div className="mt-5 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                Recent Sandbox Salary Simulations
              </p>
              <div className="divide-y divide-surface-divider rounded-[12px] border border-surface-divider bg-white px-3 text-sm">
                {simulations.map((sim) => (
                  <div
                    key={sim.id}
                    className={`py-3 ${simRefParam && sim.reference === simRefParam ? 'bg-brand-50/40 -mx-3 px-3' : ''}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-mono text-xs font-semibold text-ink">
                          {sim.reference} · {sim.targetName} ({sim.targetEmail})
                        </p>
                        <p className="text-xs text-ink-subtle">{formatDateTime(sim.createdAt)}</p>
                        {sim.failureReason && <p className="text-xs text-danger">{sim.failureReason}</p>}
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="tabular-nums font-semibold text-ink">{formatKobo(sim.amountMinor)}</span>
                        <StatusBadge status={sim.status} />
                      </div>
                    </div>
                    {sim.status === 'PENDING' && (
                      <Button size="sm" variant="outline" disabled={!!verifyingId} loading={verifyingId === sim.id}
                        onClick={() => void verifySalary(sim)}>Verify Paystack payment</Button>
                    )}
                    {sim.purpose === 'PAYSTACK_ZENITH_TEST' && sim.salaryCreditId && (
                      <Link className="text-sm underline" href={`/admin/transactions/${sim.salaryCreditId}`}>
                        Check Paystack test payout or approve OTP
                      </Link>
                    )}
                    {sim.execution && (
                      <div className="mt-2 rounded-[10px] bg-surface-muted p-2.5 text-xs">
                        <p className="text-ink-muted">
                          Split Status: <strong>{sim.execution.status}</strong> · Allocated:{' '}
                          <strong>{formatKobo(sim.execution.totalAllocatedMinor)}</strong> · Remaining:{' '}
                          <strong>{formatKobo(sim.execution.remainingMinor)}</strong>
                        </p>
                        <div className="mt-1.5 space-y-1">
                          {sim.execution.items.map((it) => (
                            <div key={it.id} className="flex items-center justify-between">
                              <span>
                                P{it.priority} · {it.ruleName} → {it.destinationLabel}
                                {it.reason ? ` (${it.reason})` : ''}
                              </span>
                              <span className="tabular-nums font-medium">
                                {formatKobo(it.actualMinor)} · {it.status}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      {eligibleUsers.length === 0 ? (
        <EmptyState
          title="No eligible users for pay-in"
          description="A user must be email-verified, KYC-approved, and have an ACTIVE salary collection account."
          icon={<Banknote className="h-6 w-6" />}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <h2 className="text-base font-semibold text-ink">Initiate Sandbox Salary Pay-In</h2>
            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <EligibleCustomerSelector label="Eligible customer" users={eligibleUsers} value={selectedUserId}
                onChange={selectEligibleCustomer} disabled={simSubmitting || submitting} showWalletRef />
              <Input
                label="Salary amount (NGN)"
                type="number"
                min="1"
                step="0.01"
                required
                value={amountNaira}
                onChange={(e) => setAmountNaira(e.target.value)}
              />
              <Button type="submit" size="lg" loading={submitting} disabled={!selectedUser || simSubmitting} className="w-full">
                Submit Sandbox Pay-In
              </Button>
            </form>
          </Card>

          <Card>
            <h3 className="text-base font-semibold text-ink">
              Active Split Rules ({selectedUser?.activeRules.length ?? 0})
            </h3>
            {!selectedUser || selectedUser.activeRules.length === 0 ? (
              <p className="mt-3 text-sm text-ink-subtle">{selectedUser ? 'This user has no active split rules (funds will remain in salary account).' : 'Select an eligible customer to view active split rules.'}</p>
            ) : (
              <div className="mt-3 divide-y divide-surface-divider text-sm">
                {selectedUser.activeRules.map((r) => (
                  <div key={r.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <p className="font-medium text-ink">
                        P{r.priority} · {r.name}
                      </p>
                      <p className="text-xs text-ink-subtle">
                        {r.destinationType}: {r.destinationLabel}
                      </p>
                    </div>
                    <span className="tabular-nums font-semibold text-ink">
                      {r.method === 'FIXED' ? formatKobo(r.value) : `${Number(r.value) / 100}%`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {lastResult && (
        <Card className="border-success/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-ink">Latest Pay-In Split Breakdown</h3>
              <p className="font-mono text-xs text-ink-subtle">
                Ref: {lastResult.reference} · Provider Tx: {lastResult.providerTxId}
              </p>
            </div>
            <StatusBadge status={lastResult.status} />
          </div>
          {lastResult.execution && (
            <div className="mt-4 space-y-2">
              <p className="text-xs text-ink-muted">
                Allocated: <strong>{formatKobo(lastResult.execution.totalAllocatedMinor)}</strong> · Remaining:{' '}
                <strong>{formatKobo(lastResult.execution.remainingMinor)}</strong>
              </p>
              <div className="divide-y divide-surface-divider text-sm">
                {lastResult.execution.items.map((item) => (
                  <div key={item.id} className="flex items-center justify-between py-2">
                    <div>
                      <p className="font-medium text-ink">
                        P{item.priority} · {item.ruleName} → {item.destinationLabel}
                      </p>
                      {item.reason && <p className="text-xs text-danger">{item.reason}</p>}
                    </div>
                    <div className="text-right">
                      <p className="tabular-nums font-semibold">{formatKobo(item.actualMinor)}</p>
                      <StatusBadge status={item.status} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      <Card>
        <h3 className="mb-3 text-base font-semibold text-ink">Historical Admin Pay-In Runs</h3>
        {runs.length === 0 ? (
          <p className="text-sm text-ink-subtle">No admin pay-in runs recorded yet.</p>
        ) : (
          <div className="divide-y divide-surface-divider text-sm">
            {runs.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <p className="font-mono text-xs font-medium text-ink">{r.reference}</p>
                  <p className="text-xs text-ink-subtle">{formatDateTime(r.createdAt)}</p>
                  {r.errorMessage && <p className="text-xs text-danger">{r.errorMessage}</p>}
                </div>
                <div className="text-right">
                  <p className="tabular-nums font-semibold text-ink">{formatKobo(r.amountMinor)}</p>
                  <StatusBadge status={r.status} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

export default function AdminPayinPage() {
  return (
    <AdminShell title="Sandbox Salary Pay-In">
      <Suspense fallback={<LoadingSkeleton rows={4} />}>
        <AdminPayinContent />
      </Suspense>
    </AdminShell>
  );
}
