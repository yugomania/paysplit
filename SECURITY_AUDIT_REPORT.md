# PaySplit — Security Audit Report

> **Historical milestone record:** Findings and readiness verdicts below describe the original audit date, not necessarily the submitted application. Sandbox production-build lockout and missing CI database setup were subsequently remediated; scheduled tick workflow success is recorded in the [Final Project Status](docs/FINAL_PROJECT_STATUS.md). Provider limitations and unverified hosted effects remain as noted there.

**Audit Date:** 2026-12-13  
**Target Standard:** OWASP ASVS Level 2 (Capstone Sandbox Scope)  
**Scope:** Phases E, F, G, L, M, Q (Authentication, Authorization, Privacy, Database/RLS, KYC, Email, Secrets)

---

## 1. Security Controls Verified

| Control Area | Implementation Verified | Test / Evidence |
|---|---|---|
| **Password Hashing** | Argon2id (`@node-rs/argon2`) | `crypto.ts`, `auth-kyc.test.ts`, `password-recovery.test.ts` |
| **Session Security** | 32-byte random opaque token, SHA-256 hashed in `sessions`, `HttpOnly`, `SameSite=Lax`, `Secure` in prod HTTPS, 7-day expiry, rotation on auth/password change | `auth.ts` (L52-99), `pw-08g.cjs` |
| **CSRF Protection** | `assertCsrf(req)` enforces exact `Origin` / `Referer` match against `NEXT_PUBLIC_APP_URL` on all cookie-authenticated mutations | `auth.ts` (L28-50), `auth-kyc.test.ts` |
| **Password Recovery** | Single-use 24-byte token, SHA-256 hashed in `email_tokens`, 1-hour expiry, atomic `usedAt` consumption, prior sessions revoked, generic 200 response, `Referrer-Policy: no-referrer` on reset pages | `forgot-password/route.ts`, `reset-password/route.ts`, `next.config.ts`, `password-recovery.test.ts` (3/3) |
| **Role Separation** | Server-side `requireAdmin()` / `requireUser()`; public registration hardcodes `role: 'USER'`; admin bootstrap via CLI `bootstrap-admin.mjs` with hidden terminal prompt | `auth.ts`, `bootstrap-admin.mjs`, `pw-08g.cjs` |
| **Database Least Privilege & RLS** | Runtime connects via `DATABASE_URL` (`paysplit_runtime`: no `SUPERUSER`, no `BYPASSRLS`, no DDL, `REVOKE UPDATE/DELETE` on `ledger_*` & `audit_logs`); `withTenantTx` sets `SET LOCAL` per transaction | `db/index.ts` (L26-42), `db-security.test.ts` (4/4) |
| **Webhook Verification** | Paystack (`x-paystack-signature` HMAC-SHA512) & HePaid (`hepaid-signature` HMAC-SHA256) verified over raw body + mode mismatch check + `webhook_events` deduplication | `webhooks/paystack/route.ts`, `webhooks/hepaid/route.ts`, `paystack.test.ts` (5/5) |
| **HTTP Headers & CSP** | `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Strict-Transport-Security`, `Permissions-Policy: camera=(self)` | `next.config.ts` (L3-32) |
| **Secret Scanning** | `.env` & private prompt docs excluded in `.gitignore`; Gitleaks scanned 9 commits & working directory | `0` leaks found |

---

## 2. Security & Privacy Findings

### AUD-07 — `kyc_secrets` Not Immediately Purged Upon `APPROVED` Liveness Verification
- **Category:** Data Privacy / Secret Retention (FR-26)
- **Severity:** **MEDIUM**
- **Affected Files:** `apps/web/src/app/api/kyc/liveness/route.ts` (L61-63)
- **Description:** `liveness/route.ts` deletes the encrypted BVN/NIN from `kyc_secrets` immediately when `result.status === 'REJECTED'`, but leaves it in `kyc_secrets` for up to 24 hours when `result.status === 'APPROVED'` (relying on `runScheduledTick()` to purge rows older than 24h).
- **Supporting Evidence:** `liveness/route.ts:61`: `if (!approved && result.status === 'REJECTED') { await tx.delete(kycSecrets)... }`.
- **Expected Behaviour:** Delete the temporary `kyc_secrets` row immediately upon `APPROVED` as well as `REJECTED`, since the raw BVN/NIN is no longer needed once KYC succeeds.
- **Actual Behaviour:** Encrypted BVN/NIN remains in `kyc_secrets` until `runScheduledTick()` runs >24 hours later (and per AUD-02, no cron is configured yet).
- **Business Impact:** Unnecessary retention of encrypted government ID numbers past onboarding completion.
- **Recommended Correction:** Change the condition in `liveness/route.ts:61` to delete `kycSecrets` when `approved || result.status === 'REJECTED'`.
- **Suggested Verification Method:** Complete Demo/Dojah KYC liveness (`APPROVED`) and assert `kyc_secrets` has 0 rows for that `userId`.
- **Blocks Assessment Deployment:** **No** (values are AES-256-GCM encrypted and never exposed, but immediate deletion is cleaner).

