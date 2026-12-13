# PaySplit

Automated salary-splitting fintech application (Nigeria / `NGN`) built with Next.js App Router, TypeScript, Tailwind CSS, Radix UI, Drizzle ORM, Neon PostgreSQL, and a provider-independent `@paysplit/core` financial domain package.

- **Reporting, Statements & Notifications (Milestone 3A):**
  - `GET /api/dashboard`, `GET /api/transactions`, `GET /api/transactions/[id]`, `GET /api/transactions/[id]/receipt` (PDF via `pdfkit`, eligible only for `SUCCEEDED` transactions), `GET /api/statements` (JSON, CSV with formula-injection neutralization, and PDF reconciled with `ledger_entries`).
  - `GET/PATCH /api/notifications`, `GET/PATCH /api/me/notifications` (preference-aware optional alerts; mandatory security/service notices always delivered).
  - `GET /api/admin/overview`, `GET /api/admin/users`, `GET /api/admin/users/[id]`, `GET /api/admin/transactions`, `GET /api/admin/transactions/[id]`.
  - **PDF & CSV Tool Choices:** `pdfkit` (`serverExternalPackages`) generates receipts and statements in pure Node.js on Vercel Hobby without headless Chromium or paid PDF APIs; CSV export uses an in-house RFC 4180 serializer with `=`, `+`, `-`, `@`, `\t`, `\r` prefix neutralization.

## Repository Status
**Current stage:** Full-Stack Integration, Password Recovery, Security & Admin Management Complete (Prompt 08G). Double-entry ledger, Neon PostgreSQL least-privilege runtime (`paysplit_runtime`) + RLS, customer & admin authentication + password recovery, Dojah/Demo KYC, HePaid & Paystack sandbox integrations, dev-only Beneficiary transfer simulator, Wallets, Beneficiaries, Split Rules, automatic & manual split execution, reporting/statements, and Figma-aligned UI are implemented and verified.

## Payment Provider & Sandbox Setup (HePaid)
- **Base URL (Test):** `https://hepaid-be-dev-14573850302.europe-west1.run.app/v1` (`HEPAID_BASE_URL`)
- **Required Env Vars:** `HEPAID_BASE_URL`, `HEPAID_SECRET_KEY` (`hp_test_sk_...`), `HEPAID_WEBHOOK_SECRET` (`whsec_...`)
- **Webhook Endpoint:** `POST /api/webhooks/hepaid` (verifies `HePaid-Signature: t=...,v1=...` over raw body, enforces mode isolation, deduplicates via `webhook_events`, and handles `wallet.credited`, `transfer.succeeded`, `transfer.failed`, `transfer.reversed`, and `ping`).
- **Admin Sandbox Pay-In (`FR-32`):** Authenticated admins use `GET/POST /api/admin/payin` to inspect eligible users (`emailVerifiedAt` + `APPROVED` KYC + `ACTIVE` salary account) and initiate sandbox salary credits via `POST /v1/wallets/{wallet}/credits`, exercising the same `confirmSalaryCredit` + `executeSplit` ledger flow.
- **Known Limitations:** Live ZeptoMail SMTP delivery and live Dojah KYC verification remain unverified until authorized sandbox credentials are supplied (`KYC_PROVIDER_MODE=demo` provides deterministic synthetic KYC that is hard-blocked under `hp_live_*` keys). `HEPAID_WEBHOOK_SECRET` must be configured in the HePaid Console once the public HTTPS URL is deployed.

## Quick Start

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment:**
   Copy `.env.example` to `.env` and fill in your sandbox/database values (never commit `.env`):
   ```bash
   cp .env.example .env
   ```
3. **Run database migrations (Neon PostgreSQL):**
   ```bash
   npm run db:migrate -w @paysplit/web
   ```
4. **Run checks:**
   ```bash
   npm run lint
   npm run typecheck
   npm test
   npm run build
   ```
5. **Start local dev server:**
   ```bash
   npm run dev
   ```
   Health check: `GET http://localhost:3000/api/health`

## Documentation
- [Architecture & Durable Jobs](docs/ARCHITECTURE.md)
- [Security & Threat Model](SECURITY.md)
- [Tool Choices & Trade-offs](TOOL_CHOICES.md)
- [Requirements Traceability Matrix](docs/REQUIREMENTS_TRACEABILITY.md)
