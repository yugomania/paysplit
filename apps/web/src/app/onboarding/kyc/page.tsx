'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { AppShell, useAuthUser } from '@/components/layouts/AppShell';
import { Button, Card, ErrorBanner, Input, LoadingSkeleton, Select, StatusBadge } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

interface KycStatusDto {
  status: string;
  provider: string;
  isSimulated: boolean;
  idType: 'BVN' | 'NIN' | null;
  maskedId: string | null;
  livenessPassed: boolean;
  failureReason: string | null;
}

function KycContent() {
  const { user, refreshUser } = useAuthUser();
  const router = useRouter();
  const { toast } = useToast();

  const [kyc, setKyc] = useState<KycStatusDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [idType, setIdType] = useState<'BVN' | 'NIN'>('BVN');
  const [idNumber, setIdNumber] = useState('');
  const [livenessToken, setLivenessToken] = useState('');
  const [submittingId, setSubmittingId] = useState(false);
  const [submittingLive, setSubmittingLive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadKyc = useCallback(async () => {
    try {
      const data = await apiFetch<KycStatusDto>('/api/kyc/status');
      setKyc(data);
      if (data.isSimulated && !livenessToken) {
        setLivenessToken('demo:pass:selfie');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load KYC status');
    } finally {
      setLoading(false);
    }
  }, [livenessToken]);

  useEffect(() => {
    void loadKyc();
  }, [loadKyc]);

  async function handleIdentitySubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmittingId(true);
    try {
      await apiFetch('/api/kyc/identity', {
        method: 'POST',
        body: JSON.stringify({ idType, idNumber }),
      });
      await Promise.all([loadKyc(), refreshUser()]);
      toast('success', 'Identity check submitted. Complete liveness verification next.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Identity verification failed');
    } finally {
      setSubmittingId(false);
    }
  }

  async function handleLivenessSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmittingLive(true);
    try {
      const res = await apiFetch<{ status: string }>('/api/kyc/liveness', {
        method: 'POST',
        body: JSON.stringify({ selfieBase64: livenessToken }),
      });
      await Promise.all([loadKyc(), refreshUser()]);
      if (res.status === 'APPROVED') {
        toast('success', 'KYC approved! You can now provision your salary collection account.');
      } else {
        toast('info', `KYC status updated: ${res.status}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Liveness check failed');
    } finally {
      setSubmittingLive(false);
    }
  }

  if (loading) return <LoadingSkeleton rows={3} />;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {!user.phone && (
        <div className="flex items-center justify-between gap-3 rounded-sm border border-accent-500/30 bg-accent-50 p-4 text-sm">
          <div className="flex items-center gap-2 text-ink">
            <ShieldAlert className="h-4 w-4 text-accent-600" />
            <span>Complete your profile (country & phone) before submitting KYC.</span>
          </div>
          <Link href="/onboarding/profile" className="font-medium text-brand-600 hover:underline">
            Set profile →
          </Link>
        </div>
      )}

      {kyc?.isSimulated && (
        <div className="rounded-sm border border-brand-500/30 bg-brand-50 p-4 text-sm text-ink">
          <div className="flex items-start gap-2.5">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
            <div>
              <p className="font-semibold text-brand-900">Simulated Demo KYC Mode Active</p>
              <p className="mt-1 text-xs text-ink-muted">
                This environment uses synthetic test identities only (never enter a real BVN or NIN). Demo KYC cannot
                authorize real-money operations. Synthetic IDs: <code>22222222222</code> (Approve),{' '}
                <code>11111111111</code> (Pending), <code>99999999999</code> (Reject),{' '}
                <code>00000000000</code> (Action Required).
              </p>
            </div>
          </div>
        </div>
      )}

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-ink">Verification Status</h2>
            <p className="text-xs text-ink-muted">
              Provider: <span className="font-medium uppercase">{kyc?.provider ?? 'dojah'}</span>
              {kyc?.maskedId ? ` · ID: ${kyc.idType} (${kyc.maskedId})` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {kyc?.isSimulated && <StatusBadge status="SIMULATED" />}
            <StatusBadge status={kyc?.status ?? 'NOT_STARTED'} />
          </div>
        </div>

        {kyc?.failureReason && (
          <div className="mt-4">
            <ErrorBanner message={kyc.failureReason} />
          </div>
        )}

        {kyc?.status === 'APPROVED' && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-sm border border-success/25 bg-success-bg p-4">
            <div className="flex items-center gap-2.5 text-sm text-ink">
              <CheckCircle2 className="h-5 w-5 text-success" />
              <span>Your identity is verified. Provision your dedicated salary collection account next.</span>
            </div>
            <Button onClick={() => router.push('/salary-account')}>Provision Salary Account</Button>
          </div>
        )}
      </Card>

      {error && <ErrorBanner message={error} />}

      {kyc?.status !== 'APPROVED' && (
        <>
          <Card>
            <h3 className="text-base font-semibold text-ink">Step 1: Nigerian Identity (BVN or NIN)</h3>
            <form onSubmit={handleIdentitySubmit} className="mt-4 space-y-4">
              <Select label="Identity type" value={idType} onChange={(e) => setIdType(e.target.value as 'BVN' | 'NIN')}>
                <option value="BVN">Bank Verification Number (BVN)</option>
                <option value="NIN">National Identification Number (NIN)</option>
              </Select>
              <Input
                label="11-digit ID number"
                required
                maxLength={11}
                value={idNumber}
                onChange={(e) => setIdNumber(e.target.value.replace(/\D/g, ''))}
                placeholder={kyc?.isSimulated ? '22222222222' : 'Enter 11-digit synthetic test number'}
              />
              <Button type="submit" loading={submittingId}>
                Verify Identity
              </Button>
            </form>
          </Card>

          <Card>
            <h3 className="text-base font-semibold text-ink">Step 2: Biometric Liveness Check</h3>
            <p className="mt-1 text-xs text-ink-muted">
              Biometric frames are transmitted only to the verification provider and are never stored by PaySplit.
            </p>
            <form onSubmit={handleLivenessSubmit} className="mt-4 space-y-4">
              <Input
                label="Liveness payload / token"
                required
                value={livenessToken}
                onChange={(e) => setLivenessToken(e.target.value)}
                placeholder={kyc?.isSimulated ? 'demo:pass:selfie' : 'Paste base64 selfie capture'}
                hint={kyc?.isSimulated ? 'Demo tokens: demo:pass:1, demo:pending:1, demo:expired:1' : undefined}
              />
              <Button type="submit" loading={submittingLive} disabled={!kyc?.idType}>
                Complete Liveness Check
              </Button>
            </form>
          </Card>
        </>
      )}
    </div>
  );
}

export default function OnboardingKycPage() {
  return (
    <AppShell title="Identity Verification (KYC)">
      <KycContent />
    </AppShell>
  );
}
