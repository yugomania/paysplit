'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { AuthLayout } from '@/components/layouts/AuthLayout';
import { Button, ErrorBanner, Input, PasswordInput } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

export default function AdminLoginPage() {
  const router = useRouter();
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ role: 'USER' | 'ADMIN' }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      if (res.role !== 'ADMIN') {
        await apiFetch('/api/auth/logout', { method: 'POST', body: JSON.stringify({}) }).catch(() => {});
        setError('Administrator privileges are required to sign in here.');
        return;
      }
      toast('success', 'Signed in to Admin Console.');
      router.push('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      badge="Admin Operations"
      title="Administrator Sign In"
      subtitle="Restricted access for PaySplit operations and sandbox salary pay-in."
      footer={
        <Link href="/login" className="font-medium text-brand-600 hover:underline">
          Customer sign in →
        </Link>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <ErrorBanner message={error} />}
        <Input label="Admin email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <PasswordInput label="Password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <div className="flex justify-end">
          <Link href="/admin/forgot-password" className="text-xs font-medium text-brand-600 hover:underline">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" size="lg" loading={loading} className="w-full">
          Sign in to Console
        </Button>
      </form>
    </AuthLayout>
  );
}
