'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Camera, CheckCircle2, Info, ShieldAlert, Upload } from 'lucide-react';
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
  const [cameraActive, setCameraActive] = useState(false);
  const [capturedReady, setCapturedReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  async function startCamera() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      });
    } catch {
      setError('Camera permission denied or unavailable. You can upload a selfie image instead.');
    }
  }

  function captureSelfie() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(640, video.videoWidth);
    canvas.height = Math.round((canvas.width / video.videoWidth) * video.videoHeight);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    setLivenessToken(dataUrl.replace(/^data:image\/jpeg;base64,/, ''));
    setCapturedReady(true);
    stopCamera();
  }

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      setLivenessToken(res.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, ''));
      setCapturedReady(true);
      stopCamera();
    };
    reader.readAsDataURL(file);
  }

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
        toast('success', 'Identity Verification Successful! You can now create your salary account.');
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

      <div className="rounded-sm border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
        <div className="flex items-start gap-2.5">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">Sandbox Assessment Mode</p>
            <p className="mt-1 text-xs text-amber-900">
              PaySplit is running in a test environment. Please use the provided test identities. Do not enter your real
              BVN, NIN or personal banking information. Sandbox liveness approval verifies the test flow only and does
              not establish genuine biometric identity matching against a government ID photograph.
            </p>
          </div>
        </div>
      </div>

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
            <div className="space-y-1 text-sm text-ink">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-5 w-5 text-success" />
                <span>Identity Verification Successful</span>
              </div>
              <p className="text-xs text-ink-muted">
                Your identity has been verified. You can now create your dedicated salary account and set up your salary
                splits.
              </p>
            </div>
            <Button onClick={() => router.push('/salary-account')}>Set Up Salary Account</Button>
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
              Biometric frames are transmitted in-memory only to the verification provider and are never stored by
              PaySplit.
            </p>
            <form onSubmit={handleLivenessSubmit} className="mt-4 space-y-4">
              {!kyc?.isSimulated && (
                <div className="space-y-3 rounded-[12px] border border-surface-divider bg-surface-muted p-4">
                  <div className="flex flex-wrap items-center gap-3">
                    {!cameraActive ? (
                      <Button type="button" variant="outline" size="sm" onClick={() => void startCamera()}>
                        <Camera className="h-4 w-4" />
                        Open Camera
                      </Button>
                    ) : (
                      <Button type="button" size="sm" onClick={captureSelfie}>
                        Capture Selfie Frame
                      </Button>
                    )}
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-[10px] border border-[#d0d5dd] bg-white px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-muted">
                      <Upload className="h-3.5 w-3.5" />
                      Upload Selfie Image
                      <input type="file" accept="image/*" className="hidden" onChange={handleFileUpload} />
                    </label>
                    {capturedReady && (
                      <span className="text-xs font-medium text-success">Selfie frame ready for verification</span>
                    )}
                  </div>
                  {cameraActive && (
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="max-h-56 w-full rounded-[10px] bg-ink object-cover"
                    />
                  )}
                </div>
              )}

              <Input
                label={kyc?.isSimulated ? 'Demo liveness token' : 'Base64 selfie payload (auto-filled on capture/upload)'}
                required
                value={livenessToken}
                onChange={(e) => {
                  setLivenessToken(e.target.value);
                  setCapturedReady(false);
                }}
                placeholder={kyc?.isSimulated ? 'demo:pass:selfie' : 'Capture via camera, upload image, or paste base64'}
                hint={kyc?.isSimulated ? 'Demo tokens: demo:pass:1, demo:pending:1, demo:expired:1' : undefined}
              />
              <Button type="submit" loading={submittingLive} disabled={!kyc?.idType || !livenessToken}>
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
