# ATHEER Trading Pro — Design Style & UI Design System

**Document ID:** `ATP-DS-02`  
**Version:** `4.0.0`  
**Scope:** Aesthetic Direction, Semantic Color Tokens, Anti-Jitter Typography Stack, Canvas2D Glyph Atlas, Layout Geometry & Anti-Slop Governance  

---

## 1. Aesthetic Direction: Obsidian Institutional Terminal

ATHEER Trading Pro follows an **Obsidian Institutional Dark** visual philosophy inspired by professional multi-asset execution desks (Bloomberg Terminal, TradingView Pro, institutional OMS workstations), paired with a high-contrast **Precision Light** counterpart for bright daylight offices.

### Core Visual Principles
1. **60–30–10 Hierarchy:**
   - **60% Deep Matte Canvas (`#0B0E14`):** Minimizes OLED/LCD eye strain over 12+ hour trading sessions and maximizes contrast against candlesticks and price levels.
   - **30% Structural Surfaces (`#131722` & `#181D2B`):** Distinct matte panels separated by crisp `1px` hairline borders (`#1E2433`), never heavy blurry drop shadows or glassmorphism fog.
   - **10% Semantic Signal Accents:** Color is reserved strictly for market polarity, active execution environments, and focus controls—never decorative confetti.
2. **Single-Elevation Discipline:** Depth comes from controlled luminance stepping (`#0B0E14 -> #131722 -> #181D2B`) and `1px` structural hairlines rather than stacked floating shadows.
3. **Zero-Telemetry-Clutter & Zero-Pill Restraint:** No decorative pulsing LED dots, fake heartbeat tickers, or pill-badge overload on data rows. Every indicator conveys real operational state.

---

## 2. Semantic Color Token System (`src/index.css`)

All UI surfaces consume CSS custom properties mapped through Tailwind CSS v4 (`@import "tailwindcss";` and `@custom-variant dark (&:where(.dark, .dark *));`), enabling instant zero-reload theme switching.

### Institutional Dark Theme (`.dark` — Default Workstation Palette)

| Token | Hex Value | Role & Usage |
|---|---|---|
| `--bg-canvas` | `#0B0E14` | Primary workstation viewport backdrop |
| `--bg-surface` | `#131722` | Cards, navigation sidebar, order ticket panels, tables |
| `--bg-surface-elevated` | `#181D2B` | Active nav state, modal headers, hover rows, elevated drawers |
| `--bg-input` | `#0E121A` | Recessed form inputs, formula blocks, inline metric wells |
| `--border-subtle` | `#1E2433` | Standard `1px` structural dividers and card hairlines |
| `--border-strong` | `#2D364D` | Interactive focus boundaries, scrollbars, chart separators |
| `--text-primary` | `#EEF2F7` | Primary headlines, price readouts, active control labels |
| `--text-secondary` | `#98A2B3` | Subtitles, analytical explanations, secondary columns |
| `--text-muted` | `#667085` | Axis captions, timestamps, passive field labels |
| `--accent-teal` | `#00C896` | Positive edge, bullish candles, compliant risk pass, live buy polarity |
| `--accent-gold` | `#3B82F6` | Primary interactive CTA focus in dark theme |
| `--accent-gold-fg` | `#F8FAFC` | High-contrast text over primary action buttons |
| `--accent-violet` | `#8B5CF6` | AI reasoning badges, SMC Order Blocks / FVG highlights |
| `--positive` | `#00C896` | Realized/unrealized profits, BUY actions, passed gates |
| `--negative` | `#FF4976` | Losses, SELL actions, Stop-Loss lines, risk vetoes |
| `--warning` | `#F59E0B` | `SIGNAL_ONLY` state, Co-Pilot pending sign-off, spread caution |
| `--paper-cyan` | `#38BDF8` | `PAPER` environment identity |
| `--demo-blue` | `#3B82F6` | `DEMO` environment identity |
| `--live-crimson` | `#FF4976` | `LIVE` environment identity & armed execution alert |

### Precision Light Theme (`:root`)

| Token | Hex Value | Role & Usage |
|---|---|---|
| `--bg-canvas` | `#F4F6F9` | Daylight workstation backdrop |
| `--bg-surface` | `#FFFFFF` | Crisp panel surface |
| `--bg-surface-elevated` | `#F8FAFC` | Active states & secondary headers |
| `--bg-input` | `#F1F5F9` | Recessed numeric inputs |
| `--border-subtle` | `#E2E8F0` | `1px` panel separators |
| `--border-strong` | `#CBD5E1` | Interactive control borders |
| `--text-primary` | `#0F172A` | Deep slate high-contrast copy |
| `--text-secondary` | `#475569` | Explanatory text |
| `--text-muted` | `#64748B` | Captions & metadata |
| `--accent-gold` | `#C89222` | Sovereign gold primary CTA |
| `--accent-teal` | `#0D9488` | Bullish / compliant indicators |
| `--positive` / `--negative` | `#16A34A` / `#DC2626` | Accessible daylight polarity |

---

## 3. Anti-Jitter Dual-Font Architecture

