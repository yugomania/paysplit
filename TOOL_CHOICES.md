# Tool Choices & Trade-offs

| Layer | Choice | Free Tier / License | Rationale & Trade-offs |
|---|---|---|---|
| **Framework** | Next.js (App Router) + TypeScript | MIT / Vercel Hobby | Single deployment unit eliminates cross-site cookie issues, Render cold-start sleep, and extra hosting setup within a 2-day timebox. Trade-off: serverless execution limits require durable DB-backed jobs. |
| **UI & A11y** | Tailwind CSS + Radix UI | MIT | Accessible primitives (focus management, keyboard nav, ARIA) for WCAG 2.2 AA without heavy runtime overhead. |
| **Database** | Neon PostgreSQL + Drizzle ORM | Neon Free (1 GB, 100 CU-h/mo) | Real Postgres supporting `bigint`, partial unique indexes, deferred constraint triggers, and RLS. Scales to zero after 5 min idle (slight cold-start). |
| **Domain Core** | `@paysplit/core` (pure TS + `fast-check` + `vitest`) | MIT | Zero vendor SDK imports (PRD Appendix B). Guarantees integer-kobo math, basis-point percentages, and deterministic split planning. |
| **Auth** | Custom (`@node-rs/argon2` Argon2id + opaque DB sessions) | Built-in | Avoids external auth webhook sync lag with Neon, keeps admin/customer separation and transactional audit logs in one DB. |
| **Payments** | HePaid (Test mode) | Test Sandbox | Provides per-user virtual funding accounts (`POST /v1/wallets`), Nigerian bank list/name enquiry, transfers (`sourceWallet`), and signed webhooks. |
| **KYC (Nigeria)** | Dojah Sandbox (Prembly fallback) | Free Sandbox | Supports BVN, NIN, and selfie/liveness matching without upfront wallet funding or business compliance approval. |
| **Email** | ZeptoMail SMTP (`nodemailer`) + DB outbox | Free Trial (10k emails) | Transactional SMTP with DB outbox for at-least-once delivery and deduplication. |
| **CI & Security** | GitHub Actions, ESLint, Gitleaks, `npm audit`, Semgrep | Free for GitHub repos | Automated lint, typecheck, unit tests, build, secret scanning, and SAST on every push/PR. |
