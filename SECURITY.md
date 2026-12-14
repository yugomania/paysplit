# Security Policy & Threat Model

**Verification Target:** OWASP Application Security Verification Standard (ASVS) Level 2 *(design and verification target; not a formal certification claim)*.

## 1. Secrets & Credential Hygiene
- All secrets (`DATABASE_URL`, `HEPAID_SECRET_KEY`, `HEPAID_WEBHOOK_SECRET`, `DOJAH_APP_ID`, `DOJAH_SECRET_KEY`, `SMTP_PASSWORD`, `SESSION_SECRET`, `KYC_ENCRYPTION_KEY`, `TICK_SECRET`) are stored exclusively in `.env` (gitignored) and host environment variables.
- Server-only configuration is enforced via `import 'server-only'` in `apps/web/src/server/env.ts` and validated with Zod.
- Zero secrets are exposed via `NEXT_PUBLIC_*` environment variables.
- Any credentials previously shared in assessment documents must be rotated or explicitly confirmed by the account owner before production/extended use.

## 2. Threat Model & Controls

| Threat | Control | Implementation |
|---|---|---|
| **Broken Access Control / IDOR** | Server-side AuthN/AuthZ + resource ownership checks + Postgres RLS (`paysplit_app` role) | `apps/web/src/server/auth.ts`, `0001_ledger_invariants_and_rls.sql` |
| **Unverified Financial Execution** | Backend KYC gatekeeper (`emailVerified && kycStatus === 'APPROVED'`) on all money-moving endpoints | `requireKycApprovedUser()` |
| **Privilege Escalation (Admin)** | Separate `/admin/login` flow, `users.role === 'ADMIN'` check, audit logging | `requireAdmin()` |
| **Session Hijacking / CSRF** | Argon2id password hashing, SHA-256 hashed opaque session tokens in DB, `HttpOnly; SameSite=Lax; Secure` cookies, Origin/Host checks | `apps/web/src/server/crypto.ts`, `auth.ts` |
| **Ledger Tampering / Double-Spend** | `bigint` kobo math, deferred balance constraint trigger, `BEFORE UPDATE OR DELETE` immutability trigger, `SELECT ... FOR UPDATE`, `pay_cycle_key` partial unique index | `packages/core`, `0001_ledger_invariants_and_rls.sql` |
| **PII & Secret Leakage** | Masked BVN/NIN (`*******2222`), AES-256-GCM encrypted & purged `kyc_secrets`, encrypted beneficiary account numbers, redacting structured logger | `apps/web/src/server/logger.ts`, `crypto.ts` |
| **Clickjacking / XSS / Transport** | CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, HSTS | `apps/web/next.config.ts` |
| **Abuse / Brute Force** | DB-backed rate limits on auth, KYC, and Run Now endpoints | `rate_limits` table |

## 3. Temporary Identity Secret Retention (`kyc_secrets`)
- **Necessity:** HePaid's `POST /v1/wallets` requires the customer's BVN or NIN at salary-account provisioning time (`FR-07`), which happens after KYC approval (`FR-04`).
- **Encryption:** Stored using authenticated `AES-256-GCM` (`KYC_ENCRYPTION_KEY`, 32-byte server-only key) with a random 12-byte IV and authentication tag per record.
- **Retention & Deletion:** Deleted immediately inside the same transaction once the HePaid salary wallet is provisioned (`ACTIVE`), deleted on KYC `REJECTED`, and purged after 24 hours by `/api/internal/tick` if abandoned.
- **Biometrics:** Selfie/liveness images are forwarded in-memory to the provider and **never persisted** in the database or object storage.

## 4. Known Limitations & Sandbox Boundaries
- **Live ZeptoMail SMTP delivery:** Outbox queueing, deduplication, encryption/redaction, and retry/dead-lettering are automated-tested (`email-outbox.test.ts`, `password-recovery.test.ts`, `auth-policy-salary-ux.test.ts`); hosted inbox delivery should be spot-checked per environment.
- **Dojah Sandbox KYC:** Dojah adapter (`GET /api/v1/kyc/bvn`, `/nin`, `POST /api/v1/ml/liveness`) is verified against `sandbox.dojah.io` and automated tests. Sandbox liveness returns simulated liveness results and does **not** perform production selfie-to-ID-photo facial matching. A clearly labelled `DemoKycVerificationProvider` (`KYC_PROVIDER_MODE=demo`) is also available and hard-blocked if live payment keys are present.
- **External Beneficiary Transfers & HePaid Webhooks:** HePaid sandbox `/v1/banks/resolve` returns `422 invalid_recipient`, Paystack test transfers require OTP with `0` test balance, and `HEPAID_WEBHOOK_SECRET` is unavailable in the assessment sandbox. External beneficiary settlement flows use the isolated Assessment Beneficiary Simulator, while Paystack Checkout webhooks use verified `PAYSTACK_WEBHOOK_SECRET` signatures.

## 5. Reporting Security Issues
Report suspected vulnerabilities privately to the repository owner before opening a public issue.

## Assessment Sandbox & KYC Data Retention Controls (Prompt 08I)
- **Sandbox Isolation (`APP_ENV` / `SANDBOX_SIMULATION_ENABLED`):** Sandbox salary simulation and synthetic Beneficiary fixtures are disabled by default in `APP_ENV=production` and hard-blocked whenever live payment keys (`hp_live_`, `sk_live_`, `pk_live_`) are present. Standalone dev utilities (`/api/dev/paystack-checkout`) remain disabled when `NODE_ENV=production`.
- **Temporary KYC Secrets (`kyc_secrets`):** Encrypted BVN/NIN values (`AES-256-GCM`) are deleted immediately upon `REJECTED` liveness or upon `ACTIVE` salary account provisioning (both synchronous `POST /api/salary-account` and `GET /api/salary-account` polling), and any abandoned/unprovisioned rows >24h are purged by `runScheduledTick()`. Selfie frames (`selfieBase64`) are never persisted to database, disk, browser storage, or logs.
- **Canonical Origin & Credential Hygiene:** `NEXT_PUBLIC_APP_URL` is the sole trusted origin for CSRF validation and email verification/reset links. `DATABASE_MIGRATION_URL` must never be deployed to the Vercel runtime.

## Authentication Token Expiration Policy
- **Email Verification (`VERIFY_EMAIL`):** Registration and resend verification tokens expire in **30 minutes** (`EMAIL_VERIFICATION_EXPIRY_MINUTES = 30`). Resending verification atomically invalidates prior unused verification tokens for the user.
- **Password Reset (`PASSWORD_RESET`):** Customer and administrator password reset tokens expire in **15 minutes** (`PASSWORD_RESET_EXPIRY_MINUTES = 15`). Requesting a reset atomically invalidates prior unused reset tokens, and completing a reset revokes all active sessions.
- **Outbox Validity Guard:** Before dispatching `VERIFY_EMAIL` or `PASSWORD_RESET` emails from `email_outbox`, `drainEmailOutbox()` verifies that the corresponding `email_tokens` record is unused and unexpired; superseded or expired links are marked `FAILED` and redacted without delivery.
- **Transition Handling:** Any outstanding tokens issued prior to this policy update retain their database-persisted `expiresAt` until they expire, are consumed once, or are superseded by a new verification/reset request; all newly issued tokens enforce the 30-minute / 15-minute policy.
