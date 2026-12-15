# PaySplit — Authoritative Figma Design System

> **Final status reference (2026-12-15):** See [Final Project Status](FINAL_PROJECT_STATUS.md) for current evidence, sandbox boundaries and outstanding verification.

Extracted directly from `goGqSzmoFajQ33FICmT7ep` (`Style Guide / Design system` `1:5`, `Web App design` `1:8`, and `App Design` `1:9`).

---

## 1. Colour Palette (Figma Variables & Styles)

| Token / Role | Hex Value | Source Style / Variable |
|---|---|---|
| **Primary Brand** | `#33a7f5` | `Primary Color/Primary 500` (PaySplit Blue) |
| **Primary Tint / Soft Surface** | `#ebf6fe` / `#eaf6ff` | `Primary Color/Primary 50` |
| **Primary Deep** | `#17415d` / `#0f324a` | Dark navy/slate accents on cards & headers |
| **Accent Orange** | `#ff9538` / `#ff9500` | `Accent Colors/Orange 500`, `Default/SystemOrange/Light` |
| **Surface White** | `#ffffff` | `Surface Color/surface-white`, `Beacon/Color/Surface` |
| **Canvas / Muted Surface** | `#f9f9f9` / `#faf9f6` / `#f4f4f3` | Dashboard background & subtle card wells |
| **Text Primary Black** | `#131927` / `#171918` | `Text Color/text-primary-black`, `text/charcoal` |
| **Text Secondary / Gray** | `#464646` / `#475467` / `#667085` | `Color/Gray/70`, `Gray / 600`, `Gray / 500` |
| **Border / Divider** | `#e2e3de` / `#e4e7ec` / `#d0d5dd` | `border/border`, `Gray / 200`, `Gray / 300` |
| **Success Green (Base / Bg)** | `#589e67` / `#eef5f0` | `Color Tokens/Interaction/Green/Base`, `Color Tokens/Background/Green` |
| **Success Bright** | `#0f9523` / `#11b01e` | Positive cashflow / active indicators |
| **Error / Danger Red (Base / Bg)** | `#af4b4b` / `#f7eded` | `Color Tokens/Interaction/Red/Base`, `Color Tokens/Background/Red` |
| **Alert Coral / Orange-Red** | `#e65d48` / `#fc4f24` / `#ffede8` | Warning / failed badges |
| **Accent Purple (Category)** | `#8a38f5` / `#f0e5ff` | Category / chart highlight |

---

## 2. Typography

- **Primary UI Font:** `Inter` (`Regular` 400, `Medium` 500, `SemiBold` 600)
  - `Text Font/H1`: `48px` / `58px` line-height, SemiBold (`600`)
  - `Text Font/H5`: `24px` / `28px` line-height, SemiBold (`600`)
  - `Text Font/B1. Body`: `16px` / `24px` line-height, Regular (`400`)
  - `Text sm / Regular` & `Medium`: `14px` / `20px` line-height (`400` / `500`)
  - `E. Aboyeji/Interface/14/Regular/8`: `14px` Regular (`400`)
  - `E. Aboyeji/Interface/13/Regular/3`: `13px` / `18.85px` line-height, Regular (`400`)
- **Secondary / Display & Numeric Fonts Observed:**
  - `DM Sans` (`Regular`, `SemiBold` `12px` `Body Text Bold`)
  - `Poppins` (`Regular`, `Medium` `16px` on Cover badges)
  - `Arimo` (`Regular`, `Bold`) & `Switzer` (`Medium`) on select dashboard display numbers
  - `SF Pro Text` (`Semibold` `15px` on iOS mobile headers)

---

## 3. Spacing, Border Radii & Shadows

- **Spacing Scale Variables:** `spacing/0` (`0px`), `Numbers/4` (`8px`), `Numbers/6` (`12px`), `spacing/14` (`14px`), `Numbers/7` (`16px`)
- **Border Radii:**
  - `Spacing System/radius-sm`: `12px` (cards, inputs, buttons)
  - `Spacing System/radius-xl`: `24px` (large containers, modals, sheets)
  - `20px` (app store / pill buttons)
- **Shadows (from Auth & Modal frames):**
  - `Shadow / xs`: `0px 1px 2px 0px rgba(16, 24, 40, 0.05)` (`#1018280D`)
  - `Shadow / xl`: `0px 8px 8px -4px rgba(16, 24, 40, 0.04), 0px 20px 24px -4px rgba(16, 24, 40, 0.10)` (`#1018280A`, `#1018281A`)

---

## 4. Components & Variants Observed

- **Buttons (`6609:15762`):** `Large` & `Small` sizes across 5 states: `Primary` (`#33a7f5` fill, white text), `Hover/Pressed`, `Inactive` (disabled), `Outline`, `Textlink`.
- **Navigation (`6609:16309`, `6917:10286`):** Desktop fixed left sidebar (Dashboard, Transactions, Destinations [Wallets/Beneficiaries], Split Rules, Analytics, Profile & Settings) + sticky top bar (`72px`–`102px`); Mobile bottom navigation bar (`358×80px`).
- **Cards:** Virtual salary account card, Balance summary cards, Wallet goal cards (with progress indicator), Setup Checklist cards, Admin user/metric cards.
- **Modals & Overlays:** Centered desktop modals (`400px`–`678px` wide, `radius-xl` / `Shadow / xl`) and mobile bottom-sheet overlays (`390×844px`).
- **Status Pills:** Soft tinted backgrounds (`#eef5f0` + `#589e67` for Active/Succeeded; `#ffede8` + `#e65d48` or `#f7eded` + `#af4b4b` for Failed/Rejected; `#ebf6fe` + `#33a7f5` for Pending/Info).
- **Icons & Assets (`1:7`):** Custom `vuesax` / `PaySplit` wordmark & SVG icons — to be downloaded locally via `curl -L` from `get_design_context` URLs during UI implementation (never referencing temporary 7-day Figma URLs at runtime).

---

## 5. Implementation Status (Prompt 07D)

- **Tailwind & CSS Tokens (`apps/web/tailwind.config.ts` & `apps/web/src/app/globals.css`):** Migrated to the authoritative Figma palette (`#33a7f5` primary, `#131927` / `#171918` ink, `#f9f9f9` canvas, `#ffffff` surface, `#e2e3de` / `#e4e7ec` border, `#589e67` success, `#af4b4b` danger).
- **Local Font Bundling (`@fontsource/inter`):** Bundled `Inter` weights `400`, `500`, `600`, `700` directly in `apps/web/src/app/layout.tsx` so production builds do not depend on external Google Fonts downloads.
- **Exact Original Figma Assets (`apps/web/public/assets/cover/`):**
  - `logo.svg`: Exact PaySplit vector emblem (`30x30px`) paired with `"Paysplit"` (`16px` Medium).
  - `macbook.png`, `screen.png`, `platform.png`, `apple.svg`, `play.svg`: Local cover/landing assets downloaded from Figma `0:1` (`6418:11665`).
- **Top Navigation Shell (`AppShell.tsx` & `AdminShell.tsx`):** Updated to match Figma's `68px` white top navigation bar with centered tabs, `#33a7f5` active bottom border, notification bell, profile pill, and responsive mobile drawer + bottom navigation.
