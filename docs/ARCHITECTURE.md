# PaySplit Architecture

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
│       │   ├── providers/         # HePaid, Dojah, ZeptoMail adapters
│       │   └── ...                # Auth, ledger, and split services
│       └── app/                   # Next.js App Router pages & API Route Handlers
└── .github/workflows/ci.yml       # Lint, typecheck, test, build, npm audit, Gitleaks
```

## 2. Database Roles, Pooled Connections & RLS
- **Migration role (`neondb_owner`):** Owns tables and executes `drizzle-kit migrate`.
- **Application runtime role (`paysplit_app`):** Granted `SELECT, INSERT, UPDATE, DELETE` on operational tables, and strictly `SELECT, INSERT` (no `UPDATE`/`DELETE`/`TRUNCATE`) on `ledger_entries`, `ledger_transactions`, and `audit_logs`.
- **Pooled connections + RLS:** With `pg.Pool` / Neon PgBouncer, session-level `SET` variables would leak across pooled requests. Every RLS-protected request executes inside `db.transaction()` and issues `SET LOCAL app.current_user_id = '<uuid>'` (or `SET LOCAL app.is_admin = 'true'`) so the setting is scoped strictly to that transaction.

## 3. Durable Database-Backed Jobs
Vercel serverless functions terminate after returning a response; no in-memory timers or post-response background promises are used.

- **Table:** `durable_jobs` (`kind`: `SPLIT_EXECUTION | TRANSFER_DISPATCH | PROVIDER_RECONCILIATION | EMAIL_NOTIFICATION`).
- **Atomic claiming:** Workers claim batches inside a transaction using:
  `SELECT ... FROM durable_jobs WHERE status = 'PENDING' AND run_after <= now() ORDER BY run_after ASC LIMIT 10 FOR UPDATE SKIP LOCKED`
  and set `status = 'LOCKED'`, `locked_until = now() + interval '3 minutes'`, `locked_by = <workerId>`.
- **Recovery & Retries:** Expired leases (`status = 'LOCKED' AND locked_until < now()`) are reclaimed automatically by the next `/api/internal/tick` run. Failed attempts increment `attempts` and push `run_after` with exponential backoff until `max_attempts` (8), then move to `DEAD_LETTER`.
- **Concurrency protection:** `dedupe_key` (`UNIQUE`) prevents duplicate job enqueuing; money-moving jobs additionally lock `USER_SALARY` via `SELECT ... FOR UPDATE`.
