# ATHEER Trading Pro — Complete Vision, Design System, Languages & UX Master Dossier

**Document ID:** `ATP-MASTER-DOSSIER-4.0`  
**Platform Version:** `4.0.0` (Obsidian Institutional Release)  
**Broker Integration:** Capital.com 7-Asset-Class CFD API (REST & WebSocket) + Isolated Paper Simulation  
**Canonical Language:** English (`en-US`)  

---

## Executive Summary

**ATHEER Trading Pro** is an institutional-grade quantitative trading workstation engineered to deliver high-speed market intelligence, strict deterministic risk control, zero-jitter Canvas2D charting, and exact `10^8` Double-Entry General Ledger accounting inside a unified web application.

This master dossier consolidates the platform's complete specification across five cohesive dimensions:
1. **Vision, Strategic Goals & Long-Term Aspirations** (`01_VISION_GOALS_AND_ASPIRATIONS.md`)
2. **Design Style & UI Design System** (`02_DESIGN_STYLE_AND_UI_SYSTEM.md`)
3. **Programming Languages, Tech Stack & Quantitative Architecture** (`03_LANGUAGES_STACK_AND_ARCHITECTURE.md`)
4. **User Experience (UX) Insights & Workflow Ergonomics** (`04_UX_INSIGHTS_AND_WORKFLOW_ERGONOMICS.md`)
5. **Verified Operational & Testing Standards**

---

## Part I — Vision, Goals & Strategic Aspirations

### 1.1 Product Vision
Democratize institutional algorithmic desk infrastructure for disciplined traders without sacrificing safety, explainability, or speed. AI interprets context and market structure; deterministic TypeScript engines enforce risk, position sizing, order state machines, and ledger math.

### 1.2 Five Core Strategic Pillars
1. **Single Deterministic Risk Pipeline (`ADR-001`):** Manual tickets, quantitative strategies, Plug-and-Play Skills, and autonomous ATIE signals all pass through the exact same `RiskAndOmsEngine` preflight firewall (`2,000 ms` AI stale-quote lockout, mandatory Stop-Loss, margin reserve checks, and Capital.com `minDealSize` quantization).
2. **Cost-Zero AI Pre-Filtering & Automatic Fallback:** The 4-stage `LocalAIGatekeeper` prevents wasteful `429 RESOURCE_EXHAUSTED` quota burns on idle cycles, dispatching compressed SMC geometry only when setups qualify—and seamlessly falling back to `ATIEDeterministicQuant` if cloud AI is unavailable.
3. **Plug-and-Play Markdown Skill Architecture:** Trading styles live in hot-editable `.md` files (`usoil_pingpong.md`, `multi_sniper.md`, `general_smc.md`) inside `server/skills/`, editable live via `SkillEditor` without restarting the server.
4. **Forensic Accountability & `10^8` Double-Entry GL:** Every trade posts balanced debits and credits (`SUM(debitScaled) === SUM(creditScaled)` with `GL_SCALE = 100,000,000`) and stores a complete `TradeDossier` detailing winning vs suppressed theses.
5. **Zero-Jitter High-Frequency Workstation UI:** Self-hosted variable WOFF2 typography + pre-rasterized Canvas2D Glyph Atlas deliver rock-solid 60fps interaction without layout reflow or digit jitter.

### 1.3 Long-Term Roadmap & Aspirations
* **Relational ACID Ledger Migration:** Transactional PostgreSQL schema (`server/db/schema.sql`, `486` lines) ready for strict `SERIALIZABLE` double-entry ledger batches and JSONB forensic dossiers.
* **Provider-Independent AI Abstraction:** `AIProvider` interface allows swapping between cloud Google Gemini (`gemini-4-hydrogen`) and local quantized desktop models (e.g., Apple Silicon inference) without modifying risk or execution layers.
* **Multi-Broker `ExecutionAdapter` Expansion:** Clean adapter contracts isolate Capital.com REST/WebSocket (`capitalAdapter.ts`) and Paper Simulation (`paperAdapter.ts`), enabling future institutional FIX/REST broker integrations.
* **Controlled Walk-Forward Self-Calibration:** Automated parameter adaptation gated by out-of-sample Walk-Forward validation, `1x–3x` spread/slippage stress multipliers, Monte Carlo drawdown bands, and SHA-256 configuration rollback.

---

## Part II — Design Style & Complete UI Design System

