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

## 3. Known Limitations (Foundation Stage)
- Authentication, KYC, and payment endpoints are not yet exposed/wired end-to-end in this foundation milestone.
- Neon's default owner connection string (`neondb_owner`) bypasses RLS; a dedicated `paysplit_app` runtime database role must be configured for production/runtime enforcement.
- Email delivery via `email_outbox` + ZeptoMail SMTP is **at-least-once**, not exactly-once.

## 4. Reporting Security Issues
Report suspected vulnerabilities privately to the repository owner before opening a public issue.
