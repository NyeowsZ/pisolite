# DESIGN CONTEXT: PisoLite

> Architecture: Ultra-Minimal + Modern Clean (Hybrid / Operational) | Scope: Unified (Owner App: Dev Web + Expo/NativeWind v5 & PC Agent: Tauri 2 Lockscreen/ActionBar) | Radius: `rounded-input` (`12px`) / `rounded-card` (`16px`) | Styling Engine: Tailwind CSS v4 (`@theme` CSS tokens + Browser CDN)

---

## 1. Core Principles & Constraints
- **Unified Dual-Surface Theme Strategy**:
  - **Owner App (Phone / Dev Web)**: Dual-mode with **Light / System default** for legibility in bright neighborhood shops, with a persistent Dark mode toggle.
  - **PC Agent (Tauri 2 Lockscreen, ActionBar & Dialogs)**: **Dark default** (`<html class="dark">`) to prevent eye strain on gaming monitors and blend cleanly over custom shop wallpapers.
- **Color Discipline**: Strict 60-30-10 distribution. Never introduce one-off hex codes; always use semantic Tailwind utility classes (`bg-background`, `bg-surface`, `bg-primary`, etc.).
- **Visual Hygiene**:
  - **Flat solid surfaces** for all interactive UI (sidebars, modals, forms, buttons, segmented tabs) — **never** use gradient buttons, decorative pill badges ("Customer Access"), redundant labels, or AI-slop jargon.
  - **PC Lockscreen Canvas**: Uses a deep dark purple neon radial/linear gradient (`#07050f` → `#120926` with subtle violet/fuchsia radial glows) when no custom shop wallpaper is set, or a dark scrim over the shop wallpaper.
  - **No highlighted colored borders at rest**: Avoid `border-primary`, `border-destructive`, `border-warning`, or `border-info` on resting cards, modals, or buttons. Use subtle neutral borders (`border-white/10` / `border-border`) and surface contrast. Reserve `focus:border-primary` strictly for actively focused inputs.
  - **No emojis** in code or UI (use Heroicons `@heroicons/react/24/outline` in `apps/web` or Lucide icons in `apps/pc-ui`, and Nano Banana PNG/ICO brand assets — never hand-coded SVG logos).
  - **Autofill disabled on shared PCs**: All PC Agent forms and inputs must set `autoComplete="off"` (or `autoComplete="new-password"` on PIN fields), `autoCorrect="off"`, `autoCapitalize="none"`, and `spellCheck={false}`.
  - **Transitions & Loading Feedback**: Use smooth `180–200ms` enter transitions (`animate-fade-in`, `animate-scale-in`) on modals/overlays and explicit spinner (`Loader2 animate-spin`) + disabled in-flight guards on every async action.
- **Clean Status Pills**: Status pills are text-only rounded badges (`rounded-full`) without leading dot circles.
- **Corner Radii**: Cards, Modals & Sheets: `rounded-card` (`16px`) | Inputs & Standard Buttons: `rounded-input` (`12px`) | Tags & Status Pills: `rounded-full`.
- **Borders & Elevation**: Hairline `1px` subtle borders (`border-border`). Shadows are diffused and ambient (`shadow-sm` or `shadow-md`), never harsh drop-shadows.

---

## 2. Semantic Color System (60-30-10 & Functional Tokens)

