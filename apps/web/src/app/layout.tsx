import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'PaySplit — Automated Salary Splitting',
  description: 'Automatically route incoming salary into savings wallets and beneficiaries.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-surface-muted text-ink antialiased">{children}</body>
    </html>
  );
}
