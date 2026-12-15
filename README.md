# PaySplit

> **Final status reference (2026-12-15):** See [Final Project Status](docs/FINAL_PROJECT_STATUS.md) for current evidence, sandbox boundaries and outstanding verification.

PaySplit is an automated salary-partitioning and disbursement web application built for Nigerian (`NGN`) earners. Once a user's incoming salary is confirmed in their dedicated virtual collection account, PaySplit automatically partitions the funds across priority-ordered savings Goal Wallets and external Beneficiaries according to fixed-amount or percentage rules backed by a double-entry financial ledger.

---

**Judges and reviewers** · [Start the evaluator testing guide](#evaluator-testing-guide) · [Test bank accounts](#test-bank-accounts) · [Check the results](#check-the-results)

## Live Application (Assessment Sandbox)

- [Product demo video](https://youtu.be/U1e0SnxfJ2Q)
- [Final project status](docs/FINAL_PROJECT_STATUS.md)
- [Architecture](docs/ARCHITECTURE.md) · [Tool choices](TOOL_CHOICES.md) · [Final PRD matrix](docs/FINAL_PRD_COMPLIANCE_MATRIX.md)

The NGN 100,000 evaluator example is not a verified provider maximum; larger payments have not been independently verified.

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

> *Note:* In sandbox assessment mode, the two external Beneficiary outcomes use the isolated Assessment Beneficiary Simulator for the GTBank and Access Bank example below.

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

## Evaluator testing guide

[Open PaySplit](https://paysplit-gamma.vercel.app) in a browser. No local installation or personal API keys are needed. Look for the assessment banner after signing in. Use test data only. Never send real money to the displayed account numbers.

**Goal:** Follow a ₦100,000 test salary from checkout to two wallets, two simulated beneficiaries and a ₦25,000 salary remainder. The optional Zenith exercise checks a separate Paystack test transfer.

### Access for judges

| Access | How to start | What you can test |
|---|---|---|
| Customer | [Register](https://paysplit-gamma.vercel.app/register) with an inbox you control or [sign in](https://paysplit-gamma.vercel.app/login) with a dedicated assessment account supplied privately | Your own profile, KYC, salary account, wallets, beneficiaries, rules, transactions and statements |
| Administrator | Open [Admin sign-in](https://paysplit-gamma.vercel.app/admin/login) in a separate browser profile or private window | Start and verify salary checkouts, inspect users and transactions, and review supported test transfers |

There is no separate read-only judge role. Customer registration cannot grant admin access. If you have customer access only, ask the project owner to run the pay-in for your test account while you watch the customer dashboard. You only need to identify the test customer. Keep passwords, email links, OTPs and keys private. Administrators should use only the agreed assessment accounts.

### Prepare the customer

1. **Sign up.** Use a unique password with at least eight characters, an uppercase letter, a lowercase letter and a digit. Open the latest verification email within 30 minutes. If it expires, request another. [Customer password reset](https://paysplit-gamma.vercel.app/forgot-password) links expire after 15 minutes.
2. **Complete [Profile](https://paysplit-gamma.vercel.app/onboarding/profile).** Select Nigeria and enter the sandbox phone example `08012345678`.
3. **Open [Identity verification](https://paysplit-gamma.vercel.app/onboarding/kyc).** Choose **one** Dojah sandbox identity, BVN `22222222222` or NIN `70123456789`, then select **Verify Identity**. Never use a real BVN or NIN.
4. **Complete the sandbox liveness step.** Use **Upload Selfie Image** with an approved test image or use **Open Camera** with consent. **Complete Liveness Check** sends the image to Dojah's sandbox. This tests the integration only. It does not establish a production face-to-ID match. If you prefer not to submit an image, request a pre-verified test customer from the project owner.
5. **Open [Salary Account](https://paysplit-gamma.vercel.app/salary-account).** After approval, select **Create Salary Account** once if needed. Wait for **ACTIVE**. This is the customer's incoming collection account. The accounts below are outgoing recipients. Setting an expected payday does not trigger a split.

### Test bank accounts

On [Beneficiaries](https://paysplit-gamma.vercel.app/beneficiaries), enter a label, choose the bank, enter the ten-digit number, select **Verify**, review the name and select **Save Beneficiary**. For the first walkthrough, save only GTBank and Access Bank.

| Bank | Code | Account number | Expected assessment result |
|---|---|---|---|
| Guaranty Trust Bank (GTBank) | `058` | `1000000002` | Beneficiary A · simulated success |
| Access Bank | `044` | `1000000003` | Beneficiary B · simulated success |
| Zenith Bank | `057` | `1000000001` | Simulated success by default. [Opt in to Paystack verification](#optional-paystack-zenith-transfer) for a provider result |
| First Bank of Nigeria | `011` | `1000000004` | Simulated pending transfer. Funds remain in flight |
| United Bank for Africa (UBA) | `033` | `1000000005` | Simulated failure. The hold returns to salary |
| Sterling Bank | `232` | `1000000006` | Simulated success eligible for a later simulated reversal |

The sandbox simulator supplies these outcomes. Only the Zenith number is used here for an official Paystack test payout. The hosted build hides the manual simulator outcome buttons. A Sterling reversal is not automatic.

### Run the ₦100,000 assessment

1. On [Wallets](https://paysplit-gamma.vercel.app/wallets), create Rent and Savings. On [Split Rules](https://paysplit-gamma.vercel.app/rules), create and **Activate** the four rules below. Use a fresh test customer or pause unrelated rules. Record starting balances.

   | Priority | Destination | Rule input | Expected distribution |
   |---|---|---|---:|
   | 1 | Rent wallet | Percentage 30 | ₦30,000 |
   | 2 | Savings wallet | Percentage 20 | ₦20,000 |
   | 3 | Beneficiary A (GTBank) | Percentage 15 | ₦15,000 |
   | 4 | Beneficiary B (Access) | Fixed 10000 | ₦10,000 |

2. In the administrator window, open [Admin Pay-In](https://paysplit-gamma.vercel.app/admin/payin). Under **Sandbox Salary Simulation (Paystack Test Checkout)** search by customer name or email, select the exact customer email from the searchable selector, enter `100000` and leave the Zenith checkbox **off**. Select **Initialize Sandbox Salary Simulation** once. Save the reference beginning with `ps_salsim_`.
3. Select **Open Paystack Test Checkout**. Confirm Test Mode, choose **Card** and use **Success** if offered. For manual entry use Paystack's [published test card](https://paystack.com/docs/payments/test-payments/) `4084 0840 8408 4081`, expiry `12/27`, CVV `408`. Use the linked documentation if the example expires. Never use a personal card.
4. Return to Admin Pay-In and choose **Refresh Status**. Find the same reference under **Recent Sandbox Salary Simulations**. If it remains **PENDING**, follow the recovery steps below. A completed checkout credits the PaySplit test ledger. It does not fund the HePaid wallet or establish that a beneficiary was paid.

**Alternative HePaid test:** For a separate run, the administrator can use **Initiate Sandbox Salary Pay-In** and **Submit Sandbox Pay-In**. This creates a separate salary event. Never use it to retry a pending Paystack checkout.

### Check the results

- Refresh the customer [Dashboard](https://paysplit-gamma.vercel.app/dashboard). With these four active rules, the expected changes are **+₦25,000 available salary**, **+₦50,000 in wallets**, **₦25,000 in simulated payouts** and **₦0 newly in flight**. Each percentage uses the original salary.
- Open [Split history](https://paysplit-gamma.vercel.app/splits) and compare the four amounts. On [Transactions](https://paysplit-gamma.vercel.app/transactions), confirm a single salary credit and open a successful transaction to download its receipt. Export [Statements](https://paysplit-gamma.vercel.app/statements) for the test period as CSV or PDF.
- Optional customer check after recording the results: move ₦1,000 from Savings back to Salary. Savings should fall by ₦1,000 and salary should rise by ₦1,000 without a new salary credit.
- With **no active rules**, the full ₦100,000 should remain in salary. Do not press **Run Split Now** to verify an automatic split.

### Recover a pending salary checkout

**Refresh Status** rereads PaySplit's saved status. If Paystack Test Mode shows a successful charge but PaySplit still shows **PENDING**, match the reference, customer and amount. Select **Verify Paystack payment** on that row. Review the confirmation carefully. Verification can credit the customer and run the currently active rules. It reuses the original payment reference.

If verification fails or reports a mismatch, stop and share the reference and error privately with the project owner. Do not start a second checkout, create another account or share a webhook payload. A pending salary account, a pending checkout and a pending beneficiary transfer are different states.

### Optional Paystack Zenith transfer

1. Use a separate assessment customer or pause the previous rules. Save Zenith Bank `057` / `1000000001` and activate one fixed ₦5,000 beneficiary rule. The saved account name can be simulated. PaySplit resolves the account with Paystack again before dispatch.
2. For a **new** Paystack salary checkout of ₦100,000, enable **Use Paystack Test Mode** for the Zenith rule before initialization. This option applies only to the matching automatic split. Other fixtures retain their simulator behavior.
3. On the completed salary row, follow **Check Paystack test payout or approve OTP**, then **Check Paystack test status**. Only the authorized business administrator should complete an OTP challenge in the app. Never send an OTP to another person.
4. Compare the `pszen_` reference, amount and status in [Admin Transactions](https://paysplit-gamma.vercel.app/admin/transactions) and Paystack Test Mode. Only a verified transfer success demonstrates a provider-backed test payout. A balance restriction, pending OTP or failed transfer is a separate outcome. Do not repeat the salary checkout to retry a payout.

[Paystack transfer testing](https://paystack.com/docs/v2/disbursements/get-started) · [Paystack payment verification](https://paystack.com/docs/payments/verify-payments/) · [Tool choices](TOOL_CHOICES.md)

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
