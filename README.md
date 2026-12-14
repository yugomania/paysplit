# PaySplit

PaySplit is an automated salary-partitioning and disbursement web application built for Nigerian (`NGN`) earners. Once a user's incoming salary is confirmed in their dedicated virtual collection account, PaySplit automatically partitions the funds across priority-ordered savings Goal Wallets and external Beneficiaries according to fixed-amount or percentage rules backed by a double-entry financial ledger.

---

## Live Application (Assessment Sandbox)

- **Customer Application:** [https://paysplit-gamma.vercel.app](https://paysplit-gamma.vercel.app)
- **Customer Registration:** [https://paysplit-gamma.vercel.app/register](https://paysplit-gamma.vercel.app/register)
- **Customer Sign In:** [https://paysplit-gamma.vercel.app/login](https://paysplit-gamma.vercel.app/login)
- **Administrator Console:** [https://paysplit-gamma.vercel.app/admin/login](https://paysplit-gamma.vercel.app/admin/login)

> **Sandbox Notice:** This deployment operates strictly in **Assessment Sandbox Mode** (`APP_ENV=assessment`, `SANDBOX_SIMULATION_ENABLED=true`). No real-money banking settlement occurs.

---

## Key Features

- **Authentication & Recovery:** Registration with email verification, rate-limited verification resend, login/logout, role-separated customer and administrator password recovery, and reauthenticated password changes.
- **Nigerian Sandbox KYC:** Country/phone onboarding, BVN/NIN lookup and webcam/upload liveness via Dojah Sandbox (`KYC_PROVIDER_MODE=dojah`), plus deterministic Demo mode (`KYC_PROVIDER_MODE=demo`), normalized status tracking, and server-side financial gating.
- **Dedicated Salary Collection Account & Schedule:** One-time virtual collection account provisioning per verified, KYC-approved user and expected monthly salary day (1–31 with short-month clamping).
- **Wallets & Beneficiaries:** Categorized Goal Wallets with optional targets, internal Wallet-to-Salary transfers, Nigerian bank listing, account name resolution, and masked Beneficiary management.
- **Priority Split Engine:** Fixed (`NGN`) and Percentage (`basis points` of original confirmed salary) rules, priorities 1–10 with `createdAt` tie-breaking, draft/activate/pause/resume/soft-delete lifecycle, automatic splitting on confirmed salary credits, and explicit-confirmation manual **Run Split Now** with stale-preview protection.
- **Double-Entry Accounting & Reporting:** Immutable `ledger_transactions` and `ledger_entries` enforced by PostgreSQL deferred balance triggers, transaction history with search/filters, PDF receipts (`pdfkit`), reconciled JSON/CSV/PDF statements, and reauthenticated personal data export (`GET /api/me/export`).
- **Notifications & Admin Oversight:** In-app notification feed, preference-aware transactional emails via ZeptoMail + durable `email_outbox`, scheduled monthly split summaries, admin overview metrics, masked customer inspection, and sandbox salary pay-in/simulation controls.

---

## Technology Stack

### Application & Infrastructure
- **Frontend & Full-Stack Framework:** Next.js 16.5 (App Router, Node.js runtime), React 19, TypeScript (strict mode)
- **Styling & UI Primitives:** Tailwind CSS, Radix UI (`@radix-ui/react-dialog`), `lucide-react`, locally bundled `@fontsource/inter`
- **Database & ORM:** Neon PostgreSQL (`paysplit_runtime` least-privilege role + Row-Level Security), Drizzle ORM, `pg`
- **Validation & Security:** Zod, `@node-rs/argon2` (Argon2id), AES-256-GCM encryption for temporary secrets & sensitive outbox payloads
- **Documents & Email:** `pdfkit` (receipts & statements), `nodemailer` (ZeptoMail SMTP)
- **External Sandbox Providers:** HePaid (virtual accounts, bank list), Paystack (Test Mode checkout & signed webhooks), Dojah (Sandbox BVN/NIN lookup & liveness)
- **Hosting & Automation:** Vercel Hobby (application & daily cron), GitHub Actions (CI with PostgreSQL 16 service container + 15-minute scheduler workflow)

### Development & Verification Tooling (Not Bundled at Runtime)
- **Testing:** Vitest (`@paysplit/core` unit/property tests and `@paysplit/web` restricted-runtime integration tests), Playwright (browser verification)
- **Code Quality & Security Scanning:** ESLint, TypeScript (`tsc --noEmit`), Gitleaks

---

## System Architecture

```mermaid
flowchart LR
  User["Customer / Admin Browser"] --> NextApp["Next.js App Router (Vercel)"]
  NextApp --> Auth["Auth, CSRF & RBAC Guards"]
  NextApp --> Domain["@paysplit/core Split & Ledger Engine"]
  NextApp --> DB[("Neon PostgreSQL (RLS + Deferred Triggers)")]
  NextApp --> Outbox["Encrypted Email Outbox"]
  Outbox --> SMTP["ZeptoMail SMTP"]
  NextApp --> Providers["HePaid / Paystack / Dojah Sandboxes"]
  Providers -- "Signed Webhooks" --> NextApp
  Scheduler["Vercel Cron / GitHub Actions"] -- "Bearer Token" --> Tick["/api/internal/tick"]
  Tick --> DB
  Tick --> Outbox
```

---

## Financial Architecture

- **Integer Minor Units:** All monetary values use `bigint` kobo (`1 NGN = 100 kobo`). Percentage rules use integer basis points (`100 bps = 1.00%`). No floating-point arithmetic is used.
- **Calculation Base & Priority:** Percentage rules always compute against the **original confirmed salary** (not the remaining balance), evaluated in ascending priority (`1` to `10`, `createdAt` tie-breaker).
- **Insufficient Funds:** Rules are **full-or-skip**—if remaining available funds cannot cover a rule's full requested amount, that rule is skipped (`SKIPPED`) and subsequent affordable rules continue; any unallocated remainder stays in `USER_SALARY`.
- **Double-Entry Ledger:** Every salary deposit, wallet allocation, wallet-to-salary move, transfer hold, settlement, failure release, and reversal posts balanced `DEBIT`/`CREDIT` rows verified by deferred PostgreSQL constraint triggers (`enforce_ledger_transaction_balanced`).
- **Idempotency & Recovery:** Salary credits deduplicate by `providerEventId` and `payCycleKey`; manual splits require explicit confirmation, `idempotencyKey`, and fresh preview validation; interrupted `CONFIRMED` credits are recovered safely by `recoverInterruptedSalaryCredits()`.
- **Authentication Token Expiration:** Email verification links (registration and resend) expire in **30 minutes**; customer and administrator password reset links expire in **15 minutes** (configured centrally in `apps/web/src/server/auth-tokens.ts`). Expired or superseded authentication links are blocked from outbox delivery.

### Practical Split Example (`₦100,000` Salary)

| Destination | Rule | Expected Allocation |
|---|---|---|
| Rent Wallet | 30% | ₦30,000 |
| Savings Wallet | 20% | ₦20,000 |
| Beneficiary A | 15% | ₦15,000 |
| Beneficiary B | Fixed | ₦10,000 |
| Remaining Salary | Unallocated balance | ₦25,000 |
| **Total** | | **₦100,000** |

> *Note:* In sandbox assessment mode, the two external Beneficiary outcomes use the isolated Assessment Beneficiary Simulator unless genuine provider settlement is enabled by the provider.

---

## Local Installation & Setup

### Prerequisites
- Node.js `>=20` (CI and Vercel use `22.x`)
- PostgreSQL 16+ or Neon PostgreSQL database

### Steps
1. **Clone & Install:**
   ```bash
   git clone https://github.com/yugomania/paysplit.git
   cd paysplit
   npm install
   ```
2. **Configure Environment:**
   ```bash
   cp .env.example .env
   ```
   Fill in `DATABASE_URL` (restricted `paysplit_runtime` role), `DATABASE_MIGRATION_URL` (owner/migration role for Drizzle CLI only), generated secrets (`SESSION_SECRET`, `KYC_ENCRYPTION_KEY`, `TICK_SECRET`, `CRON_SECRET`), and sandbox provider credentials.
3. **Apply Migrations & Create Restricted Runtime Role:**
   ```bash
   npm run db:migrate -w @paysplit/web
   ```
   Ensure `paysplit_runtime` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`) has `GRANT paysplit_app TO paysplit_runtime` and is used for `DATABASE_URL`.
4. **Create an Administrator Account Securely:**
   ```bash
   node apps/web/scripts/bootstrap-admin.mjs
   ```
   Follow the interactive hidden terminal prompt to set the admin email and password.
5. **Start Development Server & Verify:**
   ```bash
   npm run dev
   ```
   Health endpoint: `GET http://localhost:3000/api/health`

---

## Environment Variables

| Variable | Purpose | Required | Applicability | Sensitive |
|---|---|---|---|---|
| `APP_ENV` | `local`, `assessment`, or `production` | Yes (Vercel) | Runtime | No |
| `SANDBOX_SIMULATION_ENABLED` | `true` to enable assessment simulators | Assessment only | Assessment | No |
| `NEXT_PUBLIC_APP_URL` | Canonical trusted HTTPS origin | Recommended | Runtime/Build | No |
| `DATABASE_URL` | Restricted `paysplit_runtime` PostgreSQL URL | Yes | Runtime | Yes |
| `DATABASE_MIGRATION_URL` | Owner URL for Drizzle migrations only | Migrations/CI | Local/CI only | Yes |
| `SESSION_SECRET` | Session & preview signing secret (32+ chars) | Yes | Runtime | Yes |
| `KYC_ENCRYPTION_KEY` | 64-hex AES-256-GCM key for `kyc_secrets` & outbox | Yes | Runtime | Yes |
| `TICK_SECRET` | Bearer token for GitHub Actions `/api/internal/tick` | Yes | Runtime/Actions | Yes |
| `CRON_SECRET` | Bearer token for Vercel Cron `/api/internal/tick` | Optional | Vercel | Yes |
| `PAYMENT_PROVIDER` | `hepaid` (default) or `paystack` | Yes | Runtime | No |
| `HEPAID_BASE_URL` | HePaid API base URL | Yes | Runtime | No |
| `HEPAID_SECRET_KEY` | HePaid sandbox key (`hp_test_sk_...`) | Yes | Runtime | Yes |
| `HEPAID_WEBHOOK_SECRET` | HePaid webhook HMAC secret | When registered | Runtime | Yes |
| `PAYSTACK_BASE_URL` | `https://api.paystack.co` | Yes | Runtime | No |
| `PAYSTACK_PUBLIC_KEY` | Paystack Test Mode public key (`pk_test_...`) | Simulation | Runtime | No |
| `PAYSTACK_SECRET_KEY` | Paystack Test Mode secret key (`sk_test_...`) | Simulation | Runtime | Yes |
| `PAYSTACK_WEBHOOK_SECRET` | Paystack webhook signing secret | Webhooks | Runtime | Yes |
| `PAYSTACK_WEBHOOK_URL` | Public Paystack webhook callback URL | Post-deploy | Metadata | No |
| `KYC_PROVIDER_MODE` | `dojah` or `demo` | Yes | Runtime | No |
| `DOJAH_BASE_URL` | `https://sandbox.dojah.io` | When `dojah` | Runtime | No |
| `DOJAH_APP_ID` | Dojah sandbox App ID | When `dojah` | Runtime | Yes |
| `DOJAH_SECRET_KEY` | Dojah sandbox secret key | When `dojah` | Runtime | Yes |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM` | ZeptoMail SMTP delivery | Email delivery | Runtime | `SMTP_PASSWORD` |

---

## Sandbox Testing Guide

### Dojah Sandbox KYC
- **Mode:** `KYC_PROVIDER_MODE=dojah` (`https://sandbox.dojah.io`)
- Use official Dojah sandbox test BVN/NIN identities (e.g., `22222222222` / `70123456789`). Never enter real government IDs or personal biometric expectations—Dojah sandbox returns simulated liveness responses and does not perform live ID-photo face matching.

### Optional Paystack test payout for a Zenith beneficiary

1. Use a dedicated assessment customer with an active salary account. On `/beneficiaries`, select Zenith Bank (057), enter Paystack's [test account](https://paystack.com/docs/payments/test-payments/) `1000000001` and save. The saved fixture name is simulated. PaySplit resolves the recipient again with Paystack before sending.
2. Activate a single fixed beneficiary rule for that account. Pause other rules for a clear test. Check the Paystack Test Mode balance separately. Salary checkout does not establish that payout funds are available.
3. On `/admin/payin`, select the customer, enter a test salary covering the rule and tick **Use Paystack Test Mode** before initializing checkout. The option is off by default. Only matching rules in this automatic split use this route. Manual splits and other fixtures retain their existing behavior.
4. Complete the test checkout. Open the payout link on the salary row and select **Check Paystack test status**. If prompted, use the test OTP in the admin form only. Refresh the existing reference to check an uncertain result. Do not start another checkout to retry it.
5. Confirm the same `pszen_` reference, amount and outcome in Paystack Test Mode and PaySplit. A completed salary checkout alone proves no beneficiary settlement. The simulator cannot override a provider result. Verified failures release the hold. Ambiguous results stay in flight for verification.

Requires assessment simulation enabled, Paystack test keys, the official Paystack API origin and signed webhook delivery. This path uses Paystack's [transfer API](https://paystack.com/docs/api/transfer/). Automated tests isolate provider calls. A successful provider payout still needs independent sandbox confirmation.

### Synthetic Beneficiary Fixtures (Assessment Simulator)
Use these test accounts on `/beneficiaries`:

| Bank (Code) | Account Number | Expected Outcome |
|---|---|---|
| Zenith Bank (`057`) | `1000000001` | Simulated success by default, Paystack result when explicitly selected above |
| GTBank (`058`) | `1000000002` | Successful |
| Access Bank (`044`) | `1000000003` | Successful |
| First Bank (`011`) | `1000000004` | Pending (admin simulatable) |
| UBA (`033`) | `1000000005` | Failed (immediate refund) |
| Sterling Bank (`232`) | `1000000006` | Reversible success |

### Paystack Test Checkout Salary Simulation
1. Sign in as an administrator at `/admin/login` and open `/admin/payin`.
2. Under **Paystack Sandbox Salary Simulation**, select a KYC-approved customer with an active salary account and enter an amount (e.g. `100000`).
3. Complete the Paystack Test Mode checkout using Paystack's official test card/success option. Paystack delivers a signed `charge.success` webhook to `/api/webhooks/paystack`, which verifies the transaction with Paystack and triggers the split engine.
4. If a successful Paystack test transaction remains pending, match its reference to the existing salary row. Choose **Verify Paystack payment** and review the customer and amount before confirming. This can credit the salary ledger and execute currently active rules, including opted-in test transfers. It never creates another checkout. **Refresh Status** only reloads the records.
5. If verification reports a mismatch, check the original reference and webhook response in Paystack Test Mode. Do not create a second checkout. Completing a PaySplit test salary records an internal ledger credit and does not fund a HePaid wallet.

---

## Deployment Guide (Vercel Hobby)
- **Root Directory:** `apps/web`
- **Framework Preset:** `Next.js`
- **Node.js Version:** `22.x`
- Configure `APP_ENV=assessment`, `SANDBOX_SIMULATION_ENABLED=true`, restricted `DATABASE_URL`, `NEXT_PUBLIC_APP_URL=https://paysplit-gamma.vercel.app`, and provider test keys in Vercel Environment Variables (never deploy `DATABASE_MIGRATION_URL`).
- Register `https://paysplit-gamma.vercel.app/api/webhooks/paystack` in Paystack Test Mode Dashboard (and `/api/webhooks/hepaid` in HePaid Console when available).
- `apps/web/vercel.json` runs `/api/internal/tick` daily (`0 2 * * *` via `CRON_SECRET`), and `.github/workflows/tick.yml` runs every 15 minutes when `PAYSPLIT_APP_URL` and `TICK_SECRET` GitHub Actions secrets are configured.

---

## Security, Testing & API Documentation

- **Security:** Argon2id password hashing, SHA-256 opaque session cookies, Origin/Referer CSRF checks, Neon RLS (`paysplit_runtime`), deferred ledger balance triggers, AES-256-GCM encryption + post-delivery redaction for sensitive outbox tokens, and `GET /api/me/export` reauthentication. PaySplit is a capstone sandbox application and is not production-certified or independently penetration-tested.
- **Tests:**
  - `npm run lint` — ESLint
  - `npm run typecheck` — TypeScript (`@paysplit/core` + `@paysplit/web`)
  - `npm test` — Vitest (`@paysplit/core` unit/property tests + `@paysplit/web` sequential integration tests against restricted runtime role)
  - `npm run build` — Production Next.js build
- **API Specification:** [docs/openapi.yaml](docs/openapi.yaml)
- **Supporting Docs:** [SECURITY.md](SECURITY.md), [TOOL_CHOICES.md](TOOL_CHOICES.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/REQUIREMENTS_TRACEABILITY.md](docs/REQUIREMENTS_TRACEABILITY.md), [docs/FINAL_PRD_COMPLIANCE_MATRIX.md](docs/FINAL_PRD_COMPLIANCE_MATRIX.md), [docs/PROMPT_09C_REMEDIATION_REPORT.md](docs/PROMPT_09C_REMEDIATION_REPORT.md)

---

## Known Limitations
- **Sandbox-Only Operation:** No real-money settlement occurs.
- **Dojah Biometric Scope:** Dojah sandbox performs simulated liveness checks without live ID-photo facial matching.
- **External Beneficiary Settlement:** HePaid sandbox `/v1/banks/resolve` returns `422 invalid_recipient` in previous tests. Paystack previously requested OTP and showed zero test balance. Only the opted-in Zenith test flow above attempts a Paystack payout for a fixture.
- **HePaid Webhook:** `HEPAID_WEBHOOK_SECRET` registration awaits HePaid Console access; synchronous Admin Sandbox Pay-In operates independently.
