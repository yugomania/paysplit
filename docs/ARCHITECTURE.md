# PaySplit Architecture

> **Final status reference (2026-12-15):** See [Final Project Status](FINAL_PROJECT_STATUS.md) for current evidence, sandbox boundaries and outstanding verification.

## 1. Repository Layout
```text
paysplit/
├── packages/core/                 # Provider-independent financial domain
│   ├── src/money.ts               # BigInt minor-unit (kobo) & basis-point math
│   ├── src/split.ts               # Deterministic priority split engine
│   ├── src/ledger.ts              # Double-entry postings & balance rules
│   ├── src/status.ts              # Transfer & KYC state machines, date clamping
│   └── src/ports.ts               # PaymentProvider, VerificationProvider, EmailProvider
├── apps/web/
│   ├── drizzle/                   # Version-controlled SQL migrations & triggers
│   └── src/
│       ├── lib/public-env.ts      # Public-only Zod env
│       ├── server/
│       │   ├── env.ts             # Server-only Zod env (`server-only`)
│       │   ├── logger.ts          # Structured JSON logger with PII/secret redaction
│       │   ├── http.ts            # Central error handling & Zod body parser
│       │   ├── crypto.ts          # Argon2id, AES-256-GCM, SHA-256, HMAC
│       │   ├── db/                # Drizzle client + schema
│       │   ├── providers/         # HePaid, Paystack, Dojah, ZeptoMail and assessment simulators
│       │   └── ...                # Auth, ledger, and split services
│       └── app/                   # Next.js App Router pages & API Route Handlers
└── .github/workflows/ci.yml       # Lint, typecheck, test, build, Dependency audit, Gitleaks
```

## 2. Database Roles, Pooled Connections & RLS
- **Migration role (`neondb_owner`):** Owns tables and executes `drizzle-kit migrate`.
- **Application privilege role (`paysplit_app`), granted to the restricted login role `paysplit_runtime`:** Granted `SELECT, INSERT, UPDATE, DELETE` on operational tables, and strictly `SELECT, INSERT` (no `UPDATE`/`DELETE`/`TRUNCATE`) on `ledger_entries`, `ledger_transactions`, and `audit_logs`.
- **Pooled connections + RLS:** With `pg.Pool` / Neon PgBouncer, session-level `SET` variables would leak across pooled requests. Every RLS-protected request executes inside `db.transaction()` and issues `SET LOCAL app.current_user_id = '<uuid>'` (or `SET LOCAL app.is_admin = 'true'`) so the setting is scoped strictly to that transaction.

## 3. Scheduled Recovery and Durable Email Outbox

`runScheduledTick()` in `reconciliation-service.ts` recovers interrupted salary credits, reconciles transfers, processes reminders and summaries, drains the email outbox and purges expired records. Vercel cron and GitHub Actions can invoke `/api/internal/tick` with bearer authentication.

The email outbox uses deduplication keys, `FOR UPDATE SKIP LOCKED` and a five-attempt failure threshold. The schema also defines `durable_jobs`; a general-purpose leased worker with eight-attempt retries is not established by the inspected runtime code and is not claimed as operational. See the final status for hosted workflow evidence.
