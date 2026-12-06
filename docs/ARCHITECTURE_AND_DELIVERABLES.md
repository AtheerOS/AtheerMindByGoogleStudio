# ATHEER Trading Pro — Engineering Architecture & Mandatory Deliverables

**Repository Baseline:** `React 19` + `TypeScript` + `Vite` + `Express` + `ws` + `@google/genai` + `zod` + `Vitest`  
**Broker Integration:** Capital.com REST (`api-capital.backend-capital.com` / `demo-api-capital.backend-capital.com`) + Streaming WebSocket (`wss://api-streaming-capital.backend-capital.com/connect`)

---

## 1. Owner Trading Authorization & AI Execution Consent Agreement

Implemented in `server/authorizationService.ts` (`AGREEMENT_TITLE`, `AGREEMENT_VERSION`, `AGREEMENT_DISCLOSURE_TEXT`, `AuthorizationService`) and surfaced in `src/views/AuthorizationView.tsx` (`ATP-AUTH-001`):

- Expressly authorizes ATHEER Trading Pro to perform account/instrument discovery, market streaming, quantitative & AI market evaluation, **manual orders**, **automated strategy execution**, **AI-autonomous execution (`ATIE_AUTONOMOUS` / `AI_AGENT`)**, **order amend/cancel**, and **continuous open-position supervision/closing** across **DEMO** and **LIVE** environments.
- Includes explicit **Legal & Broker Limitations Disclosures** acknowledging that the agreement is an owner-to-platform operational authorization record (prepared for legal review before binding legal characterization), never overrides Capital.com terms or regulatory rules, never guarantees profits, and stores zero credentials or API tokens.

## 2. Authorization and Permission Model

Implemented in `OwnerAuthorizationScope` (`server/types.ts`) and enforced by `AuthorizationService.checkExecutionAuthorized(...)` (`server/authorizationService.ts`):

- **Granular Controls:** `enabledEnvironments`, `authorizedAccountIds`, `allowedAssetClasses`, `allowedEpics` (empty wildcard = all Capital.com CFD epics), `allowManualTrading`, `allowAutomatedTrading`, `allowAiAutonomousExecution`, `allowedOrderTypes`, `allowPositionManagement`, `allowStopLossTakeProfitAdjustments`, `allowOrderModificationCancellation`, `maxOrderQuantity`, `maxDailyTrades`, and `revocationPolicy`.
- **Revocation Semantics (`revokeAgreement`):** Immediately switches status to `REVOKED`, cancels pending working orders when `BLOCK_NEW_AND_CANCEL_PENDING` or `HALT_ALL` is configured, blocks all new entries across MANUAL/STRATEGY/ATIE/AI_AGENT origins, and **preserves open positions** under their broker stop-loss/take-profit protection rather than blindly liquidating them.

## 3. Revised System Architecture

```mermaid
flowchart LR
  UI[React 19 Workstation & Auth Gate] -->|Bearer Token + Zod| API[Express Control Plane - server.ts]
  UI -->|wss token auth| WS[WebSocket Event Stream]
  API --> AUTH[PersistentSessionManager & AuthorizationService]
  API --> ORCH[ExecutionOrchestrator]
  STRAT[Automated Strategies] --> ORCH
  ATIE[ATIE Autonomous Engine] --> ORCH
  ORCH --> RISK[Central Risk & TOCTOU Gate - server/riskAndOms.ts]
  RISK --> OMS[OMS Lifecycle & Reconciliation]
  OMS --> CAP[CapitalComAdapter - server/capitalAdapter.ts]
  POS[PositionSupervisionEngine - server/positionManager.ts] --> RISK
  ATIE --> AI[AIProviderRegistry - server/aiProvider.ts]
  AI --> GEM[GeminiAIProvider]
  AI --> QUANT[DeterministicQuantAIProvider]
  API --> STORE[StateStore + SHA-256 Audit Chain]
  STORE -. Planned Migration .-> PG[(PostgreSQL Transactional Schema)]
```

## 4. Unified Execution Architecture

Implemented in `server/executionOrchestrator.ts` (`ExecutionOrchestrator`):

