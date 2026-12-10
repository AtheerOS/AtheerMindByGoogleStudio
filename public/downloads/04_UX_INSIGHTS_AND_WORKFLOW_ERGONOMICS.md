# ATHEER Trading Pro — UX Insights & Workflow Ergonomics

**Document ID:** `ATP-UX-04`  
**Version:** `4.0.0`  
**Scope:** Trader Cognitive Load Reduction, Interactive Chart Ergonomics, Human-in-the-Loop Co-Pilot, Forensic Explainability & Multi-Modal Feedback  

---

## 1. UX Design Philosophy: Clarity Under Market Velocity

Active traders make time-critical capital decisions while scanning multi-timeframe price structure, spread volatility, margin buffers, and autonomous AI commentary simultaneously. Every UX decision in ATHEER Trading Pro targets **zero hesitation, zero visual confusion, and instant auditability**.

---

## 2. Key UX Insights & Implemented Solutions

### Insight 1 — "Visual Stability Builds Execution Trust"
* **Observed Pain:** When prices stream rapidly, proportional fonts cause columns, PnL pills, and dropdown menus to shake horizontally—inducing fatigue and misreads.
* **ATHEER UX Solution:**
  - Global OpenType `tabular-nums lining-nums` paired with fixed `ch`-width numeric containers keeps every price, balance, and pip readout locked to exact pixel columns.
  - Pre-rasterized Canvas2D Glyph Atlas eliminates chart crosshair and price-axis flicker even during rapid zooming or panning.

### Insight 2 — "Direct Manipulation Beats Modal Form Hunting"
* **Observed Pain:** Adjusting Stop-Loss or Take-Profit by typing 5-decimal prices into side forms slows reaction time during fast Oil or Crypto waves.
* **ATHEER UX Solution:**
  - Interactive `CandlestickChart.tsx` embeds **draggable SL and TP handles directly on the price canvas** (`SL_HANDLE` / `TP_HANDLE`).
  - Dragging a level updates live risk/reward preview at `60fps` via `requestAnimationFrame` without React re-renders and commits the exact broker-stepped price on pointer release.
  - Scroll-wheel time/price axis zooming, double-click auto-fit, and instant PNG chart snapshot capture keep chart workflow self-contained.

### Insight 3 — "Context Switching Destroys Situational Awareness"
* **Observed Pain:** Traders need dense diagnostics before entry, yet uninterrupted screen real estate once monitoring an open position.
* **ATHEER UX Solution:**
  - **Collapsible Sidebar (`w-64 <-> w-16`)** and **Zen Focus Mode (`toggleZenMode`)** let the operator strip away chrome in one click (or `Alt+1..3` workspace hotkeys + `Cmd+K` Command Palette) to expand the chart and active cockpit across the full viewport.
  - **Bottom Live Drawer** toggles smoothly between **Active Positions** (with 1-click Break-Even, 50% Partial Close, and Full Close) and **Forensic Trade Dossiers** without navigating away from the chart.

### Insight 4 — "AI Black Boxes Fail During Drawdowns"
* **Observed Pain:** Automated bots that merely print `BUY` or `SELL` erode confidence after the first losing trade because the operator cannot tell whether the logic was sound or broken.
* **ATHEER UX Solution:**
  - **Live AI Reasoning Banner:** Displays concise, human-readable structural rationale, SMC bias (`FVG`, `Order Block`, `isTrendExplosion`), and News Guard status directly inside the cockpit.
  - **Co-Pilot Human-in-the-Loop Mode (`CO_PILOT`):** Presents pending AI proposals inline with calculated Risk %, Entry, SL, TP, and expiry countdown so traders can verify and execute in one click—or switch seamlessly to `AUTO` mode once calibrated.
  - **Forensic Trade Dossier Modal (`TradeDossierModal.tsx`):** Every closed or evaluated trade preserves its complete causal snapshot: winning skill, `ConflictAdjudicator` verdict, suppressed competing theses, entry/exit slippage, and Double-Entry GL batch ID.

### Insight 5 — "Small Accounts Require Native Proportional Sizing"
* **Observed Pain:** Hardcoded `$100` or `1.0 lot` order defaults reject small demo/live accounts or risk wiping free margin on instruments like `BTCUSD` or `OIL_CRUDE`.
* **ATHEER UX Solution:**
  - **Live QuickCalc Risk Ticket (`AtheerAiView.tsx`):** Enter desired risk as **% of Equity** (e.g., `0.5%`) or **Fixed USD Cash**; ATHEER immediately previews exact compliant CFD units snapped to Capital.com's `minDealSize` and `sizeIncrement`, margin impact, and `R:R` ratio before submission.
  - **Sub-Account Selector & Laser Focus:** Isolate high-frequency Ping-Pong scalping into a dedicated sub-account from the top bar so experimentation never jeopardizes long-term swing capital.

### Insight 6 — "Multi-Modal & Off-Desk Operational Continuity"
* **Observed Pain:** Staring silently at a monitor misses rapid break-even shifts, circuit-breaker halts, or quota fallbacks.
* **ATHEER UX Solution:**
  - **Web Audio Harmonic Synthesizer (`src/utils/audioSynthesizer.ts`):** Emits subtle, non-intrusive acoustic cues for order executions, break-even locks, profit closes, and risk alerts—with an instant 1-click mute button in the top command bar.
  - **Bidirectional Telegram Operations (`server/telegramNotifier.ts`):** Delivers structured trade alerts, daily pip tallies, and emergency status notifications remotely, plus interactive `/status`, `/halt`, and `/resume` operational commands.

---

## 3. Navigation & Screen Ergonomics (`28` Specialized Views Across `5` Groups)

| Group | Core Screens | Primary Trader Task |
|---|---|---|
| **WORKSPACE** | Overview, Trading Workspace, Capital.com CFDs, Advanced Charting, Drag & Dock Manager/Editor | Multi-chart analysis, instrument discovery (`Cmd+K`), custom layouts |
| **TRADING** | Order Entry, Orders & Execution, Positions, Portfolio & Capital | Precise ticket sizing, sub-account balancing, live SL/TP supervision |
| **INTELLIGENCE** | **Atheer AI (Live Workstation)**, Strategies & Skill Studio, Research & Walk-Forward Backtest, Signals Center, Risk & VaR, Calendar | Autonomous skill execution, live skill editing, out-of-sample validation |
| **OPERATIONS** | API Credentials Vault, Paper/Demo/Live Switch, Connection Diagnostics, Execution Monitor, Audit & Security, Emergency Controls, Backup | Broker auth, session health, hash-chained audit trails, 1-click global flatten |
| **PREFERENCES** | Risk Policy Settings, Position Sizing, Trading & Automation, App Profile & Firebase Sync, Config History & Rollback, **Platform Manual** | Environment risk caps, capital allocation, downloadable guides & blueprints |
