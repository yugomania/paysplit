'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { AppShell, useAuthUser } from '@/components/layouts/AppShell';
import { Button, Card, ErrorBanner, Input, Select } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

function ProfileSetupContent() {
  const { user, refreshUser } = useAuthUser();
  const router = useRouter();
  const { toast } = useToast();

  const [country, setCountry] = useState(user.country ?? 'NG');
  const [phone, setPhone] = useState(user.phone ?? '');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await apiFetch('/api/me/profile', {
        method: 'PATCH',
        body: JSON.stringify({ country, phone }),
      });
      await refreshUser();
      toast('success', 'Profile saved! Continue to identity verification.');
      router.push('/onboarding/kyc');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl">
      <Card>
        <h2 className="text-lg font-semibold text-ink">Step 1: Country & Phone Number</h2>
        <p className="mt-1 text-sm text-ink-muted">
          PaySplit v1 launches in Nigeria (NGN). Enter your Nigerian mobile number to continue KYC.
        </p>
        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {error && <ErrorBanner message={error} />}
          <Select label="Country" value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="NG">Nigeria (NG)</option>
          </Select>
          <Input
            label="Phone number"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+2348012345678 or 08012345678"
          />
          <div className="flex justify-end gap-3 pt-2">
            <Button type="submit" loading={loading}>
              Save & Continue to KYC
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

export default function OnboardingProfilePage() {
  return (
    <AppShell title="Profile Setup">
      <ProfileSetupContent />
    </AppShell>
  );
}