```mermaid
flowchart TD
  M[Manual Order Entry] --> O[ExecutionOrchestrator.submitIntent]
  S[Strategy Auto-Execute / Signal] --> O
  A[ATIE Autonomous Cycle] --> O
  G[AI Agent Propose Order] --> O
  O --> R[RiskAndOmsEngine.evaluatePreflight]
  R -->|Autosize Down Within Bounds| SZ{Size >= minDealSize?}
  SZ -->|No| REJ1[Reject Without Rounding Up]
  SZ -->|Yes| R2[Re-evaluate Preflight]
  R -->|APPROVE| GATE[verifyExecutionAuthorizationGate - TOCTOU]
  R2 -->|APPROVE| GATE
  GATE -->|Pass| OMS[executeApprovedOrder + Idempotency Lock]
  GATE -->|Fail| REJ2[Audit & Reject]
  OMS --> CAP[Capital.com POST /positions or /workingorders]
```

Every execution origin (`MANUAL`, `STRATEGY`, `ATIE_AUTONOMOUS`, `AI_AGENT`) passes identically through `ExecutionOrchestrator` and `RiskAndOmsEngine`. Zero frontend, AI, or strategy callers can invoke `CapitalComAdapter.createPosition` or `createWorkingOrder` directly.

## 5. Execution Authorization Gate Specification

Implemented in `RiskAndOmsEngine.verifyExecutionAuthorizationGate` (`server/riskAndOms.ts`):

- **TOCTOU Prevention:** Validates single-use 45s `approvalId`, atomic `used` lock, duplicate `idempotencyKey` map, live `AuthorizationService.checkExecutionAuthorized`, unchanged `RiskPolicyConfig.revision`, unchanged `InstrumentSpec.specVersion`, quote freshness (`now - ingestedAt <= maxQuoteAgeMs`), emergency halt state, active broker session, LIVE explicit arming flag, live `availableMargin`, and current open position count immediately prior to HTTP submission.
- **Immutable Rejection:** Any state drift between preflight (`Time-of-Check`) and execution (`Time-of-Use`) rejects the command safely and logs an `OMS` audit event.

## 6. Risk Management Specification

All declared fields in `RiskPolicyConfig` (`server/types.ts`) are actively enforced in `RiskAndOmsEngine.evaluatePreflight` (`server/riskAndOms.ts`):

| Parameter | Backend Check Code | Enforcement Behaviour |
|---|---|---|
| `allowAutomatedTrading` | `AUTO_POLICY` | Blocks `STRATEGY`, `ATIE_AUTONOMOUS`, `AI_AGENT` when false |
| `blockDuringHighImpactNews` | `HIGH_IMPACT_NEWS` | Blocks entries within ±30 min of matching high-impact currency events |
| `maxRiskPerTradePct` | `RISK_CAP` | Rejects stop distance cash risk exceeding percentage of equity |
| `liveSafetyCapMultiplier` | `RISK_CAP` | Scales LIVE effective risk ceiling by `liveSafetyCapMultiplier` |
| `dailyLossCapPct` | `DAILY_LOSS_CAP` | Compares realized loss today vs balance % |
| `weeklyLossCapPct` | `WEEKLY_LOSS_CAP` | Aggregates last 7 days closed losses vs balance % |
| `maxDrawdownPct` | `MAX_DRAWDOWN` | Compares `(peakEquity - equity) / peakEquity` |
| `maxPortfolioExposurePct` | `PORTFOLIO_EXPOSURE` | Caps total open + pending + proposed notional vs equity % |
| `CapitalAllocationConfig` | `ASSET_CLASS_ALLOCATION` | Enforces commodity / fx / index / equity+crypto budgets |
| `marginReserveMinPct` | `MARGIN_RESERVE` | Ensures post-trade `availableMargin` stays above reserve floor |
| `maxConcurrentPositions` | `MAX_CONCURRENT_POS` | Caps simultaneous open positions |
| `maxOrdersPerMinute` | `ORDER_RATE` | Sliding 60s order submission rate guard |
| `maxQuoteAgeMs` | `DATA_FRESHNESS` | Rejects stale or non-VALID quotes |
| `requireStopLoss` | `MANDATORY_SL` | Rejects orders missing a positive stop-loss level |

