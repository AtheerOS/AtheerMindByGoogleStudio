---
lang: en-US
---

\begin{titlepage}
\thispagestyle{empty}
\centering
\vspace*{2.2cm}
{\Huge\bfseries ATHEER\par}
\vspace{0.35cm}
{\Huge\bfseries TRADING PRO\par}
\vspace{1.2cm}
{\LARGE\bfseries ENGINEERING VISION \& ARCHITECTURE\par}
\vspace{0.5cm}
{\large Native macOS Trading Workstation \textbar{} Capital.com Demo \& Live \textbar{} Full Instrument Universe\par}
\vspace{2.0cm}
{\Large\bfseries ATP-ARCH-001\par}
{\large Revision 1.1.0\par}
\vspace{0.7cm}
{\large Directive ATP-ENG-001\par}
{\large ACTIVE EXECUTION REQUIREMENT CORRECTION - ARCHITECTURE APPROVAL STATUS UNCHANGED\par}
\vfill
{\large Research baseline: 4 December 2026\par}
\vspace{0.4cm}
{\large CONFIDENTIAL - INTERNAL ENGINEERING STRATEGY\par}
\vspace*{1.0cm}
\end{titlepage}

\tableofcontents
\newpage

---

## Document control

| Field | Value |
|---|---|
| Document title | ATHEER Trading Pro - Engineering Vision & Architecture |
| Document ID | ATP-ARCH-001 |
| Parent directive | ATP-ENG-001 |
| Revision | 1.1.0 - Mandatory trading capability and execution invariant correction |
| Supersedes | ATP-ARCH-001 v1.0.0 as the active architecture instruction; v1.0.0 and v0.9 retained as superseded historical references |
| Status | **ACTIVE ENGINEERING REQUIREMENT CORRECTION**; full architecture remains subject to Project Owner baseline approval and implementation verification |
| Owner / approval authority | Project Owner |
| Responsible engineering role | Alex - Engineering design and technical review |
| Research date | 4 December 2026 |
| Authoritative format | Markdown (`.md`) maintained in Git |
| Distribution format | PDF generated directly from this Markdown source |
| Product target | Native macOS trading workstation; continuously running backend; Capital.com Demo and Live |
| Initial strategy reference instruments | Gold and oil CFDs, without limiting catalog coverage |

### Revision history

| Version | Date | Change | Status |
|---|---|---|---|
| 0.9 | 4 Dec 2026 | Initial proposed engineering vision and architecture. Established modular backend, market-data, risk, OMS, execution reconciliation, AI authority, governance and roadmap concepts. | SUPERSEDED — HISTORICAL REFERENCE ONLY — NOT AN ACTIVE ENGINEERING REQUIREMENT |
| 1.0.0 | 4 Dec 2026 | Corrected native macOS product architecture; full dynamic Capital.com instrument-universe support; asset-class/contract-type taxonomy; Demo and Live as first-class required environments; Live execution was included in product scope, but the roadmap and test wording still contained ambiguity later corrected by v1.1.0; native workstation UX; iMac toolchain compatibility; deeper strategy specifications; traceability, testing and assumptions registers. | SUPERSEDED — HISTORICAL REFERENCE ONLY — NOT AN ACTIVE ENGINEERING REQUIREMENT |
| 1.1.0 | 4 Dec 2026 | Establishes mandatory end-to-end active trading invariant; removes ambiguous read-only-only roadmap and implementation language; explicitly authorizes the complete broker order lifecycle through Demo and Live APIs under centralized risk and owner controls; separates AI/client component permissions from platform capabilities. | ACTIVE ENGINEERING REQUIREMENT CORRECTION; overall architecture approval still required |

### Status and interpretation

This revision records a binding product/engineering requirement correction. It is not proof that the application, broker adapter, risk engine, native UI, or deployment infrastructure has been implemented. No broker credentials were used to author this document. No live or demo order was placed. No performance, security, resilience, or broker contract test is claimed as passed. The trading-capability invariant below is active and mandatory immediately; the remaining target architecture stays proposed until its separate owner approval and verification gates are completed.

## Mandatory trading capability invariant — binding across the active baseline

> **“ATHEER Trading Pro MUST support the complete trading lifecycle, including actual BUY and SELL order submission and management through Capital.com DEMO and LIVE trading APIs, subject to centralized risk controls and explicit owner authorization.”**

This invariant is mandatory in product scope, requirements, architecture, implementation plans, UI specifications, broker integration, testing, release criteria and development instructions. No active document, backlog item, implementation guide, component contract or architecture decision may redefine ATHEER as a platform-level read-only system, exclude broker order submission, or prohibit authorized trading mutations as an architectural principle.

The invariant does **not** grant every component unrestricted broker access. It is implemented through least-privilege boundaries: the native app submits authenticated ATHEER trade commands; Strategy Runtime creates versioned trade intents; Central Risk Authority validates and reserves risk; OMS persists and manages order commands; the environment-pinned Execution Gateway/Broker Adapter performs authorized broker mutations. AI analytical services remain read-only and cannot invoke broker-write operations. Broker-authoritative facts (for example, offered leverage, contract specifications and account balances) are not owner-editable facts. These component/data permissions do not restrict the platform's end-to-end trading capability.

## Executive decision summary

The previous study had sound foundational concepts in market-data provenance, broker abstraction, deterministic risk authority, explicit order states, execution confirmation, reconciliation, AI containment, and incremental delivery. Those foundations are preserved. The following corrections are mandatory:

| Topic | Version 0.9 interpretation | Version 1.1.0 binding corrected position |
|---|---|---|
| Desktop UI | Proposed React/TypeScript/Vite web frontend (superseded) | Native macOS application built with SwiftUI and AppKit; no browser-based trading UI and no WebView as the primary workstation |
| Backend | Python modular backend and workers | Preserved. Backend is a separate, continuously running service platform and is not the desktop presentation layer |
| Execution continuity | Not sufficiently explicit that desktop and trading runtime must be independent | Broker connectivity, risk controls, OMS, monitoring and reconciliation run on managed always-on infrastructure; closing or sleeping the Mac cannot stop them |
| Instrument scope | Gold and oil were described as initial instruments, but catalogue handling needed stronger definition | Dynamic Capital.com instrument discovery and synchronization across all markets actually offered to the connected account, subject to status, eligibility and jurisdiction |
| Classification | Asset categories and product wrappers were insufficiently separated | Multi-dimensional Instrument Master: underlying asset class, instrument/contract type, underlying kind, market/region, quote/deal currency and broker-specific identifier are separate fields |
| Demo and Live | Live was described in a later controlled pilot, creating an ambiguity that could be read as deferring product capability | Demo and Live are both foundational product environments and share one validated lifecycle contract; Live code path is not optional or out of scope |
| Live operational readiness | Mixed with the question of whether Live belongs in scope | Separate gates: product capability is required; real-capital activation requires verified readiness and explicit owner authorization |
| macOS workstation | No native interface architecture | Native windows, menus, keyboard workflows, multi-window workspaces, chart surfaces, accessibility, native notifications and macOS security integration are specified |
| Technology versions | Some suggested versions could be interpreted as firm choices | Versions are candidate baselines only; final pins require compatibility verification and reproducible lockfiles |
| Development hardware | General compatibility was not tied to the audited iMac | The audited Intel/Ventura toolchain constraints are recorded with a concrete upgrade/build-host decision |
| Requirements assurance | Traceability principles existed but were not sufficiently tied to each new requirement | Requirement IDs map to modules, implementation work packages, tests and acceptance evidence |

### The product boundary

**ATHEER Trading Pro is a professional, native macOS automated trading workstation designed to connect to Capital.com, discover and manage its available financial instruments, analyze real-time market conditions, execute configurable algorithmic strategies, and manage the complete trading lifecycle across Demo and Live accounts through centralized risk management, broker integration, execution monitoring, and reconciliation.**

The native application is the operator's primary interface. It is not the broker adapter, strategy process, database, or execution authority. Those services operate independently on managed infrastructure. The workstation may close, restart, lose network access, or sleep without terminating server-side risk and trading services.

### Five non-negotiable architecture decisions

1. **Native macOS presentation:** SwiftUI as the main declarative UI framework, with AppKit for native windowing, menus, command handling, advanced table/chart surfaces and macOS-specific interaction. No React/Vite browser shell. No embedded web application as the core trading UI.
2. **Provider-neutral instrument domain:** Capital.com epics and API payloads are external identifiers and provider data, not the platform's primary domain model. Instrument and contract metadata are versioned and validated.
3. **Environment-isolated trading:** Demo and Live use immutable environment identity, fixed API host, environment-scoped credentials/session and independent runtime configuration. A UI toggle alone must never switch an active broker writer from Demo to Live.
4. **Centralized deterministic risk:** Manual and automated intents use the same risk authority. No actor, including AI or a strategy, can bypass hard limits or call the broker directly.
5. **Live is core scope; Live activation is gated:** The Live adapter, account model, execution lifecycle, risk checks, audit and reconciliation are engineered as foundational capabilities. Real-capital operation remains disabled until test evidence, operational controls and owner authorization are satisfied.

## 1. Product scope, assumptions and design principles

### 1.1 In-scope product capabilities

The complete target product includes:

- A native macOS trading workstation with multiple windows and configurable workspaces.
- Dynamic discovery, classification and management of all Capital.com markets actually returned and permitted for the selected account and jurisdiction.
- Real-time broker market data, historical candles, bid/ask semantics, market status and instrument specifications, with source and quality provenance.
- Optional licensed external market-reference feeds for exchange futures, exchange volume, order-book depth, macroeconomic data and news.
- Market intelligence, technical analytics, quantitative research, event-driven backtesting and forward validation.
- Versioned strategy definitions, compatibility rules, runtime control, signal lifecycle, conflict resolution and portfolio-aware allocation.
- Central risk authority for manual and automated trade intents.
- Broker account connectivity for Demo and Live, with separate identities and environment-pinned execution adapters.
- The complete order and position lifecycle: create, amend, cancel, close, confirm, monitor, reconcile and audit, subject to each instrument's broker-supported features.
- Portfolio/capital management, performance attribution, financing and transaction-cost analysis.
- AI-assisted interpretation and reporting under component-scoped read-only analytical permissions; this does not constrain broker execution by OMS/Execution Gateway.
- Notifications, health monitoring, incident management, audit, configuration governance, backup and recovery.

### 1.2 Out of scope for the initial implementation, not necessarily the long-term product

These items are not prerequisites for the initial reliable release, but the architecture must not make them impossible:

- Multi-broker routing beyond the Capital.com provider adapter.
- Multiple user tenants, managed accounts, public SaaS, copy trading or third-party signal distribution.
- Exchange-member connectivity, direct market access or exchange order-book access.
- High-frequency colocated trading or deterministic microsecond execution.
- Options valuation, futures clearing, custody, crypto-wallet operations or non-CFD execution unless separately specified.
- A dedicated iOS/iPadOS companion application.
- AI models directly authorizing risk or transmitting broker commands.

These boundaries are not a restriction on the Instrument Master representing additional asset classes. They are product capabilities governed by provider availability, legal rights, financial requirements and separate design approval.

### 1.3 Fundamental distinctions

| Concept | Meaning in ATHEER |
|---|---|
| Asset class | Economic/market category of the underlying: currencies, commodities, indices, shares/equities, ETFs, cryptoassets, bonds or other categories if supported |
| Underlying kind | Specific underlying form: FX pair, commodity, index, equity share, fund, cryptoasset, etc. |
| Instrument / product type | Tradable broker product offered against an underlying: CFD, rolling cash product, dated contract, share dealing instrument or another broker-defined product. These are not asset classes. |
| Broker market identifier | Capital.com `epic` or equivalent provider key, which may change or differ by account/environment |
| Canonical instrument ID | ATHEER-owned stable identifier used across data, strategy, orders and reporting |
| Market availability | Whether Capital.com returns the market and currently permits dealing for a specific account/environment |
| Strategy compatibility | Whether a particular immutable strategy version supports the instrument's data, contract semantics, session and dealing rules |
| Live operational readiness | Evidence that the system is safe and operationally approved for real capital; not the same as whether Live capability is included in product scope |

### 1.4 Engineering principles

- Financial correctness and broker truth before feature breadth.
- No synthetic data presented as broker or exchange data.
- Bid and ask are first-class values; do not replace them with a mid-price where execution-side semantics matter.
- Use decimal/fixed-point representations for prices, quantities, balances, fees and P&L where monetary correctness is required.
- UTC timestamps internally; preserve broker timestamps and original timezone/session context.
- Immutable identifiers and versioned specifications for instruments, strategies, policies and model outputs.
- Every state transition affecting capital is persisted and auditable.
- Fail closed for new exposure if quote freshness, account identity, risk state or broker state is uncertain.
- No retry of an ambiguous order submission until broker state is queried and reconciled.
- Manual trading is not a bypass: it passes the same pre-trade risk controls.
- AI is an analytical participant, not an execution principal.
- Build a modular monolith and separately runnable workers before introducing service sprawl.
- The desktop workstation is not the uptime boundary for the trading runtime.

## 2. Engineering impact assessment and revision report

### 2.1 Impact assessment

| Area | Change class | Architectural impact | Required follow-through |
|---|---|---|---|
| Product definition | Corrected | Replaces web-first assumption with native desktop and explicit Demo/Live product scope | Update PRD/SRS, diagrams, repository and acceptance tests |
| Desktop architecture | Major | SwiftUI/AppKit client; remove browser BFF/SPA as presentation | Native app target, Swift packages, local state, API/WS client, XCUITest |
| Backend deployment | Clarified | Backend remains modular and independently deployed; must remain active if Mac unavailable | Managed Linux deployment, health, alerts, supervised process lifecycle and recovery |
| Broker environments | Major | Separate Demo/Live configuration and broker writer identities | Environment binding, independent credential references, runtime isolation, wrong-environment tests |
| Instrument domain | Major | Introduces provider-neutral canonical IDs, multi-axis taxonomy, specification history and compatibility evaluation | Instrument Master schema, sync job, account eligibility, diff/review workflow |
| Market-data ingestion | Extended | Subscription capacity and account switch effects become explicit runtime constraints | Subscription scheduler, reconnect, backfill, data quality and account-scoped connection pool |
| Strategy execution | Extended | Strategy eligibility now depends on instrument and contract capabilities | Compatibility manifests and `ELIGIBLE/INELIGIBLE/UNKNOWN` evaluator |
| OMS/risk | Preserved and strengthened | Risk token binds environment/account/instrument version/quote and policy | Persisted intents, one-submit rule, confirmation and reconciliation tests |
| Native UX | Major | Replaces web responsive breakpoints with Mac-native windows, workspaces, tables, charts, menus and shortcuts | Screen specifications, native design system and accessibility work |
| Technology baseline | Corrected | React/Vite/Node removed from core UI; Swift/Apple frameworks added | Toolchain matrix, lockfiles, Xcode build matrix and signing decision |
| iMac compatibility | New | Intel Ventura machine cannot be assumed to host current Xcode 26 toolchain | Identify exact model, OS upgrade eligibility and viable build host |
| Testing | Extended | Native UI tests, broker contract tests, Demo workflow and Live readiness tests distinguished | Test IDs, environment-safe test data and evidence store |
| Governance | Extended | Traceability is mandatory for each critical requirement | Requirement IDs linked to module, work package, test and release evidence |
| Roadmap | Corrected | Development sequencing may not remove product-scope commitments | Milestone matrix explicitly retains native app, full catalogue, Demo and Live |

