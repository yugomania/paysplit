'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowLeftRight,
  Bell,
  Building2,
  ChevronDown,
  FileSpreadsheet,
  GitBranch,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { ApiClientError, apiFetch, formatDateTime } from '@/lib/api-client';
import { Button, LoadingSkeleton, PaySplitLogo, StatusBadge } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';

export interface AuthUserDto {
  id: string;
  role: 'USER' | 'ADMIN';
  email: string;
  firstName: string;
  lastName: string;
  country: string | null;
  phone: string | null;
  emailVerified: boolean;
  kycStatus: string;
  sandboxMode?: { enabled: boolean; appEnv: string };
}

interface NotificationItem {
  id: string;
  title: string;
  body: string;
  kind: string;
  readAt: string | null;
  createdAt: string;
}

const AuthContext = createContext<{ user: AuthUserDto; refreshUser: () => Promise<void> } | null>(null);

export function useAuthUser() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuthUser must be used inside AppShell');
  return ctx;
}

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/salary-account', label: 'Salary Account', icon: Building2 },
  { href: '/wallets', label: 'Wallets', icon: Wallet },
  { href: '/beneficiaries', label: 'Beneficiaries', icon: Users },
  { href: '/rules', label: 'Split Rules', icon: GitBranch },
  { href: '/splits', label: 'Split History', icon: History },
  { href: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
  { href: '/statements', label: 'Statements', icon: FileSpreadsheet },
  { href: '/settings', label: 'Settings', icon: Settings },
];

const TOP_NAV_PRIMARY = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/transactions', label: 'Transactions' },
  { href: '/wallets', label: 'Wallets' },
  { href: '/beneficiaries', label: 'Beneficiaries' },
  { href: '/rules', label: 'Split Rules' },
];

const TOP_NAV_SECONDARY = [
  { href: '/salary-account', label: 'Salary Account', icon: Building2 },
  { href: '/splits', label: 'Split History', icon: History },
  { href: '/statements', label: 'Statements', icon: FileSpreadsheet },
  { href: '/settings', label: 'Settings', icon: Settings },
];

const MOBILE_TABS = [
  { href: '/dashboard', label: 'Home', icon: LayoutDashboard },
  { href: '/wallets', label: 'Wallets', icon: Wallet },
  { href: '/rules', label: 'Rules', icon: GitBranch },
  { href: '/transactions', label: 'History', icon: ArrowLeftRight },
  { href: '/settings', label: 'Settings', icon: Settings },
];

