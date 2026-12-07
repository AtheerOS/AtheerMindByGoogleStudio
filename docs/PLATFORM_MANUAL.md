# ATHEER Trading Pro — Comprehensive Platform Manual

**Document ID:** `ATP-DOC-001`  
**Applies to:** ATHEER Trading Pro Web Workstation (Capital.com Integration & Isolated Paper Simulation)

---

## 1. Platform Architecture & Governing Principles

ATHEER Trading Pro is engineered as a modular, deterministic quantitative trading terminal with strict separation between **AI Market Intelligence** and **Order Execution / Risk Enforcement**:

1. **Decoupled AI Intelligence (`ATIE` & Gemini)**  
   - The **Atheer Trading Intelligence Engine (ATIE)** evaluates market regimes, higher-timeframe alignment, spread-to-ATR efficiency, asymmetric reward-to-risk (`>= 1.5R`), and net expected value (`+EV`).  
   - **Gemini Executive Briefs** interpret news, macro context, and scenario risks independently.  
   - Neither AI module has direct broker credentials or unguarded execution access.

2. **Deterministic Central Risk Authority (`RiskAndOmsEngine`)**  
   - **Single Unified Pipeline (`ADR-001`)**: Every order—whether Manual, Quantitative Strategy, or Autonomous ATIE—passes the exact same 12-check deterministic preflight, idempotency protection, durable outbox dispatch, and broker reconciliation.  
   - No internal secondary approval queues or approval tokens block automated execution once policy gates pass.

3. **Full Multi-Asset Capital.com Coverage**  
   - Supports all 7 Capital.com CFD asset classes: **Currencies (FX)**, **Commodities**, **Cryptocurrencies**, **Equity Indices**, **Interest Rates**, **Stocks / ETFs**, and **Bonds**.  
   - Every instrument syncs authentic broker dealing bounds (`minDealSize`, `sizeIncrement`, `maxDealSize`, `leverageMax`, `marginFactorPct`, `contractSize`, `quoteCurrency`).

---

## 2. Quick-Start Onboarding & Broker Authentication

1. **Unlock Operator Session**  
   - Click **Unlock** in the top navigation bar and enter your operator passcode. Unlocking authorizes order placement, strategy arming, and configuration updates.
2. **Authenticate Capital.com in the API Credentials Vault**  
   - Open **Operations -> API Credentials Vault**.  
   - Select **DEMO** or **LIVE**, enter your Capital.com API key, account email/identifier, and password, and click **Authenticate & Sync**.  
   - Credentials are encrypted inside the server-side vault store; browser clients never receive raw secrets.
3. **Sync Instruments & Live Quotes**  
   - Open **Workspace -> Capital.com CFDs** (or press `Cmd+K` / click **Search CFDs**) to browse instruments across all asset classes and inspect real-time Bid/Ask quotes and spreads.

---

## 3. Environments & Multi Sub-Account Management

ATHEER supports three isolated environments switched from **Operations -> Paper / Demo / Live**:

| Environment | Purpose | Safety Gate |
|---|---|---|
| **PAPER** | Isolated `$100,000` virtual simulation for testing & backtest rehearsal | Always available; resettable to `$100,000` in **Portfolio & Capital** |
| **DEMO** | Live API connection to Capital.com demo servers using real broker quotes & rules | Requires active Demo vault session |
| **LIVE** | Real-money trading on Capital.com live servers | Requires active Live vault session **AND** explicit **Arm LIVE Execution** toggle |

### Linked Capital.com Sub-Accounts
- If your Capital.com login owns multiple sub-accounts (e.g., primary trading account plus secondary sub-accounts), ATHEER synchronizes **all linked sub-accounts simultaneously**.
- Switch your active sub-account anytime via:
  - The **Top Bar Sub-Account Selector**
  - **Trading -> Portfolio & Capital** (**Select Active** button per sub-account)
  - The per-ticket **Order Target Sub-Account** selector in **Order Entry**
- Exposure, margin utilization, realized daily/weekly loss caps, and position counts are evaluated specifically against the target sub-account.

---

## 4. Minimum Trade Sizes & Small-Account Flexibility

ATHEER imposes **zero artificial larger-sum requirements**. Trade sizes depend strictly on your account balance, broker dealing rules, and configured risk percentages:

- **Authentic Broker Minimums (`minDealSize`)**: Every instrument inherits Capital.com's exact minimum deal size and step increment (for example: `0.0001` units on `BTCUSD`, `0.01` on `GOLD`, `0.1` on major FX pairs, `1` on Equities).
- **Order Entry Sizing Modes** (**Trading -> Order Entry**):
  - **Units**: Enter exact CFD units; click **Min (`minDealSize`)** to snap directly to the smallest broker-permitted trade, **Max Fit** to compute the largest size compliant with all risk & margin ceilings, or **0.5% / 1% Risk**.
  - **Margin $ / Risk $ / Notional $**: Enter a dollar amount in your account currency; ATHEER converts to valid step units automatically and displays the minimum dollar threshold required for `1 x minDealSize`.
- **Order Ticket Default Quantity** (**Preferences -> Trading & Automation**):
  - Supports decimal minimums down to `0.0001`.
  - When switching to a high-priced CFD on a smaller account or sub-account, Order Entry automatically adjusts oversized default quantities safely downward toward the instrument's minimum step.

---

## 5. Portfolio Capital Allocation & Risk Policy Controls

Configure portfolio allocation in **Preferences -> Trading & Automation -> Portfolio Capital Allocation** (also accessible via **Configure Allocation** on **Portfolio & Capital**):

### Two Enforcement Modes
1. **Flexible Full-Portfolio Pool (`FLEXIBLE_POOL` — Recommended Default)**  
   - Deployable pool = `100% - Reserve Cash %` (default: **0% Reserve Cash = 100% Deployable**).  
   - Allows deploying up to the full deployable portfolio into a single asset class (e.g., 100% Crypto or 100% Commodities) or any custom mix across classes. The individual class percentages act as target weights rather than rigid blockers.
2. **Strict Per-Asset-Class Budgets (`ASSET_CLASS_BUDGETS`)**  
   - Strictly caps each bucket's margin usage (`Commodities %`, `FX %`, `Indices / Rates %`, `Equities / Crypto %`) to its exact configured percentage.  
   - To dedicate **100% of your portfolio to a single asset class** under strict budgets, click the corresponding **1-click preset** (e.g., **100% Crypto / Equities**, **100% Commodities**, **100% FX**, **100% Indices**) or set that bucket to `100%` and others to `0%`.

### Central Risk Policy Ceilings (**Preferences -> Risk Policy Settings**)
Configured independently per environment (`PAPER`, `DEMO`, `LIVE`):
- **Max Risk / Trade (%)**: Maximum stop-loss worst-case loss relative to account equity (e.g., `1%`–`5%`). Every trade requires a Stop-Loss.
- **Max Portfolio Exposure (% Equity)**: Ceiling on aggregate open notional (`price * size * contractSize * FX`) as a percentage of equity. Note: Leveraged CFDs often require `100%`–`300%+` if you open multi-position or larger leveraged notional; keep lower (e.g., `35%`–`100%`) for tighter unleveraged exposure discipline.
- **Margin Reserve Minimum (%)**: Minimum % of free equity that must remain unencumbered post-trade.
- **Daily / Weekly Loss Caps & Max Drawdown (%)**: Automatic circuit breakers halting new entries if realized loss or peak-to-trough drawdown breaches your threshold.
- **Max Concurrent Positions**: Maximum simultaneous open positions on the account.

---

## 6. ATIE Autonomous Trading & Why `SIGNAL_ONLY` Occurs

Open **Intelligence -> Atheer AI (ATIE)** to supervise autonomous analysis and execution:

- **Scanner Toggle (`enabled`)**: Continuously evaluates selected instruments on your chosen candle timeframe (`M5`, `M15`, `H1`, `H4`, `D1`).
- **Auto-Trade Toggle (`autoExecute`)**:
  - When **OFF**: ATIE logs actionable opportunities as **`SIGNAL_ONLY`** without sending orders to the broker.
  - When **ON**: Whenever all 12 institutional gates pass, ATIE automatically sizes the trade using `computeMaxCompliantOrderSize` (respecting Risk %, Portfolio Exposure %, Margin Reserve %, Capital Allocation, and Broker `minDealSize`) and submits atomically through `RiskAndOmsEngine`.
  - Click **"Enable Auto-Trade & Execute Now"** on the Signal-Only warning banner to activate auto-execution and trigger an immediate scan cycle without waiting for the next timer interval.
- **Per-Epic Cooldown**: Prevents duplicate autonomous entries on the same instrument within the configured cooldown window.