### 2.2 Section-by-section correction report

| v0.9 section | Action in v1.0.0 | Reason |
|---|---|---|
| Document control / executive summary | Replace status and decisions; add revision history | Version 1.0.0 is proposed, not approved; Live/native scope made explicit |
| 1. Product vision | Retain principles; correct product definition and system planes | Native macOS is the user-facing product |
| 2. Research benchmarks | Retain TradingView and DefibotX as references; limit UI-template influence | Browser template is not a native desktop architecture |
| 3. Functional modules | Preserve original `ATP-MOD-001..029`; add desktop client module and sharper boundaries | Preserve work while adding native layer and environment controls |
| 4. Application information architecture | Rewrite screen mapping for native macOS | Replace browser navigation assumptions with native menu/window/workspace model |
| 5. UI/UX | Rewrite responsive rules as macOS layout/accessibility/workspace rules | Native multi-window desktop behavior differs from responsive web design |
| 6. Market data / Capital.com | Expand instrument discovery, taxonomy, metadata versioning and environment separation | Full catalogue cannot be represented by a fixed XAU/oil list |
| 7. Quantitative research | Add implementation-oriented strategy specs and compatibility manifests | Strategies must define instrument capabilities and measurable validation |
| 8. AI | Preserve read-only model boundary and audit; reiterate no broker-write tools | Keeps analytical outputs separated from execution authority |
| 9. Technology | Replace web frontend; add native Apple stack and actual machine constraints | Technology must match native product and development hardware |
| 10. Security/resilience | Strengthen environment isolation, persistent execution continuity and live arming | Avoid Demo/Live confusion and desktop-dependent safety |
| 11. Data/event contracts | Add instrument taxonomy, strategy compatibility and environment-bound order command | Make data and execution interfaces explicit |
| 12. Verification | Add Swift/XCUITest and three distinct verification planes | Native and broker-specific evidence required |
| 13. Risks | Add Intel Mac toolchain, catalogue churn, environment cross-wiring and entitlement risks | New risks introduced by corrected scope |
| 14. Roadmap | Preserve full scope and build both environments through common adapters | Implementation order cannot redefine product requirements |
| 15. Documentation/governance | Add traceability and native build/release docs | Establish auditable delivery chain |
| 16. Owner decisions | Replace scope decisions with bounded operational/product decisions | Live scope is already required; owner decisions concern risk, readiness, eligibility and deployment |
| Appendices | Update execution state model, broker constraints and source record | Maintain internal consistency |

### 2.3 Continuity statement

The revision does not discard the following technically valid v0.9 decisions: modular monolith first; separately runnable workers; provider adapters; instrument master; market-data quality/provenance; historical replay; strategy registry and immutable versions; centralized risk authority; explicit OMS lifecycle; broker confirmation; reconciliation; audit; AI read-only permissions; event journaling; fail-closed safety; test pyramid; document register; protected Git workflow; and phased development. They remain the base architecture and are refined below.

## 3. Target architecture and system boundaries

### 3.1 Architecture overview

ATHEER consists of three principal execution domains:

1. **Native macOS workstation:** presentation, operator workflows, chart interaction, user intent creation, confirmation, configuration and monitoring.
2. **ATHEER backend and trading runtime:** authentication, canonical data, market data, instruments, analytics, strategies, risk, OMS, portfolio, audit, notifications and APIs.
3. **External systems:** Capital.com Demo and Live APIs, plus optional licensed data providers.

The native app does not connect directly to Capital.com trading endpoints. It communicates with ATHEER over authenticated TLS APIs and a real-time channel. The broker adapter is the only component permitted to submit broker mutations, and it accepts only a risk-approved command for the correct immutable account/environment.

![ATHEER logical system boundaries](atheer_v1_assets/system_context.png)

#### Mermaid source - logical system boundaries

```mermaid
flowchart LR
  OWNER[Project Owner] --> APP[Native macOS App\nSwiftUI + AppKit]
  APP --> API[Authenticated Platform API]
  RT[Realtime Gateway] --> APP
  API --> IM[Instrument Master]
  API --> MD[Market Data Gateway]
  API --> STRAT[Strategy Runtime]
  STRAT --> RISK[Central Risk Authority]
  RISK --> OMS[OMS + Execution Manager]
  OMS --> BROKER[Capital.com Adapter]
  BROKER <--> CAPITAL[Capital.com Demo / Live]
  MD <--> CAPITAL
  FEEDS[Licensed External Data] --> MD
  IM --> STORE[(PostgreSQL / Event Journal)]
  MD --> STORE
  STRAT --> STORE
  RISK --> STORE
  OMS --> STORE
  STORE --> API
```

### 3.2 Native macOS application boundary

The native app is an operator client, not a thin browser wrapper. It owns:

- Native window lifecycle, menus, toolbar, command routing, keyboard shortcuts, accessibility and window restoration.
- Workspaces, tabs, split views, docking/resizing behavior and local display preferences.
- Native quote tables, instrument explorer, order/position grids and chart rendering surfaces.
- User interaction workflows and clear Demo/Live environment presentation.
- Authenticated API and real-time subscriptions to the ATHEER backend.
- Local caches for non-authoritative presentation state and optional non-authoritative data snapshots used for presentation and diagnostics.

The app must not own or persist authoritative open-order state, risk authorization, broker credentials, strategy runtime state, or the only copy of the event journal. No unattended execution may depend on the Mac remaining awake.

### 3.3 Backend and service boundaries

| Boundary | Owns | Must not own |
|---|---|---|
| Platform API | User identity, request validation, command/query interface, authorization checks, rate limits | Direct market-data strategy decisions or broker execution logic |
| Instrument Master | Canonical instruments, provider IDs, taxonomy, spec versions, session/dealing metadata and eligibility | Price history or broker order state |
| Market Data Gateway | REST/WS connectors, subscription scheduler, quote normalization, data quality, replay feed | Trade authorization |
| Analytics/Feature Engine | Derived indicators, volatility, regime, features and context | Broker writes or policy overrides |
| Quant/Research | Dataset manifests, experiments, backtests, walk-forward and performance evaluation | Live order submission |
| Strategy Runtime | Immutable strategy versions, parameter sets, runtime state, signal generation, trade intent creation and delivery to OMS through authenticated internal contracts | Final risk approval or direct broker transport |
| Risk Authority | Pre-trade authorization, exposure calculation, hard limits, kill/disable decisions | Direct broker transport |
| OMS/Execution Manager | Command persistence, idempotency reference, broker request orchestration, confirmation, order state machine and reconciliation | Strategy selection or risk policy editing |
| Capital.com Adapter | Broker authentication/session, environment-pinned API, schema mapping and error normalization | App/UI state or strategy logic |
| Portfolio/Accounting | Broker-confirmed balance, order/position lifecycle projections, fees, financing and P&L | Treating an unconfirmed command as executed |
| Audit/Operations | Immutable audit, metrics, logs, traces, health, incident record and emergency control state | Editing historical execution facts |
| AI Intelligence | Evidence retrieval, narrative, event/context synthesis, analytical proposals | Broker credentials, order endpoints, risk-policy mutation or trade activation |

### 3.4 Deployment separation

Backend market data, risk, execution and reconciliation services must run on continuously available managed Linux infrastructure. The Mac can be powered down without stopping them. The initial deployment may be a single secured Linux host or managed compute environment with process separation; high availability is introduced when reliability targets, risk and cost justify it. A production deployment must not rely on a developer workstation, interactive terminal, open Xcode session, or local Docker Desktop.

![Deployment separation](atheer_v1_assets/deployment.png)

#### Mermaid source - deployment separation

```mermaid
flowchart LR
  subgraph MAC[Operator Mac]
    APP[Native SwiftUI / AppKit]
    KC[macOS Keychain\nATHEER app session only]
    APP <--> KC
  end
  subgraph HOST[Managed Linux runtime - always on]
    API[API + Realtime Gateway]
    CORE[Instrument / Data / Strategy / Risk / OMS]
    DEMO[Demo worker - fixed Demo endpoint]
    LIVE[Live worker - fixed Live endpoint\nOwner gated]
    DB[(PostgreSQL + event journal)]
    API <--> CORE
    CORE --> DEMO
    CORE --> LIVE
    CORE <--> DB
  end
  APP <--> API
  DEMO <--> CAPITAL[Capital.com Demo API]
  LIVE <--> LIVEAPI[Capital.com Live API]
```

### 3.5 Architecture style

**Recommendation: modular monolith with separately runnable worker processes and strict module contracts.** The first production system should not be decomposed into many separately deployed microservices without a measured reason. A single repository can contain domain packages and multiple process entry points (API, market-data worker, strategy worker, execution worker, research worker). The execution worker is separated operationally from API/UI processes and granted broker-write credentials only for its specific environment.

Use a transactional outbox for durable domain events. Use PostgreSQL as system of record. Use Redis only for ephemeral cache/locks/rate limiting when justified. Introduce NATS JetStream (or another durable event bus) when separate workers or throughput need it; do not introduce Kafka solely for fashion. Each message has an event ID, schema version, event time, correlation ID, causation ID, account/environment scope and provenance.

### 3.6 Control plane and data plane

- **Control plane:** identity, account selection, instrument catalogue, configuration, strategy versions, risk policy, activation state, command approval, deployment status and operational controls.
- **Data plane:** quotes, candles, derived features, signals, intents, order states, positions, market events and performance metrics.

Configuration mutations require authorization, schema validation, versioning, audit and (for high-impact controls) step-up authentication or owner confirmation. The data plane cannot infer authorization from a UI label.

## 4. Capital.com integration and complete instrument universe

### 4.1 Official API capability baseline

The public Capital.com Open API documentation reviewed on 4 December 2026 describes REST and WebSocket APIs for market search/discovery, market details, price history, real-time price streaming, accounts, open positions, working orders and deal confirmations. The API documentation provides Demo and Live hosts. It describes the API as covering markets available on the Capital.com platform. These published capabilities do not mean every market is available to every account, jurisdiction or user, and they do not replace account-specific contract tests.

| Capability | Documented interface / behavior | ATHEER treatment |
|---|---|---|
| Environment endpoints | Separate Demo and Live API base hosts | Immutable environment configuration; never a UI-only toggle |
| API session | `POST /session`, `CST` and `X-SECURITY-TOKEN` response headers | Session manager keeps tokens server-side and records expiry/refresh state |
| Account list / active account | `GET /accounts`, `GET /session`, `PUT /session` | Resolve account identity and verify environment before any command |
| Account preferences | `GET /accounts/preferences` | Capture account-level hedging/leverage settings if returned |
| Market catalogue | `GET /markets`, optional `searchTerm`; market-navigation endpoints | Full catalogue sync plus category browsing; preserve pagination/limit behavior only as verified |
| Market detail | `GET /markets/{epic}` | Fetch and version instrument specifications per epic |
| Historical prices | Price-history endpoint with resolution/range | Normalize candle side, timestamps, gaps and returned volume field |
| Streaming prices | WebSocket subscriptions; documentation states a maximum of 40 epic subscriptions per subscription set | Central subscription scheduler, batching and priority management |
| Orders / positions | Create, query, amend/cancel where supported, confirm, close and reconcile endpoints | Central OMS maps only explicitly supported commands for each instrument |
| Deal confirmation | `GET /confirms/{dealReference}` after submit | A successful HTTP response is not final execution truth; confirmation and reconciliation required |
| Volume field | Historical response examples include `lastTradedVolume` | Semantics remain unconfirmed; do not label as consolidated exchange volume |
| Level II order book | No public Level II order-book API endpoint identified in the reviewed specification | Do not draw a broker depth ladder without independently verified data source |

### 4.2 Authentication and account session

The published API uses API-key-based session creation, with an API password/key workflow and 2FA requirement for API-key creation described by Capital.com. The session response includes `CST` and `X-SECURITY-TOKEN`. The docs describe session validity relative to last use and require the tokens on subsequent authenticated requests. The exact lifecycle must be verified against the current deployed API and selected account.

Engineering controls:

1. Capital.com secrets are stored in a server-side secrets manager; they are never embedded in the native application, repository, issue tracker, crash report or client log.
2. The desktop app authenticates to ATHEER, not directly to Capital.com.
3. Each broker environment has a fixed API host and service identity. The environment is part of every account, instrument eligibility decision, order intent, risk token, broker request and audit event.
4. Before reading account data, the adapter validates host, authenticated session, selected account identifier and account currency. Before any write, it repeats environment/account binding checks.
5. Account switching is an explicit controlled command, not an untrusted free-form account ID. It invalidates affected WebSocket sessions, reloads the correct account, and re-establishes subscriptions before trading is re-enabled.
6. Token refresh/re-authentication must not create concurrent ambiguous write sessions. An expired session blocks new writes until identity and account state are revalidated.

### 4.3 Dynamic market catalogue synchronization

The Instrument Master is provider-neutral. It must not hardcode a fixed list of XAUUSD and oil epic names, or assume that current provider naming remains stable.

**Discovery workflow:**

1. Connect to a pinned environment and retrieve the authenticated account context.
2. Pull the market catalogue using `GET /markets` and traverse documented market-navigation/category interfaces. Use `searchTerm` for incremental search. Do not assume undocumented pagination or incremental-cursor behavior.
3. Store the raw broker response, request timestamp, response timestamp, environment, account scope and schema version for provenance.
4. Normalize provider identifiers and broker metadata into ATHEER canonical fields. Keep Capital.com `epic` as an external mapping, not the canonical ID.
5. Query market details for candidate instruments and update dealing rules, status, quote currency, session and available cost fields.
6. Create immutable specification snapshots; compute a semantic diff from the preceding version.
7. Evaluate eligibility for the current account and environment. An inactive, restricted, stale or incompletely specified instrument is not automatically tradable.
8. Emit catalogue-created, catalogue-updated, eligibility-changed, market-status-changed and material-spec-change events.
9. Refresh watched/active instruments more frequently than the entire catalogue. Run periodic full reconciliation and on-demand refresh before activation or order creation.
10. If tick size, lot size, min deal size, stop bounds, contract size, expiry or other trading-critical metadata changes, suspend affected strategies until a compatibility re-evaluation passes.

### 4.4 Instrument taxonomy and canonical schema