### 2.1 Visual Language: Obsidian Institutional Theme
- **60–30–10 Luminance Ratio:** `60%` deep matte obsidian canvas (`#0B0E14`), `30%` surface cards & navigation rails (`#131722`, `#181D2B`), `10%` purposeful semantic accents.
- **Single-Elevation `1px` Hairlines:** Structural clarity relies on crisp `1px` borders (`#1E2433` subtle, `#2D364D` strong) instead of blurry shadows or frosted-glass clutter.
- **Dual-Theme Parity:** Instant switching between **Institutional Dark (`.dark`)** and **Precision Light (`:root`)** using CSS custom properties.

### 2.2 Complete Color Token Specification (`src/index.css`)

| Semantic Token | Obsidian Dark | Precision Light | Functional Role |
|---|---|---|---|
| `--bg-canvas` | `#0B0E14` | `#F4F6F9` | Viewport background |
| `--bg-surface` | `#131722` | `#FFFFFF` | Cards, panels, sidebar, tables |
| `--bg-surface-elevated` | `#181D2B` | `#F8FAFC` | Active states, elevated headers, hover rows |
| `--bg-input` | `#0E121A` | `#F1F5F9` | Form inputs, inline metric boxes, formula code wells |
| `--border-subtle` | `#1E2433` | `#E2E8F0` | Primary `1px` structural border |
| `--border-strong` | `#2D364D` | `#CBD5E1` | Interactive focus border & custom scrollbars |
| `--text-primary` | `#EEF2F7` | `#0F172A` | Headlines, prices, primary labels |
| `--text-secondary` | `#98A2B3` | `#475569` | Descriptions, analytical context |
| `--text-muted` | `#667085` | `#64748B` | Captions, metadata, passive axis titles |
| `--accent-teal` | `#00C896` | `#0D9488` | Bullish polarity, compliant checks, positive flow |
| `--accent-gold` | `#3B82F6` | `#C89222` | Primary action CTA & active highlight |
| `--accent-violet` | `#8B5CF6` | `#7C3AED` | SMC Order Blocks, FVG zones, AI metadata |
| `--positive` / `--negative` | `#00C896` / `#FF4976` | `#16A34A` / `#DC2626` | Profit/Loss & BUY/SELL directional polarity |
| `--warning` | `#F59E0B` | `#D97706` | `SIGNAL_ONLY`, Co-Pilot pending, spread warning |
| `--paper-cyan` / `--demo-blue` / `--live-crimson` | `#38BDF8` / `#3B82F6` / `#FF4976` | `#0891B2` / `#2563EB` / `#DC2626` | Environment isolation identity |

### 2.3 Anti-Jitter Self-Hosted Typography Architecture
- **UI & Headers (`--font-sans`):** `Plus Jakarta Sans` (`200–800` variable WOFF2) + `DM Sans` fallback.
- **Numbers, Tickers, Axes & Order Tickets (`--font-mono`):** `JetBrains Mono` (`100–800` variable WOFF2) + `IBM Plex Mono` fallback.
- **Zero-FOUT & Zero-Reflow Guarantees:**
  - Preloaded from `/public/fonts/*.woff2` via `<link rel="preload">` in `index.html` (zero external font CDN dependency).
  - `@font-face { font-display: block; }` eliminates fallback-to-webfont menu flashing.
  - Global `font-variant-numeric: tabular-nums lining-nums; font-feature-settings: "tnum" 1, "lnum" 1;` locks digit widths across every label, dropdown, table, and button.
  - Fixed `ch`-unit containers (`min-w-[14ch]` equity, `min-w-[12ch]` daily pips, `w-[11ch]` OHLC values) ensure streaming quotes never shift sibling controls.

### 2.4 GPU-Accelerated Canvas2D Glyph Atlas (`src/lib/glyphAtlas.ts`)
- Pre-rasterizes printable ASCII (`32..126`) plus `·`, `—`, `±` into HiDPI offscreen texture sheets keyed by `(fontSize, weight, color, dpr)`.
- Replaces per-frame `ctx.fillText()` CPU shaping with `ctx.drawImage()` texture blits (`drawAtlasText`).
- Syncs with `document.fonts.ready` (`bindGlyphAtlasFontSync`) and guards canvas resizing via `backingSizeRef` + `requestAnimationFrame` pointer state (zero React re-renders during chart hover/pan/drag).

---

## Part III — Languages, Stack & Quantitative Architecture

