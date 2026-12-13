'use client';

import React, { useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { AdminShell, useAdminUser } from '@/components/layouts/AdminShell';
import { Button, Card, ErrorBanner, Input, PasswordInput } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

function AdminSettingsContent() {
  const { admin, refreshAdmin } = useAdminUser();
  const { toast } = useToast();

  const [firstName, setFirstName] = useState(admin.firstName);
  const [lastName, setLastName] = useState(admin.lastName);
  const [phone, setPhone] = useState(admin.phone ?? '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPw, setSavingPw] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiFetch('/api/me/profile', {
        method: 'PATCH',
        body: JSON.stringify({ firstName, lastName, ...(phone ? { phone } : {}) }),
      });
      await refreshAdmin();
      toast('success', 'Administrator profile updated.');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Update failed');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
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

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Card>
        <h2 className="text-base font-semibold text-ink">Administrator Profile</h2>
        <p className="text-xs text-ink-subtle">{admin.email}</p>
        <form onSubmit={handleSaveProfile} className="mt-4 grid gap-4 sm:grid-cols-2">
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
        <h3 className="text-base font-semibold text-ink">Change Password</h3>
        <form onSubmit={handleChangePassword} className="mt-4 space-y-4">
          {pwError && <ErrorBanner message={pwError} />}
          <PasswordInput label="Current password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
          <PasswordInput label="New password" required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          <PasswordInput label="Confirm new password" required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
          <div className="flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={async () => {
                await apiFetch('/api/auth/logout', { method: 'POST', body: JSON.stringify({}) }).catch(() => {});
                window.location.href = '/admin/login';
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
    </div>
  );
}

export default function AdminSettingsPage() {
  return (
    <AdminShell title="Administrator Settings">
      <AdminSettingsContent />
    </AdminShell>
  );
}
