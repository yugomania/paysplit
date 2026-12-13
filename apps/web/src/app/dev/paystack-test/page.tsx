'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, ExternalLink, RefreshCw, ShieldAlert } from 'lucide-react';
import { AppShell } from '@/components/layouts/AppShell';
import { Button, Card, ErrorBanner, StatusBadge } from '@/components/ui/primitives';
import { apiFetch, formatDateTime, formatKobo } from '@/lib/api-client';

interface InitResult {
  reference: string;
  authorizationUrl: string;
  accessCode: string;
  publicKey: string;
  amountNaira: string;
}

interface VerifyResult {
  transaction: {
    reference: string;
    status: string;
    amountMinor: string;
    currency: string;
    channel: string | null;
  };
  webhookReceived: boolean;
  matchingWebhook: { eventId: string; eventType: string; processedAt: string } | null;
  recentPaystackWebhooks: Array<{ eventId: string; eventType: string; processedAt: string }>;
}

function PaystackTestContent() {
  const searchParams = useSearchParams();
  const initialRef = searchParams.get('reference') ?? '';

  const [initData, setInitData] = useState<InitResult | null>(null);
  const [reference, setReference] = useState(initialRef);
  const [verifyData, setVerifyData] = useState<VerifyResult | null>(null);
  const [loadingInit, setLoadingInit] = useState(false);
  const [loadingVerify, setLoadingVerify] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleVerify = useCallback(async (refToCheck: string) => {
    if (!refToCheck) return;
    setError(null);
    setLoadingVerify(true);
    try {
      const res = await apiFetch<VerifyResult>(
        `/api/dev/paystack-checkout?reference=${encodeURIComponent(refToCheck)}`,
      );
      setVerifyData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify Paystack transaction');
    } finally {
      setLoadingVerify(false);
    }
  }, []);

  useEffect(() => {
    if (initialRef) {
      setReference(initialRef);
      void handleVerify(initialRef);
    }
  }, [initialRef, handleVerify]);

  async function handleInitialize() {
    setError(null);
    setLoadingInit(true);
    setVerifyData(null);
    try {
      const res = await apiFetch<InitResult>('/api/dev/paystack-checkout', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setInitData(res);
      setReference(res.reference);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initialize Paystack checkout');
    } finally {
      setLoadingInit(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-[16px] border border-accent-500/30 bg-accent-50 p-4 text-sm text-ink">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-accent-600" />
          <div>
            <p className="font-semibold">Development-Only Paystack Sandbox Utility</p>
            <p className="mt-1 text-xs text-ink-muted">
              Isolated from production and salary ledgers. Test payments initiated here use{' '}
              <code>metadata.kind = &quot;dev_checkout_test&quot;</code> and will{' '}
              <strong>never credit your PaySplit salary balance</strong>.
            </p>
          </div>
        </div>
      </div>

      {error && <ErrorBanner message={error} />}

      <Card>
        <h2 className="text-base font-semibold text-ink">1. Initialize Genuine Paystack Test Checkout (NGN 1,000)</h2>
        <p className="mt-1 text-xs text-ink-muted">
          Calls <code>POST /transaction/initialize</code> with your Paystack <code>sk_test_</code> key and returns a
          genuine Paystack checkout URL.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button onClick={handleInitialize} loading={loadingInit}>
            Initialize NGN 1,000 Test Checkout
          </Button>
          {initData && (
            <a
              href={initData.authorizationUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-brand-500 bg-brand-50 px-4 text-sm font-medium text-brand-700 hover:bg-brand-100"
            >
              Open Paystack Checkout
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
        </div>
        {initData && (
          <div className="mt-4 rounded-[12px] border border-surface-divider bg-surface-muted p-3 text-xs">
            <p>
              <strong>Reference:</strong> <code>{initData.reference}</code>
            </p>
            <p className="mt-1">
              <strong>Public Key:</strong> <code>{initData.publicKey.slice(0, 12)}...</code>
            </p>
            <p className="mt-1">
              <strong>Test Card:</strong> Use Paystack&apos;s hosted <em>Success</em> card option or{' '}
              <code>4084 0841 2345 6781</code> (any future expiry, CVV <code>408</code>).
            </p>
          </div>
        )}
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">2. Verify Payment &amp; Signed Webhook Receipt</h2>
            <p className="mt-1 text-xs text-ink-muted">
              Confirms authoritative status via <code>GET /transaction/verify/:reference</code> and checks{' '}
              <code>webhook_events</code> for genuine Paystack-signed delivery.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={!reference}
            loading={loadingVerify}
            onClick={() => void handleVerify(reference)}
          >
            <RefreshCw className="h-4 w-4" />
            Check Status
          </Button>
        </div>

        {verifyData && (
          <div className="mt-4 space-y-3 rounded-[12px] border border-surface-divider bg-surface-muted p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-ink">
                {verifyData.transaction.reference} · {formatKobo(verifyData.transaction.amountMinor)}
              </span>
              <StatusBadge status={verifyData.transaction.status.toUpperCase()} />
            </div>
            <p className="text-xs text-ink-muted">
              Channel: {verifyData.transaction.channel ?? '—'} · Currency: {verifyData.transaction.currency}
            </p>
            <div className="flex items-center gap-2 text-xs">
              <CheckCircle2
                className={`h-4 w-4 ${verifyData.webhookReceived ? 'text-success' : 'text-ink-subtle'}`}
              />
              <span>
                {verifyData.webhookReceived && verifyData.matchingWebhook
                  ? `Signed Paystack webhook received (${verifyData.matchingWebhook.eventType} at ${formatDateTime(verifyData.matchingWebhook.processedAt)})`
                  : 'No Paystack webhook recorded for this reference yet (requires public HTTPS tunnel URL registered in Paystack Dashboard).'}
              </span>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function PaystackTestPage() {
  return (
    <AppShell title="Paystack Sandbox Checkout Utility">
      <PaystackTestContent />
    </AppShell>
  );
}