### 3.1 Languages & Specifications Inventory
- **TypeScript (`^7.0.2` Strict ESM):** Full-stack domain logic (`server/*.ts`, `src/*.ts`, `tests/*.ts`).
- **React 19 (`^19.0.1` TSX):** Componentized terminal views (`28` screens across `5` workspace groups).
- **Tailwind CSS v4 (`^4.3.3`) + CSS Custom Properties:** Zero-runtime-overhead utility styling & semantic dark/light theme tokens.
- **Markdown Strategy DSL (`.md`):** Hot-swappable Plug-and-Play bot skills (`server/skills/*.md`) parsed by `SkillRepository`.
- **Zod v4 (`^4.6.7`) & JSON Schema:** Strict API request validation (`server/validation.ts`) and structured Gemini JSON output contracts.
- **PostgreSQL SQL (`server/db/schema.sql`):** Production-ready relational migration blueprint with `NUMERIC(18,6)`, `JSONB`, and `pgcrypto`.
- **Mermaid (`^12.4.1`), SVG & HTML5 Canvas2D:** Live architectural diagrams, candlestick anatomy graphics, and interactive OHLCV charts.

### 3.2 Core Backend Engines (`server/`)
1. **`CapitalComAdapter` (`capitalAdapter.ts`):** Dynamic `/markets/{epic}` spec discovery (`decimalPlacesFactor`, `minDealSize`, `sizeIncrement`), live Bid/Ask quotes, multi-sub-account switching (`PUT /session`), `hedgingMode` compliance, and keep-alive pings.
2. **`SMCMarketDetector` (`smcDetector.ts`):** Causal (`t <= N - 2`) FVG, Order Blocks, Swing Pivots, Liquidity Sweep Rejections (`BULL_SWEEP_REJECT` / `BEAR_SWEEP_REJECT`), `synthCvd`, and `isTrendExplosion` breakout lock.
3. **`LocalAIGatekeeper` + `GeminiAIProvider` + `ATIEDeterministicQuant`:** 4-stage local pre-filter before calling `@google/genai` (`gemini-4-hydrogen`), with automatic deterministic fallback on `429` or outage.
4. **`ConflictAdjudicator` (`conflictAdjudicator.ts`):** 4-stage resolution across `SCALP`, `INTRADAY`, and `SWING` theses—applying `STRICT_CONSENSUS_FLAT` overrides during news shocks/laser focus and logging suppressed theses.
5. **`PositionManager` & `RiskAndOmsEngine`:** 24/7 `Hold EV` vs `Opportunity Cost` supervision, Auto Break-Even (`Entry + Spread`), Monotonic ATR Trailing Stops, Quantized Partial Closes, Time-Based Exits, EIA Wednesday Blackout (`newsSentinel.ts`), and consecutive-loss cooling windows.
6. **`DoubleEntryLedger` (`doubleEntryLedger.ts`):** Exact `10^8` fixed-point integer accounting (`1010–5030` Chart of Accounts) and immutable `TradeDossier` forensic records.

---

## Part IV — UX Insights & Workflow Ergonomics

1. **Direct Chart Manipulation:** Drag Stop-Loss and Take-Profit handles directly on the Canvas2D chart at `60fps` with instant step-quantized broker commits.
2. **Collapsible Cockpit & Zen Focus Mode:** Collapse the `256px` sidebar to a `64px` icon rail or activate full-viewport **Zen Mode** to maximize chart space during high-volatility execution.
3. **QuickCalc Proportional Risk Sizing:** Size trades by `% of Equity` or `USD Cash` with live `minDealSize` snapping, margin impact preview, and `R:R` calculation before clicking Buy/Sell.
4. **Transparent AI & Co-Pilot Sign-Off:** Live AI Reasoning card explains every `BUY`, `SELL`, `FLIP`, or `HOLD` decision in plain technical English; Co-Pilot mode queues timed proposals for 1-click trader confirmation.
5. **Forensic Trade Dossiers (`TradeDossierModal.tsx`):** Inspect exact entry SMC metrics, conflict adjudication logs, suppressed alternative trades, and GL journal batch IDs for every trade.
6. **Multi-Modal Awareness:** Harmonic Web Audio cues (`audioSynthesizer.ts`, 1-click mute) + bidirectional Telegram alerts & commands (`telegramNotifier.ts`) + `Cmd+K` global command palette.

---

## Part V — Verification & Quality Baseline

- **Type Safety:** Strict `tsc --noEmit` verification across frontend and backend.
- **Automated Test Suite (`Vitest`):** `13` test suites (`69` passing tests) verifying `10^8` Double-Entry GL balancing, `2,000 ms` `AI_AGENT` stale-quote lockouts, 4-stage `ConflictAdjudicator` policies, causal no-lookahead skill invariants, and synthetic CVD math.
- **Asset Self-Containment:** All WOFF2 fonts, visual architecture assets, and downloadable documentation artifacts live locally inside `/public/` and `/docs/`.
