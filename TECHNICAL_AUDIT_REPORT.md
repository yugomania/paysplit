# PaySplit — Technical Audit Report

> **Historical milestone record:** Findings and readiness verdicts below describe the original audit date, not necessarily the submitted application. Sandbox production-build lockout and missing CI database setup were subsequently remediated; scheduled tick workflow success is recorded in the [Final Project Status](docs/FINAL_PROJECT_STATUS.md). Provider limitations and unverified hosted effects remain as noted there.

**Audit Date:** 2026-12-13  
**Audited Commit:** `9cac467` (`main`, local)  
**Scope:** Phases A, C, D, O, Q, R (Architecture, Frontend UX, Figma & Accessibility, Performance & Reliability, Dependencies & Secrets, Documentation)

---

## 1. Architecture & Codebase Overview

PaySplit is structured as an `npm` workspace monorepo:
- **`packages/core`** (`@paysplit/core`): Provider-independent financial domain (`bigint` kobo money arithmetic, basis-point split engine `planSplit`, double-entry posting builders `postings`, state machine transitions, and provider port interfaces). Zero runtime dependencies; 25/25 unit & property-based tests passing.
- **`apps/web`** (`@paysplit/web`): Next.js 16.5.1 App Router (Node.js runtime, TypeScript strict mode, Tailwind CSS, Radix UI, Drizzle ORM, `pg`, `@node-rs/argon2`, `nodemailer`, `pdfkit`, `zod`). Compiles 64 static and dynamic routes cleanly.

---

## 2. Verification & Static Analysis Summary (Observed)

| Check | Command | Result |
|---|---|---|
| Lint | `npm run lint` | **PASS** (0 ESLint errors) |
| Typecheck | `npm run typecheck` | **PASS** (`@paysplit/core` + `@paysplit/web`, 0 errors) |
| Core Unit Tests | `npm run test -w @paysplit/core` | **PASS** (2 files, 25/25 tests) |
| Web Integration Tests | `npm run test -w @paysplit/web -- --no-file-parallelism` | **PASS** (9 files, 36/36 tests; duration 667.45s against live Neon) |
| Browser E2E (Auth & Admin) | `pw-08g.cjs` (Playwright 1.66.0) | **PASS** (12/12 checks against `http://localhost:3000`) |
| Production Build | `npm run build` | **PASS** (64 routes compiled) |
| Prod Dependency Audit | `npm audit --omit=dev` | **PASS** (0 vulnerabilities) |
| Full Dependency Audit | `npm audit` | **4 moderate** dev-only findings (`esbuild <=0.24.2` via `drizzle-kit`) |
| Secret Scanning | `gitleaks git --redact` & `gitleaks dir --redact --config .gitleaks.toml` | **PASS** (9 commits scanned, 0 leaks found) |
| TODO / FIXME Scan | `Select-String` across `apps/web/src` & `packages/core/src` | **0 matches** |

---

## 3. Technical, Architectural & UX Findings

### AUD-01 — Production-Mode Lockout of Sandbox Simulation & Dev Beneficiary Simulator on Vercel
- **Category:** Architecture / Sandbox & Deployment Readiness
- **Severity:** **HIGH**
- **Affected Files:**
  - `apps/web/src/app/api/admin/salary-simulation/route.ts` (L25-28)
  - `apps/web/src/server/providers/dev-beneficiary-simulator.ts` (L63-68)
  - `apps/web/src/app/api/admin/transfers/[id]/simulate/route.ts` (L18-20)
  - `apps/web/src/app/api/dev/paystack-checkout/route.ts` (L10-13)
- **Description:** All four sandbox simulation endpoints/helpers check `if (process.env.NODE_ENV === 'production') return false / throw 404`. On Vercel, `next start` / serverless functions always run with `NODE_ENV=production`.
- **Supporting Evidence:** Live inspection of `salary-simulation/route.ts:26` and `dev-beneficiary-simulator.ts:64`.
- **Expected Behaviour:** In a public sandbox assessment deployment (using `sk_test_` / `hp_test_` credentials), an explicit opt-in sandbox flag (gated strictly against live keys `sk_live_` / `hp_live_`) should allow assessors to demonstrate Paystack salary simulation and synthetic Beneficiary transfers without modifying production safety.
- **Actual Behaviour:** Once deployed to Vercel (`NODE_ENV=production`), `/api/admin/salary-simulation`, `/api/admin/transfers/[id]/simulate`, and synthetic Beneficiary resolution/payouts return `404` or fall back to HePaid (`422 invalid_recipient`), blocking external Beneficiary split testing on the live Vercel URL.
- **Business Impact:** Assessors testing the deployed Vercel URL cannot complete end-to-end Paystack Checkout salary simulation or external Beneficiary split payouts.
- **Recommended Correction:** Introduce an explicit, server-only `SANDBOX_SIMULATION_ENABLED=true` environment flag that remains `false` by default and is hard-blocked whenever `HEPAID_SECRET_KEY` starts with `hp_live_` or `PAYSTACK_SECRET_KEY` starts with `sk_live_`.
- **Suggested Verification Method:** Build with `NODE_ENV=production` + `SANDBOX_SIMULATION_ENABLED=true` + test keys and verify `GET/POST /api/admin/salary-simulation` and `resolveSyntheticBeneficiaryFixture` succeed while live keys still hard-block (`400`/`404`).
- **Blocks Assessment Deployment:** **Yes** (for public Vercel demonstration of Beneficiary & Paystack simulation flows).

