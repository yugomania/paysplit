import Link from 'next/link';
import { PaySplitLogo } from '@/components/ui/primitives';

export function AuthLayout({
  title,
  subtitle,
  badge,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  badge?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-surface text-ink">
      {/* Top Bar matching Figma Auth/Admin Login */}
      <header className="flex h-[68px] w-full items-center justify-between border-b border-surface-divider bg-surface px-6 sm:px-12">
        <Link href="/" className="inline-flex items-center focus:outline-none">
          <PaySplitLogo />
        </Link>
        {badge && (
          <span className="inline-flex items-center rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700">
            {badge}
          </span>
        )}
      </header>

      {/* Centered Clean Form */}
      <main className="flex flex-1 flex-col items-center justify-center px-4 py-12">
        <div className="w-full max-w-[440px]">
          <div className="text-center">
            <h1 className="text-[28px] font-semibold tracking-tight text-ink">{title}</h1>
            {subtitle && <p className="mt-1.5 text-sm text-ink-subtle">{subtitle}</p>}
          </div>
          <div className="mt-7">{children}</div>
          {footer && (
            <div className="mt-6 border-t border-surface-divider pt-4 text-center text-sm text-ink-muted">
              {footer}
            </div>
          )}
        </div>
      </main>

      {/* Subtle Footer matching Figma Admin Login */}
      <footer className="flex h-14 items-center justify-between border-t border-surface-divider px-6 text-xs text-ink-subtle sm:px-12">
        <span>Paysplit 2026</span>
        <span>Automated Salary Splitting (NGN)</span>
      </footer>
    </div>
  );
}
