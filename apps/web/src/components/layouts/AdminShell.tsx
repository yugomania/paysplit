'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowLeftRight,
  Banknote,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { ApiClientError, apiFetch } from '@/lib/api-client';
import { Button, LoadingSkeleton, PaySplitLogo } from '@/components/ui/primitives';
import type { AuthUserDto } from './AppShell';

const AdminContext = createContext<{ admin: AuthUserDto; refreshAdmin: () => Promise<void> } | null>(null);

export function useAdminUser() {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error('useAdminUser must be used inside AdminShell');
  return ctx;
}

const ADMIN_NAV = [
  { href: '/admin', label: 'Overview', icon: LayoutDashboard },
  { href: '/admin/users', label: 'Manage Users', icon: Users },
  { href: '/admin/payin', label: 'Salary Pay-In', icon: Banknote },
  { href: '/admin/transactions', label: 'Transactions', icon: ArrowLeftRight },
  { href: '/admin/settings', label: 'Settings', icon: Settings },
];

export function AdminShell({ title, children }: { title: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [admin, setAdmin] = useState<AuthUserDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const loadAdmin = useCallback(async () => {
    try {
      const me = await apiFetch<AuthUserDto>('/api/me');
      if (me.role !== 'ADMIN') {
        router.replace('/dashboard');
        return;
      }
      setAdmin(me);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace('/admin/login');
        return;
      }
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    void loadAdmin();
  }, [loadAdmin]);

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST', body: JSON.stringify({}) });
    } catch {
      // Ignore
    }
    router.replace('/admin/login');
  }

  if (loading || !admin) {
    return (
      <div className="mx-auto max-w-6xl p-6">
        <LoadingSkeleton rows={4} />
      </div>
    );
  }

  return (
    <AdminContext.Provider value={{ admin, refreshAdmin: loadAdmin }}>
      <div className="flex min-h-screen flex-col bg-[#f9f9f9] text-ink">
        {/* Figma Top Navigation Bar */}
        <header className="sticky top-0 z-30 border-b border-[#e4e7ec] bg-white">
          <div className="mx-auto flex h-[68px] max-w-[1440px] items-center justify-between px-4 sm:px-8">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open admin menu"
                className="rounded-[10px] border border-[#e4e7ec] p-2 text-ink-muted hover:bg-surface-muted lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
              <Link href="/admin" className="flex items-center gap-2.5">
                <PaySplitLogo />
                <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold text-brand-700">
                  <ShieldCheck className="h-3 w-3" />
                  ADMIN
                </span>
              </Link>
            </div>

            <nav className="hidden h-full items-center gap-7 lg:flex" aria-label="Administrator navigation">
              {ADMIN_NAV.map((item) => {
                const active = item.href === '/admin' ? pathname === '/admin' : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex h-full items-center border-b-2 px-1 text-[14px] transition-colors ${
                      active
                        ? 'border-[#33a7f5] font-medium text-[#171918]'
                        : 'border-transparent font-normal text-[#464646] hover:text-[#171918]'
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>

            <div className="flex items-center gap-2.5">
              <div className="hidden items-center gap-2 rounded-[10px] border border-[#e4e7ec] bg-white px-2.5 py-1.5 sm:flex">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-50 text-[11px] font-semibold text-brand-700">
                  {admin.firstName.charAt(0).toUpperCase()}
                </span>
                <span className="max-w-[120px] truncate text-[13px] font-medium text-[#171918]">
                  {admin.firstName}
                </span>
              </div>
              <Button variant="ghost" size="sm" onClick={handleLogout} className="text-[#464646]">
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">Sign out</span>
              </Button>
            </div>
          </div>
        </header>

        {drawerOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div className="fixed inset-0 bg-ink/40" onClick={() => setDrawerOpen(false)} />
            <aside className="relative z-10 flex w-64 flex-col bg-surface shadow-modal">
              <div className="flex h-[68px] items-center justify-between border-b border-surface-divider px-4">
                <PaySplitLogo />
                <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Close admin menu">
                  <X className="h-5 w-5 text-ink-muted" />
                </button>
              </div>
              <nav className="flex-1 space-y-1 p-3">
                {ADMIN_NAV.map((item) => {
                  const active = item.href === '/admin' ? pathname === '/admin' : pathname.startsWith(item.href);
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setDrawerOpen(false)}
                      className={`flex items-center gap-3 rounded-[10px] px-3 py-2.5 text-sm font-medium ${
                        active ? 'bg-brand-50 text-brand-700' : 'text-ink-muted hover:bg-surface-muted'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </nav>
              <div className="border-t border-surface-divider p-3">
                <Button variant="ghost" size="sm" className="w-full justify-start" onClick={handleLogout}>
                  <LogOut className="h-4 w-4" />
                  Sign out
                </Button>
              </div>
            </aside>
          </div>
        )}

        <div className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-8">
          {admin.sandboxMode?.enabled && (
            <div className="mb-4 rounded-[10px] border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900">
              Sandbox / Assessment Mode ({admin.sandboxMode.appEnv}) — Administrative simulations and synthetic payouts are isolated from real-money banking.
            </div>
          )}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-[22px] font-semibold tracking-tight text-[#171918]">{title}</h1>
              <p className="mt-0.5 text-xs text-ink-subtle">PaySplit Operations Console</p>
            </div>
          </div>
          <main>{children}</main>
        </div>
      </div>
    </AdminContext.Provider>
  );
}