| Token Name | Tailwind Class | Light Mode Hex | Dark Mode Hex | Role / Purpose | WCAG Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `background` | `bg-background` | `#F8FAFC` | `#09090B` | 60% Dominant canvas | Base |
| `surface` | `bg-surface` | `#FFFFFF` | `#121215` | 60% Card / PC tile / panel surfaces | Surface |
| `surface-elevated` | `bg-surface-elevated` | `#FFFFFF` | `#18181B` | Floating sheets, modals, ActionBar | Surface |
| `foreground` | `text-foreground` | `#09090B` | `#FAFAFA` | Primary high-contrast text & timers | > 17:1 (AAA) |
| `muted` | `bg-muted` | `#F1F5F9` | `#27272A` | 30% Secondary chip / inactive tab bg | Base |
| `muted-foreground` | `text-muted-foreground` | `#52525B` | `#A1A1AA` | 30% Secondary text, metadata, labels | > 6.7:1 (AA+) |
| `border` | `border-border` | `#E4E4E7` | `#27272A` | 30% Structural 1px hairline lines | Hairline |
| `border-subtle` | `border-border-subtle` | `#F4F4F5` | `#1F1F23` | Inner dividers / table cell borders | 1px |
| `primary` | `bg-primary` | `#7C3AED` | `#7C3AED` | 10% Accent CTA (`+ Add Time`, `Log In`) | 5.7:1 (AA) |
| `primary-fg` | `text-primary-foreground` | `#FFFFFF` | `#FFFFFF` | High-contrast text on `bg-primary` | 5.7:1 (AA) |
| `primary-hover` | `hover:bg-primary-hover` | `#6D28D9` | `#8B5CF6` | Interactive hover for primary CTA | Pass AA |
| `ring` | `ring-ring` | `#7C3AED` | `#A78BFA` | 2px accessible focus ring indicator | > 3:1 (AA) |
| `success` | `text-success` / `bg-success` | `#047857` | `#10B981` | `In Use`, Online, Sales Paid | > 5.4:1 (AA) |
| `success-fg` | `text-success-foreground` | `#FFFFFF` | `#09090B` | High-contrast text on solid success | > 5.4:1 (AA) |
| `warning` | `text-warning` / `bg-warning` | `#B45309` | `#F59E0B` | `Paused`, `Offline Unlocked`, Grace | > 5.0:1 (AA) |
| `warning-fg` | `text-warning-foreground` | `#FFFFFF` | `#09090B` | High-contrast text on solid warning | > 5.0:1 (AA) |
| `destructive` | `text-destructive` / `bg-destructive` | `#DC2626` | `#F87171` | Low-Time Alert, `Banned`, Kick/Error | > 4.8:1 (AA) |
| `destructive-fg` | `text-destructive-foreground` | `#FFFFFF` | `#09090B` | High-contrast text on solid destructive | > 4.8:1 (AA) |
| `info` | `text-info` / `bg-info` | `#0369A1` | `#38BDF8` | `Maintenance`, `Pairing`, Syncing | > 5.9:1 (AA) |
| `info-fg` | `text-info-foreground` | `#FFFFFF` | `#09090B` | High-contrast text on solid info | > 5.9:1 (AA) |

### PisoLite PC Status Mapping
- **In Use (`ACTIVE_GUEST` / `ACTIVE_MEMBER`)**: `success` pill + live `font-mono tabular-nums` countdown.
- **Locked (`LOCKED`)**: `muted` pill (calm idle state).
- **Paused (`PAUSED`)**: `warning` pill + frozen remaining time.
- **Offline Unlocked (`OFFLINE_UNLOCKED`)**: `warning` pill + offline indicator.
- **Maintenance (`MAINTENANCE`)**: `info` pill.
- **Offline / Error (`ERROR_UNLOCKED` / `SLOT_BLOCKED`) / Low-Time (`<= 1 min`)**: `destructive` pill (plus crisp red pulse animation on the ActionBar countdown).

---

## 3. Tailwind CSS v4 Integration

### A. App Stylesheet (`global.css` for Tauri Vite & NativeWind v5)

