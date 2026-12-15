# PaySplit — Audit Remediation Plan

> **Historical milestone record:** Findings and readiness verdicts below describe the original audit date, not necessarily the submitted application. Sandbox production-build lockout and missing CI database setup were subsequently remediated; scheduled tick workflow success is recorded in the [Final Project Status](docs/FINAL_PROJECT_STATUS.md). Provider limitations and unverified hosted effects remain as noted there.

**Audit Date:** 2026-12-13  
**Policy:** Audit-first milestone — no source code or configuration has been modified during this audit. Remediation begins only after approval.

---

## Prioritized Remediation Roadmap

| Priority | Finding ID | Severity | Action Required | Target Files | Verification After Fix |
|---|---|---|---|---|---|
| **P0 (Pre-Deploy Blocker)** | **AUD-01** | **HIGH** | Replace bare `NODE_ENV === 'production'` lockout on sandbox simulators with an explicit `SANDBOX_SIMULATION_ENABLED=true` server flag that remains `false` by default and is **hard-blocked** whenever `hp_live_` or `sk_live_` keys are present. | `salary-simulation/route.ts`, `dev-beneficiary-simulator.ts`, `admin/transfers/[id]/simulate/route.ts`, `dev/paystack-checkout/route.ts`, `env.ts`, `.env.example` | Build with `NODE_ENV=production` + `SANDBOX_SIMULATION_ENABLED=true` + test keys; verify Paystack simulation & synthetic beneficiaries work while live keys return `400`/`404`. |
| **P1 (Pre-Deploy)** | **AUD-02** | **HIGH** | Add `vercel.json` cron (or `.github/workflows/tick.yml` scheduled workflow) to invoke `/api/internal/tick` with `Bearer ${TICK_SECRET}`. | `vercel.json` / `.github/workflows/tick.yml` | Call `/api/internal/tick` on deployed URL and confirm `200` summary. |
| **P1 (Pre-Deploy)** | **AUD-08** | **MEDIUM** | Rotate/confirm any previously exposed sandbox credentials and generate fresh `SESSION_SECRET`, `KYC_ENCRYPTION_KEY`, and `TICK_SECRET` for Vercel Production. | Vercel Environment Variables (never committed) | Confirm `GET /api/health` + login + Dojah + HePaid + Paystack work on Vercel. |
| **P1 (Post-Deploy)** | **AUD-12** | **MEDIUM** | Register `https://<vercel-domain>/api/webhooks/hepaid` and `.../paystack` in provider dashboards and set `HEPAID_WEBHOOK_SECRET` & `PAYSTACK_WEBHOOK_URL` in Vercel. | Provider Consoles + Vercel Env Vars | Trigger test webhook `ping` / checkout and verify `webhook_events` row (`200`). |
| **P2 (Security Hygiene)** | **AUD-07** | **MEDIUM** | Delete `kyc_secrets` row immediately on `APPROVED` as well as `REJECTED` in `liveness/route.ts`. | `apps/web/src/app/api/kyc/liveness/route.ts` | Complete KYC (`APPROVED`) and verify 0 rows in `kyc_secrets` for user. |
| **P2 (CI / DX)** | **AUD-04** | **MEDIUM** | Set `fileParallelism: false` in `apps/web/vitest.config.ts` so plain `npm test` does not trip Neon free-tier pooler `ECONNRESET`. | `apps/web/vitest.config.ts` | Run `npm test` cleanly without extra flags. |
| **P2 (CI)** | **AUD-05** | **MEDIUM** | Add a `postgres:16` service container to `.github/workflows/ci.yml` so DB integration tests run in GitHub Actions instead of skipping. | `.github/workflows/ci.yml` | Observe all 61 tests execute in CI. |
| **P3 (Cleanup)** | **AUD-03** | **LOW** | Add `*.tsbuildinfo` to `.gitignore` and untrack `apps/web/tsconfig.tsbuildinfo`. | `.gitignore` | Run `npm run typecheck` and confirm clean `git status`. |
| **P3 (Docs)** | **AUD-10** | **LOW** | Document canonical `NEXT_PUBLIC_APP_URL` CSRF requirement for Vercel production vs. preview URLs. | `README.md` | Verified in `DEPLOYMENT_READINESS_REPORT.md`. |
| **Monitor** | **AUD-06**, **AUD-09**, **AUD-11**, **AUD-13** | **LOW / INFO** | Monitor `drizzle-kit` 1.x for `esbuild` dev advisory; retain documented sandbox-only caveats for Dojah liveness, Paystack OTP, and `FR-11` internal ledger moves. | N/A | N/A |
