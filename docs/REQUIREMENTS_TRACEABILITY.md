# Requirements Traceability Matrix

> Status legend: **Planned** | **Backend Implemented** | **Backend Tested (Mocked Provider)** | **Backend Tested (Live DB)** | **Live Sandbox Verified** | **Frontend Pending** | **Blocked / External**

| ID | Source | Priority | Component | Acceptance Criteria Summary | Automated Test | Live Provider / UI Status & Blockers |
|---|---|---|---|---|---|---|
| FR-01 | PRD §8.1 | Must | Auth register & verify | Name, email, password rules, email verification, rate-limited resend | `auth-kyc.test.ts` (Passed) | Live ZeptoMail SMTP unverified (mocked in test); UI pending Figma |
| FR-02 | PRD §8.1 | Must | Dashboard & onboarding | Dashboard post-verify, resume prompt, block restricted actions | `auth-kyc.test.ts` (Passed, API gates) | Frontend pending Figma PDF |
| FR-03 | PRD §8.1 | Must | Profile setup | Country (NG) & validated NG phone | `auth-kyc.test.ts` (Passed) | Frontend pending Figma PDF |
| FR-04 | PRD §8.1 | Must | Dojah + Demo KYC & liveness | BVN or NIN + `/api/v1/ml/liveness`; Demo mode deterministic | `auth-kyc.test.ts` (Passed) | Dojah live unverified (no keys); Demo KYC active (`hp_live_*` blocked) |
| FR-05 | PRD §8.1 | Must | KYC status model | 7 normalized statuses; masked IDs; `isSimulated` flag | `auth-kyc.test.ts` (Passed) | Backend Complete; Frontend pending Figma PDF |
| FR-06 | PRD §8.2 | Must | Server KYC gate | Pre-KYC config allowed; financial execution blocked (`403`) | `auth-kyc.test.ts` (Passed) | Backend Complete |
| FR-07 | PRD §8.3 | Must | Salary collection account | Provision HePaid Wallet post-KYC; copyable details; idempotent credits | `payments-splits.test.ts` (Passed, Live DB) | Live HePaid `/product`, `/banks`, `/balances` verified (`Test` mode); webhook secret pending deploy; UI pending Figma |
| FR-08 | PRD §8.3 | Must | Expected salary date | Day 1–31 clamped; informational only; never auto-splits | `payments-splits.test.ts` (Passed, Live DB) | Backend Complete; Frontend pending Figma PDF |
| FR-09 | PRD §8.4 | Must | Wallets CRUD | Categories, optional target, Save / Save & Create Rule, max 1 rule | `payments-splits.test.ts` (Passed, Live DB) | Backend Complete; Frontend pending Figma PDF |
| FR-10 | PRD §8.4 | Must | Wallet detail | Available/pending balances, total allocated/moved, target progress, linked rule, activity | `payments-splits.test.ts` (Passed, Live DB) | Backend Complete; Frontend pending Figma PDF |
| FR-11 | PRD §8.4 | Should (cond.) | Move to salary account | Internal ledger move `USER_WALLET -> USER_SALARY` w/ idempotency | `payments-splits.test.ts` + `ledger.test.ts` (Passed) | Backend Complete; Frontend pending Figma PDF |
| FR-12 | PRD §8.4 | Must | Beneficiaries CRUD | Categories, bank list, name enquiry, max 1 rule, masked acct | `payments-splits.test.ts` (Passed, Mocked HePaid) | Live HePaid `GET /banks` verified (374 NG banks); UI pending Figma |
| FR-13 | PRD §8.4 | Must | Beneficiary detail | Masked details, linked rule, transfer history, bank revalidation on edit | `payments-splits.test.ts` (Passed, Live DB) | Backend Complete; Frontend pending Figma PDF |
| FR-14 | PRD §8.5 | Must | Split rule creation | 1 rule/dest (`split_rules_one_per_dest_idx`), Fixed or % | `payments-splits.test.ts` (Passed, Live DB) | Backend Complete; Frontend pending Figma PDF |
| FR-15 | PRD §8.5 | Must | Priority & % base | Priority 1–10, `createdAt` tie-break, % of original salary | `split.test.ts` + `payments-splits.test.ts` (Passed) | Core & Backend Complete |
| FR-16 | PRD §8.5 | Must | Review & activate | Explicit confirm; KYC gate; drafts never run | `auth-kyc.test.ts` + `payments-splits.test.ts` (Passed) | Backend Complete; Frontend pending Figma PDF |
| FR-17 | PRD §8.5 | Must | Manage split rules | Filter, edit, pause, resume, soft-delete keeping history, rule exec history | `payments-splits.test.ts` (Passed, Live DB) | Backend Complete; Frontend pending Figma PDF |
| FR-18 | PRD §8.5 | Must | Auto & manual Run Now | Auto on credit; manual preview/confirm w/ idempotency; no double allocation | `payments-splits.test.ts` (Passed, Live DB) | Backend Complete; Frontend pending Figma PDF |
| FR-19 | PRD §8.5 | Must | Insufficient funds | Full-or-skip, continue lower priority, remainder stays in salary acct | `split.test.ts` + `payments-splits.test.ts` (Passed) | Core & Backend Complete |
| FR-20 | PRD §8.5 | Must | Split history & detail | Breakdown w/ rule snapshots, skip reasons, transfer refs & statuses | `payments-splits.test.ts` (Passed, Live DB) | Backend Complete; Frontend pending Figma PDF |
| FR-21 | PRD §8.6 | Must | Dashboard | Balances, copyable acct, expected dates, recent splits/txns | Planned | Frontend pending Figma PDF |
| FR-22 | PRD §8.6 | Must | Transaction history | Unified ledger history, search, filters, CSV/PDF export | Planned | Next milestone (Reporting & UI) |
| FR-23 | PRD §8.6 | Must | Detail, receipt & statements | PDF receipt, CSV & PDF statements reconciling w/ ledger | Planned | Next milestone (Reporting & UI) |
| FR-24 | PRD §8.7 | Must | Notification preferences | Channel prefs + durable `email_outbox` retry & dedupe (incl. financial alerts) | `email-outbox.test.ts` + `payments-splits.test.ts` (Passed) | Live ZeptoMail unverified; UI pending Figma |
| FR-25 | PRD §8.7 | Must | Settings & data export | Profile, expected date, password change, JSON data export | `auth-kyc.test.ts` (pw change) | Export & UI pending |
| FR-26 | PRD §8.8 | Must | Access control & PII | User-scoped queries, RLS (`paysplit_runtime`), masked PII | `db-security.test.ts` + `auth-kyc.test.ts` + `payments-splits.test.ts` | Backend & Neon RLS Verified |
| FR-27 | PRD §8.8 | Must | Double-entry ledger | Balanced immutable postings, empty/incomplete/unbalanced rejected | `ledger.test.ts` + `db-security.test.ts` + `payments-splits.test.ts` | Core & Neon Triggers Verified |
| FR-28 | PRD §8.8 | Must | Idempotency & reversals | `Idempotency-Key`, GET-before-retry, `UNCERTAIN` reconciliation, `TRANSFER_REVERSED` | `payments-splits.test.ts` (Passed, Mocked HePaid) | Backend Complete; live webhook secret pending deploy |
| FR-29 | PRD §8.9 | Must | Admin auth & separation | Separate admin role check, audited | `auth-kyc.test.ts` + `payments-splits.test.ts` (Passed) | Backend Complete; UI pending Figma |
| FR-30 | PRD §8.9 | Must | Admin users & eligibility | Totals, search, verified+active eligibility check | `admin/overview` + `admin/payin` (GET) | Search/filter UI pending |
| FR-31 | PRD §8.9 | Must | Admin txns & destinations | Platform salary txns, masked destinations, rule outcomes | Planned | Next milestone |
| FR-32 | PRD §8.9 | Must | Admin pay-in runner | Eligible users only, HePaid `creditWallet` + `confirmSalaryCredit` + split breakdown | `payments-splits.test.ts` (Passed, Mocked HePaid) | Backend Complete; live `creditWallet` test pending active user wallet; UI pending Figma |
| FR-33 | PRD §8.9 | Must | Admin profile & settings | Edit name/phone, change/reset password, audited | Planned | Next milestone |
| CC-01..10 | Scope §6 | Must | Cross-cutting | Notifications, audit, health, rate limit, privacy, CI/docs | Automated + Manual | Ongoing; UI states/a11y pending Figma |