### AUD-02 — Missing Vercel Cron Configuration for Durable Outbox, Reconciliation & Secret Purge
- **Category:** Reliability / DevOps
- **Severity:** **HIGH**
- **Affected Files:** `apps/web/src/app/api/internal/tick/route.ts` (L1-42), `apps/web/src/server/reconciliation-service.ts` (L140-165), missing `vercel.json`
- **Description:** `runScheduledTick()` handles email outbox retries, `UNCERTAIN` transfer reconciliation, balance mismatch checks, expired session cleanup, and 24-hour `kyc_secrets` purging, but no `vercel.json` cron or external scheduler invokes `/api/internal/tick`.
- **Supporting Evidence:** `Test-Path vercel.json` returned `False`.
- **Expected Behaviour:** A documented cron schedule or external free scheduler (e.g. GitHub Actions cron or Vercel Cron) triggers `GET /api/internal/tick` with `Authorization: Bearer <TICK_SECRET>`.
- **Actual Behaviour:** Background retries and `kyc_secrets` cleanup only run when `drainEmailOutbox` is triggered inline by a request or when `/api/internal/tick` is called manually.
- **Business Impact:** Failed SMTP deliveries or `UNCERTAIN` transfers will not auto-retry once the local machine is off unless an external/Vercel cron calls `/api/internal/tick`.
- **Recommended Correction:** Add `vercel.json` (daily Hobby cron) or a `.github/workflows/tick.yml` scheduled workflow calling `POST https://<vercel-domain>/api/internal/tick` with `TICK_SECRET` stored in GitHub Actions secrets.
- **Suggested Verification Method:** Trigger `/api/internal/tick` with valid `Bearer` token and confirm `200` JSON summary (`email`, `reconciliation`, `purgedSecrets`, `purgedSessions`).
- **Blocks Assessment Deployment:** **Conditional** (inline `drainEmailOutbox` covers immediate emails, but background reconciliation requires a scheduler).

### AUD-03 — Tracked TypeScript Build Cache (`apps/web/tsconfig.tsbuildinfo`)
- **Category:** Repository Hygiene
- **Severity:** **LOW**
- **Affected Files:** `apps/web/tsconfig.tsbuildinfo`, `.gitignore`
- **Description:** `apps/web/tsconfig.tsbuildinfo` is tracked in Git (`git ls-files`) and shows dirty modifications after every `typecheck` or `build`.
- **Supporting Evidence:** `git status --short` reported `M apps/web/tsconfig.tsbuildinfo`.
- **Expected Behaviour:** `*.tsbuildinfo` should be ignored in `.gitignore` and untracked from Git.
- **Actual Behaviour:** `tsconfig.tsbuildinfo` is committed and dirties the working tree on local builds.
- **Business Impact:** Minor developer friction and noisy diffs.
- **Recommended Correction:** Add `*.tsbuildinfo` to `.gitignore` and run `git rm --cached apps/web/tsconfig.tsbuildinfo`.
- **Suggested Verification Method:** Run `npm run typecheck` and verify `git status --short` stays clean.
- **Blocks Assessment Deployment:** **No**.

