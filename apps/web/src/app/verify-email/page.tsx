'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { CheckCircle2 } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { AuthLayout } from '@/components/layouts/AuthLayout';
import { Button, ErrorBanner, Input } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

function VerifyEmailContent() {
  const router = useRouter();
  const params = useSearchParams();
  const { toast } = useToast();

  const tokenFromUrl = params.get('token') ?? '';
  const initialEmail = params.get('email') ?? '';

  const [token, setToken] = useState(tokenFromUrl);
  const [email, setEmail] = useState(initialEmail);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const attemptedTokenRef = useRef<string | null>(null);

  const verify = useCallback(
    async (tok: string) => {
      setError(null);
      setLoading(true);
      try {
        await apiFetch('/api/auth/verify-email', {
          method: 'POST',
          body: JSON.stringify({ token: tok }),
        });
        setVerified(true);
        setError(null);
        toast('success', 'Email verified!');
      } catch (err) {
        setVerified((prev) => {
          if (!prev) {
            setError(err instanceof Error ? err.message : 'Verification failed');
          }
          return prev;
        });
      } finally {
        setLoading(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    if (tokenFromUrl && attemptedTokenRef.current !== tokenFromUrl) {
      attemptedTokenRef.current = tokenFromUrl;
      void verify(tokenFromUrl);
    }
  }, [tokenFromUrl, verify]);

  async function handleResend(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResending(true);
    try {
      await apiFetch('/api/auth/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      toast('info', 'If your account exists and is unverified, a new verification link has been queued.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend verification email');
    } finally {
      setResending(false);
    }
  }

  if (verified) {
    return (
      <div className="space-y-4 text-center">
        <CheckCircle2 className="mx-auto h-12 w-12 text-success" />
        <p className="text-sm text-ink-muted">Your email is verified and your session is active.</p>
        <Button size="lg" className="w-full" onClick={() => router.push('/dashboard')}>
          Continue to Dashboard
        </Button>
        <Button variant="outline" size="lg" className="w-full" onClick={() => router.push('/login')}>
          Go to Sign in
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} />}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void verify(token);
        }}
        className="space-y-3"
      >
        <Input
          label="Verification token"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="Paste verification token from email"
          required
        />
        <Button type="submit" size="lg" loading={loading} className="w-full">
          Verify email
        </Button>
      </form>

      <form onSubmit={handleResend} className="space-y-3 border-t border-surface-divider pt-4">
        <Input
          label="Need a new verification link?"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Enter your registered email"
          required
        />
        <Button type="submit" variant="outline" loading={resending} className="w-full">
          Resend verification email
        </Button>
      </form>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <AuthLayout
      title="Verify your email"
      subtitle="Confirm your email address to activate your PaySplit account."
      footer={
        <Link href="/login" className="font-medium text-brand-600 hover:underline">
          Back to sign in
        </Link>
      }
    >
      <Suspense fallback={<p className="text-sm text-ink-muted">Loading...</p>}>
        <VerifyEmailContent />
      </Suspense>
    </AuthLayout>
  );
}
