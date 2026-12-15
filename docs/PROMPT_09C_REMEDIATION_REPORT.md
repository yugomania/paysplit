# PaySplit — Prompt 09C Remediation Report

> **Historical milestone record:** Findings and readiness verdicts below describe the original audit date, not necessarily the submitted application. Sandbox production-build lockout and missing CI database setup were subsequently remediated; scheduled tick workflow success is recorded in the [Final Project Status](FINAL_PROJECT_STATUS.md). Provider limitations and unverified hosted effects remain as noted there.

**Date:** 2026-12-14  
**Baseline Commit:** `e264858` (`main`)  
**Remediation Branch:** `remediation/prompt-09c`  
**Deployed Target:** `https://paysplit-gamma.vercel.app` (Vercel Hobby + Neon PostgreSQL)

---

## 1. Original Independent Audit Findings & Status
1. **Paystack Webhook Prod-Assessment Bug (`apps/web/src/app/api/webhooks/paystack/route.ts:96`):** Reproduced (`NODE_ENV === 'production'` blocked Paystack salary simulation even under `APP_ENV=assessment` + `SANDBOX_SIMULATION_ENABLED=true`). **Resolved and verified** via `assertPaystackSimulationEnabled()` + `domain === 'test'`.
2. **CI Test Failures (`beneficiary-simulator.test.ts` & `email-outbox.test.ts`):** Reproduced (stale `APP_ENV=local` when stubbing `NODE_ENV=production`; missing dummy `SMTP_USER`/`SMTP_PASSWORD` in mocked outbox tests). **Resolved and verified**; `.github/workflows/ci.yml` updated with dummy test keys.
3. **Interrupted Salary Execution Recovery (`split-service.ts`):** Identified gap between `CONFIRMED` credit commit and `executeSplit()` completion. **Resolved and verified** via `recoverInterruptedSalaryCredits()`, duplicate-webhook recovery on `CONFIRMED` credits, and `applyTransferOutcome` re-read under lock.
4. **Manual Run Now Guards (`run-now/route.ts`, `preview/route.ts`, `dashboard/page.tsx`):** Tightened to require `confirmed: true`, `idempotencyKey`, and HMAC-signed `previewToken` freshness check (`409 preview_stale` on changed balance/rules), with stable per-preview key reuse in UI. **Resolved and verified.**
5. **Missing Notification Producers & Monthly Summary:** Added in-app notifications for KYC approval/rejection, split completion/partial, insufficient funds, pending/uncertain transfers, and disbursement receipts, plus Nigeria-timezone (`Africa/Lagos`) `sendUpcomingSalaryReminders()` and `sendMonthlySplitSummaries()`. **Resolved and verified locally; hosted cron pending.**
6. **Sensitive Email Outbox Payloads:** Encrypted `VERIFY_EMAIL` / `PASSWORD_RESET` payloads with AES-256-GCM at enqueue, added `FOR UPDATE SKIP LOCKED` inside `db.transaction` in `drainEmailOutbox()`, redacted payloads immediately upon `SENT` or permanent `FAILED`, purged >24h sensitive rows in `runScheduledTick()`, and replaced raw token prefixes in `dedupeKey` with SHA-256 prefixes. **Resolved and verified.**
7. **Personal Data Export (`GET /api/me/export`):** Implemented reauthenticated (`x-reauth-password`), rate-limited, audited JSON export excluding password hashes, raw BVN/NIN, and tokens, plus Settings UI action. **Resolved and verified.**
8. **OpenAPI 3.1 Specification:** Created `docs/openapi.yaml` documenting all customer, admin, webhook, and scheduler endpoints. **Resolved and verified.**
9. **Sandbox Assessment Notices:** Added explicit Sandbox Assessment Mode notice on `/onboarding/kyc` and fixture distinction on `/beneficiaries`. **Resolved and verified.**
10. **External Provider Blockers (`FR-12` / `HEPAID_WEBHOOK_SECRET`):** HePaid `/v1/banks/resolve` returns `422 invalid_recipient`, Paystack `/transfer` requires OTP with `0` balance, and `HEPAID_WEBHOOK_SECRET` awaits console access. **Provider blocked / Manual config required.**

