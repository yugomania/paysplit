# Requirements Traceability Matrix

> Status legend: **Planned** | **Foundation** | **Backend Tested (Mocked Provider)** | **Backend Tested (Live DB)** | **Implemented & Live-Verified**

| ID | Source | Priority | Component | Acceptance Criteria Summary | Automated Test | Live Provider Status / Blocker |
|---|---|---|---|---|---|---|
| FR-01 | PRD §8.1 | Must | Auth register & verify | Name, email, password rules, email verification, rate-limited resend | `auth-kyc.test.ts` (Passed) | Live ZeptoMail SMTP unverified (mocked in test) |
| FR-02 | PRD §8.1 | Must | Dashboard & onboarding | Dashboard post-verify, resume prompt, block restricted actions | Planned (UI) | Awaiting Figma PDF |
| FR-03 | PRD §8.1 | Must | Profile setup | Country (NG) & validated NG phone | `auth-kyc.test.ts` (Passed) | UI pending Figma |
| FR-04 | PRD §8.1 | Must | Dojah + Demo KYC & liveness | BVN or NIN + `/api/v1/ml/liveness`; Demo mode deterministic | `auth-kyc.test.ts` (Passed) | Dojah live unverified (no keys); Demo KYC active |
| FR-05 | PRD §8.1 | Must | KYC status model | 7 normalized statuses; masked IDs; `isSimulated` flag | `auth-kyc.test.ts` (Passed) | Backend Complete |
| FR-06 | PRD §8.2 | Must | Server KYC gate | Pre-KYC config allowed; financial execution blocked (`403`) | `auth-kyc.test.ts` (Passed) | Backend Complete |
| FR-07 | PRD §8.3 | Must | Salary collection account | Provision HePaid Wallet post-KYC; copyable details; idempotent credits | Spike + Integration | Foundation |
| FR-08 | PRD §8.3 | Must | Expected salary date | Day 1–31 clamped; informational only; never auto-splits | Unit + UI | Foundation |
| FR-09 | PRD §8.4 | Must | Wallets CRUD | Categories, optional target, Save / Save & Create Rule, max 1 rule | Integration | Foundation |
| FR-10 | PRD §8.4 | Must | Wallet detail | Balance, informational target progress, linked rule, activity | Integration + UI | Planned |
| FR-11 | PRD §8.4 | Should (cond.) | Move to salary account | Internal ledger move `USER_WALLET -> USER_SALARY` | Unit + Integration | Foundation |
| FR-12 | PRD §8.4 | Must | Beneficiaries CRUD | Categories, bank list, live name enquiry, max 1 rule, masked acct | Spike + Integration | Foundation |
| FR-13 | PRD §8.4 | Must | Beneficiary detail | Masked details, linked rule, transfer history | UI + Integration | Planned |
| FR-14 | PRD §8.5 | Must | Split rule creation | 1 rule/dest (`split_rules_one_per_dest_idx`), Fixed or % | Integration | Foundation |
| FR-15 | PRD §8.5 | Must | Priority & % base | Priority 1–10, `createdAt` tie-break, % of original salary | Unit + Property (tested) | Foundation |
| FR-16 | PRD §8.5 | Must | Review & activate | Explicit confirm; KYC gate; drafts never run | Integration | Planned |
| FR-17 | PRD §8.5 | Must | Manage split rules | Filter, edit, pause, resume, soft-delete keeping history | Integration | Planned |
| FR-18 | PRD §8.5 | Must | Auto & manual Run Now | Auto on credit; manual preview/confirm; no double allocation | Integration | Foundation |
| FR-19 | PRD §8.5 | Must | Insufficient funds | Full-or-skip, continue lower priority, remainder stays in salary acct | Unit + Property (tested) | Foundation |
| FR-20 | PRD §8.5 | Must | Split history & detail | Breakdown w/ rule snapshots, skip reasons, transfer statuses | Integration + UI | Planned |
| FR-21 | PRD §8.6 | Must | Dashboard | Balances, copyable acct, expected dates, recent splits/txns | Integration + UI | Planned |
| FR-22 | PRD §8.6 | Must | Transaction history | Unified ledger history, search, filters, CSV/PDF export | Integration | Planned |
| FR-23 | PRD §8.6 | Must | Detail, receipt & statements | PDF receipt, CSV & PDF statements reconciling w/ ledger | Integration | Planned |
| FR-24 | PRD §8.7 | Must | Notification preferences | Channel prefs + durable `email_outbox` retry & dedupe | `email-outbox.test.ts` (Passed) | Live ZeptoMail unverified; UI pending |
| FR-25 | PRD §8.7 | Must | Settings & data export | Profile, expected date, password change, JSON data export | `auth-kyc.test.ts` (pw change) | Export & UI pending |
| FR-26 | PRD §8.8 | Must | Access control & PII | User-scoped queries, RLS (`paysplit_runtime`), masked PII | `db-security.test.ts` + `auth-kyc.test.ts` | Backend & Neon RLS Verified |
| FR-27 | PRD §8.8 | Must | Double-entry ledger | Balanced immutable postings, empty/incomplete/unbalanced rejected | `ledger.test.ts` + `db-security.test.ts` | Core & Neon Triggers Verified |
| FR-28 | PRD §8.8 | Must | Idempotency & reversals | `Idempotency-Key`, GET-before-retry, `TRANSFER_REVERSED` | Unit + Integration | Foundation |
| FR-29 | PRD §8.9 | Must | Admin auth & separation | Separate `/admin/login`, role check, audited | Integration | Foundation |
| FR-30 | PRD §8.9 | Must | Admin users & eligibility | Totals, search, verified+active eligibility check | Integration | Planned |
| FR-31 | PRD §8.9 | Must | Admin txns & destinations | Platform salary txns, masked destinations, rule outcomes | Integration | Planned |
| FR-32 | PRD §8.9 | Must | Admin pay-in runner | Eligible users only, HePaid credit + bank simulator webhook | Integration + Manual | Planned |
| FR-33 | PRD §8.9 | Must | Admin profile & settings | Edit name/phone, change/reset password, audited | Integration | Planned |
| CC-01..10 | Scope §6 | Must | Cross-cutting | Notifications, CSV/PDF, audit, health, UI states, a11y, TZ, rate limit, privacy, CI/docs | Automated + Manual | Foundation |