```css
@import "tailwindcss";

/* Enables class-based dark mode (<html class="dark">) */
@custom-variant dark (&:where(.dark, .dark *));

/* Light mode tokens (Owner App default) */
:root {
  --color-background: #F8FAFC;
  --color-foreground: #09090B;
  --color-surface: #FFFFFF;
  --color-surface-elevated: #FFFFFF;
  --color-muted: #F1F5F9;
  --color-muted-foreground: #52525B;
  --color-border: #E4E4E7;
  --color-border-subtle: #F4F4F5;
  --color-primary: #7C3AED;
  --color-primary-foreground: #FFFFFF;
  --color-primary-hover: #6D28D9;
  --color-ring: #7C3AED;
  --color-success: #047857;
  --color-success-foreground: #FFFFFF;
  --color-warning: #B45309;
  --color-warning-foreground: #FFFFFF;
  --color-destructive: #DC2626;
  --color-destructive-foreground: #FFFFFF;
  --color-info: #0369A1;
  --color-info-foreground: #FFFFFF;
  --radius-card: 16px;
  --radius-input: 12px;
}

/* Dark mode tokens (PC Lockscreen/ActionBar default) */
.dark {
  --color-background: #09090B;
  --color-foreground: #FAFAFA;
  --color-surface: #121215;
  --color-surface-elevated: #18181B;
  --color-muted: #27272A;
  --color-muted-foreground: #A1A1AA;
  --color-border: #27272A;
  --color-border-subtle: #1F1F23;
  --color-primary: #7C3AED;
  --color-primary-foreground: #FFFFFF;
  --color-primary-hover: #8B5CF6;
  --color-ring: #A78BFA;
  --color-success: #10B981;
  --color-success-foreground: #09090B;
  --color-warning: #F59E0B;
  --color-warning-foreground: #09090B;
  --color-destructive: #F87171;
  --color-destructive-foreground: #09090B;
  --color-info: #38BDF8;
  --color-info-foreground: #09090B;
}

/* Map CSS variables to Tailwind v4 @theme */
@theme {
  --color-background: var(--color-background);
  --color-foreground: var(--color-foreground);
  --color-surface: var(--color-surface);
  --color-surface-elevated: var(--color-surface-elevated);
  --color-muted: var(--color-muted);
  --color-muted-foreground: var(--color-muted-foreground);
  --color-border: var(--color-border);
  --color-border-subtle: var(--color-border-subtle);
  --color-primary: var(--color-primary);
  --color-primary-foreground: var(--color-primary-foreground);
  --color-primary-hover: var(--color-primary-hover);
  --color-ring: var(--color-ring);
  --color-success: var(--color-success);
  --color-success-foreground: var(--color-success-foreground);
  --color-warning: var(--color-warning);
  --color-warning-foreground: var(--color-warning-foreground);
  --color-destructive: var(--color-destructive);
  --color-destructive-foreground: var(--color-destructive-foreground);
  --color-info: var(--color-info);
  --color-info-foreground: var(--color-info-foreground);
  --radius-card: var(--radius-card);
  --radius-input: var(--radius-input);
  --font-sans: 'Google Sans', 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
  --font-mono: 'JetBrains Mono', monospace;
}
```

### B. Tailwind CSS v4 Browser CDN HTML `<head>` Snippet (Zero-Build Previews)

```html
<!-- Fonts: Bundle Google Sans locally when available; Plus Jakarta Sans + JetBrains Mono via CDN -->
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">

<!-- Tailwind CSS v4 Browser CDN -->
<script src="https://unpkg.com/@tailwindcss/browser@4"></script>

<!-- Place the @import / :root / .dark / @theme block above inside <style type="text/tailwindcss"> -->
<style type="text/tailwindcss">
  @import "tailwindcss";
  @custom-variant dark (&:where(.dark, .dark *));
  /* ...insert :root, .dark, and @theme tokens from Section 3A... */
</style>
```

---

## 4. Typography Hierarchy

