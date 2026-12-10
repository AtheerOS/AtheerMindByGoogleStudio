# ATHEER Trading Pro — Languages, Tech Stack & Quantitative Architecture

**Document ID:** `ATP-ARCH-03`  
**Version:** `4.0.0`  
**Scope:** Programming & Specification Languages, Full-Stack Runtimes, Quantitative Engines, AI Gatekeeper & Financial Ledger Architecture  

---

## 1. Languages & DSLs Used Across the Platform

ATHEER Trading Pro employs a cohesive **Single-Language Core (`TypeScript` end-to-end)** complemented by specialized declarative, styling, schema, and database languages where each excels:

| Language / Format | Where Used | Architectural Purpose |
|---|---|---|
| **TypeScript (`^7.0.2`, Strict ESM)** | `src/**/*.ts`, `server/**/*.ts`, `server.ts`, `tests/**/*.ts` | Unified full-stack business logic: Express API server, Capital.com broker adapter, `RiskAndOmsEngine`, `ConflictAdjudicator`, `10^8` Double-Entry GL, Canvas2D rendering engine, and React UI types—sharing domain contracts with zero impedance mismatch. |
| **TSX / JSX (`React ^19.0.1`)** | `src/views/*.tsx`, `src/components/*.tsx`, `src/context/*.tsx` | Modular functional UI views (`AtheerAiView`, `WorkspaceViews`, `TradingViews`, `IntelligenceViews`, `OperationsViews`, `PreferencesViews`, `PlatformManualView`) and Drag & Dock workspace components. |
| **CSS3 + Tailwind CSS v4 (`@tailwindcss/vite ^4.3.3`)** | `src/index.css` | Semantic CSS custom property theming (`.dark` / `:root`), self-hosted `@font-face` WOFF2 rules, OpenType `tabular-nums lining-nums` feature settings, and utility styling. |
| **HTML5 (`index.html`)** | `/index.html` | Application shell, SEO/OpenGraph metadata, and local WOFF2 `<link rel="preload">` directives. |
| **Markdown Strategy DSL (`.md`)** | `server/skills/*.md` (`usoil_pingpong.md`, `multi_sniper.md`, `general_smc.md`) | Human-readable, hot-swappable Plug-and-Play Skill profiles defining target assets, spread gates, entry/flip rules, guardrails, and strict JSON output schemas loaded at runtime via `SkillRepository`. |
| **PostgreSQL SQL DDL (`PL/pgSQL`)** | `server/db/schema.sql` | Transactional relational migration target (`486` lines) defining `NUMERIC(18, 6)` broker accounts, immutable audit chains, `JSONB` payloads, OMS order tables, and `pgcrypto` extensions. |
| **JSON & Zod Runtime Schemas (`zod ^4.6.7`)** | `server/validation.ts`, `server/aiProvider.ts`, `.data/atheer-state.json` | Strict runtime validation for REST payloads, Gemini structured JSON outputs (`responseMimeType: 'application/json'`), and durable operational snapshots. |
| **Mermaid Diagram Language (`mermaid ^12.4.1`)** | `src/utils/manualDiagrams.ts`, `src/components/MermaidDiagram.tsx` | Declarative architecture, onboarding sequence, ATIE regime state machine, and 8-state active position decision trees rendered interactively in UI and exported into PDF. |
| **SVG Vector Markup & Canvas2D API** | `src/components/CandlestickChart.tsx`, `src/lib/glyphAtlas.ts`, `src/utils/pdfGuideGenerator.ts` | Hardware-accelerated OHLCV candlesticks, pre-rasterized text textures, vector candle battle diagrams, and PDF vector graphics. |

---

## 2. Full-Stack Runtime & Dependency Matrix

### Frontend Workstation (`Vite ^8.3.0` + `React ^19.0.1`)
- **State & Realtime Transport:** `TradingContext` synchronized over HTTP REST (`/api/v1/*`) and native WebSockets (`ws`) pushing live quotes, candles, execution events, and workstation snapshots.
- **Off-Thread Compute & Caching:** Dedicated Web Worker (`src/workers/chartCompute.worker.ts`) computes SMA overlays, Smart Money Concepts (FVG / Order Blocks / Pivots), and causal signals off the main UI thread, backed by `IndexedDB` candle caching (`src/lib/candleCache.ts`).
- **Cloud Sync & Identity:** Firebase (`firebase ^13.4.0`) integration (`src/lib/firebase.ts`) for optional cross-device profile/workspace synchronization.
- **PDF & Audio Engines:** Client-side PDF generation via `jspdf ^4.2.1` and zero-dependency **Web Audio API** harmonic synthesis (`src/utils/audioSynthesizer.ts`).