---

## 7. Causal Candlestick Buyer–Seller Battle Microstructure

ATIE extracts point-in-time candlestick anatomy strictly on completed candles (`index t <= N - 2`), preventing future-bar leakage:

- **Normalized Anatomy Ratios**:
  - `bodyRatio = |Close - Open| / max(High - Low, 1e-8)`
  - `upperWickRatio = (High - max(Open, Close)) / Range`
  - `lowerWickRatio = (min(Open, Close) - Low) / Range`
  - `closePosInRange = (Close - Low) / Range`
  - `signedBodyAtr = (Close - Open) / ATR14`
- **Liquidity Sweep & Absorption Verdicts**:
  - `BULL_SWEEP_REJECT`: Price breaks below the prior 12-bar swing low yet closes back above that low with `closePosInRange >= 0.55` -> `+18` momentum bonus (`BUYER_ABSORPTION`).
  - `BEAR_SWEEP_REJECT`: Price breaks above the prior 12-bar swing high yet closes back below that high with `closePosInRange <= 0.45` -> `-18` momentum penalty (`SELLER_ABSORPTION`).
  - Composite `momentumScore` (`-100` to `+100`) feeds both new-entry gates and continuous active trade supervision.

---

## 8. 24/7 Adaptive Active Trade Management (`Hold EV` vs `Opportunity Cost`)

When `activeTradeManagementEnabled` is ON, `PositionSupervisionEngine` continuously re-evaluates every open position against live quotes, completed candles, and competing watchlist setups:

- **Hold Expected Value Equation**:
  `EV_hold = P(Target) * RemainingUpside(R) - P(Stop) * DownsideRisk(R) - SpreadDrag(R) - HoldingDrag(R)`
- **Opportunity Cost**:
  `OpportunityCost(R) = max(0, BestAlternativeEV(R) - max(0, EV_hold))`
- **Five Deterministic Actions**:
  1. `EXIT_FLAT`: Structural regime flip + opposing candlestick absorption + negative hold EV.
  2. `TAKE_PROFIT_NOW`: Unrealized profit `>= +0.7R` and either `OpportunityCost` exceeds the asset-class switch threshold or hold EV deteriorated (`<= -0.05R`).
  3. `PARTIAL_CLOSE`: Unrealized profit `>= +1.15R` with stalling momentum or `>= 65%` target progress; quantizes scale-out size (`40%–65%`) to broker `sizeIncrement`, rolls tiny remainders cleanly to full close, and ratchets runner Stop-Loss.
  4. `TRAIL_STOP`: Profit `>= minProfitForTrailingR`; monotonically ratchets Stop-Loss using asset-class `atrTrailMultiplier` (never loosens stops).
  5. `HOLD`: Structure aligned and `EV_hold` remains competitive.

| Asset Class | ATR Trail | Default Partial % | Max Spread/ATR | Trail Min Profit | Opp-Cost Switch |
|---|---|---|---|---|---|
| **CURRENCY (FX)** | `1.5x` | `50%` | `0.35` | `+0.90R` | `0.25R` |
| **COMMODITY** | `1.8x` | `50%` | `0.30` | `+0.90R` | `0.25R` |
| **CRYPTO** | `2.2x` | `40%` | `0.25` | `+1.00R` | `0.30R` |
| **INDEX** | `1.6x` | `50%` | `0.30` | `+0.90R` | `0.25R` |
| **INTEREST_RATE** | `1.4x` | `50%` | `0.30` | `+0.85R` | `0.22R` |
| **EQUITY** | `1.7x` | `50%` | `0.25` | `+0.90R` | `0.25R` |
| **ETF** | `1.6x` | `50%` | `0.28` | `+0.90R` | `0.25R` |
| **BOND** | `1.3x` | `50%` | `0.30` | `+0.85R` | `0.22R` |

> **Protective Precedence (`ADR-001`) & Hedging Guard**: Trailing stops, partial closes, and exits are risk-reducing operations and remain permitted even if Emergency New-Entry Halt or Daily Loss Caps are active. On Capital.com `DEMO`/`LIVE` accounts with `hedgingMode = true`, partial close refuses accidental opposing legs (use full close or ATR trailing).

---

## 9. Quantitative Strategies & Walk-Forward Backtesting