- **Font Family**: Primary: `font-sans` (`'Google Sans', 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif`) | Tabular / Metrics: `font-mono` (`'JetBrains Mono', monospace`)
- **H1 / Page Title**: `text-2xl md:text-3xl font-bold tracking-tight text-foreground`
- **H2 / Section Title**: `text-xl font-semibold tracking-tight text-foreground`
- **H3 / Card Title**: `text-base font-semibold text-foreground`
- **Body Text**: `text-sm font-normal text-foreground leading-relaxed`
- **Muted Text / Meta**: `text-xs font-normal text-muted-foreground`
- **Metric / Countdown / Currency**: `text-2xl md:text-3xl font-bold tabular-nums font-mono text-foreground` (Always apply `tabular-nums font-mono` to `00:45:12` timers, `₱1,250.00` sales, `PC-01` labels, and 6-digit TOTP codes).

---

## 5. Component Utility Blueprints

### Buttons
- **Primary Action**:
  `inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-input bg-primary text-primary-foreground text-sm font-medium shadow-sm hover:bg-primary-hover active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-all`
- **Secondary / Surface**:
  `inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-input bg-surface border border-border text-foreground text-sm font-medium shadow-sm hover:bg-muted active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-all`
- **Ghost / Tertiary**:
  `inline-flex items-center justify-center gap-2 px-3 py-2 rounded-input text-muted-foreground hover:text-foreground hover:bg-muted text-sm font-medium transition-colors`
- **Destructive**:
  `inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-input bg-destructive text-destructive-foreground text-sm font-medium shadow-sm hover:opacity-90 active:scale-[0.98] transition-all`

### Inputs & Controls
- **Standard Input**:
  `w-full px-3.5 py-2.5 rounded-input bg-surface-elevated border border-border text-foreground text-sm placeholder:text-muted-foreground/60 shadow-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent transition-all`
- **Search Input (with icon)**:
  `w-full pl-9 pr-3.5 py-2.5 rounded-input bg-surface-elevated border border-border text-foreground text-sm placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-ring transition-all`
- **Numeric PIN / TOTP Input**:
  `w-full px-3.5 py-2.5 rounded-input bg-surface-elevated border border-border text-foreground text-base font-mono tabular-nums tracking-widest text-center focus:outline-none focus:ring-2 focus:ring-ring transition-all`

### Cards & Surfaces
- **Standard Card**:
  `p-5 rounded-card bg-surface border border-border shadow-sm`
- **Interactive PC Tile Card**:
  `p-4 rounded-card bg-surface border border-border shadow-sm hover:border-primary/40 hover:shadow-md active:scale-[0.99] transition-all cursor-pointer`

### Badges & Status Pills (Text-Only, No Leading Dot)
- **Accent Pill**:
  `inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-primary/10 text-primary border border-primary/20`
- **Success Pill (`In Use`)**:
  `inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-success/15 text-success border border-success/30`
- **Warning Pill (`Paused` / `Offline Unlocked`)**:
  `inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-warning/15 text-warning border border-warning/30`
- **Destructive Pill (`Offline` / `Banned` / `Low Time`)**:
  `inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-destructive/15 text-destructive border border-destructive/30`
- **Info Pill (`Maintenance` / `Pairing`)**:
  `inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-info/15 text-info border border-info/30`
- **Muted Pill (`Locked`)**:
  `inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-muted text-muted-foreground border border-border`

### Navigation & Surface-Specific Blueprints
- **Top Application Header**:
  `w-full bg-surface-elevated/90 backdrop-blur-md border-b border-border px-4 py-3 flex items-center justify-between gap-3`
- **Segmented Tab (Active / Inactive)**:
  - Active: `flex-1 py-1.5 rounded-lg text-xs font-medium text-foreground bg-surface shadow-xs transition-all`
  - Inactive: `flex-1 py-1.5 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground transition-all`
- **Floating Inline-Label Input (PC Lockscreen Login)**:
  - Input: `peer w-full rounded-xl border border-white/10 bg-bg-base px-4 pt-6 pb-2.5 text-base text-text-primary focus:outline-none focus:border-brand-primary disabled:opacity-50 transition-colors` (with `placeholder=" "`, `autoComplete="off"` / `new-password`, `spellCheck={false}`)
  - Label: `pointer-events-none absolute left-4 top-2 text-xs font-medium text-text-secondary transition-all duration-150 peer-placeholder-shown:top-4 peer-placeholder-shown:text-sm peer-placeholder-shown:font-normal peer-placeholder-shown:text-text-muted peer-focus:top-2 peer-focus:text-xs peer-focus:font-medium peer-focus:text-brand-primary`