### Backend Execution Core (`Express ^4.21.2` + `tsx` / `esbuild` ESM)
- **Single Process Port `3000`:** Mounts Vite middleware in development and serves `dist/` static assets + API + WebSocket upgrade handlers in production (`dist-server/server.mjs`).
- **Broker Adapters (`server/capitalAdapter.ts`, `server/paperAdapter.ts`):** Abstracted behind `ExecutionAdapter` (`server/executionAdapter.ts`), fetching dynamic Capital.com market specifications (`decimalPlacesFactor`, `minDealSize`, `sizeIncrement`, `minStopOrProfitDistance`), streaming live prices, managing multiple sub-accounts (`PUT /session`), and executing `hedgingMode`-aware orders.
- **Testing & Verification (`vitest ^5.1.2`, `tsc --noEmit`):** 13 test suites covering 69 automated assertions across `10^8` Double-Entry GL invariants, `RiskWarden` stale-quote lockouts, 4-stage conflict adjudication, causal no-lookahead checks, and synthetic CVD integrity.

---

## 3. Core Quantitative & AI Subsystems

### 3.1 Plug-and-Play Skill Architecture (`server/skillRepository.ts` & `server/skillRuntime.ts`)
Decouples strategy behavior from core execution code:
- **Hot-Reloadable Skill Repository:** Reads and persists `.md` skill profiles dynamically; operators edit rules directly inside the live `SkillEditor` UI without restarting the server.
- **Co-Pilot vs Auto Modes:** Supports `AUTO` execution and `CO_PILOT` human-in-the-loop proposals (`CoPilotProposal`) with expiry timers and 1-click approval/dismissal.

### 3.2 `LocalAIGatekeeper` & Gemini Fallback (`server/aiProvider.ts`, `server/skillRepository.ts`)
Prevents wasteful LLM polling on 8-second market loops:
1. **4-Filter Local Pre-Gatekeeper:** Checks minimum call interval (`60s` cooldown), live spread threshold, active news blackout (`NewsSentinel`), and SMC structural readiness before authorizing a Gemini API call.
2. **Compressed Geometric Payload:** Sends condensed FVG, Order Block, Pivot, Trend Explosion (`isTrendExplosion`), and micro-structure metrics to `@google/genai` (`gemini-4-hydrogen`, `ThinkingLevel.LOW`, `responseMimeType: 'application/json'`).
3. **Automatic Deterministic Fallback (`ATIEDeterministicQuant`):** Immediately assumes decision control on `429 RESOURCE_EXHAUSTED` or network errors so autonomous supervision never stalls.

### 3.3 `SMCMarketDetector` (`server/smcDetector.ts`)
- Extracts **Fair Value Gaps (FVG)**, **Bullish/Bearish Order Blocks**, **Swing Pivots**, **Causal Candlestick Absorption (`BULL_SWEEP_REJECT` / `BEAR_SWEEP_REJECT`)**, and **Synthetic Cumulative Volume Delta (`synthCvd`)** strictly on completed bars (`t <= N - 2`).
- Computes **`isTrendExplosion`** (runaway 3-bar impulse detector) to veto dangerous counter-trend `FLIP` reversals during vertical breakouts.

### 3.4 4-Stage `ConflictAdjudicator` (`server/conflictAdjudicator.ts`)
Resolves competing multi-horizon theses (`SCALP`, `INTRADAY`, `SWING`) deterministically:
1. **Regime & Shock Override:** Forces `STRICT_CONSENSUS_FLAT` during `HIGH_VOL_NEWS_SHOCK` or Single-Asset Laser Focus mode.
2. **Weighted Conviction Scoring:** Applies regime compatibility multipliers (e.g., `1.25x` for `SCALP` in `RANGE_BOUND`, `0.65x` in `HIGH_VOLATILITY`).
3. **Synthetic CVD & Reference Confirmation:** Cross-checks futures basis / OTC flow alignment (`referenceFeeds.ts`).
4. **Conviction Haircut vs Flat Veto:** Either flattens conflicting directions or applies a calculated size haircut to the dominant thesis while logging every `SuppressedThesis` into the `TradeDossier`.

### 3.5 Active Trade Manager & `RiskAndOmsEngine` Guardrails (`server/positionManager.ts`, `server/riskAndOms.ts`)
- **Hard-Coded Risk Firewall:** Independent of AI output; enforces `2,000 ms` max quote staleness for `AI_AGENT`, Stop-Loss presence, Margin Reserve %, Daily Loss Cap %, and `consecutiveLosses` cooling windows.
- **24/7 Active Supervision:** Calculates `EV_hold` vs `OpportunityCost(R)` every cycle, executing **Auto Break-Even** (`Entry + Spread`), **Monotonic ATR Trailing Stops**, **Quantized Partial Closes**, **Time-Based Stagnation Exits**, and **EIA Wednesday Blackouts** (`server/newsSentinel.ts`).

### 3.6 `10^8` Fixed-Point Double-Entry General Ledger (`server/doubleEntryLedger.ts`)
Eliminates IEEE-754 floating-point drift across thousands of CFD settlements using integer math scaled by `GL_SCALE = 100,000,000`:
- **Balanced Batch Invariant:** Rejects any journal batch where `SUM(debitScaled) !== SUM(creditScaled)`.
- **Chart of Accounts:** `1010` Cash, `1020` Encumbered Initial Margin, `1030` Unrealized MTM, `3010` Owner Capital, `4010` Realized Gains, `5010` Realized Losses, `5020` Swaps, `5030` Spread/Commission Costs.
- **Tamper-Evident Audit Chain:** SHA-256 hash-chained audit records and immutable trade dossiers.
