# ATHEER Trading Pro — Vision, Goals & Strategic Aspirations

**Document ID:** `ATP-VIS-01`  
**Version:** `4.0.0`  
**Scope:** Product Vision, Strategic Mission, Core Engineering Pillars & Long-Term Roadmap  

---

## 1. Executive Vision

**ATHEER Trading Pro** is built to democratize institutional-grade quantitative trading infrastructure for disciplined individual traders and proprietary trading desks operating on **Capital.com CFDs** and isolated paper simulation environments.

Rather than functioning as an opaque "black-box signal bot" or a cluttered retail charting app, ATHEER unifies **deterministic quantitative engineering**, **explainable AI intelligence**, **high-frequency Canvas2D market visualization**, and **double-entry financial accounting** inside one ultra-responsive, zero-jitter workstation.

> **Core Thesis:** Probabilistic AI excels at contextual regime interpretation and multi-factor pattern synthesis; deterministic software must exclusively own arithmetic, position sizing, risk firewalls, order state machines, and ledger integrity.

---

## 2. The Problem Statement We Solve

Retail and semi-professional algorithmic traders traditionally face four systemic failures:

1. **Unchecked AI Coupling & Hallucinated Risk:** Calling an LLM directly on every price tick wastes API quotas, introduces high latency, and risks malformed order sizes or unguarded exposure when models experience confidence drift.
2. **Visual & Cognitive Fatigue ("UI Jitter"):** Rapidly streaming Bid/Ask ticks, spreads, and P&L figures cause horizontal layout reflows in proportional fonts, flickering dropdowns, and dropped chart frames during volatile market sessions.
3. **Opaque Execution & Weak Accounting:** Conventional bots log flat text lines rather than reconciled double-entry journal batches, leaving no forensic trail explaining *why* a trade was entered, scaled, trailed, or suppressed.
4. **Rigid Strategy Silos:** Hardcoding one trading style into core engine code prevents traders from adapting between range-bound mean reversion (e.g., Crude Oil oscillations) and multi-asset structural trend setups without redeploying the server.

---

## 3. Core Strategic Goals

### Goal 1 — Deterministic Risk Authority (`ADR-001` Single Pipeline)
Every execution origin—manual operator ticket, armed quantitative strategy, Plug-and-Play Skill agent, or autonomous ATIE engine—passes through the exact same deterministic `RiskAndOmsEngine` preflight firewall:
- Mandatory Stop-Loss verification and worst-case risk-per-trade ceiling (`maxRiskPerTradePct`).
- Live stale-quote lockout (`2,000 ms` threshold for `AI_AGENT` execution).
- Account-level daily/weekly drawdown circuit breakers and consecutive-loss cooldown windows.
- Authentic Capital.com dealing bounds synchronization (`minDealSize`, `sizeIncrement`, `tickSize`, `marginFactorPct`, and `hedgingMode`).

### Goal 2 — Cost-Efficient Hybrid Intelligence (`Gatekeeper -> Gemini -> Quant Fallback`)
Eliminate blind API quota exhaustion (`429 RESOURCE_EXHAUSTED`) while maintaining uninterrupted 24/7 market supervision:
- **4-Stage `LocalAIGatekeeper`:** Filters out idle cycles locally at zero cost using rate limits, spread ceilings, structural alignment, and cooldown rules before invoking cloud inference.
- **Structured Gemini Synthesis:** Sends compressed geometric Smart Money Concepts (SMC) and microstructure JSON snapshots to Google Gemini (`@google/genai`) with strict `application/json` schema enforcement.
- **Deterministic Auto-Fallback:** Automatically falls back to the local `ATIEDeterministicQuant` engine whenever API quotas tighten or connectivity degrades, guaranteeing zero operational downtime.

