# PaySplit — Financial Integrity Audit Report

> **Historical milestone record:** Findings and readiness verdicts below describe the original audit date, not necessarily the submitted application. Sandbox production-build lockout and missing CI database setup were subsequently remediated; scheduled tick workflow success is recorded in the [Final Project Status](docs/FINAL_PROJECT_STATUS.md). Provider limitations and unverified hosted effects remain as noted there.

**Audit Date:** 2026-12-13  
**Scope:** Phases H, I, J, K, N (Double-Entry Ledger, Split Rules, Payment Providers, Simulator Isolation, Admin Oversight)

---

## 1. Ledger & Arithmetic Verification

| Invariant | Implementation Verified | Evidence |
|---|---|---|
| **Integer Minor-Unit Arithmetic** | All monetary values stored as `bigint` kobo; percentages stored as integer basis points (`100` = `1.00%`). Zero floating-point arithmetic in `packages/core/src/money.ts` or `split.ts`. | `packages/core/test/split.test.ts` (17 tests incl. property-based) |
| **Double-Entry Balance & Immutability** | Every ledger transaction sums `DEBIT == CREDIT`; PostgreSQL deferred constraint triggers reject empty, incomplete, or unbalanced postings; `paysplit_runtime` lacks `UPDATE`/`DELETE` on `ledger_entries` & `ledger_transactions`. | `packages/core/test/ledger.test.ts` (8 tests), `db-security.test.ts` (4 tests) |
| **Split Execution Rules (FR-14..20)** | Priority `1..10`, `createdAt` tie-break, percentage calculated against **original confirmed salary** (not remaining), full-or-skip insufficient funds, continue to lower priorities, remainder stays in `USER_SALARY`. | `split.test.ts`, `payments-splits.test.ts` (5/5), `beneficiary-simulator.test.ts` (3/3) |
| **Anti-Double-Count & Anti-Double-Allocation** | Internal `USER_SALARY → USER_WALLET` and `USER_WALLET → USER_SALARY` moves do not create `salary_credits` rows; `payCycleKey` + `salary_credit_id` unique constraints prevent duplicate credit or duplicate auto-split. | `reporting-admin.test.ts` (6/6), `payments-splits.test.ts` |
| **Pending / Failed / Reversed Transfers** | `USER_SALARY → USER_IN_FLIGHT` on dispatch; `SUCCEEDED` moves `USER_IN_FLIGHT → EXTERNAL_PAYOUT`; `FAILED` / `REVERSED` refunds `USER_IN_FLIGHT` or `EXTERNAL_PAYOUT → USER_SALARY`. | `beneficiary-simulator.test.ts` (Phase G test), `split-service.ts` |
| **Reconciliation & Statements** | Statements (JSON, CSV with formula-injection neutralization, PDF) derive directly from `ledger_entries` and `salary_credits`. | `reporting-service.ts`, `reporting-admin.test.ts` |

---

## 2. Payment Provider & Financial Findings