| Dimension | Example field | Examples / rule |
|---|---|---|
| Canonical ID | `instrument_id` | ATHEER UUID; stable across providers where economic equivalence is established |
| Provider mapping | `provider`, `broker_epic`, `provider_symbol` | `CAPITAL_COM`, epic value, provider-returned symbol |
| Asset class | `asset_class` | `CURRENCY`, `COMMODITY`, `INDEX`, `EQUITY`, `ETF`, `CRYPTO`, `BOND`, `OTHER` |
| Underlying kind | `underlying_kind` | FX pair, precious metal, energy commodity, equity share, benchmark index, ETF, cryptoasset |
| Contract/product type | `contract_type` | `CFD`, rolling cash CFD, dated CFD, share dealing or another provider-defined type; do not infer from asset class |
| Market/region | `market_region`, `country`, `exchange_reference` | US, UK, EU, global or provider-defined region; exchange only if actually applicable |
| Currencies | `base_currency`, `quote_currency`, `profit_currency`, `margin_currency` | nullable when broker metadata does not provide it; currency conversion is versioned |
| Contract rules | `lot_size`, `contract_size`, `tick_size`, `pip_position`, `min_size`, `size_increment` | Use broker values and units; store original raw fields |
| Execution capabilities | `supports_market`, `supports_limit`, `supports_stop`, `supports_sl`, `supports_tp`, `supports_partial_close` | Per instrument and account; unknown is not true |
| Session | `session_calendar_id`, `timezone`, `trading_hours`, `holiday_calendar` | Versioned schedule and session state |
| Costs | `spread_model`, `commission`, `financing`, `guaranteed_stop_cost`, `currency_conversion_cost` | Store only fields supported by provider/licensed source; identify how calculated |
| Status | `market_status`, `account_eligibility`, `last_verified_at` | Open/closed/close-only/suspended/unknown as normalized state with provider raw status retained |
| Provenance | `source_timestamp`, `ingested_at`, `spec_version`, `raw_payload_hash` | Required for reproducibility and audit |

Asset class describes the economic underlying. `CFD` describes the product/contract wrapper. A commodity CFD is both a commodity exposure and a CFD contract; these dimensions must never be a single enum.

### 4.5 Strategy compatibility evaluator

Each strategy version declares a machine-readable compatibility manifest. Minimum fields:

- Supported asset classes and contract types.
- Allowed instrument/underlying kinds, if narrower.
- Minimum historical lookback and bar resolutions.
- Required data fields (bid/ask, OHLC side, valid volume type, sessions, calendar, external feed, etc.).
- Maximum quote age and permitted gap rate.
- Session/timezone assumptions and excluded time windows.
- Required order types and broker capabilities (SL/TP, stop distance, partial close, hedging/netting behavior).
- Price precision, lot size, tick size and position sizing model support.
- Allowed account mode and broker provider.
- Minimum backtest and forward evidence requirements.

The evaluator returns one of `ELIGIBLE`, `INELIGIBLE`, or `UNKNOWN`, with explicit reason codes. `UNKNOWN` is a hard block for automated entry. The result is versioned against both `strategy_version` and `instrument_spec_version` and re-evaluated whenever either changes.

![Dynamic instrument workflow](atheer_v1_assets/instrument_pipeline.png)

#### Mermaid source - compatibility evaluation

```mermaid
flowchart TD
  A[Capital.com /markets and navigation] --> B[Fetch per-market details]
  B --> C[Normalize provider IDs and taxonomy]
  C --> D[Version contract / dealing specification]
  D --> E[Resolve account and environment eligibility]
  E --> F[Evaluate strategy compatibility]
  F --> G{All required data and rules known?}
  G -->|yes| H[ELIGIBLE - versioned binding]
  G -->|no / restricted / stale| I[INELIGIBLE or UNKNOWN - block automation]
```

### 4.6 Market data limits and interpretation

Capital.com documents a maximum of 40 instruments per WebSocket subscription set. The API also publishes general request-rate limits and tighter limits for order/position creation. These are engineering inputs, not mere documentation trivia. Implement a shared broker-level token bucket and priority queue; do not independently rate-limit each UI panel or strategy worker.

The reviewed documentation examples contain `lastTradedVolume`, but no sufficiently precise definition of whether that field is total market volume, a broker-side last-trade quantity, a CFD-specific measure or something else. The field remains `VOLUME_UNCLASSIFIED` until the broker confirms definition, unit, coverage, update method and whether it is comparable across instruments. Capital.com client sentiment is not bid/ask market depth and is not an order-book substitute.

No public Level II order-book endpoint was identified in the reviewed Open API specification. A depth or ladder panel must be hidden unless an approved independent feed exists and its venue, instrument mapping, timestamp and licensing are visible. Futures volume/depth may be used as a separate reference only where contract mapping and licensing permit it; it must not be relabeled as CFD order book.

### 4.7 Capital adapter error and recovery policy

| Condition | Required behavior |
|---|---|
| 401/expired session | Stop writes; re-authenticate; re-fetch active account; resume only after identity check |
| 403/account or market restriction | Mark capability unavailable; do not retry indefinitely; surface reason |
| 429/rate limit | Central scheduler applies backoff and jitter; preserve command identity; do not duplicate writes |
| 5xx/network timeout during read | Retry with bounded policy and deduplication; quote freshness must remain visible |
| Timeout during order create | Mark intent `UNKNOWN`; do not blindly resubmit; query confirmation/deals/positions and reconcile |
| WebSocket disconnect | Mark feed degraded/stale, reconnect, resubscribe prioritized epics and backfill missed candles where possible |
| Active account switch | Cancel/close previous subscriptions, validate account context, rebuild subscriptions, block trading during transition |
| Missing or changed instrument details | Mark spec `UNKNOWN` or `REVIEW_REQUIRED`; suspend strategy eligibility |
| Unsupported SL/TP/order type | Reject command before broker call; explain instrument-specific unsupported capability |

## 5. Native macOS application architecture

### 5.1 Technology decision

The product is a native Mac application, not a browser application. Recommended UI stack:

| Layer | Recommendation | Purpose and boundary |
|---|---|---|
| Primary UI | SwiftUI | Native scenes, app navigation, controls, forms, settings, dashboards and compositional layouts |
| Native integration | AppKit | NSWindow/NSWindowController behavior where needed, commands/menus, advanced table controls, accessibility, native toolbars and specialist views |
| Chart rendering | AppKit/Core Graphics/Core Animation custom chart surface | Native high-density candlestick/line/volume/indicator rendering; no HTML chart embedded as the primary chart |
| Optional GPU | Metal/MetalKit only after profiling | Accelerated rendering for workloads where measured CPU/latency proves necessary; not a first milestone dependency |
| Networking | URLSession, URLSessionWebSocketTask | Authenticated HTTPS API and real-time event transport |
| Concurrency | Swift concurrency (async/await, actors) | UI-safe data pipelines, subscription state and structured concurrency |
| Local security | macOS Keychain | ATHEER user session credentials/refresh token where appropriate; not Capital.com API secrets |
| Local persistence | SwiftData/Core Data or SQLite only for workspace/preferences and bounded read cache | No local authoritative order, position or risk ledger |
| Tests | Swift Testing/XCTest and XCUITest | Domain, client integration, UI and accessibility verification |
| Distribution | Signed/notarized macOS app | Developer ID signing, hardened runtime and notarization as applicable |

The native chart engine must be purpose-built around the canonical data contract. TradingView Lightweight Charts is JavaScript-based and not a native chart subsystem. TradingView Advanced Charts is subject to access, licensing and redistribution conditions and is not the selected native rendering foundation. TradingView may remain an external visual benchmark, not an assumed internal runtime.

### 5.2 Native application module structure

Suggested Swift package/app structure:

```text
ATHEERTradingPro/
  App/                    # SwiftUI App, scenes, lifecycle
  AppKitBridge/           # Native windows, commands, menus, specialist views
  DesignSystem/           # Tokens, controls, typography, themes
  Navigation/             # Sidebar, command palette, route model
  Workspaces/             # Saved layouts, tabs, split panes
  MarketWatch/            # Watchlists, quotes, filters
  InstrumentExplorer/     # Search, categories, specs, eligibility
  Charts/                 # Native renderer, indicators, drawing overlays
  Trading/                # Manual intents, order ticket, account context
  Strategies/             # Strategy catalogue and activation workflows
  Signals/                # Signal review and lifecycle
  Risk/                   # Exposure, limits, warnings and authorization state
  OrdersPositions/        # Broker-confirmed orders and positions
  Portfolio/              # Account and performance read models
  Intelligence/            # Calendar, news context, AI analysis
  Operations/              # Health, incidents, audit, diagnostics
  APIClient/               # REST client, DTOs, auth/session
  RealtimeClient/          # WebSocket connection, event routing
  LocalState/              # Preferences and non-authoritative cache
  Security/                 # Keychain integration, secure app session
  Tests/                    # Unit, integration and UI tests
```

Backend domains remain separate packages/processes; the Swift app must not import backend domain implementation or duplicate financial decision logic. It consumes versioned API contracts and read models.

### 5.3 Client/backend interaction contract

- Queries use REST endpoints for snapshots, search, history, configuration and reporting.
- Commands use authenticated endpoints with explicit `command_id`, `request_id`, expected environment/account, expected instrument-spec version and optimistic concurrency where relevant.
- Streaming uses WebSocket for quote updates, system state, signal updates, order transitions, positions, alerts and configuration events.
- All events are versioned and carry `event_id`, `occurred_at`, `published_at`, `correlation_id`, scope/environment, source and quality state as relevant.
- The app maintains a bounded in-memory projection. On reconnect it requests a server snapshot plus cursor-based event replay or a full refresh; it does not assume no events were missed.
- UI buttons reflect server authorization and capability state, but the backend revalidates every command. A disabled visual control is not a security boundary.

### 5.4 macOS native UX principles

- Native menu bar, menu commands, keyboard shortcuts, toolbars and standard macOS window semantics.
- Multiple windows and saved workspaces for charts, monitoring, research and operations.
- Sidebar navigation plus command search; no browser URL bar or page reload navigation.
- Dense data grids with stable sort, filters, row selection, context menus, column visibility and keyboard traversal.
- Clear semantic labels: `DEMO`, `LIVE`, `STALE`, `DEGRADED`, `UNKNOWN`, `RISK BLOCKED`, `ORDER UNKNOWN`.
- High-contrast positive/negative/neutral values; color is never the only representation of status.
- Dark and light themes, VoiceOver labels, dynamic text where appropriate, focus order, keyboard reachability and reduced-motion behavior.
- Confirmation surfaces for high-impact actions with account, environment, instrument, side, size, order type, estimated cost and risk outcome visible.

### 5.5 Principal native screens and backend mapping

| Screen / workspace | Primary functions | Backend domains | Required degraded/failure behavior |
|---|---|---|---|
| Overview dashboard | Account summary, health, open exposure, active strategy and signal summary, critical alerts | Portfolio, risk, strategy, OMS, operations, notifications | Show per-tile age/source; never show stale value as current |
| Trading workspace | Resizable multi-panel quote/chart/order/positions/signal layout | Realtime gateway, chart data, OMS, positions, workspace service | Persist panel state; stale quotes block entry; account/environment label pinned |
| Market Watch | Quotes, spread, change, market status, custom watchlists | Instrument Master, market data, watchlist service | Missing bid/ask explicitly unknown; highlight delayed or disconnected feed |
| Instrument Explorer | Full market catalogue, category tree, search, filters, specifications | Instrument Master, Capital adapter, eligibility evaluator | Display last sync; unknown eligibility cannot be selected for automated strategy |
| Instrument Detail | Epic mapping, contract rules, session, costs, strategy eligibility | Instrument Master, portfolio/risk, market data | Spec version + last verified visible; material change shows review flag |
| Advanced Charts | Candles, bid/ask, timeframes, overlays, drawing and trade markers | Market data, history, feature engine, local chart state | Gap markers; no synthetic depth; source/timezone/price-side selector |
| Market Intelligence | Trend/regime/volatility/correlation and event context | Analytics, calendar, external data adapters | Each observation labeled source and timestamp |
| Economic Calendar | Event time, importance, affected markets and actual/forecast/previous where licensed | Calendar provider, instrument mapping, notifications | Provider failures/delays clearly labeled; no fabricated consensus |
| AI Intelligence | Evidence-grounded narratives, scenarios and post-trade explanations | AI orchestrator, model registry, scoped read models | Show inputs, data age, model/version, uncertainties; suggestions only |
| Quant Lab | Dataset selection, point-in-time features, notebook/job reports | Historical data, research jobs, feature store | Data provenance and survivorship notes visible |
| Backtests | Equity, trade list, drawdown, costs, slippage and walk-forward report | Backtest engine, strategy registry, cost model | Results marked simulated; assumptions and split visible |
| Strategy Catalog | Version, parameters, allowed instruments/accounts, validation status | Strategy registry, compatibility evaluator, model governance | Unvalidated version cannot be activated |
| Strategy Editor | Parameters, version diff, config validation and approval | Strategy registry, configuration governance | Draft separate from immutable released version |
| Signals Center | Direction, trigger, expiry, confidence evidence, validation and status | Strategy runtime, signal service, risk context | Expired/invalid signals cannot be executed |
| Risk Cockpit | Risk per trade, aggregate risk, margin reserve, daily loss/drawdown and kill state | Central Risk Authority, portfolio, account data | Risk service unavailable = block new entries |
| Order & Execution Monitor | Submitted/confirmed/rejected/partial/unknown orders and broker responses | OMS, Capital adapter, reconciliation | Unknown state highlighted; no duplicate retry command |
| Positions | Broker-confirmed positions, entry/current side prices, SL/TP, P&L, close workflows | Position/portfolio, market data, OMS | Last broker reconcile timestamp; state mismatch triggers incident |
| Portfolio & Capital | Balance, equity, available margin, utilization and allocation | Portfolio/account service | Separate broker facts from derived/estimated fields |
| Broker Accounts | Demo and Live account list, environment label, active account and connection status | Identity, broker connectivity, secret references | Environment cannot be switched silently; mismatch blocks writes |
| Notifications | Trading, position, order, risk, strategy and system alerts | Notification service, event bus | Delivery state and acknowledgement captured |
| System Health | Service/stream health, API latency, data age, queue depth and clock drift | Observability and operations | Show unavailable telemetry as unknown, not green |
| Incident Center | Incident, severity, timeline, resolution and postmortem | Incident management, audit, operations | Critical incident can disable new exposure |
| Audit History | Actor, command, account, environment, risk decision, broker confirmation and change history | Audit/governance store | Append-only view; corrections as compensating events |
| Settings / Security | Workspace, notifications, risk-policy view, account security and app preferences | Configuration governance, identity, policy | Sensitive policy change requires re-auth and audit |

### 5.6 Order ticket and account-context workflow

Every manual order ticket must show a persistent environment/account identity bar. The ticket displays the exact broker instrument and current specification version, quote side/time, spread, size unit, estimated initial margin/costs where available, attached stop/target, and risk check outcome. The Submit button sends a proposal to the central risk endpoint; the user cannot bypass the response. The final confirmation surface repeats critical values and requires a deliberate action. The server then persists and routes an approved command.

A Live ticket must remain visually and behaviorally distinct from Demo. Live arming does not relax risk policy. If the account, environment or active API session changes while the ticket is open, the ticket becomes invalid and must be recalculated.

## 6. Instrument, strategy and account compatibility model

### 6.1 Canonical instrument records

Instrument data is represented as a stable identity plus versioned provider snapshots. Suggested entities:

- `Instrument`: canonical ID, asset class, underlying kind, display name, normalized symbol, region and lifecycle state.
- `ProviderInstrumentMapping`: provider ID, epic/symbol, market node, account/environment scope, first/last seen and mapping state.
- `InstrumentSpecVersion`: immutable version, raw and normalized payload, tick/lot/dealing rules, currencies, sessions, costs and effective timestamps.
- `InstrumentAccountEligibility`: account/environment-specific market availability, permissions and restrictions.
- `InstrumentDataCapability`: supported quote, candle, volume, stream, history and order feature availability, each with source and verification state.
- `StrategyInstrumentEligibility`: strategy version, instrument spec version, account environment, evaluator result and reasons.

### 6.2 Data quality and tradability state

Market data and metadata quality are separate. A market might be available for trading while its quote feed is stale; a quote may be current while dealing status is closed; a market can exist in the catalogue but not be eligible for an account. The state model must not collapse these to one boolean.

Minimum normalized states:

- Catalogue: `DISCOVERED`, `ACTIVE`, `REMOVED`, `UNAVAILABLE`, `UNKNOWN`.
- Market status: `TRADEABLE`, `CLOSE_ONLY`, `CLOSED`, `SUSPENDED`, `UNKNOWN`.
- Account eligibility: `ELIGIBLE`, `RESTRICTED`, `NOT_AVAILABLE`, `UNKNOWN`.
- Data quality: `VALID`, `STALE`, `GAP`, `OUT_OF_ORDER`, `INVALID`, `UNKNOWN`.
- Strategy compatibility: `ELIGIBLE`, `INELIGIBLE`, `UNKNOWN`.

A strategy may submit an entry only when every required dimension is valid and fresh for that strategy's declared limits.

### 6.3 Strategy runtime manifest

An immutable strategy release includes:

```yaml
strategy_id: ATP-STRAT-GENERIC-001
version: 1.0.0
runtime_api: 1
compatibility:
  providers: [CAPITAL_COM]
  environments: [DEMO, LIVE]
  asset_classes: [COMMODITY]
  contract_types: [CFD]
  minimum_resolution: MINUTE_5
  required_data: [bid, ask, ohlc_bid, ohlc_ask]
  maximum_quote_age_ms: <approved-and-tested-value>
  require_volume: false
  order_capabilities: [MARKET, STOP_LOSS]
risk_profile:
  sizing_model: FIXED_FRACTIONAL_RISK
  maximum_risk_fraction: <owner-approved-policy-reference>
  stop_required: true
parameters:
  lookback: 20
  atr_period: 14
```

This is illustrative schema, not an approved strategy configuration or financial limit. Strategy config values are type-checked, bounded, versioned and linked to backtest evidence. The strategy process proposes a signal and a trade intent; only the central risk engine decides whether the intent can become an approved command.

## 7. Quantitative research and algorithmic strategy specifications

### 7.1 Research-to-production lifecycle

1. Discover and version source data.
2. Build point-in-time dataset and feature definitions.
3. Form a falsifiable hypothesis.
4. Implement a deterministic strategy with typed parameters.
5. Run unit/property tests for indicators, timing and state transitions.
6. Backtest with realistic side-specific pricing and costs.
7. Use chronological train/validation/test splits and rolling walk-forward.
8. Perform parameter sensitivity, regime and instrument compatibility analysis.
9. Validate with paper/simulation replay.
10. Forward-test in Demo; record intended vs broker execution, slippage and rejects.
11. Publish an immutable strategy release with evidence.
12. Activate only on compatible instrument/account with risk policy authorization.

### 7.2 Core formula and execution assumptions

For a long exposure, entry is priced from the offer/ask side and exit valuation from the bid side; for a short exposure, entry is from bid and exit from offer. If the broker provides an executable quote with a different naming convention, the adapter must map and test the side semantics explicitly.

For a fixed-fractional risk model:

- Account equity: `E` in account currency.
- Approved fractional risk: `r` (owner-controlled policy; not a hardcoded strategy constant).
- Maximum cash risk: `R = E × r`.
- Stop distance: `D` in quote-price units.
- Instrument point value in account currency per size unit per price unit: `V`.
- Estimated variable costs per size unit: `C` (spread, commission, expected slippage and any relevant conversion/funding allowance for the holding horizon).
- Raw quantity: `Q_raw = R / (D × V + C)`.
- Actual quantity: `Q = floor_to_broker_increment(Q_raw)`, then bounded by minimum/maximum deal size, margin, exposure, leverage, instrument and portfolio limits.

Reject the trade if the calculated quantity is below broker minimum, if a required conversion rate is unavailable/stale, if point value is not verified, if stop rules cannot be satisfied or if the resulting position violates any hard cap. Do not round quantity upward to force a minimum trade.

The broker's stop distance, price precision, min/max size and order type support are instrument-specific. A stop-loss is a requested risk control, not a guaranteed maximum loss in gap/fast-market conditions unless a broker-guaranteed stop feature is specifically supported and priced.

### 7.3 Strategy candidate A - gold trend / range breakout

**Purpose:** Capture directional expansion from a defined consolidation or channel break. Initial research reference: a liquid gold CFD selected by the active Capital.com catalogue and account eligibility. Do not hardcode an epic.

**Hypothesis:** When higher-timeframe direction and volatility regime support an expansion, a confirmed close beyond a prior rolling price channel may produce a positive net expectancy after spread, slippage and financing. This is a research hypothesis, not a claim of profitability.

| Specification | Proposed definition |
|---|---|
| Inputs | Bid/ask ticks; time-aligned OHLC bars; session calendar; quote freshness; instrument tick/lot spec; costs; optional macro event blackout |
| Timeframes | Candidate signal bars 5m/15m; context 1h/4h; validate each combination out of sample |
| Channel | `Upper_t = max(High[t-N .. t-1])`; `Lower_t = min(Low[t-N .. t-1])`; candidate `N` in parameter set, e.g. 20 or 55 |
| Volatility | `ATR_t = ATR(n)` with `n` candidate 14; use only completed bars for decisions |
| Trend filter | EMA fast/slow alignment and/or ADX regime filter; parameters versioned and sensitivity-tested |
| Long trigger | Completed close above `Upper_t`, trend filter bullish, quote/market status valid, spread and event gates pass |
| Short trigger | Completed close below `Lower_t`, trend filter bearish, quote/market status valid, spread and event gates pass |
| Entry | Next executable quote after signal; backtest must not fill at the signal close unless execution evidence justifies it |
| Initial stop | Candidate distance `k × ATR`, e.g. `k` in [1.5, 2.5] for research sweep; must satisfy broker minimum stop bounds |
| Exit | Channel exit, opposite regime, ATR trailing stop or predefined R-multiple; compare variants separately and avoid post-hoc selection |
| Position sizing | Generic fixed-fractional risk formula above, with currency conversion and margin caps |
| Regime exclusion | Low-liquidity session, stale feed, wide spread, market suspension, severe event window or low-quality bars |
| Invalidation | Missing bars, incomplete candle, mismatched symbol/spec version, unknown tick value, no valid stop or stale price |
| Validation | Side-aware quote replay; spread/slippage/funding; walk-forward; parameter stability; trade count; cost sensitivity; regime breakdown |

### 7.4 Strategy candidate B - gold mean reversion

**Purpose:** Test reversion to a rolling central tendency in a demonstrably range-bound, liquid market. It must not operate during directional expansion merely because price appears statistically extended.

| Specification | Proposed definition |
|---|---|
| Inputs | Bid/ask OHLC, validated session data, spread, ATR, rolling mean and standard deviation |
| Feature | `z_t = (P_t - μ_t) / σ_t`, where `μ` and `σ` are rolling estimates computed only from prior/completed observations; alternative Bollinger envelope can be separately versioned |
| Regime gate | ADX below a research-defined threshold and ATR percentile below a configurable ceiling; thresholds calibrated on training data and frozen before test |
| Long entry | Completed-bar `z_t` below negative entry threshold; regime gate true; price has not invalidated the range; spread gate passes |
| Short entry | Completed-bar `z_t` above positive entry threshold under same conditions |
| Exit | Mean reversion toward `z=0` or a specified inner band; hard stop outside range or ATR multiple; max holding horizon |
| Prohibited behavior | No martingale, grid averaging, unlimited scale-in or widening stops to avoid loss |
| Sizing | Same centralized cash-risk sizing; aggregate correlated exposure included |
| Suspension | Trend regime, spread shock, major event window, stale data, instrument spec change or repeated regime-flip uncertainty |
| Validation | Include outlier and trend stress tests; measure tail loss, worst excursion, time-in-market and costs; verify no look-ahead in rolling statistics |

### 7.5 Strategy candidate C - oil volatility compression breakout

**Purpose:** Research a volatility-expansion setup in an oil CFD. The candidate is not assumed to track a particular WTI/Brent futures contract; mapping must use the actual provider instrument specification and reference feed mapping if any.

| Specification | Proposed definition |
|---|---|
| Inputs | Broker bid/ask OHLC, ATR, Bollinger bandwidth or rolling range, session calendar, instrument rules, optional EIA event metadata |
| Compression feature | `BW_t = (UpperBand_t - LowerBand_t) / MiddleBand_t`; compute rolling percentile using point-in-time historical observations |
| Trigger | Compression percentile below configured threshold, followed by completed close beyond N-bar high/low and valid quote/spread |
| Direction | Long above upper channel; short below lower channel; optional higher-timeframe trend alignment is independently evaluated |
| Stop | Candidate ATR-based distance and/or return inside broken range; broker stop minimum validated |
| Exit | Chandelier/ATR trailing stop, channel return or time stop; separately evaluated release variants |
| Event control | EIA release blackout only if official release calendar and timestamp are synchronized. A later event-surprise strategy additionally requires licensed consensus data and historical consensus vintages; never infer surprise from actual release alone |
| Costs | Explicit spread, slippage, financing, conversion and event-gap stress; test larger-than-normal slippage around announcements |
| Invalidation | Unsupported order type, no verified contract point value, unavailable quote side, stale session or ambiguous underlier mapping |
| Validation | Walk-forward across market regimes, inventory-release days vs non-event days, gap stress and slippage sensitivity |

### 7.6 Strategy candidate D - event-conditioned post-release confirmation (later research)

This is a later candidate, not a first-release dependency. A signal must not be generated from an unverified consensus value or a stale calendar. If a licensed provider supplies actual, consensus and prior values with publication timestamps and historical vintages, an event surprise feature may be computed as `(actual - consensus) / historical_std_surprise`, with the surprise distribution calculated only from prior events. The trade must still wait for broker-price confirmation and pass ordinary risk, spread, session and event-volatility controls. This candidate remains disabled until data licensing, vintage integrity and reproducibility are verified.

### 7.7 Strategy conflict resolution and portfolio allocation

Strategies may emit opposing signals on the same instrument or correlated instruments. A central signal/portfolio coordinator resolves this before risk authorization:

- Strategy versions, intent age, direction and compatibility status are immutable inputs.
- Conflicting direction on the same instrument is either rejected, netted under a defined policy, or routed to owner review; do not let last message win.
- Correlation and concentration controls operate on instrument-underlying and asset-class exposure, with correlation estimates labeled by sample/window and source.
- Per-strategy allocation is bounded by portfolio risk; total open risk and margin are checked at portfolio level.
- Strategy prioritization is deterministic and versioned; a score is not a substitute for hard risk rules.
- If the required data or exposure estimate is `UNKNOWN`, reject new exposure.

### 7.8 Backtest and model validation

Minimum methodology:

- Point-in-time market and instrument metadata; no survivorship bias from present-day catalogue only.
- Explicit bid/ask price-side modeling; realistic stop/limit trigger and fill assumptions.
- Spread variability, slippage, partial fills if applicable, financing, commission, conversion and market closure.
- Completed-bar semantics; no look-ahead in indicators, event timestamps or higher-timeframe features.
- Chronological splits; expanding/rolling walk-forward; hold-out test set untouched until model selection is complete.
- Parameter sensitivity and stability rather than best-parameter selection alone.
- Cross-instrument performance only where strategy compatibility is confirmed.
- Baselines such as buy/hold, no-trade, simple trend or risk-matched benchmarks where meaningful.
- Report net expectancy, profit factor, maximum drawdown, time under water, average holding period, tail loss, turnover, exposure, win/loss size, return volatility, risk-adjusted measures and cost decomposition.
- Preserve data manifest, source hashes, code commit, strategy version, parameters, backtest engine version, assumptions and result artifacts.

No universal win-rate or return threshold is imposed here. Owner-approved quantitative acceptance criteria must be specified before strategy release; a strategy is not accepted solely because it is profitable on one historical slice.

## 8. Demo and Live trading architecture

### 8.1 Product requirement

Both Capital.com Demo and Live environments are mandatory product capabilities. The account model, authentication/session handling, instrument eligibility, market-data access, strategy/risk workflow, order creation, modification/cancellation, position management, deal confirmation, reconciliation, audit and reporting must support both environments from the foundation. Where Capital.com restricts an operation or instrument, ATHEER must surface the exact capability restriction rather than pretend it is universally supported.

### 8.2 Environment isolation

`BrokerEnvironment` is an immutable, enum-like value `DEMO` or `LIVE`. It is attached to every account, connection, quote subscription, instrument eligibility result, strategy activation, risk policy snapshot, intent, approval, broker command, order, position, audit event and report. The API host is pinned in a server-side configuration mapping, not supplied by the desktop application.

**Isolation controls:**

- Separate Demo and Live broker adapter processes or isolated worker identities.
- Separate configuration, credential references and API session state. Where Capital.com's credential provisioning permits, use separate environment-scoped secrets; otherwise maintain strict per-environment secret references and fixed host allowlists.
- Environment-specific broker base URLs; reject redirects or configuration overrides that change the endpoint.
- Environment-specific database partitions/schema boundaries or row-level authorization with non-null environment on every financial entity. No default environment.
- Account identity verified against the broker session before read/write. Any mismatch revokes command eligibility.
- Separate queue names, worker credentials, metrics, alert labels, audit records and operational dashboards.
- Prevent cross-environment commands in code with typed environment-bound identifiers and in database constraints.
- Cross-environment property tests: a Demo command can never be serialized/sent with Live host, and vice versa.
- Native application displays environment in the title/header and in every trade ticket, order and position context. No hidden or persistent accidental selection.

### 8.3 Live capability versus readiness

Live execution is included in the architectural and implementation scope. It is not deferred to a later optional product. The same broker command model and state machine must support both hosts. The Live connector, account verification, live risk limits, broker confirmation, position reconciliation and audit must be implemented and tested as part of the product.

However, **availability of a Live code path is not permission to use real capital.** The Live writer remains operationally disarmed until all readiness evidence is complete and the Project Owner authorizes the account, strategy, policy and release. Live capability must be tested as an executable broker-write capability: validate order-write contracts with test doubles and broker-supported contract tests, then exercise the full create/amend/cancel/close lifecycle against the authorized Capital.com Demo environment. Read-only account/market observations may be used as one diagnostic test class, but they are not a substitute for exercising authorized broker order mutations in Demo. Any actual Live write smoke test requires a separate explicit owner authorization and an approved minimal-risk protocol; it is never implied by this document.