export function AppShell({
  title,
  hideHeader = false,
  children,
}: {
  title: string;
  hideHeader?: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { toast } = useToast();

  const [user, setUser] = useState<AuthUserDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [notifs, setNotifs] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const loadUser = useCallback(async () => {
    try {
      const me = await apiFetch<AuthUserDto>('/api/me');
      if (me.role === 'ADMIN') {
        router.replace('/admin');
        return;
      }
      if (!me.emailVerified) {
        router.replace('/verify-email');
        return;
      }
      setUser(me);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace('/login');
        return;
      }
    } finally {
      setLoading(false);
    }
  }, [router]);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await apiFetch<{ unreadCount: number; items: NotificationItem[] }>('/api/notifications');
      setUnreadCount(res.unreadCount);
      setNotifs(res.items);
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    void loadUser();
  }, [loadUser]);

  useEffect(() => {
    if (user) void loadNotifications();
  }, [user, loadNotifications]);

  async function handleMarkAllRead() {
    try {
      await apiFetch('/api/notifications', {
        method: 'PATCH',
        body: JSON.stringify({ markAllRead: true }),
      });
      setUnreadCount(0);
      setNotifs((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })));
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Failed to update notifications');
    }
  }

  async function handleMarkOneRead(id: string) {
    try {
      await apiFetch('/api/notifications', {
        method: 'PATCH',
        body: JSON.stringify({ notificationId: id }),
      });
      setNotifs((prev) => prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n)));
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // Ignore
    }
  }

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST', body: JSON.stringify({}) });
    } catch {
      // Ignore
    }
    router.replace('/login');
  }

  if (loading || !user) {
    return (
      <div className="mx-auto max-w-6xl p-6">
        <LoadingSkeleton rows={4} />
      </div>
    );
  }

  return (
    <AuthContext.Provider value={{ user, refreshUser: loadUser }}>
      <div className="flex min-h-screen flex-col bg-[#f9f9f9] text-ink">
        {/* Figma Top Navigation Bar */}
        <header className="sticky top-0 z-30 border-b border-[#e4e7ec] bg-white">
          <div className="mx-auto flex h-[68px] max-w-[1440px] items-center justify-between px-4 sm:px-8">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open navigation menu"
                className="rounded-[10px] border border-[#e4e7ec] p-2 text-ink-muted hover:bg-surface-muted lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
              <Link href="/dashboard">
                <PaySplitLogo />
              </Link>
            </div>

            {/* Centered Horizontal Nav */}
            <nav className="hidden h-full items-center gap-7 lg:flex" aria-label="Main navigation">
              {TOP_NAV_PRIMARY.map((item) => {
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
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

              <div className="relative flex h-full items-center">
                <button
                  type="button"
                  onClick={() => setMoreOpen((o) => !o)}
                  className={`flex h-full items-center gap-1 border-b-2 px-1 text-[14px] transition-colors ${
                    TOP_NAV_SECONDARY.some((s) => pathname === s.href || pathname.startsWith(`${s.href}/`))
                      ? 'border-[#33a7f5] font-medium text-[#171918]'
                      : 'border-transparent font-normal text-[#464646] hover:text-[#171918]'
                  }`}
                >
                  <span>Account</span>
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
                {moreOpen && (
                  <div className="absolute left-0 top-full mt-1 w-52 rounded-[14px] border border-[#e4e7ec] bg-white p-1.5 shadow-modal">
                    {TOP_NAV_SECONDARY.map((item) => {
                      const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                      const Icon = item.icon;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => setMoreOpen(false)}
                          className={`flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-[13px] font-medium transition-colors ${
                            active ? 'bg-brand-50 text-brand-700' : 'text-[#464646] hover:bg-surface-muted hover:text-[#171918]'
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span>{item.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            </nav>

            {/* Right Controls */}
            <div className="flex items-center gap-2.5">
              <Link href="/onboarding/kyc" className="hidden xl:inline-flex">
                <StatusBadge status={user.kycStatus} />
              </Link>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((o) => !o)}
                  aria-label="Notifications"
                  className="relative flex h-9 w-9 items-center justify-center rounded-[10px] border border-[#e4e7ec] bg-white text-[#464646] hover:bg-surface-muted hover:text-[#171918]"
                >
                  <Bell className="h-4 w-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand-500 px-1 text-[10px] font-semibold text-white">
                      {unreadCount}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 rounded-[14px] border border-[#e4e7ec] bg-white p-3 shadow-modal">
                    <div className="mb-2 flex items-center justify-between border-b border-surface-divider pb-2">
                      <span className="text-xs font-semibold text-ink">Notifications</span>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={handleMarkAllRead}
                          className="text-xs font-medium text-brand-600 hover:underline"
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    {notifs.length === 0 ? (
                      <p className="py-4 text-center text-xs text-ink-subtle">No notifications yet.</p>
                    ) : (
                      <div className="max-h-72 space-y-2 overflow-y-auto">
                        {notifs.slice(0, 10).map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => !n.readAt && void handleMarkOneRead(n.id)}
                            className={`w-full rounded-[10px] p-2 text-left text-xs transition-colors ${
                              n.readAt ? 'bg-surface text-ink-muted' : 'bg-brand-50/60 text-ink'
                            }`}
                          >
                            <p className="font-semibold">{n.title}</p>
                            <p className="mt-0.5 text-ink-muted">{n.body}</p>
                            <p className="mt-1 text-[10px] text-ink-subtle">{formatDateTime(n.createdAt)}</p>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <Link
                href="/settings"
                aria-label="Settings"
                className="hidden items-center gap-2 rounded-[10px] border border-[#e4e7ec] bg-white px-2.5 py-1.5 hover:bg-surface-muted sm:flex"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-50 text-[11px] font-semibold text-brand-700">
                  {user.firstName.charAt(0).toUpperCase()}
                </span>
                <span className="max-w-[100px] truncate text-[13px] font-medium text-[#171918]">
                  {user.firstName}
                </span>
              </Link>

              <Button variant="ghost" size="sm" onClick={handleLogout} className="text-[#464646]">
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">Sign out</span>
              </Button>
            </div>
          </div>
        </header>

        {/* Mobile Drawer */}
        {drawerOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div className="fixed inset-0 bg-ink/40" onClick={() => setDrawerOpen(false)} />
            <aside className="relative z-10 flex w-64 flex-col bg-surface shadow-modal">
              <div className="flex h-[68px] items-center justify-between border-b border-surface-divider px-4">
                <PaySplitLogo />
                <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Close navigation">
                  <X className="h-5 w-5 text-ink-muted" />
                </button>
              </div>
              <nav className="flex-1 space-y-1 p-3">
                {NAV_ITEMS.map((item) => {
                  const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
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

        {/* Main Content */}
        <div className="flex min-w-0 flex-1 flex-col pb-20 lg:pb-0">
          {user.sandboxMode?.enabled && (
            <div className="border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-center text-xs font-medium text-amber-900">
              Sandbox / Assessment Mode ({user.sandboxMode.appEnv}) — Simulated test environment. No real money is processed.
            </div>
          )}
          {!hideHeader && (
            <div className="mx-auto w-full max-w-[1280px] px-4 pt-6 sm:px-8">
              <h1 className="text-[22px] font-semibold tracking-tight text-[#171918]">{title}</h1>
              <p className="mt-0.5 text-xs text-ink-subtle">
                <Link href="/dashboard" className="text-brand-600 hover:underline">
                  Dashboard
                </Link>
                <span className="mx-1.5">/</span>
                <span>{title}</span>
              </p>
            </div>
          )}
          <main className={hideHeader ? 'flex-1' : 'mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-8'}>
            {children}
          </main>
        </div>

        {/* Mobile Bottom Navigation */}
        <nav
          aria-label="Mobile navigation"
          className="fixed bottom-0 left-0 right-0 z-30 flex h-16 items-center justify-around border-t border-surface-border bg-surface px-2 lg:hidden"
        >
          {MOBILE_TABS.map((tab) => {
            const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
            const Icon = tab.icon;
            return (
              <Link
                key={tab.href}
                href={tab.href}
                className={`flex flex-col items-center gap-1 px-2 py-1 text-[11px] font-medium ${
                  active ? 'text-brand-600' : 'text-ink-subtle'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{tab.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </AuthContext.Provider>
  );
}
