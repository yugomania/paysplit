'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Building2, Copy, Share2 } from 'lucide-react';
import { apiFetch, formatDate, formatKobo } from '@/lib/api-client';
import { AppShell, useAuthUser } from '@/components/layouts/AppShell';
import { Button, Card, ErrorBanner, Select, LoadingSkeleton, StatCard, StatusBadge } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { SALARY_ACCOUNT_COPY, getSalaryAccountStatusMessage } from '@/lib/salary-account-status';

interface SalaryAccountDto {
  id: string;
  providerWalletRef: string;
  currency: string;
  status: 'PENDING' | 'ACTIVE' | 'FAILED';
  accounts: Array<{ bankCode: string; bankName: string; accountNumber: string; accountName: string }>;
  expectedDayOfMonth: number | null;
  nextExpectedDate: string | null;
  salaryAvailableMinor: string;
  inFlightMinor: string;
  lastConfirmedSalary: {
    id: string;
    amountMinor: string;
    netMinor: string;
    status: string;
    receivedAt: string;
  } | null;
  failureReason: string | null;
}

function ordinalDay(day: number): string {
  const suffix = day % 100 >= 11 && day % 100 <= 13
    ? 'th'
    : day % 10 === 1 ? 'st' : day % 10 === 2 ? 'nd' : day % 10 === 3 ? 'rd' : 'th';
  return `${day}${suffix}`;
}