## 7. Complete OMS Lifecycle Specification

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> RISK_PENDING
  RISK_PENDING --> RISK_REJECTED
  RISK_PENDING --> RISK_APPROVED
  RISK_APPROVED --> SUBMISSION_PENDING
  SUBMISSION_PENDING --> SUBMITTED
  SUBMITTED --> CONFIRMED
  SUBMITTED --> PARTIALLY_FILLED
  PARTIALLY_FILLED --> FILLED
  SUBMITTED --> FILLED
  SUBMITTED --> REJECTED
  SUBMITTED --> UNKNOWN: Network Timeout
  UNKNOWN --> RECONCILIATION_REQUIRED
  RECONCILIATION_REQUIRED --> RECONCILED: Broker Confirm Query
  CONFIRMED --> CANCEL_PENDING
  CANCEL_PENDING --> CANCELLED
  CONFIRMED --> CLOSE_PENDING
  CLOSE_PENDING --> CLOSED: Reconciled from Broker
```

Network timeouts mark orders `UNKNOWN` and suppress blind retries until `reconcileUnknownOrder` or `reconcileBrokerState` verifies broker `/confirms` and open positions. `filledSize` and `remainingSize` are tracked accurately for partial and full fills.

## 8. Active Position Management Specification

Implemented in `server/positionManager.ts` (`PositionSupervisionEngine`), hooked into streaming WebSocket ticks (`evaluatePositionTick`) and periodic reconciliation sweeps (`runSupervisionSweep`):

- **Triggers Detected:** `ALERT_STALE_QUOTE`, `ALERT_MARGIN_PRESSURE`, `ALERT_SPREAD_EXPANSION` (Spread/ATR ratio threshold), `ALERT_VOLATILITY_SPIKE` (recent vs baseline ATR ratio), `ALERT_STRATEGY_DRIFT`, `MOVE_SL_BREAKEVEN` (≥ `breakevenTriggerR`), and `TRAIL_STOP_LOSS` (≥ `trailingTriggerR`).
- **Safety Boundaries:** Never weakens protection, enforces `InstrumentSpec.minStopDistancePct`, verifies `AuthorizationService` (`isPositionManagement: true`), and records every supervision decision in `positionSupervisionEvents` + SHA-256 `AuditEvent`.

## 9. AI Autonomous Trading Architecture

- 9 specialist analytical agents + 12-point deterministic opportunity checklist (`server/atieEngine.ts`) evaluate live candles, higher-timeframe alignment, ATR/ADX regime, spread-to-ATR efficiency, and risk-adjusted expectancy.
- `runAtieAutonomousCycle` submits actionable proposals solely through `ExecutionOrchestrator.submitIntent({ origin: 'ATIE_AUTONOMOUS', ... })`.

## 10. AI Provider Abstraction Specification

Implemented in `server/aiProvider.ts`:

- `AIProvider` interface decouples decision-support narratives from vendor SDKs.
- Implementations: `GeminiAIProvider` (`@google/genai`, `gemini-4-hydrogen`, strict `zod` schema parsing) and `DeterministicQuantAIProvider` (zero external dependency fallback).
- Missing API key throws explicit configuration diagnostic rather than fabricating LLM output.

## 11. Capital.com Integration Assessment

- Verified `server/capitalAdapter.ts`: CST + X-SECURITY-TOKEN header lifecycle, DEMO/LIVE endpoint isolation, `/accounts` sub-account discovery, `/markets` search & `/markets/{epic}` dealing-rules hydration, `/prices` OHLCV bid/ask history, `1:200` / `1:20` leverage alignment + FX cross conversion (`server/sizingAndFx.ts`), `/positions` create/amend/close, `/workingorders` create/cancel, `/confirms/{dealReference}` reconciliation, and automatic WS reconnect.
- Limits documented accurately: Capital.com does not expose an economic calendar endpoint; cross-exchange arbitrage remains strictly `INELIGIBLE` on single-broker execution.

## 12. PostgreSQL Migration Design

Delivered in `/server/db/schema.sql`:

- **Target Tables:** `operator_identities`, `operator_sessions`, `owner_authorization_agreements`, `owner_authorization_events`, `broker_accounts`, `instruments`, `risk_policies`, `risk_decisions`, `orders`, `order_events`, `broker_confirmations`, `positions`, `position_supervision_events`, `execution_ledger`, `strategies`, `strategy_parameter_audits`, `atie_decisions`, `audit_events`, `system_config_revisions`.
- **Migration Strategy:** Dual-write shadow adapter phase (read JSON primary -> mirror writes inside `BEGIN ... COMMIT` PostgreSQL transaction) -> row-count & SHA-256 chain parity verification -> flip primary read flag to PostgreSQL with snapshot fallback rollback.

## 13. Security Remediation Register

| Issue ID | Severity | File & Component | Technical Fix & Verification Evidence | Remaining Risk |
|---|---|---|---|---|
| `SEC-01` | CRITICAL | `.gitignore` | Excluded `.data/` and `*.tmp` from Git tracking; repo working state stays local. | Existing prior commits require owner-approved `git filter-repo` purge + Capital.com API key rotation. |
| `SEC-02` | CRITICAL | `server.ts` (`/api/v1/snapshot`, `/risk/evaluate`, `/ai/analyze`, `/markets/*`, `/candles`) | Added `requireOperatorAuth` Bearer validation on all telemetry, market, risk, AI, and config routes. Verified HTTP `401` when unauthenticated. | None for single-operator deployment; enforce TLS in production reverse proxy. |
| `SEC-03` | CRITICAL | `server.ts` (`wss` connection handler) | Added token authentication on `/ws` upgrade (`?token=` or `Sec-WebSocket-Protocol: atheer-token.<tok>`); closes unauthenticated sockets with code `4001`. | Browser WS URL carries token in query param over TLS; subprotocol header supported for native clients. |
| `SEC-04` | HIGH | `server/security.ts` (`getSessionSecret`, `PersistentSessionManager`) | Replaced random volatile startup secret with persistent `0o600` `.data/atheer-session.key` (or `ATHEER_SESSION_SECRET`) and persisted sessions to `StateStore` with expiration pruning. | Requires reverse proxy rate limits for public exposure. |
| `SEC-05` | HIGH | `server/validation.ts` (`parseRequestBody`) | Enforced `zod` v4 strict schemas on auth, vault, environment, risk, order, position, authorization, supervision, strategy lifecycle, and emergency endpoints. | Ongoing maintenance when adding new endpoints. |
| `SEC-06` | HIGH | `server/security.ts` (`createRateLimiter`) | Added sliding-window rate limiting with `429` + `Retry-After` on auth, risk, order, and AI endpoints. | In-memory buckets reset on server restart; move to Redis if horizontally scaled. |
| `SEC-07` | MEDIUM | `server/security.ts` + `server/store.ts` (`computeAuditHash`, `verifyAuditChain`) | Linked every new audit event via SHA-256 (`sequence`, `prevHash`, `hash`) with runtime integrity verification endpoint `/api/v1/audit/verify`. | Pre-upgrade historical entries without hashes remain skipped gracefully during backfill. |

## 14. Quantitative Testing and Strategy Qualification Framework

Implemented in `server/strategies.ts`:

- **Qualification State Machine:** `RESEARCH -> BACKTESTED -> DEMO_QUALIFIED -> LIVE_QUALIFIED -> ACTIVE` (+ `SUSPENDED`, `REJECTED`, `RETIRED`). DEMO and LIVE qualifications are tracked independently (`demoQualified`, `liveQualified`, `liveApprovedByOwner`). Multi-venue strategies remain blocked from single-broker activation.
- **Quantitative Extensions:**
  - `computeProbabilityCalibration`: Computes Brier Score, Expected Calibration Error (ECE), out-of-sample win rate, and binned empirical vs predicted frequency.
  - `runSpreadSlippageStressTests`: Simulates `1.0x`, `1.5x`, `2.5x`, and `3.0x` spread & slippage cost shocks.
  - `runParameterSensitivityAnalysis`: Evaluates `-20% / baseline / +20%` sweeps around primary numeric parameters.
  - `StrategyParameterAuditEntry`: Records actor, version, reason, approval policy, previous/new params, and supporting metrics.

## 15. Automated Testing Strategy

Executed with `Vitest` (`npm test` -> `vitest run`) using isolated `StateStore({ memoryOnly: true })` and mocked broker adapters (never touching `.data/` or LIVE Capital.com):

- `tests/riskAndToctou.test.ts`: Risk caps (daily/weekly loss, news blackout, live safety cap, exposure, asset-class allocation, mandatory SL, min deal size non-round-up), ExecutionOrchestrator sizing, TOCTOU policy/quote/token/idempotency rejections, OMS `UNKNOWN` reconciliation.
- `tests/authorizationAndLifecycle.test.ts`: Authorization acceptance/scope/suspend/revoke preserving open positions, PositionSupervisionEngine breakeven/trailing/spread/volatility alerts, Strategy Qualification DEMO vs LIVE independence, Probability Calibration, Stress Tests, AIProviderRegistry, SHA-256 Audit Chain tamper detection.
- `tests/securityAndApi.test.ts`: PersistentSessionManager lifecycle/persistence/revocation, scrypt passcode & HMAC token checks, sliding-window rate limiter `429`, Zod validation schemas, `.gitignore` `.data/` exclusion.

## 16. Engineering Roadmap

1. **Completed:** Security remediation, Owner Authorization Agreement, Unified Execution Orchestrator, TOCTOU Gate, OMS extensions, Active Position Supervision Engine, Provider-independent AI abstraction, Strategy Qualification Lifecycle + Calibration/Stress analysis, PostgreSQL DDL, and Vitest test suite.
2. **Next Milestone:** Provision managed PostgreSQL + Redis, activate dual-write shadow store adapter, add Playwright E2E suite against mocked broker container, and rotate Capital.com credentials if any `.data/` snapshot existed in external Git history.

## 17. Acceptance Criteria and Verification Matrix

| Area | Acceptance Criteria | Verification Source |
|---|---|---|
| Auth & WS Security | Unauth `/api/v1/snapshot` -> 401; Unauth WS -> close 4001 | `server.ts`, `tests/securityAndApi.test.ts`, live `localhost:3000` check |
| Owner Authorization | Controls DEMO+LIVE, Manual/Auto/AI_AGENT; revoke preserves open positions | `server/authorizationService.ts`, `tests/authorizationAndLifecycle.test.ts` |
| Unified Orchestrator & TOCTOU | All origins share single pipeline; stale quote / policy drift / reused token blocked | `server/executionOrchestrator.ts`, `server/riskAndOms.ts`, `tests/riskAndToctou.test.ts` |
| Active Supervision | Tightens breakeven/trailing SL within `minStopDistancePct` and authorization scope | `server/positionManager.ts`, `tests/authorizationAndLifecycle.test.ts` |
| Strategy Lifecycle & Quant | Independent DEMO/LIVE flags, calibration metrics, cost stress tests | `server/strategies.ts`, `tests/authorizationAndLifecycle.test.ts` |
| PostgreSQL Schema | Transactional DDL with constraints, FKs, and append-only event ledgers | `server/db/schema.sql` |

## 18. Future macOS Migration Readiness Document

```mermaid
flowchart TB
  subgraph Shared Trading Core - Platform Agnostic TypeScript
    ORCH[ExecutionOrchestrator]
    RISK[RiskAndOmsEngine]
    POS[PositionSupervisionEngine]
    AUTH[AuthorizationService]
    STRAT[Strategies & Quant Engine]
    ATIE[ATIE & AIProviderRegistry]
    CAP[CapitalComAdapter]
  end
  WEB[Web UI - React 19 Vite] -->|REST + WS Bearer Token| ORCH
  MAC[Future Native macOS SwiftUI / Electron Client] -->|Local IPC / Localhost Loopback TLS + Keychain Token| ORCH
```

- **Decoupled Boundaries:** Zero React, DOM, `localStorage`, or browser API imports exist in `server/*.ts`.
- **macOS Keychain Mapping:** Replace file-backed `atheer-master.key` and `atheer-session.key` behind an injected `SecretProvider` adapter backed by macOS Security.framework Keychain Services.
- **Broker & AI Continuity:** `CapitalComAdapter` and `AIProvider` are pure Node/TS services portable into a macOS sidecar daemon (`launchd` / bundled Node runtime) or Swift XPC bridge without changing React/UI or trading rules.
