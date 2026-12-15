# PaySplit — Figma Screen Inventory & PRD Mapping

> **Final status reference (2026-12-15):** See [Final Project Status](FINAL_PROJECT_STATUS.md) for current evidence, sandbox boundaries and outstanding verification.

## 1. Figma Access Verification

- **Authoritative Design URL:** `https://www.figma.com/design/goGqSzmoFajQ33FICmT7ep/PaySplit--Copy-?node-id=0-1`
- **File Key:** `goGqSzmoFajQ33FICmT7ep` (Root Node `0:1`)
- **Connected Figma Account (`whoami`):** `ugoodagu@gmail.com` (`handle: "yugomania's Org"`, `user_id: "1676932639997720185"`, `seat: View`, `tier: starter`)
- **Access Status:** **Verified & Accessible** (`get_metadata`, `get_variable_defs`, `get_design_context`, and `get_screenshot` all succeeded).
- **Top-Level Pages Discovered (`10` pages):**
  - `0:1`: Cover Page (`6418:11665`)
  - `1:2`: Landing Page (`6418:11594`)
  - `1:5`: Style Guide / Design system (`Colors` `6609:15438`, `Frames` `6609:15762` & `6609:15953`, `Cards` `6609:14348`)
  - `1:7`: Icons
  - `1:8`: Web App design (`User Flow` `6455:16468`, `Admin` `6649:8611`) — **1440px desktop**
  - `1:9`: App Design (Mobile) — **390×844px mobile**
  - `1:10`: Design Walkthrough (`6916:9972`)
  - `1148:12677`: Designers Info (plus 2 empty pages `1:3`, `1:4`)

---

## 2. Customer & Administrator Screen Inventory

### A. Web App Design (`1:8`, 1440px Desktop) + Mobile (`1:9`, 390×844px)