---

## 2. Hosted Pending Payment Recovery Assessment
- **Status:** Implemented `recoverInterruptedSalaryCredits()` (and verified in `remediation-09c.test.ts`) without altering any hosted customer balances or deleting webhook records during this milestone.
- **Action for Owner:** If any test Paystack checkout completed on `https://paysplit-gamma.vercel.app` while `e264858` was live and left a `paystack_salary_simulations` row in `PENDING`, simply re-triggering a fresh simulation after deploying `remediation/prompt-09c` (or running an explicit recovery script) is recommended rather than altering historical records unrequested.

---

## 3. Files Created & Modified
- **Created:** `apps/web/src/server/run-now-preview.ts`, `apps/web/src/app/api/me/export/route.ts`, `apps/web/test/remediation-09c.test.ts`, `docs/openapi.yaml`, `docs/FINAL_PRD_COMPLIANCE_MATRIX.md`, `docs/PROMPT_09C_REMEDIATION_REPORT.md`
- **Modified:** `apps/web/src/app/api/webhooks/paystack/route.ts`, `apps/web/src/server/split-service.ts`, `apps/web/src/server/reconciliation-service.ts`, `apps/web/src/server/providers/email.ts`, `apps/web/src/app/api/splits/run-now/route.ts`, `apps/web/src/app/api/splits/run-now/preview/route.ts`, `apps/web/src/app/api/kyc/liveness/route.ts`, `apps/web/src/app/api/auth/register/route.ts`, `apps/web/src/app/api/auth/resend-verification/route.ts`, `apps/web/src/app/api/auth/forgot-password/route.ts`, `apps/web/src/app/dashboard/page.tsx`, `apps/web/src/app/settings/page.tsx`, `apps/web/src/app/onboarding/kyc/page.tsx`, `apps/web/src/app/beneficiaries/page.tsx`, `.github/workflows/ci.yml`, `apps/web/test/beneficiary-simulator.test.ts`, `apps/web/test/email-outbox.test.ts`, `apps/web/test/password-recovery.test.ts`, `README.md`
- **Database Migrations Introduced:** None (zero schema changes).
- **Environment Variables Added:** None (uses existing `APP_ENV`, `SANDBOX_SIMULATION_ENABLED`, `TICK_SECRET`, `CRON_SECRET`, `KYC_ENCRYPTION_KEY`).

---

## 4. Remaining Manual Actions
1. Merge `remediation/prompt-09c` → `main` and push to GitHub (after user approval).
2. Redeploy `https://paysplit-gamma.vercel.app` on Vercel.
3. Configure GitHub Actions Secrets (`PAYSPLIT_APP_URL`, `TICK_SECRET`) for `.github/workflows/tick.yml`.
4. Test a fresh Paystack Sandbox Salary Simulation on `https://paysplit-gamma.vercel.app/admin/payin` once deployed.
5. Obtain `HEPAID_WEBHOOK_SECRET` / register `/api/webhooks/hepaid` if Talent Nation grants HePaid Console access.

---

## 5. Assessment Readiness Verdicts

| Target | Verdict | Rationale |
|---|---|---|
| **Local demonstration** | **GO** | Full test suite, browser checks, Dojah/Paystack/HePaid sandboxes, and simulator verified locally. |
| **Hosted sandbox demonstration** | **CONDITIONAL GO** | Ready once `remediation/prompt-09c` is pushed to `main` and Vercel redeploys `https://paysplit-gamma.vercel.app`. |
| **Final Talent Nation assessment submission** | **CONDITIONAL GO** | Ready after Vercel redeployment of `09C`, live Paystack webhook verification on `paysplit-gamma.vercel.app`, and recording the 3–5 min demo video. |
| **Real-money production** | **NO-GO** | Outside capstone scope; requires production Dojah face-matching (`api.dojah.io`) and live non-OTP payout rails. |
