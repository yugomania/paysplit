'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Building2, Copy, Share2 } from 'lucide-react';
import { apiFetch, formatDate, formatKobo } from '@/lib/api-client';
import { AppShell, useAuthUser } from '@/components/layouts/AppShell';
import { Button, Card, ErrorBanner, Input, LoadingSkeleton, StatCard, StatusBadge } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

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

function SalaryAccountContent() {
  const { user } = useAuthUser();
  const { toast } = useToast();
  const [acct, setAcct] = useState<SalaryAccountDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [provisioning, setProvisioning] = useState(false);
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

  async function handleProvision() {
    setProvisioning(true);
    setError(null);
    try {
      await apiFetch('/api/salary-account', { method: 'POST', body: JSON.stringify({}) });
      toast('success', 'Salary collection account provisioned!');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Provisioning failed');
    } finally {
      setProvisioning(false);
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
              KYC approval is required before provisioning your dedicated salary collection account (current status:{' '}
              <strong>{user.kycStatus}</strong>).
            </p>
            <Link href="/onboarding/kyc">
              <Button size="sm">Complete KYC</Button>
            </Link>
          </div>
        </Card>
      )}

      {!acct ? (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-ink">Provision Dedicated Salary Account</h2>
              <p className="text-sm text-ink-muted">
                Generate a dedicated Nigerian virtual bank account linked to your PaySplit ledger.
              </p>
            </div>
            <Button loading={provisioning} disabled={user.kycStatus !== 'APPROVED'} onClick={handleProvision}>
              Provision Salary Account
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

            {acct.failureReason && (
              <div className="mt-4">
                <ErrorBanner message={acct.failureReason} />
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
            <h3 className="text-base font-semibold text-ink">Expected Salary Date</h3>
            <p className="mt-1 text-xs text-ink-muted">
              Select your expected payday (1–31; short months automatically use the last calendar day). This date is
              informational only and never triggers automatic splits without a confirmed salary credit.
            </p>
            <form onSubmit={handleSaveSchedule} className="mt-4 flex flex-wrap items-end gap-3">
              <div className="w-40">
                <Input
                  label="Day of month (1–31)"
                  type="number"
                  min={1}
                  max={31}
                  required
                  value={day}
                  onChange={(e) => setDay(e.target.value)}
                />
              </div>
              <Button type="submit" loading={savingDay}>
                Save Expected Date
              </Button>
              {acct.nextExpectedDate && (
                <p className="pb-2 text-xs text-ink-muted">
                  Next expected date: <strong className="text-ink">{formatDate(acct.nextExpectedDate)}</strong>
                </p>
              )}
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
