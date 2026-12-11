export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6 py-16">
      <div className="rounded-2xl border border-surface-border bg-surface p-8 shadow-sm">
        <span className="inline-flex items-center rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
          PaySplit Foundation
        </span>
        <h1 className="mt-4 text-3xl font-bold tracking-tight text-ink">
          Automated Salary Splitting
        </h1>
        <p className="mt-3 text-base text-ink-muted">
          Core financial domain, PostgreSQL ledger invariants, security headers, and health diagnostics are initialized.
        </p>
      </div>
    </main>
  );
}
