# PaySplit — Final PRD & Role Compliance Matrix

> **Final status reference (2026-12-15):** See [Final Project Status](FINAL_PROJECT_STATUS.md) for current evidence, sandbox boundaries and outstanding verification.

**Audit & Remediation Date:** 2026-12-14  
**Authoritative References:** PaySplit PRD v1.2, Project Scope v0.1 (§§4–6), Full Stack Engineer Role Brief  
**Allowed Statuses:** `Implemented and verified` | `Implemented, hosted verification pending` | `Partially implemented` | `Provider blocked` | `Missing` | `Not applicable to assigned role`

---

## 1. Functional Requirements (`FR-01` – `FR-33`)

| Requirement | Acceptance Criteria | Implementation Evidence | Test Evidence | Status | Remaining Gap |
|---|---|---|---|---|---|
| **FR-01** | Register (name, email, password rules), email verification (30m), resend (30m), login/logout, forgot/reset password (15m) | `/register`, `/verify-email`, `/login`, `/forgot-password`, `/reset-password`, `/api/auth/*`, `auth-tokens.ts`, encrypted+redacted `email_outbox` | `auth-kyc.test.ts` (5/5), `password-recovery.test.ts` (3/3), `remediation-09c.test.ts`, `pw-08g.cjs` (12/12) | **Implemented and verified** | Hosted ZeptoMail inbox check recommended after deploy |
| **FR-02** | Post-verify dashboard access, resume onboarding prompt, gate restricted actions | `/dashboard` checklist banner, `/api/dashboard`, `requireVerifiedUser()` | `auth-kyc.test.ts`, `reporting-admin.test.ts` (6/6) | **Implemented and verified** | None |
| **FR-03** | Profile setup (NG jurisdiction & Nigerian phone format) | `/onboarding/profile`, `/settings`, `PATCH /api/me/profile` | `auth-kyc.test.ts`, `reporting-admin.test.ts` | **Implemented and verified** | None |
| **FR-04** | BVN/NIN lookup + liveness KYC (Dojah sandbox + Demo mode) | `/onboarding/kyc` (webcam + upload + Sandbox Assessment notice), `/api/kyc/*`, `dojah.ts`, `demo-kyc.ts` | `auth-kyc.test.ts`, `remediation-08i.test.ts`, interactive Dojah webcam test | **Implemented and verified** | Sandbox liveness only; production biometric face-matching out of capstone scope |
| **FR-05** | Normalized 7-state KYC status model & masked IDs | `kyc_profiles`, `/api/kyc/status`, `/api/admin/users/[id]` | `auth-kyc.test.ts`, `reporting-admin.test.ts` | **Implemented and verified** | None |
| **FR-06** | Server-side KYC financial execution gate (`403` pre-KYC) | `requireKycApprovedUser()` on salary account, rule activation, run-now, pay-in | `auth-kyc.test.ts` | **Implemented and verified** | None |
| **FR-07** | Dedicated salary collection account creation & status accuracy (`PENDING`/`ACTIVE`/`FAILED`) | `/salary-account`, `/api/salary-account`, `hepaid.ts`, immediate `kyc_secrets` purge on `ACTIVE` | `payments-splits.test.ts` (5/5), `remediation-08i.test.ts` (8/8), live HePaid wallet creation | **Implemented, hosted verification pending** | Live HePaid `wallet.credited` webhook pending `HEPAID_WEBHOOK_SECRET` registration |
| **FR-08** | Expected salary date (1–31, short-month clamp, informational only) | `/salary-account`, `PATCH /api/salary-account/schedule`, `nextExpectedDate()` | `split.test.ts`, `payments-splits.test.ts` | **Implemented and verified** | None |
| **FR-09** | Goal Wallets CRUD, categories, optional target, Save & Create Rule | `/wallets`, `/api/wallets`, `/api/wallets/[id]` | `payments-splits.test.ts` | **Implemented and verified** | None |
| **FR-10** | Wallet detail, available/pending balances, target progress, linked rule, activity | `/wallets/[id]`, `GET /api/wallets/[id]` | `payments-splits.test.ts` | **Implemented and verified** | None |
| **FR-11** | Move funds from Wallet back to Salary Account (conditional) | `/wallets/[id]`, `POST /api/wallets/[id]/move-to-salary`, `postings.walletToSalary` | `ledger.test.ts`, `payments-splits.test.ts` | **Implemented and verified** | Atomic internal sub-ledger move (matches provider-dependent scope) |
| **FR-12** | Beneficiaries CRUD, bank list, name enquiry, masked acct | `/beneficiaries`, `/api/banks`, `/api/banks/resolve`, `/api/beneficiaries`, `dev-beneficiary-simulator.ts` | `beneficiary-simulator.test.ts` (3/3), `payments-splits.test.ts`, Paystack `/bank/resolve` (`200`) | **Provider blocked** | HePaid `/v1/banks/resolve` returns `422`; Paystack transfers require OTP & `0` balance; Assessment Simulator handles functional testing |
| **FR-13** | Beneficiary detail, linked rule, transfer history & bank revalidation | `/beneficiaries/[id]`, `/api/beneficiaries/[id]` | `payments-splits.test.ts` | **Implemented and verified** | None |
| **FR-14** | Split rule creation (1 rule per destination, Fixed or %) | `/rules`, `/api/rules`, `split_rules_one_per_dest_idx` | `payments-splits.test.ts` | **Implemented and verified** | None |
| **FR-15** | Priority 1–10, `createdAt` tie-break, % of original confirmed salary | `planSplit()` in `@paysplit/core`, `split-service.ts` | `split.test.ts` (17/17), `payments-splits.test.ts`, `beneficiary-simulator.test.ts` | **Implemented and verified** | None |
| **FR-16** | Review & activate draft rules (explicit confirm, KYC gate) | `/rules`, `/rules/[id]`, `POST /api/rules/[id]/activate` | `auth-kyc.test.ts`, `payments-splits.test.ts` | **Implemented and verified** | None |
| **FR-17** | Manage rules (filter, edit, pause, resume, soft-delete keeping history) | `/rules`, `/rules/[id]`, `GET/PATCH/DELETE /api/rules/[id]` | `payments-splits.test.ts` | **Implemented and verified** | None |
| **FR-18** | Automatic split on credit & manual Run Now (explicit confirm + idempotency + stale check) | `/dashboard` Run Now modal, `/api/splits/run-now/*`, `recoverInterruptedSalaryCredits()` | `payments-splits.test.ts`, `remediation-09c.test.ts` (4/4), `paystack.test.ts` (5/5) | **Implemented and verified** | Live HePaid webhook delivery pending `HEPAID_WEBHOOK_SECRET` |
| **FR-19** | Insufficient funds (full-or-skip, continue lower priorities, remainder kept) | `planSplit()`, `split-service.ts` | `split.test.ts`, `payments-splits.test.ts`, `beneficiary-simulator.test.ts` | **Implemented and verified** | None |
| **FR-20** | Split execution history & item snapshots | `/splits`, `/splits/[id]`, `/api/splits`, `/api/splits/[id]` | `payments-splits.test.ts`, `beneficiary-simulator.test.ts` | **Implemented and verified** | None |
| **FR-21** | Customer dashboard balances, metrics, schedule & recent activity | `/dashboard`, `GET /api/dashboard` | `reporting-admin.test.ts` (6/6) | **Implemented and verified** | None |
| **FR-22** | Transaction history, search, filters & pagination | `/transactions`, `/transactions/[id]`, `/api/transactions` | `reporting-admin.test.ts` | **Implemented and verified** | None |
| **FR-23** | Transaction PDF receipt & reconciled CSV/PDF statements | `/transactions/[id]`, `/statements`, `/api/transactions/[id]/receipt`, `/api/statements` | `reporting-admin.test.ts` | **Implemented and verified** | None |
| **FR-24** | In-app notifications, preferences, durable outbox & monthly split summary | `AppShell` bell, `/settings`, `email.ts`, `split-service.ts`, `sendMonthlySplitSummaries()` | `email-outbox.test.ts` (2/2), `reporting-admin.test.ts`, `remediation-09c.test.ts` | **Implemented, hosted verification pending** | GitHub scheduled tick workflow succeeded; individual notification effects and Vercel cron remain unverified |
| **FR-25** | Profile, salary schedule, security settings & personal data export | `/settings`, `/api/me/profile`, `/api/me/password`, `/api/me/export` | `auth-kyc.test.ts`, `password-recovery.test.ts`, `remediation-09c.test.ts` | **Implemented and verified** | None |
| **FR-26** | Access control, Neon RLS (`paysplit_runtime`), PII masking & secret retention | `auth.ts`, `db/index.ts`, `kyc_secrets` purge, encrypted+redacted `email_outbox` | `db-security.test.ts` (4/4), `remediation-08i.test.ts`, `remediation-09c.test.ts` | **Implemented and verified** | None |
| **FR-27** | Double-entry immutable ledger & balance triggers | `ledger-service.ts`, `@paysplit/core` `postings`, `0001_ledger_invariants_and_rls.sql` | `ledger.test.ts` (8/8), `db-security.test.ts` (4/4) | **Implemented and verified** | None |
| **FR-28** | Idempotency, uncertain reconciliation, recovery & reversals | `split-service.ts`, `reconciliation-service.ts`, `/api/internal/tick` | `payments-splits.test.ts`, `beneficiary-simulator.test.ts`, `remediation-09c.test.ts` | **Implemented, hosted verification pending** | GitHub scheduled tick workflow succeeded; individual reconciliation effects and HePaid webhook delivery remain unverified |
| **FR-29** | Admin auth, recovery, role separation & secure bootstrap | `/admin/login`, `/admin/forgot-password`, `/admin/reset-password`, `bootstrap-admin.mjs` | `auth-kyc.test.ts`, `password-recovery.test.ts`, `pw-08g.cjs` | **Implemented and verified** | None |
| **FR-30** | Admin dashboard totals, user search & masked detail inspection | `/admin`, `/admin/users`, `/admin/users/[id]`, `/api/admin/overview`, `/api/admin/users/*` | `reporting-admin.test.ts`, `pw-08g.cjs` | **Implemented and verified** | None |
| **FR-31** | Admin financial transaction inspection & rule outcome breakdown | `/admin/transactions`, `/admin/transactions/[id]`, `/api/admin/transactions/*` | `reporting-admin.test.ts`, `pw-08g.cjs` | **Implemented and verified** | None |
| **FR-32** | Admin salary pay-in & Paystack sandbox simulation runner | `/admin/payin`, `/api/admin/payin`, `/api/admin/salary-simulation`, `webhooks/paystack` | `payments-splits.test.ts`, `paystack.test.ts`, `remediation-09c.test.ts` | **Implemented and verified** | None |
| **FR-33** | Admin profile, password change/reset & logout | `/admin/settings`, `/admin/forgot-password`, `/admin/reset-password` | `reporting-admin.test.ts`, `password-recovery.test.ts`, `pw-08g.cjs` | **Implemented and verified** | None |

---

## 2. Project Scope §§4–6 & Role Brief Alignment

- **Scope §4–5 (Core Web MVP + Admin + Reporting):** Complete across all customer and admin routes, Figma-aligned UI, and Neon PostgreSQL backend.
- **Scope §6 (Cross-Cutting):**
  - Notifications & Monthly Summaries (`CC-01`): Implemented & tested locally; GitHub scheduled tick workflow succeeded; individual hosted effects remain unverified.
  - CSV/PDF Exports & Personal Data Export (`CC-02` / `GET /api/me/export`): Implemented & tested.
  - OpenAPI 3.1 Specification (`docs/openapi.yaml`): Generated & covering all routes.
  - Mobile Native Apps & International Non-NG KYC: **Not applicable to assigned role** (Full Stack Web NGN capstone scope).
