'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api-client';
import { AppShell, useAuthUser } from '@/components/layouts/AppShell';
import { Button, Card, ErrorBanner, Input, LoadingSkeleton, PasswordInput, StatusBadge } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

interface PrefsDto {
  salaryReceived: boolean;
  disbursementReceipt: boolean;
  failedTransfer: boolean;
  monthlySummary: boolean;
}

function SettingsContent() {
  const { user, refreshUser } = useAuthUser();
  const { toast } = useToast();

  const [firstName, setFirstName] = useState(user.firstName);
  const [lastName, setLastName] = useState(user.lastName);
  const [phone, setPhone] = useState(user.phone ?? '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [prefs, setPrefs] = useState<PrefsDto | null>(null);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPw, setSavingPw] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  const [exportPassword, setExportPassword] = useState('');
  const [exportingData, setExportingData] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const loadPrefs = useCallback(async () => {
    try {
      const res = await apiFetch<PrefsDto>('/api/me/notifications');
      setPrefs(res);
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    void loadPrefs();
  }, [loadPrefs]);

  async function handleProfileSave(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiFetch('/api/me/profile', {
        method: 'PATCH',
        body: JSON.stringify({ firstName, lastName, ...(phone ? { phone } : {}) }),
      });
      await refreshUser();
      toast('success', 'Profile updated.');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Unable to update profile');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handlePrefsSave(next: PrefsDto) {
    setPrefs(next);
    setSavingPrefs(true);
    try {
      await apiFetch('/api/me/notifications', {
        method: 'PATCH',
        body: JSON.stringify(next),
      });
      toast('success', 'Notification preferences saved.');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Unable to save preferences');
    } finally {
      setSavingPrefs(false);
    }
  }

  async function handlePasswordChange(e: React.FormEvent) {
    e.preventDefault();
    setPwError(null);
    if (newPassword !== confirmPassword) {
      setPwError('Passwords do not match.');
      return;
    }
    setSavingPw(true);
    try {
      await apiFetch('/api/me/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      toast('success', 'Password changed and other sessions signed out.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Unable to change password');
    } finally {
      setSavingPw(false);
    }
  }

  async function handleExportData(e: React.FormEvent) {
    e.preventDefault();
    setExportError(null);
    setExportingData(true);
    try {
      const res = await fetch('/api/me/export', {
        method: 'GET',
        credentials: 'include',
        headers: { 'x-reauth-password': exportPassword },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? `Export failed (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'paysplit-personal-data.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportPassword('');
      toast('success', 'Personal data export downloaded.');
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to export personal data');
    } finally {
      setExportingData(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">Verification & Salary Account</h2>
            <p className="text-xs text-ink-muted">{user.email}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={user.emailVerified ? 'EMAIL_VERIFIED' : 'UNVERIFIED'} />
            <StatusBadge status={user.kycStatus} />
            <Link href="/salary-account">
              <Button size="sm" variant="outline">
                Salary Schedule
              </Button>
            </Link>
          </div>
        </div>
      </Card>

      <Card>
        <h3 className="text-base font-semibold text-ink">Profile Details</h3>
        <form onSubmit={handleProfileSave} className="mt-4 grid gap-4 sm:grid-cols-2">
          <Input label="First name" required value={firstName} onChange={(e) => setFirstName(e.target.value)} />
          <Input label="Last name" required value={lastName} onChange={(e) => setLastName(e.target.value)} />
          <div className="sm:col-span-2">
            <Input label="Phone number" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+2348012345678" />
          </div>
          <div className="sm:col-span-2 flex justify-end">
            <Button type="submit" loading={savingProfile}>
              Save Profile
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <h3 className="text-base font-semibold text-ink">Notification Preferences</h3>
        <p className="mt-1 text-xs text-ink-muted">
          Mandatory security, verification, and password reset notices are always sent regardless of these settings.
        </p>
        {!prefs ? (
          <div className="mt-4">
            <LoadingSkeleton rows={1} />
          </div>
        ) : (
          <div className="mt-4 space-y-3 text-sm">
            {[
              { key: 'salaryReceived' as const, label: 'Salary received alerts' },
              { key: 'disbursementReceipt' as const, label: 'Disbursement receipts' },
              { key: 'failedTransfer' as const, label: 'Failed transfer alerts' },
              { key: 'monthlySummary' as const, label: 'Monthly split summary' },
            ].map((item) => (
              <label key={item.key} className="flex items-center justify-between rounded-sm border border-surface-border p-3">
                <span className="font-medium text-ink">{item.label}</span>
                <input
                  type="checkbox"
                  disabled={savingPrefs}
                  checked={prefs[item.key]}
                  onChange={(e) => void handlePrefsSave({ ...prefs, [item.key]: e.target.checked })}
                  className="h-4 w-4 rounded border-surface-border text-brand-500"
                />
              </label>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <h3 className="text-base font-semibold text-ink">Change Password</h3>
        <form onSubmit={handlePasswordChange} className="mt-4 space-y-4">
          {pwError && <ErrorBanner message={pwError} />}
          <PasswordInput
            label="Current password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
          <PasswordInput
            label="New password"
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
          <PasswordInput
            label="Confirm new password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
          />
          <div className="flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={async () => {
                await apiFetch('/api/auth/logout', { method: 'POST', body: JSON.stringify({}) }).catch(() => {});
                window.location.href = '/login';
              }}
            >
              Sign out
            </Button>
            <Button type="submit" loading={savingPw}>
              Update Password
            </Button>
          </div>
        </form>
      </Card>
      <Card>
        <h3 className="text-base font-semibold text-ink">Personal Data Export</h3>
        <p className="mt-1 text-xs text-ink-muted">
          Download a JSON copy of your profile, masked KYC/beneficiary details, wallets, rules, and transaction history.
          Sensitive secrets, password hashes, and raw BVN/NIN values are excluded.
        </p>
        <form onSubmit={handleExportData} className="mt-4 space-y-4">
          {exportError && <ErrorBanner message={exportError} />}
          <PasswordInput
            label="Confirm current password to export"
            required
            value={exportPassword}
            onChange={(e) => setExportPassword(e.target.value)}
          />
          <div className="flex justify-end">
            <Button type="submit" variant="outline" loading={exportingData}>
              Download My Data (JSON)
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <AppShell title="Settings">
      <SettingsContent />
    </AppShell>
  );
}
