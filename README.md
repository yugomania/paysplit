# PaySplit

Automated salary-splitting fintech application (Nigeria / `NGN`) built with Next.js App Router, TypeScript, Tailwind CSS, Radix UI, Drizzle ORM, Neon PostgreSQL, and a provider-independent `@paysplit/core` financial domain package.

## Repository Status
**Current stage:** Secure Project Foundation (Milestone 1). Core financial domain, Drizzle schema & SQL migrations, least-privilege DB roles/RLS, security headers/CSP, redacting logger, `/api/health`, and CI security checks are in place. Authentication, KYC, payment routes, and UI screens will be built in subsequent milestones.

## Quick Start

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment:**
   Copy `.env.example` to `.env` and fill in your sandbox/database values (never commit `.env`):
   ```bash
   cp .env.example .env
   ```
3. **Run database migrations (Neon PostgreSQL):**
   ```bash
   npm run db:migrate -w @paysplit/web
   ```
4. **Run checks:**
   ```bash
   npm run lint
   npm run typecheck
   npm test
   npm run build
   ```
5. **Start local dev server:**
   ```bash
   npm run dev
   ```
   Health check: `GET http://localhost:3000/api/health`

## Documentation
- [Architecture & Durable Jobs](docs/ARCHITECTURE.md)
- [Security & Threat Model](SECURITY.md)
- [Tool Choices & Trade-offs](TOOL_CHOICES.md)
- [Requirements Traceability Matrix](docs/REQUIREMENTS_TRACEABILITY.md)
