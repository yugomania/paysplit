'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { AuthLayout } from '@/components/layouts/AuthLayout';
import { Button, ErrorBanner, Input, PasswordInput } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

function AdminResetPasswordForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { toast } = useToast();

  const [token, setToken] = useState(params.get('token') ?? '');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ reset: boolean; role?: 'USER' | 'ADMIN' }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, password: newPassword, confirmPassword }),
      });
      toast('success', 'Password updated! Please sign in with your new password.');
      router.push(res.role === 'USER' ? '/login' : '/admin/login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password');
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <div className="space-y-3">
          <ErrorBanner message={error} />
          <Link
            href="/admin/forgot-password"
            className="inline-flex h-10 w-full items-center justify-center rounded-sm border border-surface-border bg-white px-4 text-sm font-medium text-brand-600 transition-colors hover:bg-surface-muted"
          >
            Request New Reset Link
          </Link>
        </div>
      )}
      <Input label="Reset token" required value={token} onChange={(e) => setToken(e.target.value)} />
      <PasswordInput
        label="New password"
        required
        hint="At least 8 characters with uppercase, lowercase, and a number."
        value={newPassword}
        onChange={(e) => setNewPassword(e.target.value)}
      />
      <PasswordInput
        label="Confirm new password"
        required
        value={confirmPassword}
        onChange={(e) => setConfirmPassword(e.target.value)}
      />
      <Button type="submit" size="lg" loading={loading} className="w-full">
        Update administrator password
      </Button>
    </form>
  );
}

export default function AdminResetPasswordPage() {
  return (
    <AuthLayout
      badge="Admin Operations"
      title="Set Administrator Password"
      subtitle="Enter your reset token and choose a strong password."
      footer={
        <Link href="/admin/login" className="font-medium text-brand-600 hover:underline">
          Back to administrator sign in
        </Link>
      }
    >
      <Suspense fallback={<p className="text-sm text-ink-muted">Loading...</p>}>
        <AdminResetPasswordForm />
      </Suspense>
    </AuthLayout>
  );
}
