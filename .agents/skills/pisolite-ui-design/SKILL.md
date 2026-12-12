---
name: pisolite-ui-design
description: >-
  Enforces PisoLite's unified DESIGN_CONTEXT.md visual system, 60-30-10 Electric Violet semantic tokens, Tailwind CSS v4 @theme setup, typography, and component blueprints across both the Owner App (Dev Web + Expo/NativeWind v5) and the PC Agent (Tauri 2 Lockscreen, ActionBar, and Dialog modals). Use whenever building, styling, or modifying any PisoLite UI screen, component, sheet, modal, or theme.
---

# PisoLite UI Design System Skill

Before creating or modifying any UI screen, component, stylesheet, or layout in PisoLite, **read `DESIGN_CONTEXT.md` in the repository root** as the single source of truth.

## Mandatory Rules

1. **Semantic Tokens Only (No Arbitrary Hex)**:
   - Never use ad-hoc hex utilities (`bg-[#...]`, `text-[#...]`) or hardcoded color strings.
   - Always use the semantic Tailwind v4 tokens defined in `DESIGN_CONTEXT.md` (`bg-background`, `bg-surface`, `bg-surface-elevated`, `text-foreground`, `bg-muted`, `text-muted-foreground`, `border-border`, `border-border-subtle`, `bg-primary`, `text-primary-foreground`, `bg-success`, `bg-warning`, `bg-destructive`, `bg-info`, and `ring-ring`).
2. **Surface Theme Defaults**:
   - **Owner App (Dev Web + Expo/NativeWind v5)**: Dual-mode, **Light / System default** with persistent Dark mode toggle.
   - **PC Agent (Tauri 2 Lockscreen, ActionBar, Dialog)**: **Dark default** (`<html class="dark">`) to avoid eye strain on gaming monitors and pair cleanly with custom shop wallpapers.
3. **Typography & Tabular Data**:
   - UI & Headings: `font-sans` (`'Google Sans', 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif`) with `tracking-tight` on headings `text-xl` and above.
   - Numeric / Operational Data: Always use `font-mono tabular-nums` for live countdowns (`00:45:12`), currency (`₱1,250.00`), PC labels (`PC-01`), and 6-digit TOTP / challenge codes.
4. **Status Pills (Text-Only, No Leading Dot)**:
   - Never add a leading circular dot inside status pills. Use clean text-only `rounded-full` badges mapped strictly to PisoLite's 6 PC states:
     - `In Use` -> `success`
     - `Locked` -> `muted`
     - `Paused` / `Offline Unlocked` -> `warning`
     - `Maintenance` / `Pairing` -> `info`
     - `Offline` / `Banned` / `Error` / `Low Time (<= 1 min)` -> `destructive`
5. **Geometry, Elevation, Borders & Hygiene**:
   - Radii: `rounded-card` (`16px`) for cards/modals/sheets, `rounded-input` (`12px`) for buttons/inputs, `rounded-full` for pills.
   - **Flat Surfaces & Neutral Borders**: Keep all sidebars, modals, forms, and buttons flat solid surfaces — **no gradient buttons, no decorative pill badges/jargon, no highlighted colored borders at rest** (`border-primary` / `border-status-*`). Use subtle neutral borders (`border-white/10`, `border-white/8`) or flat segmented fills (`bg-bg-base` + `bg-bg-subtle`); show `focus:border-primary` only when an input is focused.
   - **PC Lockscreen Canvas**: Deep purple neon dark gradient strictly on the background canvas when no custom wallpaper is set.
   - **No emojis or hand-coded SVG logos**: Use Heroicons (`@heroicons/react/24/outline`) in `apps/web`, Lucide icons in `apps/pc-ui`, and Nano Banana PNG/ICO brand assets.
6. **Surface-Specific Ergonomics & Feedback**:
   - **Owner App**: Minimum `44px` (`min-h-[44px]`) touch targets on quick-grant preset buttons and primary controls; clear separation between Cash Sales (`sales_ledger`) and Time Usage (`time_logs`).
   - **PC Agent (Tauri 2)**:
     - `LOCKED` screen uses a split layout: **left** = shop name, PC label (no "Online" badge), and cardless vertical **Rates** list (`divide-y divide-white/10`); **right** = flat **Member Login** sidebar with animated floating inline-label inputs (`px-4 pt-6 pb-2.5 text-base rounded-xl`), autofill disabled (`autoComplete="off"` / `new-password`, `spellCheck={false}`), and minimal `Offline Unlock` footer.
     - `PAIRING` screen uses a 2-column horizontal layout: **left** = header, description, pairing code; **right** = scannable `PairingQRCode`.
     - Apply `select-none` on non-input surfaces, smooth `180–200ms` enter transitions (`animate-fade-in`, `animate-scale-in`), and explicit loading spinners (`Loader2 animate-spin`) + disabled in-flight guards on every async action.
     - Support `PISOLITE_DEV_WINDOW=1` for safe windowed local testing while keeping production fullscreen + `alwaysOnTop`.

## Pre-Ship UI Checklist

- [ ] All colors use semantic tokens from `DESIGN_CONTEXT.md` (zero arbitrary hex values).
- [ ] All timers, peso amounts, and TOTP codes use `font-mono tabular-nums`.
- [ ] Status pills are text-only (no leading dot circles) and match the 6-state mapping.
- [ ] All interactive controls have smooth transitions, explicit loading spinners on async actions, and `focus:border-primary` (no highlighted colored borders at rest).
- [ ] All PC Agent forms/inputs disable autofill (`autoComplete="off"` / `new-password`, `spellCheck={false}`).
- [ ] Verified in both Light mode (Owner App) and Dark mode (PC Agent / Owner Dark).