### AUD-11 — External Provider Blockers for Unattended Beneficiary Payouts
- **Category:** Payment Provider Integration (FR-12, FR-28)
- **Severity:** **HIGH** (External Provider Constraint)
- **Affected Files:** `apps/web/src/server/providers/hepaid.ts`, `apps/web/src/server/providers/paystack.ts`, `apps/web/src/server/providers/dev-beneficiary-simulator.ts`
- **Description:** Live sandbox testing established two external provider limitations:
  1. **HePaid Sandbox:** `GET /v1/banks` returns 374 Nigerian banks (`200`), and `POST /v1/wallets` + `POST /v1/wallets/{id}/credits` work, **but** `GET /v1/banks/resolve` returns `422 invalid_recipient` for all tested accounts (including `057/1000000001` and HePaid's own virtual accounts), and `HEPAID_WEBHOOK_SECRET` is not yet configured for a live HTTPS URL.
  2. **Paystack Sandbox:** `GET /bank/resolve?bank_code=057&account_number=1000000001` (`200`) and `POST /transferrecipient` (`201`) succeed, **but** `POST /transfer` returns `status: "otp"` (`"Transfer requires OTP to continue"`), Paystack test balance is `0`, and Paystack Checkout does not fund a HePaid wallet.
- **Supporting Evidence:** Direct sandbox API probes recorded in Prompt 08B & Prompt 08F; `beneficiary-simulator.test.ts` (3/3) verifies the dev-only simulator fallback.
- **Expected Behaviour:** Automatic split execution settles external Beneficiary transfers end-to-end without manual OTP prompts.
- **Actual Behaviour:** Unattended real-sandbox outbound transfers are blocked by HePaid `422 invalid_recipient` and Paystack OTP requirement; local functional testing uses the isolated Dev Beneficiary Simulator (`057/1000000001`, `058/1000000002`, `044/1000000003`, `011/1000000004`, `033/1000000005`, `232/1000000006`).
- **Business Impact:** Combined with `AUD-01` (`NODE_ENV=production` lockout), external Beneficiary splits will fail on Vercel unless `AUD-01` is remediated with an explicit sandbox-mode flag or Paystack OTP is disabled on the Paystack test account + `PAYMENT_PROVIDER=paystack` transfer balance is funded.
- **Recommended Correction:**
  1. Implement `AUD-01` (`SANDBOX_SIMULATION_ENABLED=true` gated by test keys) for capstone sandbox assessment on Vercel.
  2. Document clearly in the UI and assessment submission that external Beneficiary transfers in sandbox assessment use the labeled Sandbox Transfer Simulator (`sim_trf_...`) due to HePaid `422` and Paystack OTP constraints.
- **Suggested Verification Method:** Run an `NGN 100,000` combined Wallet + Beneficiary split in sandbox mode and verify ledger balances and `split_execution_items`.
- **Blocks Assessment Deployment:** **Yes** (if external Beneficiary splits are demonstrated on Vercel).

### AUD-12 — `HEPAID_WEBHOOK_SECRET` Pending Public HTTPS URL Registration
- **Category:** Payment Provider Integration (FR-07, FR-18)
- **Severity:** **MEDIUM**
- **Affected Files:** `.env.example`, `apps/web/src/app/api/webhooks/hepaid/route.ts`
- **Description:** `POST /api/webhooks/hepaid` is implemented and tested with signed test payloads (`payments-splits.test.ts`), but live HePaid webhook delivery cannot be registered in the HePaid Console until PaySplit has a public HTTPS URL (Vercel deployment).
- **Supporting Evidence:** `.env.example` placeholder; `payments-splits.test.ts` exercises local HMAC verification.
- **Expected Behaviour:** After Vercel deployment, register `https://<vercel-domain>/api/webhooks/hepaid` in the HePaid Console and set `HEPAID_WEBHOOK_SECRET` in Vercel Environment Variables.
- **Actual Behaviour:** Pending deployment.
- **Business Impact:** Admin Sandbox Pay-In (`POST /api/admin/payin`) credits and splits synchronously via `confirmSalaryCredit`, so it works immediately; asynchronous external `wallet.credited` webhooks from HePaid require webhook registration post-deploy.
- **Recommended Correction:** Register the Vercel webhook URL in HePaid Console immediately after deploying.
- **Suggested Verification Method:** Send a `ping` or test `wallet.credited` event from HePaid Console and verify `webhook_events` records it with HTTP `200`.
- **Blocks Assessment Deployment:** **No** (configure right after Vercel deploy).

### AUD-13 — `FR-11` Wallet-to-Salary Movement Uses Internal Ledger Transfer (Provider-Dependent Note)
- **Category:** PRD Compliance / Financial Architecture (FR-11)
- **Severity:** **INFORMATIONAL**
- **Affected Files:** `apps/web/src/app/api/wallets/[id]/move-to-salary/route.ts`, `apps/web/src/server/ledger-service.ts`
- **Description:** Per PRD §8.4, `FR-11` is conditional on provider support. Since HePaid issues a single collection wallet per user and PaySplit tracks Goal Wallets as internal sub-ledger accounts (`USER_WALLET`), moving funds from a Wallet back to the Salary Account executes atomically via `postings.walletToSalary` (`USER_WALLET → USER_SALARY`) with idempotency protection and without inflating `salary_credits`.
- **Supporting Evidence:** `payments-splits.test.ts` + `reporting-admin.test.ts` + manual user confirmation.
- **Expected Behaviour:** Instant, balanced internal move without double-counting as new salary.
- **Actual Behaviour:** Works as expected and is verified.
- **Blocks Assessment Deployment:** **No**.
