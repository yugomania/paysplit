# PaySplit — Deployment Readiness Report (Vercel & Neon)

> **Historical milestone record:** Findings and readiness verdicts below describe the original audit date, not necessarily the submitted application. Sandbox production-build lockout and missing CI database setup were subsequently remediated; scheduled tick workflow success is recorded in the [Final Project Status](docs/FINAL_PROJECT_STATUS.md). Provider limitations and unverified hosted effects remain as noted there.

**Audit Date:** 2026-12-13  
**Target Platform:** Vercel (Free Hobby Tier) + Neon PostgreSQL (Free Tier)  
**Scope:** Phases K, O, P, R

---

## 1. Vercel Monorepo & Runtime Compatibility

| Area | Status | Evidence / Notes |
|---|---|---|
| **Root Directory** | **Config Required** | Monorepo uses `npm` workspaces (`packages/core`, `apps/web`). In Vercel Project Settings, set **Root Directory** to `apps/web` (or add root `vercel.json`) and **Install Command** `npm install` at workspace root. |
| **Build Command** | **Verified** | `npm run build` (`next build`) compiles all **64** routes cleanly with `serverExternalPackages: ['@node-rs/argon2', 'pdfkit']` and `transpilePackages: ['@paysplit/core']`. |
| **PDFKit & Local Fonts** | **Verified** | `@fontsource/inter` and `/assets/cover/logo.svg` are bundled locally; `pdfkit` uses Node.js runtime (`export const runtime = 'nodejs'`). |
| **Production Cookies & Origin** | **Verified** | `auth.ts` sets `secure: process.env.NODE_ENV === 'production' && isHttps` when `NEXT_PUBLIC_APP_URL` is `https://...`. |
| **Cron / Background Jobs** | **Configured (`AUD-02`)** | `vercel.json` configures a Hobby-compatible daily cron (`0 2 * * *`) on `/api/internal/tick`, and `.github/workflows/tick.yml` provides 15-minute scheduled ticks via `PAYSPLIT_APP_URL` + `TICK_SECRET` GitHub Secrets. |
| **Sandbox Simulation in Prod Build** | **Resolved (`AUD-01`)** | `sandbox-config.ts` supports `APP_ENV=assessment` + `SANDBOX_SIMULATION_ENABLED=true` (strictly rejecting `hp_live_`/`sk_live_`/`pk_live_` keys) while keeping `/api/dev/paystack-checkout` disabled in `NODE_ENV=production`. |

---

## 2. Required Environment Variables (Names Only — Never Print Values)

Set these in **Vercel → Project Settings → Environment Variables**:
- **Database:** `DATABASE_URL` (restricted `paysplit_runtime` pooled Neon URL; **not** `neondb_owner`), `DATABASE_MIGRATION_URL` (optional for Vercel runtime; keep migrations local/CI only).
- **App & Security:** `NEXT_PUBLIC_APP_URL` (`https://<your-vercel-domain>`), `SESSION_SECRET` (32+ chars), `KYC_ENCRYPTION_KEY` (64 hex chars), `TICK_SECRET` (16+ chars).
- **Payment Providers:** `PAYMENT_PROVIDER` (`hepaid` or `paystack`), `HEPAID_BASE_URL`, `HEPAID_SECRET_KEY` (`hp_test_sk_...`), `HEPAID_WEBHOOK_SECRET` (set after registering Vercel URL in HePaid Console), `PAYSTACK_BASE_URL`, `PAYSTACK_PUBLIC_KEY` (`pk_test_...`), `PAYSTACK_SECRET_KEY` (`sk_test_...`), `PAYSTACK_WEBHOOK_SECRET`, `PAYSTACK_WEBHOOK_URL` (`https://<your-vercel-domain>/api/webhooks/paystack`).
- **KYC & Email:** `KYC_PROVIDER_MODE` (`dojah`), `DOJAH_BASE_URL` (`https://sandbox.dojah.io`), `DOJAH_APP_ID`, `DOJAH_SECRET_KEY`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`.

---

## 3. Local vs. Vercel Behaviour Matrix (When Developer Laptop Is Off)

| Feature | Localhost (`next dev`) | Vercel (`NODE_ENV=production`) Today | After `AUD-01` + `AUD-02` Remediation |
|---|---|---|---|
| Registration, Login, Password Reset, ZeptoMail | Works | Works | Works |
| Dojah Sandbox KYC (`BVN`/`NIN` + Liveness) | Works | Works | Works |
| HePaid Salary Account Provisioning & Admin Pay-In | Works | Works | Works |
| Wallet Creation, Internal Splits & Move-to-Salary | Works | Works | Works |
| Paystack Sandbox Salary Simulation (`/admin/payin`) | Works (with tunnel) | **404 Blocked (`AUD-01`)** | **Works** (direct HTTPS webhook, no tunnel!) |
| Synthetic Beneficiary Resolution & Simulated Transfers | Works | **Disabled (`AUD-01`)** | **Works** (clearly labeled Sandbox Simulator) |
| Background Outbox Retries & Reconciliation (`/api/internal/tick`) | Manual/local | **No Cron (`AUD-02`)** | **Works** (scheduled cron) |

---

## 4. Documentation & GitHub Readiness
- `README.md`, `SECURITY.md`, `TOOL_CHOICES.md`, `docs/ARCHITECTURE.md`, `docs/REQUIREMENTS_TRACEABILITY.md`, `docs/FIGMA_SCREEN_INVENTORY.md`, `docs/DESIGN_SYSTEM.md`, and `docs/UI_IMPLEMENTATION_PLAN.md` are present and up to date.
- **Note:** Local commits `1a014bd` and `9cac467` have **not** been pushed to GitHub yet per audit/milestone restrictions. `apps/web/tsconfig.tsbuildinfo` is tracked (`AUD-03`).
