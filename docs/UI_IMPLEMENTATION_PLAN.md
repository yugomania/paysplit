# PaySplit — UI Implementation Plan

> **Final status reference (2026-12-15):** See [Final Project Status](FINAL_PROJECT_STATUS.md) for current evidence, sandbox boundaries and outstanding verification.

> **Status:** Figma design system and screen inventory are verified against `goGqSzmoFajQ33FICmT7ep`, and all Milestone 3A–3C + Prompt 08B–08G customer and administrator routes are implemented and verified.

---

## 1. Implementation Sequence

### Step 1 — Backend APIs (Milestone 3A — Complete)
All Milestone 3A reporting, statement, notification, and admin inspection APIs are implemented and tested:
1. `GET /api/dashboard` — **FR-21**
2. `GET /api/transactions`, `GET /api/transactions/[id]`, `GET /api/transactions/[id]/receipt` (PDF via `pdfkit`) — **FR-22, FR-23**
3. `GET /api/statements` (JSON, CSV with formula-injection protection, PDF reconciled with `ledger_entries`) — **FR-23**
4. `GET/PATCH /api/me/notifications` & `GET/PATCH /api/notifications` — **FR-24, CC-01**
5. `GET /api/admin/overview`, `GET /api/admin/users`, `GET /api/admin/users/[id]`, `GET /api/admin/transactions`, `GET /api/admin/transactions/[id]` — **FR-30, FR-31**

### Step 2 — Design System & Shared App Shells (Milestone 3B)
- Update [tailwind.config.ts](../apps/web/tailwind.config.ts) & [globals.css](../apps/web/src/app/globals.css) to the exact Figma tokens (`#33a7f5`, `#131927`, `#f9f9f9`, `#ffffff`, `#e2e3de`, `#589e67`, `#af4b4b`, `Inter` via locally bundled `@fontsource/inter`).
- Download required SVG icons/logos from `get_design_context` into `apps/web/public/assets/` (never using temporary Figma URLs at runtime).
- Build shared primitives using Radix UI + Tailwind: `Button` (Primary/Outline/Textlink/Inactive, Large/Small), `Input`, `Select`, `Modal`, `StatusBadge`, `DataTable`, `AppShell` (desktop sidebar + mobile `390px` bottom nav), and `AdminShell` (`1440px` admin sidebar).

### Step 3 — Customer & Admin Routes (Milestone 3C)
- **Auth & Onboarding:** `/`, `/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password`, `/onboarding/profile`, `/onboarding/kyc` (matching Figma `Authentication` `6101:33312` & `KYC` `6101:33313` + `Setup Checklist` `6113:34493`).
- **Customer Core:** `/dashboard`, `/salary-account`, `/wallets`, `/wallets/[id]`, `/beneficiaries`, `/beneficiaries/[id]`, `/rules`, `/rules/[id]`, `/splits`, `/splits/[id]`, `/transactions`, `/transactions/[id]`, `/statements`, `/settings`.
- **Admin Portal:** `/admin/login`, `/admin/forgot-password`, `/admin/reset-password`, `/admin`, `/admin/users`, `/admin/users/[id]`, `/admin/payin`, `/admin/transactions`, `/admin/transactions/[id]`, `/admin/settings` (strictly separated via `ADMIN` role layout guard).

---

## 2. Security, States & Responsiveness
- **Server-side Auth & Role Guards:** Customer routes redirect unauthenticated users to `/login`; Admin routes redirect non-`ADMIN` users to `/admin/login`.
- **CSRF & Financial Gates:** All mutations use same-origin `fetch(..., { credentials: 'include' })`; pre-KYC users see the Setup Checklist / KYC prompt and disabled financial CTAs backed by server-side `403` enforcement.
- **States:** Every data view implements skeleton loading, empty states (matching Figma `Empty State` frames like `6279:6835` and `6325:10848`), inline field validation, and safe error banners.