### AUD-08 — Legacy / Exposed Provider Credentials Rotation Hygiene
- **Category:** Credential Management
- **Severity:** **MEDIUM**
- **Affected Files:** `.env` (local only, untracked), `.env.example`
- **Description:** Prompt 03 noted that earlier reference documents supplied by the project owner contained sandbox credentials (HePaid / SMTP / Dojah) that should be rotated or confirmed authorized before final public submission. None of those values are committed to Git (`gitleaks` verified 0 leaks across all 9 commits).
- **Supporting Evidence:** `gitleaks git --redact` (9 commits, 0 leaks); `.gitignore` excludes `.env`, `PaySplit-Prompt-*.md`, `*Role_FullStack*`, `*Project_Scope*`.
- **Expected Behaviour:** Confirm all active keys in `.env` and Vercel Environment Variables (`HEPAID_SECRET_KEY`, `HEPAID_WEBHOOK_SECRET`, `DOJAH_SECRET_KEY`, `SMTP_PASSWORD`, `PAYSTACK_SECRET_KEY`, `SESSION_SECRET`, `KYC_ENCRYPTION_KEY`, `TICK_SECRET`) are fresh/authorized for sandbox deployment.
- **Actual Behaviour:** Local `.env` works with current sandbox providers; rotation confirmation with Talent Nation / provider dashboards is an operational step prior to public Vercel submission.
- **Business Impact:** Low in sandbox; critical hygiene before sharing a public URL.
- **Recommended Correction:** Generate fresh `SESSION_SECRET`, `KYC_ENCRYPTION_KEY`, and `TICK_SECRET` for Vercel Production, and confirm/rotate `HEPAID_SECRET_KEY` and `SMTP_PASSWORD` if previously shared in chat/docs.
- **Suggested Verification Method:** Verify Vercel env vars differ from any previously shared local values and pass `GET /api/health`.
- **Blocks Assessment Deployment:** **Conditional** (confirm/rotate before public assessment link is shared).

### AUD-09 — Dojah Sandbox Liveness vs. Production Biometric Face Matching
- **Category:** Identity Verification (FR-04)
- **Severity:** **INFORMATIONAL**
- **Affected Files:** `apps/web/src/server/providers/dojah.ts` (L29-138)
- **Description:** `DojahVerificationProvider` calls `GET /api/v1/kyc/bvn` or `/nin` (checking lookup success) and `POST /api/v1/ml/liveness` (checking liveness). Against `sandbox.dojah.io`, Dojah returns predetermined/simulated liveness responses and does not perform live biometric face-matching against the BVN/NIN photograph. Additionally, `verifyIdentity` does not reject if the submitted profile `firstName`/`lastName` differs from the Dojah sandbox `entity.first_name`/`last_name` (helpful for synthetic sandbox testing, but should be enforced in real production).
- **Supporting Evidence:** `dojah.ts:65-72` & `dojah.ts:93-100`; verified during interactive Dojah sandbox testing.
- **Expected Behaviour:** Acceptable and documented for zero-cost capstone sandbox assessment; must not be misrepresented as production biometric KYC.
- **Actual Behaviour:** Properly documented in `docs/REQUIREMENTS_TRACEABILITY.md` and `KYC` UI; `selfieBase64` is never persisted to DB, disk, browser storage, or logs.
- **Business Impact:** None for sandbox assessment; blocker only for real-money production (out of scope).
- **Recommended Correction:** Retain current sandbox behaviour for capstone; add name-matching and selfie-to-ID-photo matching before any future live production launch.
- **Suggested Verification Method:** Inspect `dojah.ts` and `liveness/route.ts` to confirm zero persistence of `selfieBase64`.
- **Blocks Assessment Deployment:** **No**.

### AUD-10 — `NEXT_PUBLIC_APP_URL` CSRF Origin Sensitivity Across Preview vs. Production Domains
- **Category:** Authentication / Deployment Security
- **Severity:** **LOW**
- **Affected Files:** `apps/web/src/server/auth.ts` (L32), `apps/web/src/app/api/auth/forgot-password/route.ts` (L40)
- **Description:** `assertCsrf` compares `Origin` against `new URL(getPublicEnv().NEXT_PUBLIC_APP_URL).origin`. This safely prevents untrusted `Host` header injection in email reset links, but means Vercel Preview URLs (`*.vercel.app` branch previews) will fail CSRF checks unless `NEXT_PUBLIC_APP_URL` matches the exact visited domain.
- **Supporting Evidence:** `auth.ts:32`.
- **Expected Behaviour:** Production Vercel deployment sets `NEXT_PUBLIC_APP_URL=https://<your-vercel-domain>` matching the canonical URL used by assessors.
- **Actual Behaviour:** Works as designed when canonical URL is configured.
- **Business Impact:** Branch preview URLs require matching env var or testing on the primary Vercel production alias.
- **Recommended Correction:** Document canonical `NEXT_PUBLIC_APP_URL` requirement in `DEPLOYMENT_READINESS_REPORT.md`.
- **Suggested Verification Method:** Login and perform a `POST`/`PATCH` mutation on the deployed Vercel URL.
- **Blocks Assessment Deployment:** **No**.