function SalaryAccountContent() {
  const { user } = useAuthUser();
  const { toast } = useToast();
  const [acct, setAcct] = useState<SalaryAccountDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [day, setDay] = useState('25');
  const [savingDay, setSavingDay] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<SalaryAccountDto | null>('/api/salary-account');
      setAcct(res);
      if (res?.expectedDayOfMonth) setDay(String(res.expectedDayOfMonth));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load salary account');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreateAccount() {
    if (creating || acct?.status === 'PENDING' || acct?.status === 'ACTIVE') return;
    setCreating(true);
    setError(null);
    try {
      const created = await apiFetch<SalaryAccountDto>('/api/salary-account', { method: 'POST', body: JSON.stringify({}) });
      if (created.status === 'ACTIVE') {
        toast('success', getSalaryAccountStatusMessage('ACTIVE'));
      } else if (created.status === 'PENDING') {
        toast('info', getSalaryAccountStatusMessage('PENDING'));
      } else {
        setError(getSalaryAccountStatusMessage('FAILED'));
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : getSalaryAccountStatusMessage('FAILED'));
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveSchedule(e: React.FormEvent) {
    e.preventDefault();
    setSavingDay(true);
    try {
      await apiFetch('/api/salary-account/schedule', {
        method: 'PATCH',
        body: JSON.stringify({ expectedDayOfMonth: Number(day) }),
      });
      toast('success', 'Expected salary day updated.');
      await load();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Failed to update schedule');
    } finally {
      setSavingDay(false);
    }
  }

  function handleCopy(text: string) {
    void navigator.clipboard.writeText(text);
    toast('success', 'Copied to clipboard');
  }

  async function handleShare(a: { bankName: string; accountNumber: string; accountName: string }) {
    const text = `PaySplit Salary Account\nBank: ${a.bankName}\nAccount Number: ${a.accountNumber}\nAccount Name: ${a.accountName}`;
    if (navigator.share) {
      await navigator.share({ title: 'PaySplit Salary Account', text }).catch(() => {});
    } else {
      handleCopy(text);
    }
  }

  if (loading) return <LoadingSkeleton rows={3} />;

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} onRetry={load} />}

      {user.kycStatus !== 'APPROVED' && (
        <Card className="border-accent-500/30 bg-accent-50">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink">
              Identity verification is required before creating your dedicated salary account (current status:{' '}
              <strong>{user.kycStatus.replace(/_/g, ' ')}</strong>).
            </p>
            <Link href="/onboarding/kyc">
              <Button size="sm">Verify Identity</Button>
            </Link>
          </div>
        </Card>
      )}

      {!acct ? (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-ink">{SALARY_ACCOUNT_COPY.heading}</h2>
              <p className="text-sm text-ink-muted">{SALARY_ACCOUNT_COPY.description}</p>
              <p className="text-xs font-medium text-ink-subtle">
                {getSalaryAccountStatusMessage(creating ? 'LOADING' : 'NOT_CREATED')}
              </p>
            </div>
            <Button
              loading={creating}
              disabled={creating || user.kycStatus !== 'APPROVED'}
              onClick={handleCreateAccount}
            >
              {creating ? SALARY_ACCOUNT_COPY.creatingLabel : SALARY_ACCOUNT_COPY.createButton}
            </Button>
          </div>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard
              label="Available Salary Balance"
              value={formatKobo(acct.salaryAvailableMinor)}
              icon={<Building2 className="h-5 w-5" />}
            />
            <StatCard
              label="In-Flight Transfers"
              value={formatKobo(acct.inFlightMinor)}
              subtext="Committed to pending payouts"
            />
            <StatCard
              label="Last Confirmed Salary"
              value={acct.lastConfirmedSalary ? formatKobo(acct.lastConfirmedSalary.netMinor) : '—'}
              subtext={acct.lastConfirmedSalary ? formatDate(acct.lastConfirmedSalary.receivedAt) : 'No pay-ins yet'}
            />
          </div>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-ink">Virtual Collection Account Details</h2>
                <p className="text-xs text-ink-subtle">Reference: {acct.providerWalletRef}</p>
              </div>
              <StatusBadge status={acct.status} />
            </div>

            {acct.status === 'ACTIVE' && (
              <p className="mt-3 text-sm font-medium text-success">{getSalaryAccountStatusMessage('ACTIVE')}</p>
            )}
            {acct.status === 'PENDING' && (
              <div className="mt-4 rounded-sm border border-brand-500/20 bg-brand-50 p-3 text-sm text-brand-700">
                {getSalaryAccountStatusMessage('PENDING')}
              </div>
            )}
            {acct.status === 'FAILED' && (
              <div className="mt-4 space-y-3">
                <ErrorBanner message={acct.failureReason || getSalaryAccountStatusMessage('FAILED')} />
                <Button loading={creating} disabled={creating} onClick={handleCreateAccount}>
                  {creating ? SALARY_ACCOUNT_COPY.creatingLabel : SALARY_ACCOUNT_COPY.createButton}
                </Button>
              </div>
            )}

            <div className="mt-4 space-y-3">
              {acct.accounts.map((a) => (
                <div
                  key={`${a.bankCode}-${a.accountNumber}`}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-sm border border-surface-border bg-surface-muted p-4"
                >
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-ink-subtle">{a.bankName}</p>
                    <p className="tabular-nums text-xl font-semibold text-ink">{a.accountNumber}</p>
                    <p className="text-sm text-ink-muted">{a.accountName}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => handleCopy(a.accountNumber)}>
                      <Copy className="h-4 w-4" />
                      Copy
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => handleShare(a)}>
                      <Share2 className="h-4 w-4" />
                      Share
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <h3 className="text-base font-semibold text-ink">Expected Monthly Payday</h3>
            <p className="mt-1 text-sm text-ink-muted">
              Choose the day you normally receive your salary each month.
            </p>
            <form onSubmit={handleSaveSchedule} className="mt-4 space-y-4">
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-40">
                  <Select label="Monthly payday" value={day} onChange={(e) => setDay(e.target.value)}>
                    {Array.from({ length: 31 }, (_, index) => index + 1).map((date) => (
                      <option key={date} value={date}>{ordinalDay(date)}</option>
                    ))}
                  </Select>
                </div>
                <Button type="submit" loading={savingDay}>
                  Save Monthly Payday
                </Button>
              </div>
              <div className="grid gap-3 rounded-sm border border-surface-border bg-surface-muted p-4 sm:grid-cols-2">
                <div>
                  <p className="text-xs text-ink-muted">Saved salary schedule</p>
                  <p className="mt-1 text-sm font-semibold text-ink">
                    {acct.expectedDayOfMonth ? `Every month on the ${ordinalDay(acct.expectedDayOfMonth)}` : 'Not set yet'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-ink-muted">Next expected salary date</p>
                  <p className="mt-1 text-sm font-semibold text-ink">
                    {acct.nextExpectedDate ? formatDate(acct.nextExpectedDate) : 'Save a payday to view the date'}
                  </p>
                </div>
              </div>
              {String(acct.expectedDayOfMonth ?? '') !== day && (
                <p className="text-xs text-ink-muted">Save your selection to update the schedule and next expected date.</p>
              )}
              <p className="text-xs text-ink-muted">
                For shorter months, the last calendar day applies. Your payday is informational only.
                Automatic splits require a confirmed salary credit.
              </p>
            </form>
          </Card>
        </>
      )}
    </div>
  );
}

export default function SalaryAccountPage() {
  return (
    <AppShell title="Salary Collection Account">
      <SalaryAccountContent />
    </AppShell>
  );
}