### Goal 3 — Plug-and-Play Markdown Skill Architecture
Decouple strategy psychology and market specialization from core TypeScript code via hot-editable `.md` skill profiles (`server/skills/`):
- **`usoil_pingpong.md`**: Specialized bi-directional wave harvester for US Crude Oil (`OIL_CRUDE` / `USOIL`) utilizing fixed minimum contract sizing (`FIXED_MIN_LOT`), instant `FLIP_TO_BUY` / `FLIP_TO_SELL` reversals, trend-explosion guards, and EIA Wednesday inventory blackouts.
- **`multi_sniper.md`**: High-selectivity multi-asset sniper targeting 5–6 asymmetric setups daily with protected step-compounding.
- **`general_smc.md`**: Broad Smart Money Concepts (FVG, Order Blocks, Liquidity Sweep Rejections) institutional scanner across all 7 Capital.com asset classes.

### Goal 4 — Forensic Transparency & Financial Integrity
Treat every trade as an auditable institutional event:
- **`10^8` Fixed-Point Double-Entry General Ledger (`GL_SCALE = 100,000,000`):** Guarantees `SUM(debitScaled) === SUM(creditScaled)` across Cash (`1010`), Encumbered Margin (`1020`), Unrealized MTM (`1030`), Realized Gains (`4010`), Realized Losses (`5010`), Swaps (`5020`), and Spread/Commission Costs (`5030`).
- **Forensic `TradeDossier`:** Captures entry SMC state, regime classification, conflict adjudication verdicts, suppressed alternative theses, active supervision events, and final P&L attribution.

### Goal 5 — Zero-Jitter Institutional Ergonomics
Deliver a workstation whose visual stability matches the precision of its math:
- Self-hosted variable WOFF2 typography (`Plus Jakarta Sans` + `JetBrains Mono`) with `font-display: block` and global OpenType `tabular-nums lining-nums`.
- GPU-accelerated Canvas2D rendering powered by a pre-rasterized `JetBrains Mono` Glyph Atlas (`src/lib/glyphAtlas.ts`), zero-React-rerender pointer interactions, and draggable chart-native Stop-Loss / Take-Profit handles.

---

## 4. Long-Term Product Aspirations

| Horizon | Aspiration | Architectural Path Already Laid |
|---|---|---|
| **Near-Term** | **Full Relational Persistence** | Transactional PostgreSQL schema (`server/db/schema.sql`) prepared for ACID double-entry ledger batches, outbox reliability, and forensic JSONB trade dossiers. |
| **Mid-Term** | **Native Desktop & Local LLM Parity** | Provider-independent `AIProvider` interface (`server/aiProvider.ts`) allows seamless swapping between cloud Gemini models and local quantized models on macOS Apple Silicon without touching risk or OMS logic. |
| **Mid-Term** | **Multi-Broker Adapter Expansion** | `ExecutionAdapter` interface (`server/executionAdapter.ts`) cleanly isolates Capital.com REST/WebSocket (`capitalAdapter.ts`) and Paper Simulation (`paperAdapter.ts`), enabling future FIX/REST broker plugins with zero UI rewrite. |
| **Long-Term** | **Autonomous Walk-Forward Self-Calibration** | Controlled parameter adaptation backed by out-of-sample Walk-Forward verification, 1x–3x spread/slippage stress testing, Monte Carlo drawdown bounds, and immutable SHA-256 configuration rollback. |

---

## 5. Non-Negotiable Engineering Charter

1. **Preserve & Extend:** Never break proven broker, charting, or authentication foundations; evolve cleanly via interfaces and dependency inversion.
2. **Causal Integrity:** Never allow future-bar lookahead leakage (`t <= N - 2` strict completed-candle evaluation validated by automated tests).
3. **Protective Precedence:** Risk-reducing actions (Break-Even Shifts, ATR Trailing Stops, Quantized Partial Closes, Emergency Exits) always supersede new-entry halts while obeying broker market-open and quote-validity checks.
4. **Canonical Clarity:** Single-source-of-truth English terminal terminology across UI, logs, skills, PDFs, and API contracts for unambiguous global operations.
