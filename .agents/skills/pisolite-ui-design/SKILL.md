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
5. **Geometry, Elevation & Hygiene**:
   - Radii: `rounded-card` (`16px`) for cards/modals/sheets, `rounded-input` (`12px`) for buttons/inputs, `rounded-full` for pills.
   - Borders & Shadows: Hairline `1px` `border-border` with subtle ambient `shadow-sm` / `shadow-md`. No heavy gradient backgrounds (only subtle dark scrims over custom lockscreen wallpapers).
   - **No emojis** anywhere in UI or code — use crisp `1.5px`–`2px` SVG icons or concise text labels.
6. **Surface-Specific Ergonomics**:
   - **Owner App**: Minimum `44px` (`min-h-[44px]`) touch targets on quick-grant preset buttons and primary controls; clear separation between Cash Sales (`sales_ledger`) and Time Usage (`time_logs`).
   - **PC Agent (Tauri 2)**: Apply `select-none` on non-input lockscreen/actionbar surfaces; preserve `alwaysOnTop: false` on `actionbar` and crisp red pulse animation on low-time alerts.

## Pre-Ship UI Checklist

- [ ] All colors use semantic tokens from `DESIGN_CONTEXT.md` (zero arbitrary hex values).
- [ ] All timers, peso amounts, and TOTP codes use `font-mono tabular-nums`.
- [ ] Status pills are text-only (no leading dot circles) and match the 6-state mapping.
- [ ] All interactive controls have `focus-visible:ring-2 focus-visible:ring-ring` and tactile `active:scale-[0.98]` feedback.
- [ ] Verified in both Light mode (Owner App) and Dark mode (PC Agent / Owner Dark).