| # | Screen / Flow | PRD FRs | Web Figma Section & Node IDs (`1:8`) | Mobile Figma Node IDs (`1:9`) | Next.js Route | Backend API Dependency (Status) |
|---|---|---|---|---|---|---|
| 1 | Landing Page | — | `Landing Page` (`1:2` `6418:11594`, `1:8` `6239:53804`..`54100`) | `Splash` (`6119:2154`) | `/` | Public (static) |
| 2 | Registration & Login | FR-01, FR-26 | `Authentication` (`6101:33312`): Modals `6016:25416`, `6016:25789` | `Login` (`6119:2239`, `6528:2941`), `Create Account` (`6127:2805`), `Account Creation Success` (`6143:2143`) | `/login`, `/register` | `POST /api/auth/register`, `POST /api/auth/login` (**Ready**) |
| 3 | Email Verification | FR-01 | `Authentication`: Modal `6016:26064` | `OTP Verfication` (`6127:3256`) | `/verify-email` | `POST /api/auth/verify-email`, `POST /api/auth/resend-verification` (**Ready**) |
| 4 | Password Recovery | FR-01, CC-08 | `Authentication`: Modal `6026:26835` | `Forgot Password` (`6565:9296`, `9423`), `Reset Password` (`6565:9532`) | `/forgot-password`, `/reset-password` | `POST /api/auth/forgot-password`, `POST /api/auth/reset-password` (**Ready**) |
| 5 | Profile Setup & KYC (BVN/NIN + Liveness) | FR-02..FR-05 | `KYC` (`6101:33313`): `6096:31261`, `6101:32131`, `6517:12778`, `6101:32361`, `6101:32605`, `6412:10465`, Modal `6101:33210` | `Profile KYC` (`6146:3131`): `6146:3479`, `6155:6115`, `6165:6834`, `6166:8823`, `6166:8980` | `/onboarding/profile`, `/onboarding/kyc` | `PATCH /api/me/profile`, `GET /api/kyc/status`, `POST /api/kyc/identity`, `POST /api/kyc/liveness` (**Ready**) |
| 6 | Setup Checklist | FR-02, FR-07, FR-08 | `Setup Checklist` (`6113:34493`): `6113:34494`, `6138:36796`, `6142:38264`, `6148:38951`, `6156:39916`, `6142:37575` | `Setup Checklist` (`6365:12846`): `6365:12847`, `6370:14609`, `6370:14948`, `15517` | `/dashboard` (banner/checklist) | `GET/POST /api/salary-account`, `PATCH /api/salary-account/schedule` (**Ready**) |
| 7 | Customer Dashboard & Salary Account | FR-02, FR-07, FR-08, FR-21 | `Dashboard` (`6101:33314`): `6003:23263`, `6170:43282`, `6170:43778`, `6517:11974`, `6510:11399`, Modals `6170:43191`, `6170:44337` | `Homepage` (`6166:9079`): `6291:8909`, `6699:10460`, `6260:6066`, Empty `6279:6835`, `Notifications` (`6579:13919`) | `/dashboard`, `/salary-account` | `GET /api/me`, `GET /api/salary-account`, `GET /api/wallets`, `GET /api/splits` (**Ready**; recent txns feed **Missing**) |
| 8 | Wallets & Beneficiaries (Destinations) | FR-09..FR-13 | `My Wallet` (`6170:44875`): `Destinations` `6049:28190`, `6451:13405`, `6239:54200`, `6451:14445`, `6245:55273`, `Create New Wallet` `6170:44876`, Modals `6170:45279`, `6245:55671` | `Wallet` (`6330:11219`): `Wallet` `6330:11220`, `Wallet - Details` `6453:8588`, `Beneficiary` `6676:10078`, `Beneficiary - Details` `6490:15005`, Empty `6490:14702`, `Add Beneficiary` `6490:14826` | `/wallets`, `/wallets/[id]`, `/beneficiaries`, `/beneficiaries/[id]` | `GET/POST /api/wallets`, `GET/PATCH/DELETE /api/wallets/[id]`, `POST /api/wallets/[id]/move-to-salary`, `GET /api/banks`, `GET /api/banks/resolve`, `GET/POST /api/beneficiaries`, `GET/PATCH/DELETE /api/beneficiaries/[id]` (**Ready**) |
| 9 | Split Rules & Run Now | FR-14..FR-20 | `Split Rules` (`6170:43030`): `6057:29667`, `6170:42046`, Modals `6170:42536`, `6170:42779` | `Split Rules` (`6334:11768`): `6334:11769`, `Salary Rules- Details` `6501:16077`, Overlays `6501:15820`, `6579:11908`..`12396` | `/rules`, `/rules/[id]`, `/splits`, `/splits/[id]` | `GET/POST /api/rules`, `GET/PATCH/DELETE /api/rules/[id]`, `POST /api/rules/[id]/activate`, `GET /api/splits`, `GET /api/splits/[id]`, `POST /api/splits/run-now/preview`, `POST /api/splits/run-now` (**Ready**) |
| 10 | Transactions, Receipt & Analytics | FR-22, FR-23 | `Transactions` (`6170:44387`): `6049:27749`, `Reciept` `6170:44388`, Modal `6517:13016`; `Analytics` (`6211:49391`): `6211:49392` | `History` (`6279:7588`): `6279:7589`, Empty `6325:10848`, `Details` `6325:10583` | `/transactions`, `/transactions/[id]`, `/statements` | `GET /api/transactions`, `GET /api/transactions/[id]`, `GET /api/transactions/[id]/receipt`, `GET /api/statements` (**Missing**) |
| 11 | Profile, Settings & Notifications | FR-24, FR-25 | `Profile & Setting` (`6184:45478`): `6187:45479` | `Profile` (`6385:15866`): `6385:15867`, `Account Details` `6389:17534`, `Notification Preference` `6389:16794`, `Change Password` `6389:17022` | `/settings` | `PATCH /api/me/profile`, `POST /api/me/password` (**Ready**); `GET/PATCH /api/me/notifications`, `GET/PATCH /api/notifications`, `GET /api/me/export` (**Missing**) |
| 12 | Admin Login | FR-29 | `Admin Login` (`6455:16469`): `6640:7833` | — (Desktop Admin) | `/admin/login` | `POST /api/auth/login` + `ADMIN` role check (**Ready**) |
| 13 | Admin Overview | FR-29, FR-30 | `Admin Dashboard` (`6455:17241`): `Overview` `6464:17770` | — (Desktop Admin) | `/admin` | `GET /api/admin/overview` (**Ready**) |
| 14 | Admin Manage Users, Pay-In & Execution Results | FR-30, FR-31, FR-32 | `Manage Users` (`6464:19584`): `6464:19586`, `6497:6526`, `6560:14249`, `6560:15035`, `6560:16571`, `6634:6464`, `6640:8085` | — (Desktop Admin) | `/admin/users`, `/admin/payin`, `/admin/transactions` | `GET/POST /api/admin/payin` (**Ready**); `GET /api/admin/users`, `GET /api/admin/transactions` (**Missing**) |
| 15 | Admin Settings | FR-33 | `Settings` (`6464:21345`): `6464:20118` | — (Desktop Admin) | `/admin/settings` | `PATCH /api/me/profile`, `POST /api/me/password` (**Ready**) |

---

## 3. PRD Requirements Not Explicitly Split Into Separate Figma Screens & Visual Verification (Prompt 07D)

- **Account Statements (`FR-23` CSV & PDF export):** No standalone `Statements` frame exists in `1:8`; `Transactions` (`6049:27749`) and `Reciept` (`6170:44388`) cover transaction history and receipts. Implemented at `/statements` and linked from Dashboard (`Export`) and Transactions using the Figma table/header design system.
- **Admin Mobile Frames:** `App Design` (`1:9`) covers Customer Mobile (`390×844px`); Admin screens (`6649:8611`) are designed at `1440px` desktop and adapt responsively down to `390px` via `AdminShell`.
- **Playwright Visual & Responsive Verification:** Verified `0` horizontal overflow across `1440px`, `1024px`, `768px`, `390px`, and `360px` on `/`, and across `1440px` & `390px` on `/login`, `/register`, `/admin/login`, `/dashboard`, `/wallets`, `/rules`, `/transactions`, and `/admin`. Screenshots compared directly against Figma frames `0:1`, `1:8`, and `6455:16469`/`6455:17241`.