### 8.4 Owner authority and financial controls

The owner controls:

- Account and environment selection.
- Strategy version and instrument activation.
- Risk limits, capital allocation and emergency action policy.
- Manual/automated execution enablement.
- Live arming/disarming and release authorization.
- Broker credentials and account access.

The system may enforce stricter risk limits than the owner configures, but no software component or AI model may silently loosen them. A policy change is versioned, auditable and effective only after validation. Emergency controls can disable all new entries, disable one strategy, disable one instrument, disable one account, or flatten/close positions only where a separate, explicit action is authorized and broker capability confirmed. A kill switch must not pretend that submitted orders are cancelled or that positions are closed; every action needs broker confirmation.

### 8.5 Order lifecycle and execution correctness

![Order lifecycle](atheer_v1_assets/order_lifecycle.png)

#### Mermaid source - order lifecycle

```mermaid
stateDiagram-v2
  [*] --> INTENT_RECORDED
  INTENT_RECORDED --> RISK_REJECTED: risk fail
  INTENT_RECORDED --> RISK_APPROVED: risk pass
  RISK_APPROVED --> SUBMISSION_PENDING
  SUBMISSION_PENDING --> SUBMITTED: request accepted
  SUBMISSION_PENDING --> UNKNOWN: timeout / connection loss
  SUBMITTED --> CONFIRMED: deal confirmation
  SUBMITTED --> REJECTED: broker rejection
  UNKNOWN --> CONFIRMED: query confirms deal
  UNKNOWN --> REJECTED: query proves no deal
  UNKNOWN --> UNKNOWN: still ambiguous - no resubmit
  CONFIRMED --> RECONCILED: position/order state matches
  CONFIRMED --> PARTIALLY_FILLED: partial state if supported
  PARTIALLY_FILLED --> RECONCILED
  RECONCILED --> CLOSED: broker-confirmed close
```

The OMS persists an order intent before submission. The adapter sends a broker command once and records request and correlation identifiers. If a deal reference is returned, the adapter queries the confirmation endpoint and retrieves authoritative order/position state. If the response is lost or the confirmation is ambiguous, the command enters `UNKNOWN`; the system queries confirmations, deals, working orders and positions to resolve it. It must not automatically submit a second create request simply because the first HTTP request timed out. Do not assume the broker provides idempotency keys unless its current API contract explicitly confirms that behavior.

### 8.6 OMS state model

Normalized state transitions include:

- `DRAFT` - user/strategy intent prepared.
- `RISK_PENDING` - awaiting central policy evaluation.
- `RISK_REJECTED` - denied, with reason codes.
- `RISK_APPROVED` - time-limited approval bound to environment, account, instrument spec, quote reference, strategy and risk-policy version.
- `SUBMISSION_PENDING` - durable command ready for one broker submission.
- `SUBMITTED` - broker transport responded with an accepted reference but not yet final execution truth.
- `CONFIRMED` - broker confirmation identifies affected deal(s) or working order.
- `PARTIALLY_FILLED` - only where the broker API and instrument support this state.
- `REJECTED` - broker definitively rejected the command.
- `CANCEL_PENDING`, `AMEND_PENDING`, `CLOSE_PENDING` - broker mutation has been requested but not yet confirmed.
- `UNKNOWN` - transport/confirmation ambiguity; no blind retry.
- `RECONCILED` - broker state matches the ATHEER projection.
- `CLOSED` - broker-confirmed closure with final costs/P&L state available.

Use compensating events to correct projections. Never edit or delete historical commands, confirmations or fills. Partial/rejected/cancelled orders require distinct audit and P&L treatment.

### 8.7 Central risk authority

Every manual and automated intent passes the same centralized risk engine. Inputs include:

- Authenticated user/strategy identity and permission.
- Environment/account and current account state.
- Current broker-confirmed balance, equity, available margin and open positions.
- Existing pending orders and worst-case exposure where possible.
- Instrument specification and market/account eligibility versions.
- Bid/ask quote, source timestamp, server receipt timestamp and quality state.
- Order side, type, size, requested price, stop/target and cost model.
- Correlation/concentration and active strategy allocation.
- Risk-policy version and kill/emergency state.

Outputs: `APPROVE`, `REJECT`, or `UNKNOWN/BLOCK`, with reason codes and a short-lived approval token. `UNKNOWN` blocks new risk. Policy checks include per-trade risk, total open risk, daily loss, drawdown, margin reserve, max notional, per-instrument and per-asset-class concentration, max concurrent trades, max order rate, session/event gates, spread/volatility shocks and stale account/price data. Numeric values remain owner decisions; no financial thresholds are invented here.

## 9. Technology selection and compatibility

### 9.1 Technology baseline

| Concern | Proposed technology | Decision / alternatives |
|---|---|---|
| Native app | SwiftUI + AppKit | Selected; native interaction, accessibility and OS integration. Alternative Qt is cross-platform but less direct native Mac fit; Electron/Tauri/WebView rejected for core UI requirement |
| Chart surface | AppKit/Core Graphics/Core Animation | Selected as native foundation; optional Metal after benchmark. Swift Charts for analytics visualizations only where its feature model fits |
| App network | URLSession + URLSessionWebSocketTask | Native framework; no Node runtime needed for the app |
| Desktop local secrets | Keychain Services | Store ATHEER app tokens only; broker API secrets remain server-side |
| Backend language | Python 3.14.x latest compatible patch at lock time | Strong async/API and quantitative ecosystem. Python 3.15 should not be adopted until scientific and production dependencies are verified |
| Backend API | FastAPI + Pydantic 2.x, locked compatible releases | OpenAPI contracts, async REST/WS. Avoid putting financial logic in HTTP route handlers |
| Database | PostgreSQL 18.x latest supported minor | Authoritative transactional and audit store; partitions for time-series as measured |
| ORM/data access | SQLAlchemy 2.x + psycopg 3.x or reviewed SQL | Pinned; use decimal and explicit transaction boundaries |
| Cache | Redis only if needed | Cache/coordination only; never authoritative for orders or risk |
| Durable events | Transactional outbox initially; NATS JetStream when separate consumers justify | Avoid Kafka until throughput/retention/consumer needs require it |
| Historical analytics | Parquet on object storage + PostgreSQL metadata | Efficient batch/replay with dataset manifest and lineage |
| Research | Python scientific stack (NumPy, pandas/polars, SciPy) subject to compatibility tests | Research dependencies isolated from latency-sensitive execution process |
| AI/model governance | Model gateway + registry/experiment tracking (e.g. MLflow) | AI has scoped read-only tools and budget/timeout/schema restrictions |
| Containers | Linux containers in CI/production | Docker/OCI; local Docker Desktop not required on the iMac until OS compatibility confirmed |
| CI | GitHub Actions or equivalent macOS + Linux runners | macOS runner for Xcode build/tests/signing; Linux runner for backend and containers |
| Observability | OpenTelemetry instrumentation, metrics, traces, structured logs, dashboards/alerts | OpenTelemetry is vendor-neutral; choose backend based on operating cost and retention |
| Test tools | Swift Testing/XCTest/XCUITest; pytest/Hypothesis; API contract tests | Native UI tests replace Playwright browser tests |

### 9.2 Version policy

Version numbers in this study are candidate baselines, not irrevocable pins. At repository foundation:

- Pin the exact Xcode and Swift toolchain in the engineering environment record. Use stable General Availability releases, not beta toolchains for release artifacts.
- Pin Swift Package dependencies with `Package.resolved`; keep build settings in source control.
- Pin Python runtime and dependencies in `pyproject.toml` and a reproducible lockfile; avoid system Python.
- Pin PostgreSQL major and tested minor version; apply supported minor updates through controlled change management.
- Pin OCI images by version and digest in CI/production.
- Record macOS minimum deployment target, supported CPU architectures and signing identity.
- Run dependency, license, vulnerability and compatibility checks before upgrades.

### 9.3 iMac development-hardware compatibility assessment

The supplied machine audit (4 December 2026) records the following facts:

| Item | Audit evidence | Engineering implication |
|---|---|---|
| CPU architecture | Intel `x86_64` Darwin target | Native Mac code must be buildable/testable for Intel during local development, subject to toolchain support |
| OS | macOS Ventura; `Darwin 22.6.0` in tool output | Current Xcode generation cannot be assumed compatible |
| Memory | 40 GiB installed | Suitable for native app development, moderate backend tests and local database workloads; not proof of production-scale capacity |
| Storage | Approximately 120 GB Apple SSD plus 960 GB SATA SSD | Use larger SSD for repository, datasets and build cache; keep free-space budget and backups |
| Compiler | Apple Clang 15.0.0; Swift tool path shown | Exact installed Xcode version/build is not explicitly recorded |
| Git | 2.39.3 | Available; update only through managed toolchain |
| Python | 3.9.6 / pip 21.2.4 | Too old for proposed current backend baseline; do not use system Python for project runtime |
| Node/npm | Not installed or not in PATH | Not a blocker; Node is not required for the native UI |
| Rust/Cargo, Go, Homebrew, CMake, Docker | Not installed or not in PATH | Install only what an approved component needs; Docker Desktop compatibility with Ventura must be verified |
| Code signing | 0 valid signing identities found | Local Developer ID signing/notarization not yet configured |
| FileVault | Audit indicates system volume FileVault disabled | Security hardening action required; verify state and backup before enabling |

**Critical toolchain constraint:** Apple's current Xcode 26 line requires macOS Sequoia 15.6 or later. This audited Ventura machine cannot be assumed to run that toolchain. Xcode 15.2's published system requirements support macOS Ventura 13.5 or later, but the actual Xcode app version, exact Ventura patch and iMac model were not supplied. The installed compiler path/version is not enough to assert the full Xcode version or SDK compatibility.

**Recommended resolution:**

1. Retrieve the exact iMac model identifier, CPU, GPU, memory and maximum supported macOS using `system_profiler SPHardwareDataType SPSoftwareDataType` and the official Apple compatibility list.
2. Determine whether the actual iMac supports a macOS version required by a currently supported stable Xcode release. Do not upgrade the OS until data backup and hardware compatibility are confirmed.
3. If the machine cannot run a supported current Xcode, retain it as a legacy Intel development/test workstation only and use a supported Apple Silicon Mac or managed macOS build host for current Xcode, signing, notarization and release builds.
4. Do not install Homebrew/Docker or a large toolchain before OS compatibility and project requirements are approved. Local Docker Desktop is not an architectural requirement; Linux containers can run in CI/production or on a remote Linux development host.
5. Use a supported standalone Python runtime for the backend, not the Xcode/system Python 3.9.6. Python 3.14.x is the candidate baseline, conditional on dependency wheel/ABI and OS compatibility.
6. Create an Apple Developer signing identity and signing/notarization workflow before external release. Debug development may proceed without distribution signing, subject to local Xcode support.

**What can be done on the audited hardware:** Swift source editing, Git workflows, code review, limited compile/test work if a compatible Xcode is present, Python code editing, unit/contract test development, API schema analysis and remote-backend development. Production deployment, current Xcode 26 builds, notarized releases, sustained high-throughput market-data replay and full native performance acceptance cannot be claimed from the audit alone.

### 9.4 CPU architecture strategy

The project must decide whether the shipped app supports Intel Macs, Apple Silicon only, or both. Because the audited machine is Intel, early development should compile and test an `x86_64` target while a supported toolchain is available. The long-term preferred Mac target is Apple Silicon (`arm64`). A universal binary is preferred only if dependencies, supported macOS version and Xcode toolchain allow it and if continued Intel support is a product requirement. This is an owner decision informed by the actual hardware inventory, not a guessed assumption.

### 9.5 Why the backend is not embedded inside the Mac app

Embedding the broker session, strategy scheduler, risk authority and OMS inside one desktop process would make execution dependent on desktop uptime, user login, sleep state, local network and local persistence. It would create avoidable risks for session renewal, alerts, stop/position monitoring, reconciliation and recovery. Therefore the Mac app is the native workstation, while the backend is an independently running service platform. The backend may expose internal HTTP/gRPC interfaces; these do not turn the product into a web application.

## 10. Security, reliability and operational engineering

### 10.1 Security baseline

- Owner identity with MFA/step-up authentication for account and high-impact configuration changes.
- Least-privilege service identities; separate read-only and broker-write permissions.
- Capital.com keys/tokens stored in server-side secret manager, rotated and access-audited.
- App session tokens in macOS Keychain where local persistence is needed; short-lived access credentials and revocation.
- TLS in transit; mTLS/service identity within backend network when deployed across service processes.
- Encryption at rest for database volumes, backups and object storage.
- Append-only audit events for account selection, environment, strategy activation, risk policy, command, broker response and emergency controls.
- Strict log redaction for auth headers, session tokens, API secrets, personal/account identifiers and sensitive broker payloads.
- Signed native app artifacts, hardened runtime and notarization according to Apple distribution requirements.
- Dependency pinning, SBOM, vulnerability scans and secret scanning.
- FileVault enabled on developer/operator Mac after validated backup and owner-approved hardening.

### 10.2 Failure-mode behavior

| Failure | New entries | Existing position management | Required recovery |
|---|---|---|---|
| Market feed disconnect/stale | Block affected instrument/strategy | Continue monitoring broker position snapshots; do not assume local quote current | Reconnect, backfill, validate sequence/timestamps, re-enable only after fresh state |
| Broker account disconnected | Block all writes for that account | Mark broker state unknown; no unsupported synthetic state | Re-auth, verify environment/account, fetch orders/positions/balance and reconcile |
| Risk engine unhealthy | Block all new exposure | Existing broker positions remain broker-managed; local strategy must not send writes | Recover risk service and rebuild exposure from broker state before entry enablement |
| Execution timeout | Mark command `UNKNOWN`; no blind retry | Query confirmation, order and position state | Reconcile; resolve by broker evidence or operator incident |
| Order rejected | Record broker code and normalized reason | Do not treat as open; retain intent audit | Re-evaluate only as a new command after correcting conditions |
| Position mismatch | Block new entries for affected scope | Show broker snapshot and mismatch; avoid guessing | Reconcile deal history, transactions, positions and account snapshot |
| Instrument spec changes | Suspend affected strategy eligibility | Existing position marked with old/current spec context | Recompute risk and require approval/revalidation for new exposure |
| App disconnect or Mac sleeps | Backend runtime continues | Backend continues monitoring/management and notifications | Reconnect app and refresh snapshot/event cursor |
| Database unavailable | Fail closed for new order creation | Preserve broker truth; recovery must not invent local fills | Restore DB and replay durable event journal/backup, then reconcile broker |
| NTP/clock drift | Block time-sensitive strategies if threshold exceeded | Flag event ordering and stale quote uncertainty | Restore clock sync and rebuild timeline confidence |
| Live/Demo identity mismatch | Block all mutations | Read-only diagnostic where safe | Require operator resolution and fresh session/account assertion |

### 10.3 Execution safety and emergency controls

The emergency control plane supports:

- Global block on all new entries.
- Per-environment/account block.
- Per-instrument block.
- Per-strategy block.
- Order-entry disable while retaining safe monitoring.
- Broker connection disable (with explicit warning that this also removes broker state visibility).
- Position close/flatten workflows only as explicit separate actions requiring their own risk and confirmation process.

A kill switch is not evidence of cancellation or liquidation. It blocks future commands and initiates broker-verified follow-up actions. Emergency commands are idempotently recorded, highly visible and audited.

### 10.4 Reliability and recovery

- Database backups encrypted and tested with scheduled restore drills.
- Point-in-time recovery and retention policy appropriate to financial audit and vendor rights.
- Market-data raw archive and canonical normalized stream separated from mutable derived features.
- Event outbox reconciliation and dead-letter queue with operator tooling.
- Process supervision and automatic restart with bounded crash-loop alerting.
- Health checks distinguish liveness, readiness, data freshness, broker auth, broker market status and execution readiness.
- Service clock synchronized to a trusted time source; preserve source and ingest timestamps.
- Incident records capture timeline, affected accounts/instruments, order uncertainty, actions and post-incident root cause.

### 10.5 Operational SLO candidates

These are initial targets for engineering measurement, not owner-approved service guarantees. They must be baselined on the intended deployment and adjusted based on broker latency, network, account entitlements and cost.

| Indicator | Candidate acceptance target / measurement |
|---|---|
| Risk service | Internal pre-trade decision p99 below 50 ms under the defined test load, excluding broker round-trip |
| Native quote rendering | p95 below 250 ms from backend event receipt to UI model update under agreed workstation load; separately measure network transport |
| Event loss | No silent event loss; reconnect must perform snapshot/cursor recovery, with test evidence of gap detection |
| Broker-write duplicate prevention | 100% of simulated timeout/response-loss cases must avoid blind duplicate create submission |
| Audit completeness | 100% of account, environment, risk decision and broker mutation transitions linked by correlation IDs |
| Stale-data safety | 100% of stale/unknown quote cases rejected for new automated entries |
| Environment separation | 100% of cross-environment fault-injection tests blocked |
| Backup recovery | Restore drill meets owner-approved RPO/RTO; values remain an open decision |

## 11. Data model and service contracts

### 11.1 Core entities

`User`, `Role`, `Session`, `BrokerProvider`, `BrokerEnvironment`, `BrokerAccount`, `BrokerSession`, `Instrument`, `ProviderInstrumentMapping`, `InstrumentSpecVersion`, `InstrumentAccountEligibility`, `MarketQuote`, `Candle`, `DataQualityEvent`, `MarketSession`, `EconomicEvent`, `DatasetManifest`, `FeatureDefinition`, `Strategy`, `StrategyVersion`, `StrategyParameterSet`, `StrategyCompatibility`, `Signal`, `TradeIntent`, `RiskPolicy`, `RiskDecision`, `ApprovedCommand`, `BrokerCommand`, `BrokerConfirmation`, `WorkingOrder`, `Position`, `Deal`, `PortfolioSnapshot`, `CostRecord`, `PerformanceAttribution`, `Notification`, `Incident`, `AuditEvent`, `ModelVersion`, `ModelEvaluation`, `WorkspaceLayout`, and `ConfigurationRevision`.

### 11.2 Required order-command envelope

```json
{
  "command_id": "uuid",
  "correlation_id": "uuid",
  "environment": "DEMO | LIVE",
  "broker_account_id": "canonical-account-id",
  "instrument_id": "atheer-canonical-id",
  "provider_epic": "broker-epic",
  "instrument_spec_version": "immutable-version-id",
  "origin": "MANUAL | STRATEGY",
  "strategy_version": "optional-immutable-version",
  "side": "BUY | SELL",
  "order_type": "MARKET | LIMIT | STOP | ...",
  "quantity": "decimal-string",
  "stop_loss": "optional-decimal-string",
  "take_profit": "optional-decimal-string",
  "quote_reference": "quote-event-id",
  "risk_policy_version": "immutable-version-id",
  "risk_approval_id": "approved-decision-id",
  "created_at": "UTC timestamp"
}
```

The schema is illustrative. Exact broker request fields and order types are mapped in the Capital adapter contract. The command includes environment and account at every layer; neither may be inferred from whichever account is currently selected in the UI.

### 11.3 Event envelope

All domain events include `event_id`, `event_type`, `schema_version`, `occurred_at`, `ingested_at`, `published_at`, `correlation_id`, `causation_id`, source/provider, environment/account scope where applicable, actor/service identity and payload hash. Events are immutable. Corrections use compensating events or rebuilt read models.

### 11.4 Financial data types

- Use decimal strings or fixed-point integer minor units in JSON contracts; do not use binary floating point for order size, cash, prices, fees or P&L.
- Preserve provider raw precision and normalized tick-rounded values separately.
- Explicitly specify currency and unit for every amount/quantity.
- Distinguish mark-to-market, realized P&L, net P&L after known costs, and estimated P&L where costs are incomplete.
- A converted amount includes FX source, rate timestamp, method and conversion currency.

### 11.5 API surface (illustrative)

| API group | Example operations |
|---|---|
| Identity | `/v1/session`, `/v1/users/me`, `/v1/permissions` |
| Accounts | `/v1/broker-accounts`, `/v1/environments/{env}/accounts`, `/v1/account-context` |
| Instruments | `/v1/instruments`, `/v1/instruments/{id}`, `/v1/instruments/{id}/spec-versions`, `/v1/instruments/{id}/eligibility` |
| Market data | `/v1/quotes`, `/v1/candles`, `/v1/watchlists`, `/v1/market-status` |
| Strategies | `/v1/strategies`, `/v1/strategies/{id}/versions`, `/v1/strategy-activations` |
| Signals | `/v1/signals`, `/v1/signals/{id}/review` |
| Risk | `/v1/risk/policy`, `/v1/risk/evaluate`, `/v1/risk/status` |
| Orders | `/v1/order-intents`, `/v1/orders`, `/v1/orders/{id}/cancel`, `/v1/orders/{id}/amend` |
| Positions | `/v1/positions`, `/v1/positions/{id}/close`, `/v1/portfolio` |
| Operations | `/v1/health`, `/v1/incidents`, `/v1/audit`, `/v1/notifications` |

Commands are not generic CRUD over broker state. Each mutation has a dedicated authorization, version and idempotency/reconciliation contract.

## 12. Requirements traceability and acceptance framework

### 12.1 Traceability model

Stable identifiers:

- Product requirement: `ATP-PRD-xxx`.
- Software/functional requirement: `ATP-REQ-xxx`.
- Architecture component/module: `ATP-MOD-xxx` / `ATP-COMP-xxx`.
- Interface contract: `ATP-IF-xxx`.
- Engineering work package: `ATP-WP-xxx`.
- Test: `ATP-TST-xxx`.
- Architecture decision: `ATP-ADR-xxx`.
- Risk: `ATP-RSK-xxx`.

An implementation item cannot be considered complete without its linked requirement and test evidence. The repository and reproducible CI/test evidence are the implementation truth; this document is a target specification.

### 12.2 Critical requirements matrix

| Requirement | Requirement ID | Architecture / module | Work package | Verification | Acceptance condition |
|---|---|---|---|---|---|
| Native macOS workstation | ATP-REQ-001 | Native client, API, realtime; MOD-030 | WP-001 | TST-001/002/003 | Signed-off native app launches, native windows/menus/shortcuts and core screens function without browser shell |
| App is not web frontend | ATP-REQ-002 | SwiftUI/AppKit client | WP-001 | TST-002 | No React/Vite SPA or WebView is used as primary trading UI |
| Full Capital.com catalogue support | ATP-REQ-010 | Instrument Master + adapter; MOD-002/003 | WP-003 | TST-010/011 | Sync actual catalogue; no hardcoded gold/oil-only list; each record has provenance and eligibility state |
| Asset vs contract taxonomy | ATP-REQ-011 | Instrument schema | WP-003 | TST-012 | Commodity CFD represented as commodity asset class plus CFD contract/product type |
| Versioned contract metadata | ATP-REQ-012 | Instrument spec service | WP-003 | TST-013 | Material metadata change creates new immutable version and invalidates stale eligibility |
| Strategy compatibility | ATP-REQ-013 | Compatibility evaluator / strategy registry | WP-004 | TST-014 | Ineligible/unknown combinations are blocked with reason codes |
| Demo + Live scope | ATP-REQ-020 | BrokerEnvironment, adapter, OMS, risk | WP-002/006 | TST-020 | Both environments represented in code/contracts/configuration/account state; order-write command and broker-adapter contracts defined from foundation |
| Environment isolation | ATP-REQ-021 | Isolated broker workers and data scopes | WP-002/006 | TST-021/022 | Cross-environment test matrix proves no command can route to opposite host/account |
| Full execution lifecycle | ATP-REQ-022 | Risk + OMS + adapter | WP-006 | TST-023..027 | Create/amend/cancel/close/confirm/reconcile supported where broker supports it; unknown state never blindly resubmitted |
| Mandatory active trading invariant | ATP-REQ-024 | Strategy Runtime + Manual Trade API + Risk Authority + OMS + Execution Gateway + Capital.com Demo/Live adapters | WP-002/005/006 | TST-029..036 | Actual BUY and SELL order submission and management is supported through both Demo and Live API paths; every new-risk command is risk-authorized and owner/governance controls are enforced |
| Live is foundational capability | ATP-REQ-023 | Live adapter path, risk, OMS, audit | WP-006 | TST-028 | Live path is built and integration-contract verified; operational disarm/owner gate remains independent |
| Centralized risk | ATP-REQ-030 | Risk authority; MOD-013 | WP-005 | TST-030..034 | All manual/strategy intents pass identical risk policy and fail closed on unknown inputs |
| Authentic market-data provenance | ATP-REQ-040 | Market-data gateway/quality; MOD-004/005 | WP-003 | TST-040..044 | Every price has source/time/quality/price-side; stale or gap states visible |
| Desktop-independent runtime | ATP-REQ-050 | Backend deployment | WP-002/009 | TST-050 | Backend positions/health and notification workers continue when desktop client disconnects |
| Audit and recovery | ATP-REQ-060 | Audit, event journal, incident service | WP-002/009 | TST-060/061 | 100% of broker mutations traceable and recovery reconciles from broker facts |
| AI cannot execute | ATP-REQ-070 | AI gateway / IAM / OMS | WP-008 | TST-070 | No AI identity/tool can invoke broker write, risk policy update, account switch or strategy activation |
| Native tests | ATP-REQ-080 | XCTest/XCUITest | WP-001/009 | TST-080 | Native UI and accessibility tests execute on supported macOS/Xcode runner |

### 12.3 Work-package definition

| Work package | Main deliverables | Dependencies |
|---|---|---|
| WP-001 Native app foundation | Swift app shell, scenes, native navigation, design system, API/WS clients, local session security | Approved toolchain / macOS build host |
| WP-002 Backend/security foundation | Auth, config, environments, audit, outbox, observability, managed Linux deployment skeleton | Repository and environment decisions |
| WP-003 Broker/instrument/data | Capital auth, complete market catalogue sync, Instrument Master, spec versions, streaming and data quality | WP-002 |
| WP-004 Quant/strategy | Feature pipeline, strategy manifest, eligibility evaluator, research/backtest and version registry | WP-003 |
| WP-005 Risk/simulation | Deterministic risk authority, portfolio exposure, simulated execution, emergency controls | WP-002/003/004 |
| WP-006 Broker execution | Demo and Live adapters, full order lifecycle, confirmation, reconciliation, environment isolation | WP-002/003/005 |
| WP-007 Native trading workflows | Market watch, charts, strategy and signal controls, order/position UI, risk cockpit | WP-001/003/004/005/006 |
| WP-008 AI intelligence | Read-only retrieval, model gateway, evaluation, explanations and audit | WP-003/004/005 read models |
| WP-009 Production operations | Security hardening, recovery, backups, performance tests, release, incident drills and owner acceptance | All critical work packages |

### 12.4 Testing layers

| Test layer | What it proves | Environment |
|---|---|---|
| Unit | Calculation, parsing, state transitions, strategy indicators, taxonomy and policy rules | Local/CI; can run on compatible Mac/Linux |
| Property/fuzz | Decimal rounding, tick/lot constraints, order state and env isolation invariants | CI; synthetic data |
| Contract | API schemas, broker mapping, session/account semantics, documented response/headers and error normalization | CI with sanitized fixtures; Demo read/write tests for runtime behavior |
| Integration | Postgres transaction, outbox, worker, API, realtime and broker adapter | Local or remote test stack |
| Native UI | Window lifecycle, app state, keyboard paths, accessibility, reconnect and command feedback | Supported macOS + Xcode; XCUITest |
| Quantitative | No look-ahead, realistic side fills, point-in-time metadata, reproducible results and sensitivity | Research environment |
| System/E2E | Full signal/intent/risk/order/confirmation/reconciliation sequence | Mock broker, then Capital Demo |
| Performance | Event throughput, UI update latency, risk decision latency, DB and replay capacity | Controlled CI/staging and representative target host |
| Security | Threat modeling, secret scans, dependency scans, IAM, auth, transport, audit and penetration testing | CI/staging; independent review for release |
| Resilience | API 429, token expiry, WS disconnect, host restart, DB outage, timeout ambiguity, queue delay, clock drift | Fault-injection environment |
| Demo validation | Real Capital Demo account and permitted instruments, order lifecycle, session and reconcile | Capital.com Demo only |
| Live readiness | Live account identity, permissions, read-only observations, risk policy, isolated writer, deployment and recovery evidence | Capital.com Live; writes only under explicit owner authorization |

### 12.5 Acceptance gates

**Gate A - Native foundation:** Native app target builds on supported macOS/Xcode; no browser app shell; app can authenticate to ATHEER and render real service health. XCUITest can launch app and validate core navigation.

**Gate B - Catalogue/data:** Current Capital catalogue is ingested; every instrument has canonical mapping and an explicit eligibility state; category/asset type and contract type are separate; instrument specification changes create new versions; streaming scheduler respects subscription and rate limits; stale/disconnected feeds visibly degrade.

**Gate C - Strategy/research:** Every production candidate has source manifests, code/version, parameter schema, compatibility manifest, backtest cost model, chronological walk-forward and independent review. No fixed return/win-rate assumption substitutes for validation.

**Gate D - Risk/OMS:** Manual and strategy proposals pass identical risk checks. Unknown account, price, margin, point value, instrument rule or risk service state blocks entry. The test suite proves no duplicate create on ambiguous timeout.

**Gate E - Demo lifecycle:** Demo account environment is verified; open/amend/cancel/close and confirmations are exercised where supported; reconcile reflects broker truth; restart and reconnect recover. All records are auditable.

**Gate F - Live capability:** Live environment is implemented with fixed endpoint and isolated session/config, account identity verification, live read access, risk decision, write route and confirmation/reconciliation contracts. Cross-environment tests pass. Live writer remains disarmed until the next gate.

**Gate G - Live operational readiness:** Independent evidence for security, broker contract, risk limits, strategy release, alerting, incident response, backup/recovery, operational runbook, operator training and owner approval. A Live smoke order, if required, is only executed under a separate explicit instruction and approved protocol.