### AUD-04 — Root `npm test` Runs Vitest File-Parallel Against Neon Free-Tier Pooler
- **Category:** Performance & Test Reliability
- **Severity:** **MEDIUM**
- **Affected Files:** `package.json` (L9), `apps/web/package.json` (L10)
- **Description:** `npm test` invokes `vitest run` without `--no-file-parallelism`. Running 9 Neon-backed test files in parallel exhausts/resets Neon free-tier pooler connections (`ECONNRESET`), whereas `--no-file-parallelism` passes 36/36 reliably (667.45s).
- **Supporting Evidence:** Observed `ECONNRESET` in earlier parallel runs vs. 36/36 pass in `task-2407` with `--no-file-parallelism`.
- **Expected Behaviour:** Default `npm test` / `vitest.config.ts` should execute Neon integration suites sequentially (`fileParallelism: false`).
- **Actual Behaviour:** Developers or CI running plain `npm test` against Neon risk transient `ECONNRESET` failures.
- **Business Impact:** Flaky local test runs and longer debugging cycles.
- **Recommended Correction:** Set `fileParallelism: false` in `apps/web/vitest.config.ts`.
- **Suggested Verification Method:** Run `npm test` with `.env` loaded and confirm 0 `ECONNRESET` errors.
- **Blocks Assessment Deployment:** **No**.

### AUD-05 — CI Workflow Runs Without `DATABASE_URL`, Skipping Integration Suites
- **Category:** DevOps / CI
- **Severity:** **MEDIUM**
- **Affected Files:** `.github/workflows/ci.yml` (L34-44)
- **Description:** In GitHub Actions `ci.yml`, `npm test` runs without `DATABASE_URL` set, so `describe.skipIf(!HAS_DB)` skips 33 of 36 `@paysplit/web` tests in CI.
- **Supporting Evidence:** Inspection of `.github/workflows/ci.yml:34-44`.
- **Expected Behaviour:** CI should either run against an ephemeral Postgres service container (`postgres:16`) with migrations applied or clearly document that DB integration tests run locally/against Neon staging.
- **Actual Behaviour:** Only unit tests (`@paysplit/core` 25 + `frontend-ui.test.ts` 3) execute in GitHub Actions.
- **Business Impact:** Regressions in Drizzle queries or RLS triggers would not be caught automatically in GitHub Actions PRs.
- **Recommended Correction:** Add a `postgres:16` service container to `.github/workflows/ci.yml` or a dedicated Neon test branch secret.
- **Suggested Verification Method:** Push a PR and observe all 61 tests executing in GitHub Actions.
- **Blocks Assessment Deployment:** **No**.

### AUD-06 — Moderate Dev-Only `esbuild` Advisory in `drizzle-kit`
- **Category:** Dependency Management
- **Severity:** **LOW**
- **Affected Files:** `package-lock.json`, `apps/web/package.json` (`drizzle-kit ^0.31.11`)
- **Description:** `npm audit` reports 4 moderate-severity advisories (`GHSA-67mh-4wv8-2f99`, `esbuild <=0.24.2` dev server CORS) inside `drizzle-kit`'s `@esbuild-kit/esm-loader` dependency chain.
- **Supporting Evidence:** `npm audit --omit=dev` reports **0 vulnerabilities**; `npm audit` reports 4 moderate dev-only findings.
- **Expected Behaviour:** Zero production vulnerabilities; dev-only findings documented.
- **Actual Behaviour:** `drizzle-kit` is never bundled into Next.js production runtime or run as a dev HTTP server.
- **Business Impact:** Negligible (not reachable in production or local usage).
- **Recommended Correction:** Monitor `drizzle-kit` 1.x stable release; do not run `npm audit fix --force` (which downgrades `drizzle-kit` to `0.18.1`).
- **Suggested Verification Method:** `npm audit --omit=dev` remains 0 vulnerabilities.
- **Blocks Assessment Deployment:** **No**.

---

## 4. Frontend, Figma & Accessibility Summary
- **Routes Audited:** All customer (`/`, `/register`, `/login`, `/verify-email`, `/forgot-password`, `/reset-password`, `/onboarding/profile`, `/onboarding/kyc`, `/dashboard`, `/salary-account`, `/wallets`, `/wallets/[id]`, `/beneficiaries`, `/beneficiaries/[id]`, `/rules`, `/rules/[id]`, `/splits`, `/splits/[id]`, `/transactions`, `/transactions/[id]`, `/statements`, `/settings`) and admin (`/admin/login`, `/admin/forgot-password`, `/admin/reset-password`, `/admin`, `/admin/users`, `/admin/users/[id]`, `/admin/transactions`, `/admin/transactions/[id]`, `/admin/payin`, `/admin/settings`) routes compile (`64` routes) and connect to real APIs without hardcoded balances or TODO placeholders.
- **Figma Fidelity:** Uses locally bundled `@fontsource/inter`, extracted Figma logo/cover assets (`/assets/cover/logo.svg`, etc.), and the Figma Cover Page layout on `/` per project owner approval. Previously verified across `360px`–`1440px` viewports with zero horizontal overflow.
- **Accessibility:** Semantic form labels, Radix Dialog modals, keyboard focus rings, status badges paired with text labels, and accessible password visibility toggles (`aria-label`).
