'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api-client';
import { AuthLayout } from '@/components/layouts/AuthLayout';
import { Button, ErrorBanner, Input } from '@/components/ui/primitives';

export default function AdminForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await apiFetch('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      badge="Admin Operations"
      title="Administrator Password Recovery"
      subtitle="Enter your administrator email to receive a password reset link."
      footer={
        <Link href="/admin/login" className="font-medium text-brand-600 hover:underline">
          Back to administrator sign in
        </Link>
      }
    >
      {submitted ? (
        <div className="space-y-4 text-sm text-ink-muted">
          <p>
            If an account exists for <strong>{email}</strong>, a password reset link has been queued.
          </p>
          <Link href="/admin/reset-password" className="block font-medium text-brand-600 hover:underline">
            Have a reset token? Enter it here →
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && <ErrorBanner message={error} />}
          <Input
            label="Admin email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="admin@paysplit.local"
          />
          <Button type="submit" size="lg" loading={loading} className="w-full">
            Send reset link
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