## 13. Engineering risk register

| ID | Risk | Severity | Mitigation / resolution | Evidence needed |
|---|---|---|---|---|
| ATP-RSK-001 | iMac cannot run current Xcode/Swift toolchain | High | Identify model; upgrade OS only if supported; otherwise use supported Mac build host | Hardware report + successful xcodebuild evidence |
| ATP-RSK-002 | Catalogue not identical across account/jurisdiction | High | Sync per environment/account; store eligibility and restrictions | Demo/Live catalogue comparison under approved accounts |
| ATP-RSK-003 | Incorrect taxonomy conflates underlying class and CFD | High | Separate asset class, contract type, underlying kind and provider epic | Schema and property tests |
| ATP-RSK-004 | Instrument metadata changes invalidate sizing/stop logic | Critical | Immutable specs, material-diff review and auto-suspension | Spec-change fault tests |
| ATP-RSK-005 | Demo/Live cross-routing | Critical | Environment-pinned processes, fixed hosts, typed IDs and negative tests | Cross-environment test matrix |
| ATP-RSK-006 | Live code path mistaken for permission to trade | Critical | Operational disarm, MFA, owner approval and explicit readiness gate | Release evidence and control test |
| ATP-RSK-007 | Capital API rate limits and 40-stream cap | High | Shared scheduler/token bucket, prioritization, backoff and backfill | Load/rate-limit tests on Demo |
| ATP-RSK-008 | Broker API behavior differs from docs/examples | High | Contract fixtures + live Demo smoke tests; broker clarification for gaps | Captured schema version and test reports |
| ATP-RSK-009 | `lastTradedVolume` mislabeled as exchange volume | High | Mark unclassified until semantic definition confirmed | Written broker clarification and unit/coverage record |
| ATP-RSK-010 | Nonexistent public Level II endpoint leads to false depth UI | High | Hide depth unless approved provider with documented entitlement | Source/license confirmation |
| ATP-RSK-011 | Order timeout leads to duplicate order | Critical | UNKNOWN state; confirmation/deal/position reconciliation; no blind retry | Fault-injection test |
| ATP-RSK-012 | Stale or bad prices produce false signals | Critical | Source/time/sequence/freshness validation and fail-closed risk gate | Stale/out-of-order/gap tests |
| ATP-RSK-013 | Incorrect contract point value or currency conversion | Critical | Versioned instrument model and unit-tested account-currency conversion | Broker contract data + calculation test |
| ATP-RSK-014 | Backtest look-ahead/cost omission inflates performance | High | Point-in-time data, side-aware prices, walk-forward and cost model | Independent research review |
| ATP-RSK-015 | Trading relies on desktop uptime | Critical | Backend execution/risk/monitoring on managed always-on runtime | Desktop shutdown test while backend remains healthy |
| ATP-RSK-016 | API key/session exposure | Critical | Server-side secret store, redaction, scoped IAM, rotation | Secret scanning and security review |
| ATP-RSK-017 | Native chart rendering performance on Intel Mac unknown | Medium | Benchmark CoreGraphics/AppKit; Metal only if measurable need | Recorded performance profile |
| ATP-RSK-018 | Market-data external license prohibits display/redistribution | High | Vendor/legal review and purpose-specific entitlement | Signed data rights and provider inventory |
| ATP-RSK-019 | Regulatory/jurisdiction eligibility not established | Critical | Confirm residence/entity/account provider terms and legal constraints before any live activation | Owner decision and qualified legal/compliance review |
| ATP-RSK-020 | Backup exists but restore is untested | High | Scheduled restore drills and RPO/RTO acceptance | Restore drill report |
| ATP-RSK-021 | Clock drift corrupts event order and candle alignment | High | NTP, clock health alarms, source vs ingest time retention | Fault test and drift telemetry |
| ATP-RSK-022 | Broker account switch invalidates WebSocket session | High | Treat account change as connection lifecycle and block writes during resubscribe | Account-switch Demo test |

## 14. Dependency-driven implementation roadmap

### 14.1 Scope preservation rule

The roadmap sequences engineering work; it does not change the product definition or the binding active-trading invariant. Native macOS workstation, full instrument-universe discovery, Demo and Live account support, and Live execution capability remain requirements in every phase plan. A feature may be hidden or operationally disarmed until verified, but it is not removed from scope.

### 14.2 Phases and exit criteria

| Phase | Objective and implementation | Deliverables demonstrated | Exit criteria / gate |
|---|---|---|---|
| 0 - Baseline and machine readiness | Confirm exact Mac model/OS/Xcode compatibility; finalize product requirements, IDs, repo, source policy, threat model, environment model and ADRs | Approved scope; build-host strategy; traceability register; repo skeleton | No unresolved host/toolchain blocker; owner approves foundational architecture and risk-decision process |
| 1 - Native/backend foundation | Build SwiftUI/AppKit app shell and native navigation; backend API/auth/audit/outbox/config/observability skeleton; Demo/Live environment types and fixed endpoint mapping | Native app launches; backend runs independently on Linux; authenticated API/realtime and trade-command contracts are established; broker mutation execution is introduced only behind the centralized risk/OMS gate in the sequenced execution phase (not excluded from scope) | `ATP-REQ-001/002/020/021` contract tests and native smoke tests pass |
| 2 - Capital catalogue and data | Capital session and account adapter; full `/markets` and navigation discovery; canonical Instrument Master; spec version; market data and subscription scheduler; data quality | Catalogue browser, account/environment status, real quote watchlist and candles; all returned catalogue entries assigned explicit states | Instrument and data acceptance Gate B; account/stream limits tested on Demo |
| 3 - Native workstation | Dashboard, Market Watch, instrument detail/explorer, native chart surfaces, workspace, orders/positions read models, account environment controls | End-to-end native trading workstation with authentic market/account state, complete order-entry and execution-monitoring interfaces; actual broker mutation is enabled after the risk/OMS execution gate (not a read-only product restriction) | Native screen mapping and UI tests; no browser shell; degraded state tests |
| 4 - Quant and strategy research | Feature library, datasets, replay, compatibility evaluator, strategy registry and first strategy candidates | Reproducible gold/oil research packages; versioned strategy manifests; backtest reports | Quant acceptance and compatibility tests; no strategy enabled solely on in-sample return |
| 5 - Central risk and simulated execution | Risk policy, exposure model, approval tokens, command ledger, simulation/paper broker, emergency control | Manual/strategy intent risk evaluation; deterministic simulator; fault injection | Gate D; risk unknown/stale/cross-env/rounding tests pass |
| 6 - Broker execution capability (Demo and Live paths) | Complete environment-isolated adapters; shared OMS lifecycle; Demo and Live account/session verification; order create/amend/cancel/close mapping; deal confirmation and reconciliation | Demo end-to-end order lifecycle and Live API/account/order-write contract validation; Live writer exists and is operationally disarmed only until readiness and explicit owner release; broker commands linked to risk approvals | Demo lifecycle tests; Live contract and cross-environment tests; no blind retry under ambiguous submission |
| 7 - Forward Demo validation | Run selected compatible strategies in Demo with full real-time events; compare expected and actual fills, rejects, costs, sessions and account state | Forward Demo evidence package; strategy/operator runbooks; incident exercises | Stable reconcile, alert coverage, risk blocks and data-quality thresholds; owner reviews report |
| 8 - Live operational readiness | Hardening, penetration/security review, restore tests, incident drills, policy approval, release build, owner account selection and authorization package | Live readiness dossier; signed artifact; tested Live account identity and runbooks; writer remains disarmed until final owner release | All Gate G items complete; explicit written owner authorization required |
| 9 - Controlled Live operation | Owner-authorized, constrained deployment and initial strategy rollout; continuous monitoring and reconciliation | Real-capital operations with approved account, strategy, limits and incident response | Runtime monitoring, post-trade reconciliation, owner review and rollback/disable criteria satisfied |
| 10 - Capability expansion | Additional Capital instruments, strategies, licensed market reference feeds, advanced analytics, AI and higher availability | Incremental new instrument/strategy coverage; performance and reliability reports | Each addition passes instrument compatibility, data licensing, strategy evidence and regression suite |

### 14.3 Milestone distinction

- **Product scope:** capabilities the completed platform must provide (native macOS, complete available catalogue, Demo/Live and full order lifecycle).
- **Implementation milestone:** what has been built and verified at a given point (e.g. native shell, real quotes, Demo order flow, Live adapter contract).
- **Operational status:** whether the feature is enabled for a specific account/strategy now.
- **Owner authorization:** explicit control for financial risk, Live account, strategy activation and real-capital release.

These are different fields in release reporting. A feature may be in product scope but still marked `NOT_IMPLEMENTED`, `TESTING`, `VERIFIED_DEMO`, `LIVE_DISARMED`, or `LIVE_AUTHORIZED`.

## 15. Repository, documentation and engineering governance

### 15.1 Suggested repository layout

```text
atheer-trading-pro/
  apps/
    macos/                  # SwiftUI/AppKit native workstation
  backend/
    api/                    # FastAPI control/query API
    domain/                 # Core domain packages and contracts
    workers/
      market_data/
      strategy/
      execution_demo/
      execution_live/
      research/
      reconciliation/
  contracts/
    openapi/
    events/
    schemas/
  infra/
    linux/
    containers/
    migrations/
    monitoring/
    secrets/                # templates only; never real secret values
  tests/
    unit/
    property/
    contract/
    integration/
    e2e/
    resilience/
    fixtures/
  docs/
    product/
    requirements/
    architecture/
    native-ui/
    instruments/
    market-data/
    quantitative/
    strategies/
    risk/
    broker/
    execution/
    security/
    qa/
    operations/
    adr/
    risk-register/
  .github/workflows/
  README.md
```

The Demo and Live execution workers may share tested source code but must have separate service identities, config, secrets and runtime deployment units. No secret value or live account identifier is committed to Git.

### 15.2 Required engineering documents

| Document | ID / area |
|---|---|
| Product definition and requirements | ATP-PRD / ATP-REQ |
| Software requirements specification | ATP-SRS |
| System architecture | ATP-ARCH |
| Native macOS app architecture | ATP-UI-ARCH |
| Native screens and interaction spec | ATP-UX |
| Design system | ATP-DS |
| Broker and environment integration | ATP-BROKER |
| Instrument Master specification | ATP-INSTR |
| Market-data contracts and quality | ATP-MD |
| Data/database architecture | ATP-DATA |
| Quantitative research and backtest | ATP-QUANT |
| Strategy API/specifications | ATP-STRAT |
| Risk authority | ATP-RISK |
| OMS and execution | ATP-OMS |
| Position/portfolio accounting | ATP-PORT |
| AI model governance | ATP-AI |
| Security threat model | ATP-SEC |
| Test strategy and evidence | ATP-QA |
| Deployment/observability/recovery | ATP-OPS |
| Architecture decision records | ATP-ADR |
| Engineering risk register | ATP-RSK |
| Release and operational readiness checklist | ATP-REL |

### 15.3 Governance rules

- Protected `main`; pull requests require linked requirement/work item, reviewer approval and passing CI.
- Conventional commits or documented equivalent; semantic versioning for service contracts and immutable strategy releases.
- ADR is mandatory for changes to app platform, broker session semantics, instrument taxonomy, environment isolation, risk authority, execution state machine, canonical financial data, event infrastructure or AI permissions.
- Schema migrations are reviewed, forward-only in production where possible and paired with recovery/rollback plans.
- Feature flags do not change the product scope; they control verified rollout and operational availability.
- Live execution remains disabled in local developer/test environments by default.
- All releases include commit hash, build identity, dependency locks, migration version, test evidence, security status and owner-approved release record.
- Financial calculations require peer review and deterministic test vectors. No float for money/quantity paths.
- Strategy version changes are immutable; a previously deployed version can be restored without rewriting history.

## 16. Open decisions and assumptions register

| ID | Decision / uncertainty | Why it matters | Proposal | Owner / verification action |
|---|---|---|---|---|
| ATP-DEC-001 | Exact iMac model identifier, CPU/GPU and maximum macOS version not included in audit | Determines whether current Xcode and signing workflow can run locally | Capture full hardware report; use supported Apple Silicon build host if no current Xcode support | Owner supplies exact `Model Identifier`; engineering verifies against Apple compatibility list |
| ATP-DEC-002 | Minimum Mac CPU architecture support: Intel, Apple Silicon or universal | Determines build matrix, dependency support and product install base | Apple Silicon is preferred; universal only if Intel support is a real product requirement and supported | Owner confirms intended target Mac inventory; engineering tests binary/dependencies |
| ATP-DEC-003 | Minimum macOS version | Impacts SwiftUI/AppKit APIs, Swift toolchain and release compatibility | Decide after supported build host and user device inventory; do not promise Ventura as release target | Owner approves product OS support matrix |
| ATP-DEC-004 | Actual Capital.com account entity, country and jurisdiction | Determines instrument availability, leverage, regulatory eligibility and API behavior | Resolve before live account activation; do not infer from current machine location | Owner confirms account country/entity; legal/compliance review where appropriate |
| ATP-DEC-005 | Capital catalogue availability per account | Catalogue may vary by user, country, account and live/demo mode | Sync separately by account/environment and retain explicit eligibility | Verify using authorized Demo and Live account reads |
| ATP-DEC-006 | Capital API credentials per environment | Need to know whether one API key can access both hosts/accounts or distinct credentials are required | Keep distinct environment secret references and fixed host; use separate keys if broker provisions them | Verify in Capital API setup and account onboarding |
| ATP-DEC-007 | Capital API actual rate-limit behavior and changes | Current docs publish limits; deployment behavior may vary or be updated | Central shared rate limiter with safety headroom and metrics | Re-run Demo contract tests and confirm with broker before release |
| ATP-DEC-008 | `lastTradedVolume` meaning and unit | Strategy or UI could mislabel provider data | Keep unclassified and do not use as market-wide volume until written definition | Request broker clarification; capture instrument/unit/coverage |
| ATP-DEC-009 | Level II/price depth access | Public API docs do not identify an order-book endpoint | No depth display unless a separate licensed provider and mapping are verified | Owner approves data budget; engineering/legal review provider terms |
| ATP-DEC-010 | External futures, macro, news, consensus provider and license | Required for some cross-market and event strategies; cost and display rights unknown | Adapter design remains optional; keep event strategies disabled without licensed point-in-time data | Owner sets budget and intended use; legal confirms usage rights |
| ATP-DEC-011 | Numeric risk limits | Critical to Live behavior; no approved values provided | Use typed policy schema with no production defaults that permit trading; fail closed until configured | Owner supplies risk per trade, daily loss, drawdown, margin reserve and concentration limits |
| ATP-DEC-012 | Exact account(s), capital and Live pilot constraints | Determines test design and operations | Keep Live capability built; Live writer disarmed until account/risk/runbook approval | Owner selects account and approves constrained pilot separately |
| ATP-DEC-013 | Single-user private platform vs future multi-user product | Changes auth/tenant isolation, licensing and operational controls | Design clear user identity and account ownership now; defer multitenancy until explicit product scope | Owner confirms business intent |
| ATP-DEC-014 | Production hosting region, uptime and recovery objectives | Affects latency, data location, vendor cost and service design | Managed Linux, close to broker/API with acceptable legal/data location; define RPO/RTO | Owner approves cloud/provider budget and availability target |
| ATP-DEC-015 | Apple Developer Program membership and signing identity | Required for external signed/notarized distribution | Acquire/verify organization or individual developer identity and key custody | Owner decides entity/account and supplies approval; no private keys in repo |
| ATP-DEC-016 | TradingView Advanced Charts licensing | Commercial access and redistribution constraints | Do not make it a core technical dependency; custom native chart remains baseline | Owner approves license only if separate feature case justifies |
| ATP-DEC-017 | Capital.com order feature support by instrument | SL/TP/market/limit/stop behavior may differ; documentation includes exceptions | Store per-instrument capabilities and reject unsupported commands | Verify every supported instrument/account through market details and Demo tests |
| ATP-DEC-018 | Data retention, financial audit retention and user privacy obligations | Drives storage/backup cost and compliance design | Establish retention classes and purge rules only after jurisdiction/vendor terms review | Owner approves policy after legal/security input |
| ATP-DEC-019 | Exact Python dependency compatibility on iMac/Linux | Current audited system Python is 3.9.6; candidate runtime is newer | Use Python 3.14.x only after wheel/ABI and Linux CI verification; never use system Python | Engineering creates locked environment and CI matrix |
| ATP-DEC-020 | Whether app must remain compatible with the Intel iMac in production | Drives universal build and support lifetime | Use Intel for development test only until product device policy approved | Owner confirms future workstation hardware |