- **PC Lockscreen (`LOCKED`) Split Layout**:
  - **Left Half**: Shop name, PC label (no redundant "Online" badge), and a **cardless vertical Rates list** (`divide-y divide-white/10`, duration left, `font-mono tabular-nums` peso price right).
  - **Right Half Sidebar**: Full-height flat `bg-bg-surface` panel (`border-l border-white/8`) with **Member Login** title, concise description, floating inline-label Username & PIN inputs, flat primary `Log In` button with loading spinner, brief guest counter note, and minimal `Offline Unlock` footer action.
- **PC Pairing (`PAIRING`) Horizontal Layout**:
  - 2-column card: **Left** = heading, short instruction, and `font-mono tabular-nums` pairing code; **Right** = scannable `PairingQRCode` (`qrcode`, black-on-white with quiet zone).
- **PC ActionBar Dock (Tauri Window 2)**:
  `h-full w-full bg-surface-elevated border-l border-border p-3 flex flex-col justify-between select-none`
- **Owner App Quick-Grant Preset Button**:
  `min-h-[44px] px-3 py-2.5 rounded-input bg-surface border border-border hover:border-primary/50 hover:bg-primary/5 text-foreground text-sm font-medium tabular-nums transition-all`

### Overlays, Alerts & Modals
- **Backdrop Overlay**:
  `fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 transition-opacity`
- **Modal / Dialog Card**:
  `relative bg-surface-elevated border border-border rounded-card p-6 max-w-md w-full shadow-2xl z-10 space-y-5`
- **Inline Alert Banner**:
  `p-3.5 rounded-input bg-warning/10 border border-warning/30 flex items-start justify-between gap-3 text-xs text-foreground`

---

## 6. Theme Toggle JavaScript Utility

```javascript
(function() {
  const htmlEl = document.documentElement;
  const savedTheme = localStorage.getItem('theme');
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  if (savedTheme === 'dark' || (!savedTheme && prefersDark)) {
    htmlEl.classList.add('dark');
  } else {
    htmlEl.classList.remove('dark');
  }
})();

function toggleTheme() {
  const isDark = document.documentElement.classList.toggle('dark');
  localStorage.setItem('theme', isDark ? 'dark' : 'light');
}
```

---

## 7. Anti-Patterns (Strict Rules)
1. **NO arbitrary colors**: Never use ad-hoc hex classes like `bg-[#1a2b3c]`. Always use semantic classes (`bg-surface`, `bg-primary`, etc.).
2. **NO `tailwind.config = { ... }` in Tailwind v4**: Configure via `@theme` in CSS / `<style type="text/tailwindcss">`.
3. **NO leading dot circles in status pills**: Keep status badges clean and text-only (`px-2.5 py-0.5 rounded-full`).
4. **NO mixed corner radii**: Adhere to `rounded-input` (`12px`) for controls and `rounded-card` (`16px`) for containers.
5. **NO raw unstyled outlines**: Always apply `focus-visible:ring-2 focus-visible:ring-ring`.
6. **NO emojis or hand-coded SVG logos**: Use Heroicons (`apps/web`) / Lucide (`apps/pc-ui`) and generated Nano Banana PNG/ICO brand assets.
7. **NO highlighted colored borders at rest**: Keep resting borders neutral (`border-white/10` / `border-border`); only highlight `focus:border-primary` on active inputs.
8. **NO gradient buttons or decorative jargon**: Keep all buttons, sidebars, and modals flat solid surfaces; reserve the purple neon dark gradient strictly for the PC Lockscreen background canvas.