- **Intelligence -> Strategies**: View strategy compatibility manifests, supported asset classes, regime filters, drift health (`HEALTHY`, `THROTTLED`, `PAUSED`), and arm/disarm strategies per environment.
- **Intelligence -> Research & Backtest**: Run historical simulations on real Capital.com candles with:
  - Out-of-sample **Walk-Forward** windows
  - **Spread & Slippage Stress** multipliers (`1x`, `2x`, `3x`)
  - **Monte Carlo** drawdown percentiles
  - Strategy comparison & statistical validation

---

## 10. Position Supervision, Audit & Emergency Controls

- **Trading -> Positions**: Monitor real-time unrealized P&L, edit Stop-Loss / Take-Profit levels on Capital.com, perform 1-click quantized `Partial 50%` or full closes, inspect Active AI (`EV / Action`) decisions, and configure automated **Breakeven Shift**, **Trailing Stop**, and **Max Holding Time** supervision.
- **Operations -> Emergency Controls**:
  - **Global Entry Halt**: Immediately blocks all new Manual, Strategy, and ATIE entries.
  - **Flatten All Positions**: Closes all open positions in the active environment.
- **Operations -> Audit & Security & Preferences -> Configuration & History**: Inspect hash-chained audit logs and roll back any configuration revision with one click.

---

## 11. Downloadable Visual Platform Guide & Screen Directory

Open **Preferences -> Platform Manual** to explore interactive **Mermaid** architecture/sequence/state diagrams, bespoke architectural & candlestick illustrations, and click **Download Technical PDF Guide** to export `ATHEER-Trading-Pro-Complete-Technical-Guide.pdf`.

- **WORKSPACE**: Overview, Trading Workspace, Capital.com CFDs, Advanced Charting, Workspace Manager, Workspace Editor
- **TRADING**: Order Entry, Orders & Execution, Positions, Portfolio & Capital
- **INTELLIGENCE**: Atheer AI (ATIE), Strategies, Research & Backtest, Signals Center, Risk & VaR Analytics, Calendar & Events
- **OPERATIONS**: Notifications, Broker & Accounts, API Credentials Vault, Paper / Demo / Live, Connection Diagnostics, System Health, Data Quality Monitor, Execution Monitor, Incident Center, Audit & Security, Active Sessions, Emergency Controls, Backup & Recovery
- **PREFERENCES**: Risk Policy Settings, Position Sizing, Trading & Automation, App Profile & Sync, Configuration & History, Clipboard & Transfer, **Platform Manual**

---

## 12. Troubleshooting Matrix

| Symptom / Log Message | Root Cause | Resolution |
|---|---|---|
| `SIGNAL_ONLY` in ATIE Autonomous Log | Scanner is ON, **Auto-Trade (`autoExecute`) is OFF** | Open **Atheer AI (ATIE)** and click **Enable Auto-Trade & Execute Now** |
| `RISK_BLOCKED: Max portfolio exposure exceeded` | Aggregate notional exceeds `Max Portfolio Exposure %` (e.g., `0.1 BTC` ~$9.5k = `95%` on `$10k` vs `35%` cap) | Use a smaller size down to broker `minDealSize` (e.g., `0.0001`–`0.05 BTC`) or adjust `Max Portfolio Exposure %` in **Risk Policy Settings** |
| `CAPITAL_ALLOCATION_EXCEEDED` | Strict `ASSET_CLASS_BUDGETS` cap or high `Reserve Cash %` blocked margin allocation | Open **Trading & Automation -> Portfolio Capital Allocation**, switch to **Flexible Pool (100% Deployable)** or select a `100%` single-class preset |
| `Max compliant size below broker minDealSize` | Account balance + risk caps yield a size smaller than Capital.com's `minDealSize` | Adjust Stop-Loss distance, select a smaller minimum-notional CFD, or adjust Risk/Exposure % caps |
| `Hedging mode active on broker account` | Capital.com account has `hedgingMode = true`, preventing netting partial-close via opposite leg | Use **Full Close** or **Trail Stop**, or disable hedging mode in Capital.com account settings |
| `LIVE execution disarmed` | Environment is `LIVE` and owner safety lock is disarmed | Open **Operations -> Paper / Demo / Live** and arm LIVE execution |
| Default quantity won't save `0.0001` | Browser input step mismatch (resolved in current build) | Open **Trading & Automation -> Order Ticket Defaults** and enter any quantity `>= 0.0001` |