### Assumptions explicitly not treated as facts

- No assumption that the current iMac can upgrade to macOS Sequoia or later; exact model is missing.
- No assumption that all Capital.com markets are available for a specific account or jurisdiction.
- No assumption that every instrument supports stop-loss, take-profit, partial close, guaranteed stop or every order type.
- No assumption that `lastTradedVolume` is exchange-wide volume.
- No assumption that a public Level II book exists through the reviewed API.
- No assumption that Capital API provides an idempotency key for order creation.
- No assumption about the user's approved trade risk, account capital or leverage.
- No assumption that any strategy has positive expectancy or is suitable for Live deployment.
- No assumption that the broker's Demo execution exactly models Live liquidity, slippage or fills.
- No assumption that data displayed internally is licensed for redistribution or commercial use.

## 17. Immediate engineering actions

The next work should be sequenced in this order:

1. Record the exact iMac model/OS/Xcode build and decide local versus remote supported macOS build capability.
2. Approve the corrected native macOS product definition and the architecture boundaries in this revision.
3. Establish the repository and canonical Markdown documentation governance; put this document under version control without converting it into an untracked PDF-only artifact.
4. Create the native SwiftUI/AppKit application target without broker credentials or direct broker-write authority. The native client must submit authenticated owner/strategy trade commands to ATHEER's backend command API; the environment-isolated OMS/Execution Gateway holds the minimum required broker-write authority.
5. Create the Linux backend skeleton with account/environment identity, secret references, audit, health and outbox; start Demo and Live as separate environment configurations from the first broker interface.
6. Implement Capital.com authentication, account/catalogue/market-data read contracts and broker order-write contracts using authorized Demo credentials. Follow with controlled Demo BUY/SELL, working-order amend/cancel, position close, confirmation and reconciliation tests after the Risk/OMS gate is operational.
7. Implement the Instrument Master and dynamic catalogue synchronization before chart-heavy feature work.
8. Implement quote/stream data quality and native Market Watch/Charts using actual broker data; make unsupported depth/volume states explicit.
9. Implement strategy compatibility and research/backtest before automatic strategy activation.
10. Implement centralized risk and order lifecycle; validate simulated and Demo execution and test ambiguity/reconciliation.
11. Complete the Live adapter path and its order mutation lifecycle in the same product architecture; test environment separation, Live order-write API contracts and safe broker confirmation/reconciliation. Keep actual Live mutations operationally disarmed until readiness evidence and explicit owner authorization; this is an activation gate, not a read-only product limitation.
12. Maintain traceability from requirement through implementation and test evidence for every release.

## 18. Final engineering position

The corrected ATHEER Trading Pro is a native macOS workstation connected to an independently operated backend trading platform. The native app provides the professional operator experience; the backend provides the continuously available market-data, quantitative, strategy, risk, broker, execution, persistence and operations capabilities.

Capital.com is integrated through a provider adapter, not embedded throughout the domain model. Its available instrument universe is synchronized dynamically and represented through a canonical multi-dimensional Instrument Master. Gold and oil are the initial strategy-development references, not permanent scope limits. Strategies declare compatibility and cannot operate on instruments whose contract, market data or dealing rules are unknown.

Demo and Live are first-class product environments. Live execution support is not a deferred product option. The order path, account identity, risk authorization, broker confirmation, position management, audit and reconciliation are designed for both. Real-capital activation remains a controlled operational release requiring evidence and explicit owner authority.

The most material development constraint is the audited Intel iMac's Ventura-era toolchain. It is not appropriate to promise the current Xcode toolchain or long-term release support on that machine until its exact model and OS upgrade eligibility are confirmed. This is a build-host decision, not a reason to compromise the native macOS architecture.

**Build once. Develop continuously. Verify every critical capability.**

The recommended next milestone is the approval and controlled establishment of the native application skeleton, the Linux backend foundation, the immutable Demo/Live environment model, and the dynamic Instrument Master. No live orders should be enabled merely because those interfaces exist.

## Appendix A. Capital.com source and capability register

Research performed against the official Capital.com Open API documentation and official help pages. All provider-specific details must be revalidated at integration time because API behavior, limits, market availability and contract rules may change.

| Ref | Source | Relevance |
|---|---|---|
| C1 | [Capital.com Open API documentation](https://open-api.capital.com/) | REST/WS specification, environment base URLs, auth, accounts, market discovery, market details, prices, orders, confirmations and published limits |
| C2 | [Capital.com Help - How to start using Capital.com API](https://help.capital.com/hc/en-us/articles/6630772720402-How-to-start-using-Capital-com-API) | API key setup and onboarding |
| C3 | [Capital.com Help - API limitations](https://help.capital.com/hc/en-us/articles/6630830103058-Do-you-have-any-limitations-on-your-API) | Published request limits and restrictions |
| C4 | [Capital.com Help - Which kind of APIs do you have?](https://help.capital.com/hc/en-us/articles/6630762294418-Which-kind-of-APIs-do-you-have) | REST/WebSocket availability and stream constraints |
| C5 | [Capital.com Help - What is price depth?](https://help.capital.com/hc/en-us/articles/39740700439570-What-is-price-depth) | Product/UI explanation; not evidence of a public Level II endpoint |
| C6 | [Capital.com official API Java samples](https://github.com/capital-com-sv/api-java-samples) | Provider illustrative integration examples; not a contract guarantee |
| C7 | [Capital.com official Postman collection](https://github.com/capital-com-sv/capital-api-postman) | API request exploration and contract fixture development |

### API verification checklist

- Confirm current Demo and Live base URLs and environment eligibility.
- Confirm API-key creation, 2FA requirements, password encryption/headers, session token behavior and renewal.
- Confirm whether one API key can authenticate to both environments/accounts or distinct credentials are required.
- Confirm `GET /accounts`, `GET /session`, `PUT /session` account-selection behavior and WebSocket invalidation.
- Verify full market catalogue response behavior, search and market-navigation traversal; do not infer unsupported pagination.
- Capture `/markets/{epic}` for each instrument: type, epic, currency, status, tick size, lot size, minimum/increment, stop rules, hours, costs and stream availability.
- Verify which market fields are per-account and whether Demo/Live catalogue differs.
- Confirm 40-instrument streaming subscription limit and reconnect/ping semantics.
- Confirm general and order-specific rate limits with headroom.
- Confirm `lastTradedVolume` semantics, units, coverage and update cadence before using it quantitatively.
- Confirm order types, SL/TP exceptions, stop distance, partial close, close semantics, confirmation and affected-deal lookup for each instrument type.
- Confirm no undocumented idempotency semantics are assumed.
- Confirm broker error payloads and retry-safe versus non-retry-safe response classes.

## Appendix B. Apple/macOS and software source register

| Ref | Source | Relevance |
|---|---|---|
| A1 | [Apple SwiftUI documentation](https://developer.apple.com/documentation/swiftui) | Native declarative UI framework |
| A2 | [Apple AppKit documentation](https://developer.apple.com/documentation/appkit) | Native macOS windows, controls, menus and application integration |
| A3 | [Apple Keychain Services](https://developer.apple.com/documentation/security/keychain_services) | Secure local storage for ATHEER app session credentials |
| A4 | [Apple Xcode system requirements](https://developer.apple.com/support/xcode/) | Xcode/macOS toolchain compatibility; verify stable release at build baseline |
| A5 | [Apple Metal documentation](https://developer.apple.com/documentation/metal) | Optional GPU path if native chart profiling justifies it |
| A6 | [Apple Developer ID and notarization](https://developer.apple.com/developer-id/) | Signed distribution and notarization workflow |
| A7 | [Apple macOS compatibility](https://support.apple.com/en-us/HT201260) | Verify specific iMac model's supported OS range |
| P1 | [Python release lifecycle](https://devguide.python.org/versions/) | Runtime support policy and stable release line |
| P2 | [PostgreSQL versioning policy](https://www.postgresql.org/support/versioning/) | Supported major/minor policy and lifecycle |
| D1 | [Docker Desktop system requirements](https://docs.docker.com/desktop/setup/install/mac-install/) | Host OS/CPU support; not required on the production runtime host |
| O1 | [OpenTelemetry documentation](https://opentelemetry.io/docs/) | Distributed traces, metrics and logs instrumentation |
| T1 | [TradingView Lightweight Charts](https://www.tradingview.com/lightweight-charts/) | JavaScript chart library; not adopted as native UI renderer |
| T2 | [TradingView Advanced Charts access](https://www.tradingview.com/charting-library-docs/latest/quick-start/) | Access/licensing constraints; not a core dependency |

## Appendix C. Prior-study module continuity register

The following original v0.9 module IDs are retained. Their responsibilities and dependencies are refined, not discarded. `ATP-MOD-030` is added for the native macOS workstation.

| Module ID | Module | Core responsibility / main dependencies |
|---|---|---|
| ATP-MOD-001 | Identity and access | Owner identity, roles, sessions, MFA, permissions; used by all command surfaces |
| ATP-MOD-002 | Broker connectivity | Capital.com authentication, sessions, environment-specific adapters, account selection and API error normalization |
| ATP-MOD-003 | Instrument Master | Canonical IDs, taxonomy, broker epic mappings, specification versions, account eligibility and strategy compatibility |
| ATP-MOD-004 | Market Data Gateway | REST/WS streams, subscription scheduling, normalization, backfill and provider adapters |
| ATP-MOD-005 | Data quality and provenance | Source, timestamps, sequence, freshness, gaps, outliers and quality states |
| ATP-MOD-006 | Historical data and replay | Historical candles/ticks, raw archive, point-in-time snapshots and deterministic replay |
| ATP-MOD-007 | Market sessions and events | Trading calendars, holidays, market sessions and economic event windows |
| ATP-MOD-008 | Charting and workspace domain | Chart data contracts, studies/drawings, layout persistence; rendered by native client |
| ATP-MOD-009 | Technical analytics | Indicators, oscillators, levels, volatility and reusable features |
| ATP-MOD-010 | Quant research and backtesting | Dataset manifests, research jobs, backtest engine, cost model, walk-forward and reports |
| ATP-MOD-011 | Strategy registry and runtime | Immutable strategy versions, parameters, compatibility declarations and runtime orchestration |
| ATP-MOD-012 | Signal lifecycle | Signal generation, validation, expiry, conflict resolution and lineage |
| ATP-MOD-013 | Central risk authority | Shared pre-trade risk, portfolio exposure, limits, decisions and approval tokens |
| ATP-MOD-014 | Order and execution management | Durable command handling, order state machine, broker submission, confirmation and reconciliation |
| ATP-MOD-015 | Positions and portfolio | Broker-confirmed positions, account snapshot, equity, margin, exposure and lifecycle |
| ATP-MOD-016 | Performance attribution | Strategy/account performance, costs, slippage, drawdown and return attribution |
| ATP-MOD-017 | AI intelligence | Read-only evidence retrieval, analysis, scenario narratives and explanations |
| ATP-MOD-018 | Notifications and alerts | Trading, risk, broker, strategy and system alert distribution/acknowledgement |
| ATP-MOD-019 | Observability and operations | Metrics, logs, traces, health, latency, service status and operational alerts |
| ATP-MOD-020 | Audit and governance | Append-only audit trail, approvals, changes, releases and decision history |
| ATP-MOD-021 | Configuration governance | Versioned configuration, validation, controlled changes and rollback |
| ATP-MOD-022 | Simulation and paper trading | Simulated execution, replay and deterministic test broker |
| ATP-MOD-023 | Reporting and exports | Financial and operational reporting with source/time/provenance |
| ATP-MOD-024 | Incident management | Incident creation, severity, timeline, mitigation, postmortem and closure |
| ATP-MOD-025 | Platform API / BFF | Native client-facing authenticated control/query API; not a browser UI layer |
| ATP-MOD-026 | Realtime gateway | Authenticated market/system/order event streaming to native client |
| ATP-MOD-027 | Storage and data lifecycle | PostgreSQL, time-series/archive/object storage, retention, backup and restore |
| ATP-MOD-028 | Model governance | AI/ML model registry, datasets, evaluation, drift, deployment and rollback |
| ATP-MOD-029 | Emergency control plane | Global/account/instrument/strategy entry disable, incident lock and guarded emergency actions |
| ATP-MOD-030 | Native macOS Workstation | SwiftUI/AppKit application, scenes/windows, navigation, charts, workspace, local session, API/WS client and native tests |

## Appendix D. Limitations of this revision

- This is a researched and proposed architecture, not an implementation report.
- No Capital.com account was authenticated during this revision; no exact instrument catalogue was retrieved for the owner's account.
- No Demo or Live order was placed; no broker integration tests passed as part of document generation.
- Capital.com API documentation examples and published limits may change; account- and jurisdiction-specific verification is mandatory.
- The exact meaning of `lastTradedVolume` remains unresolved in the official docs reviewed; it is not called consolidated exchange volume.
- No public Level II order-book endpoint was identified in the reviewed API specification; private or separately entitled feed availability remains unverified.
- The exact iMac model, current Xcode app version/build, Ventura patch level, GPU and maximum supported macOS version are not present in the supplied audit text.
- No financial risk parameters, account capital, leverage, or strategy profitability thresholds have been authorized or assumed.
- Regulatory and market-data licensing assessments require the relevant jurisdiction, account entity, use case and vendor contract.

---

**End of ATP-ARCH-001 Revision 1.0.0**  
**Status: PROPOSED - OWNER REVIEW AND APPROVAL REQUIRED**
