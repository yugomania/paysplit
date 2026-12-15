# PaySplit — Tool Choices & Trade-offs

> **Final status reference (2026-12-15):** See [Final Project Status](docs/FINAL_PROJECT_STATUS.md) for current evidence, sandbox boundaries and outstanding verification.

**Full Stack Engineering Assessment | Ugochukwu Odagu**

## Frontend and backend

| Tool | Purpose and justification |
|---|---|
| Next.js | Provides a unified frontend and backend architecture, simplifying development and deployment. |
| React | Enables reusable, interactive UI components. |
| TypeScript | Improves code reliability, maintainability and type safety. |
| Node.js | Provides the server-side runtime for application logic and integrations. |
| Tailwind CSS | Enables consistent styling and responsive interfaces. |
| Radix UI | Provides accessible UI primitives and keyboard navigation. |
| Lucide React | Provides consistent and lightweight interface icons. |

## Database and financial engine

| Tool | Purpose and justification |
|---|---|
| Neon PostgreSQL | Provides persistent relational storage, transactional consistency and database-level security. |
| Drizzle ORM | Provides type-safe database operations and version-controlled migrations. |
| PaySplit Core | A custom, provider-independent salary splitting and financial accounting engine. |
| BigInt | Represents monetary values in integer kobo to avoid floating-point precision errors. |
| Double-entry ledger | Maintains auditable and balanced financial records. |

## Payment and identity integrations

| Tool | Purpose and justification |
|---|---|
| HePaid Sandbox | Default provider for dedicated virtual salary collection accounts and Nigerian banking integrations. |
| Paystack Test Mode | Supports test salary checkout, payment verification, webhook processing and optional provider-backed test payouts. |
| Dojah Sandbox | Supports Nigerian BVN/NIN identity verification and sandbox liveness checks. |
| Assessment Beneficiary Simulator | Provides controlled successful, pending and failed beneficiary transfer outcomes where external provider restrictions prevent complete settlement testing. |

## Email, reporting and security

| Tool | Purpose and justification |
|---|---|
| ZeptoMail | Delivers transactional emails, including verification and password recovery messages. |
| Nodemailer | Connects the application backend to the SMTP email service. |
| PDFKit | Generates transaction receipts and PDF financial statements. |
| Zod | Validates application inputs and API request data. |
| Argon2id | Securely hashes user passwords. |
| AES-256-GCM | Encrypts sensitive application data. |
| HMAC | Verifies the authenticity of payment webhook signatures. |
| PostgreSQL RLS | Enforces database-level access restrictions. |
| Idempotency controls | Helps prevent duplicate salary credits, split executions and financial transfers. |

## Testing and deployment

| Tool | Purpose and justification |
|---|---|
| Vercel | Hosts the full-stack Next.js application using its free hosting tier. |
| Git and GitHub | Provide version control, source code management and repository documentation. |
| GitHub Actions | Automates testing, builds, security checks and scheduled background tasks. |
| Vitest | Supports unit and integration testing. |
| Fast-check | Tests financial calculations across generated input scenarios. |
| Playwright | Supports end-to-end browser and user workflow verification. |
| ESLint | Enforces code quality and programming standards. |
| Gitleaks | Detects sensitive credentials accidentally introduced into the repository. |
| npm audit | Checks application dependencies for known vulnerabilities. |
| OpenAPI | Provides structured API documentation. |

## Architectural trade-offs

- **Unified architecture:** Next.js provides a single deployment unit, reducing hosting complexity and cross-origin authentication challenges.
- **Serverless limitations:** Database-backed jobs and scheduled execution are used to support background processing.
- **Financial accuracy:** Integer-based monetary calculations and a double-entry ledger prioritize correctness over implementation simplicity.
- **Provider independence:** Payment and verification adapters reduce dependence on individual external service providers.
- **Free-tier infrastructure:** Reduces project costs but introduces resource, scheduling and provider restrictions.
- **Sandbox restrictions:** External services operate in test environments, and selected beneficiary transfer outcomes are simulated.

## Known limitations

- No real-money settlement occurs in the assessment environment.
- Dojah sandbox liveness verification is not production biometric identity verification.
- HePaid webhook registration remains pending according to the repository documentation.
- Paystack test payouts may encounter test-balance and OTP authorization restrictions.
- Most assessment beneficiary outcomes are simulated.
- PaySplit is an assessment application and has not been independently certified for production financial operations.

## Conclusion

The selected technologies prioritize financial accuracy, security, maintainability, accessibility and cost-effective deployment while delivering the core requirements of the PaySplit assessment.