Streaming financial terminals fail when live numbers alter character advance widths 10–60 times per second. ATHEER enforces a **strictly self-hosted dual-font architecture** bundled inside `/public/fonts/` with zero external CDN latency:

### Font Stack
1. **UI, Headers & Interactive Controls (`--font-sans`):**
   `"Plus Jakarta Sans", "DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`
   - High x-height geometric clarity for crisp 11px–14px workstation menus and multi-column headers.
   - Variable weights `200–800` served locally (`plus-jakarta-sans-latin-wght-normal.woff2` + `dm-sans-latin-400/600-normal.woff2`).
2. **Streaming Numbers, Tickers, Chart Axes & Order Tickets (`--font-mono`):**
   `"JetBrains Mono", "IBM Plex Mono", "SFMono-Regular", Menlo, Monaco, Consolas, monospace`
   - Fixed-advance glyphs for `0–9`, `.`, `+`, `-`, `:`, and `%` eliminate horizontal digit shimmer during live quote updates.
   - Variable weights `100–800` served locally (`jetbrains-mono-latin-wght-normal.woff2` + `ibm-plex-mono-latin-400/600-normal.woff2`).

### Anti-Flicker & Anti-Reflow Rules (`index.html` & `src/index.css`)
- **Preloaded Local Assets:** Four `<link rel="preload" as="font" type="font/woff2" crossorigin>` tags in `index.html` ensure fonts are decoded before first paint.
- **Zero-FOUT Block Policy:** Every `@font-face` enforces `font-display: block;`, preventing fallback-to-webfont swap flicker on sidebar menus or headers.
- **Global OpenType Tabular Lining Numerals:** Applied globally across `html, body, #root, button, select, input, table, header, nav`:
  ```css
  font-variant-numeric: tabular-nums lining-nums;
  font-feature-settings: "tnum" 1, "lnum" 1;
  ```
- **Deterministic `ch`-Width Container Locking:** Live top-bar balance (`min-w-[14ch]`), daily pips (`min-w-[12ch]`), OHLC readout strip (`w-[11ch]`), and countdown timers lock fixed character-unit widths (`ch`) so sibling controls never shift by a single pixel.

---

## 4. GPU-Accelerated Canvas2D Glyph Atlas (`src/lib/glyphAtlas.ts`)

Standard HTML5 `<canvas>` `ctx.fillText()` invokes expensive OS font-shaping on every animation frame, causing frame drops when panning 500+ candles or sweeping crosshairs.

ATHEER solves this with a **Pre-Rasterized JetBrains Mono Glyph Texture Atlas**:
- **Startup Atlas Baking:** Printable ASCII (`32..126`) plus financial glyphs (`·`, `—`, `±`) are pre-rendered once per `(fontSize, weight, color, devicePixelRatio)` onto an offscreen HiDPI `<canvas>` sheet (`ATLAS_CACHE` capped cleanly at 64 sheets).
- **Sub-Millisecond Blitting (`drawAtlasText`):** Price axes, time axes, crosshair badges, spread readouts, and position SL/TP labels blit via `ctx.drawImage()` directly from GPU-backed offscreen textures.
- **Font-Sync Invalidation (`bindGlyphAtlasFontSync`):** Awaits `document.fonts.ready` and `loadingdone`, automatically clearing stale fallback sheets and triggering an instant chart redraw once `JetBrains Mono` finishes loading.
- **Zero Backing-Store Thrashing:** `ResizeObserver` checks exact `width`, `height`, and `dpr` against `backingSizeRef.current` before resizing canvas buffers, and mousemove/crosshair coordinates live inside mutable `useRef` state driven by `requestAnimationFrame`—producing **zero React re-renders** while hovering the chart.

---

## 5. Layout System, Spacing & Component Contracts

### Workstation Shell Geometry (`src/components/Shell.tsx`)
- **Full-Viewport Lock:** `h-screen overflow-hidden flex` guarantees zero page-level double scrollbars; scrolling stays strictly isolated to analytical panes.
- **Collapsible Sidebar (`w-64` expanded / `w-16` collapsed):** 5 clean operational groups (`WORKSPACE`, `TRADING`, `INTELLIGENCE`, `OPERATIONS`, `PREFERENCES`) + icon-rail tooltip mode + full hiding in **Zen Focus Mode**.
- **Fixed `56px` (`h-14`) Top Command Bar:** Environment identity badge (`PAPER` / `DEMO` / `LIVE`), live sub-account selector, `Cmd+K` search trigger, Zen Mode toggle, Sound Mute toggle, Theme switch, Daily Pips Counter, Double-Entry Ledger integrity indicator, and Operator Lock button.

### Interactive Control Rules
- **Single-Line Action Integrity:** All buttons and status triggers enforce `whitespace-nowrap` to prohibit awkward vertical word wrapping.
- **Accessibility & Motion Discipline:** Global `@media (prefers-reduced-motion: reduce)` collapses transitions to `0.01ms`.
- **Clean Border Geometry:** Consistent `rounded` (`4px`), `rounded-md` (`6px`), and `rounded-lg` (`8px`) radii across inputs, tables, and workstation cards; `6px` custom scrollbars styled with `--border-strong`.
