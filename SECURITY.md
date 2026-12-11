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

## 4. Known Limitations & Unverified Live Integrations
- **Live ZeptoMail SMTP delivery:** Outbox queueing, deduplication, and retry/dead-lettering are automated-tested (`email-outbox.test.ts`); live SMTP delivery remains **unverified** until authorized credentials are confirmed/tested.
- **Live Dojah KYC:** Dojah adapter (`GET /api/v1/kyc/bvn`, `/nin`, `POST /api/v1/ml/liveness`) is implemented and automated-tested with mocked HTTP; live sandbox verification remains **unverified** until `DOJAH_APP_ID` / `DOJAH_SECRET_KEY` are configured. A clearly labelled `DemoKycVerificationProvider` (`KYC_PROVIDER_MODE=demo`) is available for capstone demonstration and is hard-blocked if `hp_live_*` payment keys are present.
- **UI & Live Payments:** UI screens await the exported Figma PDF; payment/split routes are scheduled for the next milestone.

## 5. Reporting Security Issues
Report suspected vulnerabilities privately to the repository owner before opening a public issue.
