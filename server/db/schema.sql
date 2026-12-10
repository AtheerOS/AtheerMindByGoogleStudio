-- =============================================================================
-- ATHEER Trading Pro — Transactional PostgreSQL Schema & Migration Blueprint
-- Version: 1.0.0
-- Purpose: Gradual non-disruptive migration target replacing JSON operational state
-- Domains: Identity & Sessions, Owner Authorization, Broker Accounts, Instruments,
--          OMS Orders & Event Log, Positions & Supervision Events, Risk Policies &
--          Decisions, Strategies & Qualification Audits, ATIE Decisions, Execution
--          Ledger, Tamper-Evident Audit Chain, Config Revisions & Backups.
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. Identity, Passcode Governance & Persistent Sessions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS operator_identities (
    actor_id            VARCHAR(64) PRIMARY KEY,
    display_name        VARCHAR(120) NOT NULL,
    role                VARCHAR(24) NOT NULL CHECK (role IN ('OWNER', 'OPERATOR')),
    passcode_hash       TEXT NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS operator_sessions (
    session_id          VARCHAR(64) PRIMARY KEY,
    actor_id            VARCHAR(64) NOT NULL REFERENCES operator_identities(actor_id) ON DELETE CASCADE,
    role                VARCHAR(24) NOT NULL CHECK (role IN ('OWNER', 'OPERATOR')),
    device_label        VARCHAR(160) NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_active_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at          TIMESTAMPTZ NOT NULL,
    revoked_at          TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_operator_sessions_expires ON operator_sessions (expires_at) WHERE revoked_at IS NULL;

-- -----------------------------------------------------------------------------
-- 2. Owner Trading Authorization & AI Execution Consent Agreement
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS owner_authorization_agreements (
    agreement_id                    VARCHAR(64) PRIMARY KEY,
    agreement_version               VARCHAR(32) NOT NULL,
    title                           TEXT NOT NULL,
    owner_identity                  VARCHAR(120) NOT NULL,
    status                          VARCHAR(24) NOT NULL CHECK (status IN ('PENDING', 'ACTIVE', 'SUSPENDED', 'REVOKED')),
    accepted_at                     TIMESTAMPTZ NULL,
    suspended_at                    TIMESTAMPTZ NULL,
    revoked_at                      TIMESTAMPTZ NULL,
    last_modified_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    demo_risk_policy_revision       INTEGER NOT NULL DEFAULT 1,
    live_risk_policy_revision       INTEGER NOT NULL DEFAULT 1,
    masked_account_refs_json        JSONB NOT NULL DEFAULT '[]'::jsonb,
    scope_json                      JSONB NOT NULL,
    legal_disclosures_acknowledged  BOOLEAN NOT NULL DEFAULT FALSE,
    disclosure_text                 TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS owner_authorization_events (
    event_id            VARCHAR(64) PRIMARY KEY,
    agreement_id        VARCHAR(64) NOT NULL REFERENCES owner_authorization_agreements(agreement_id) ON DELETE CASCADE,
    occurred_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    action              VARCHAR(32) NOT NULL CHECK (action IN ('CREATED', 'ACCEPTED', 'SCOPE_MODIFIED', 'SUSPENDED', 'REVOKED', 'REINSTATED')),
    actor               VARCHAR(120) NOT NULL,
    policy_revision     INTEGER NOT NULL,
    summary             TEXT NOT NULL,
    scope_snapshot_json JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_owner_auth_events_agreement ON owner_authorization_events (agreement_id, occurred_at DESC);

-- -----------------------------------------------------------------------------
-- 3. Broker Accounts & Environment Isolation (PAPER vs DEMO vs LIVE)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS broker_accounts (
    account_id          VARCHAR(64) NOT NULL,
    environment         VARCHAR(16) NOT NULL CHECK (environment IN ('PAPER', 'DEMO', 'LIVE')),
    mode                VARCHAR(24) NOT NULL CHECK (mode IN ('PAPER_SIM', 'CAPITAL_DEMO', 'CAPITAL_LIVE')),
    account_name        VARCHAR(120) NOT NULL,
    currency            VARCHAR(16) NOT NULL,
    balance             NUMERIC(18, 6) NOT NULL DEFAULT 0,
    equity              NUMERIC(18, 6) NOT NULL DEFAULT 0,
    available_margin    NUMERIC(18, 6) NOT NULL DEFAULT 0,
    used_margin         NUMERIC(18, 6) NOT NULL DEFAULT 0,
    unrealized_pnl      NUMERIC(18, 6) NOT NULL DEFAULT 0,
    realized_pnl_today  NUMERIC(18, 6) NOT NULL DEFAULT 0,
    peak_equity         NUMERIC(18, 6) NOT NULL DEFAULT 0,
    connected           BOOLEAN NOT NULL DEFAULT FALSE,
    live_armed          BOOLEAN NOT NULL DEFAULT FALSE,
    api_host            VARCHAR(255) NOT NULL,
    last_reconciled_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (account_id, environment)
);

-- -----------------------------------------------------------------------------
-- 4. Capital.com CFD Instruments & Versioned Dealing Specifications
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS instruments (
    instrument_id       VARCHAR(80) PRIMARY KEY,
    provider            VARCHAR(32) NOT NULL DEFAULT 'CAPITAL_COM',
    broker_epic         VARCHAR(64) NOT NULL UNIQUE,
    display_name        VARCHAR(160) NOT NULL,
    normalized_symbol   VARCHAR(64) NOT NULL,
    asset_class         VARCHAR(32) NOT NULL,
    underlying_kind     VARCHAR(64) NOT NULL,
    contract_type       VARCHAR(24) NOT NULL,
    market_region       VARCHAR(64) NOT NULL,
    base_currency       VARCHAR(16) NOT NULL,
    quote_currency      VARCHAR(16) NOT NULL,
    market_status       VARCHAR(24) NOT NULL,
    account_eligibility VARCHAR(24) NOT NULL,
    in_watchlist        BOOLEAN NOT NULL DEFAULT FALSE,
    spec_version        VARCHAR(64) NOT NULL,
    spec_json           JSONB NOT NULL,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_instruments_asset_class ON instruments (asset_class);

-- -----------------------------------------------------------------------------
-- 5. Centralized Risk Policies & Immutable Risk Decisions (TOCTOU Anchor)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS risk_policies (
    policy_id                   SERIAL PRIMARY KEY,
    environment                 VARCHAR(16) NOT NULL CHECK (environment IN ('PAPER', 'DEMO', 'LIVE')),
    revision                    INTEGER NOT NULL,
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by                  VARCHAR(120) NOT NULL,
    max_risk_per_trade_pct      NUMERIC(8, 4) NOT NULL,
    daily_loss_cap_pct          NUMERIC(8, 4) NOT NULL,
    weekly_loss_cap_pct         NUMERIC(8, 4) NOT NULL,
    max_drawdown_pct            NUMERIC(8, 4) NOT NULL,
    max_portfolio_exposure_pct  NUMERIC(10, 4) NOT NULL,
    margin_reserve_min_pct      NUMERIC(8, 4) NOT NULL,
    max_concurrent_positions    INTEGER NOT NULL,
    max_orders_per_minute       INTEGER NOT NULL,
    max_quote_age_ms            INTEGER NOT NULL,
    require_stop_loss           BOOLEAN NOT NULL DEFAULT TRUE,
    allow_automated_trading     BOOLEAN NOT NULL DEFAULT TRUE,
    block_during_high_impact_news BOOLEAN NOT NULL DEFAULT TRUE,
    live_safety_cap_multiplier  NUMERIC(6, 4) NOT NULL DEFAULT 1.0,
    UNIQUE (environment, revision)
);

CREATE TABLE IF NOT EXISTS risk_decisions (
    approval_id         VARCHAR(64) PRIMARY KEY,
    environment         VARCHAR(16) NOT NULL CHECK (environment IN ('PAPER', 'DEMO', 'LIVE')),
    account_id          VARCHAR(64) NOT NULL,
    instrument_id       VARCHAR(80) NOT NULL REFERENCES instruments(instrument_id),
    origin              VARCHAR(32) NOT NULL CHECK (origin IN ('MANUAL', 'STRATEGY', 'ATIE_AUTONOMOUS', 'AI_AGENT')),
    decision            VARCHAR(16) NOT NULL CHECK (decision IN ('APPROVE', 'REJECT', 'UNKNOWN')),
    policy_revision     INTEGER NOT NULL,
    spec_version        VARCHAR(64) NOT NULL,
    quote_id            VARCHAR(80) NOT NULL,
    executable_price    NUMERIC(18, 8) NOT NULL,
    estimated_notional  NUMERIC(18, 4) NOT NULL,
    estimated_margin    NUMERIC(18, 4) NOT NULL,
    recommended_size    NUMERIC(18, 8) NOT NULL,
    checks_json         JSONB NOT NULL,
    reasons_json        JSONB NOT NULL,
    consumed            BOOLEAN NOT NULL DEFAULT FALSE,
    consumed_at         TIMESTAMPTZ NULL,
    expires_at          TIMESTAMPTZ NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 6. OMS Order Commands, Durable Outbox, Append-Only Order Events & Confirmations
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orders (
    command_id              VARCHAR(64) PRIMARY KEY,
    correlation_id          VARCHAR(80) NOT NULL,
    idempotency_key         VARCHAR(128) UNIQUE,
    deal_reference          VARCHAR(80),
    deal_id                 VARCHAR(80),
    environment             VARCHAR(16) NOT NULL CHECK (environment IN ('PAPER', 'DEMO', 'LIVE')),
    account_id              VARCHAR(64) NOT NULL,
    instrument_id           VARCHAR(80) NOT NULL REFERENCES instruments(instrument_id),
    broker_epic             VARCHAR(64) NOT NULL,
    spec_version            VARCHAR(64) NOT NULL,
    origin                  VARCHAR(32) NOT NULL CHECK (origin IN ('MANUAL', 'STRATEGY', 'ATIE_AUTONOMOUS', 'AI_AGENT')),
    strategy_id             VARCHAR(80),
    strategy_version        VARCHAR(32),
    direction               VARCHAR(8) NOT NULL CHECK (direction IN ('BUY', 'SELL')),
    order_type              VARCHAR(16) NOT NULL CHECK (order_type IN ('MARKET', 'LIMIT', 'STOP')),
    size                    NUMERIC(18, 8) NOT NULL CHECK (size > 0),
    filled_size             NUMERIC(18, 8) NOT NULL DEFAULT 0,
    remaining_size          NUMERIC(18, 8) NOT NULL DEFAULT 0,
    requested_price         NUMERIC(18, 8) NOT NULL,
    executed_price          NUMERIC(18, 8),
    stop_loss               NUMERIC(18, 8),
    take_profit             NUMERIC(18, 8),
    risk_approval_id        VARCHAR(64),
    risk_policy_revision    INTEGER NOT NULL,
    authorization_id        VARCHAR(64),
    state                   VARCHAR(32) NOT NULL CHECK (state IN (
        'DRAFT', 'RISK_PENDING', 'RISK_REJECTED', 'RISK_APPROVED', 'SUBMISSION_PENDING',
        'SUBMITTED', 'CONFIRMED', 'PARTIALLY_FILLED', 'FILLED', 'REJECTED',
        'CANCEL_PENDING', 'CANCELLED', 'AMEND_PENDING', 'CLOSE_PENDING',
        'UNKNOWN', 'RECONCILIATION_REQUIRED', 'RECONCILED', 'CLOSED'
    )),
    reject_reason           TEXT,
    broker_response_summary TEXT NOT NULL DEFAULT '',
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS outbox_commands (
    outbox_id               VARCHAR(64) PRIMARY KEY,
    command_id              VARCHAR(64) NOT NULL REFERENCES orders(command_id) ON DELETE CASCADE,
    idempotency_key         VARCHAR(128) NOT NULL UNIQUE,
    environment             VARCHAR(16) NOT NULL CHECK (environment IN ('PAPER', 'DEMO', 'LIVE')),
    account_id              VARCHAR(64) NOT NULL,
    operation               VARCHAR(24) NOT NULL CHECK (operation IN ('CREATE_ORDER', 'CLOSE_POSITION', 'AMEND_POSITION', 'CANCEL_ORDER')),
    payload_json            JSONB NOT NULL,
    status                  VARCHAR(32) NOT NULL CHECK (status IN ('PENDING_DISPATCH', 'DISPATCHED', 'CONFIRMED', 'RECONCILIATION_REQUIRED', 'FAILED')),
    attempts                INTEGER NOT NULL DEFAULT 0,
    last_error              TEXT,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_env_state ON orders (environment, state, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_deal_ref ON orders (deal_reference) WHERE deal_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_outbox_pending ON outbox_commands (status, created_at ASC);

CREATE TABLE IF NOT EXISTS order_events (
    event_id            BIGSERIAL PRIMARY KEY,
    command_id          VARCHAR(64) NOT NULL REFERENCES orders(command_id) ON DELETE CASCADE,
    previous_state      VARCHAR(32),
    next_state          VARCHAR(32) NOT NULL,
    actor               VARCHAR(120) NOT NULL,
    reason              TEXT NOT NULL,
    metadata_json       JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_events_command ON order_events (command_id, occurred_at ASC);

CREATE TABLE IF NOT EXISTS broker_confirmations (
    confirmation_id     BIGSERIAL PRIMARY KEY,
    environment         VARCHAR(16) NOT NULL CHECK (environment IN ('PAPER', 'DEMO', 'LIVE')),
    command_id          VARCHAR(64) REFERENCES orders(command_id),
    deal_reference      VARCHAR(80) NOT NULL,
    deal_id             VARCHAR(80),
    deal_status         VARCHAR(32) NOT NULL,
    status              VARCHAR(32) NOT NULL,
    affected_deals_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    level               NUMERIC(18, 8),
    size                NUMERIC(18, 8),
    raw_summary_json    JSONB NOT NULL,
    received_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 7. Positions, Active Position Supervision Events & Execution Ledger
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS positions (
    position_id         VARCHAR(64) PRIMARY KEY,
    deal_id             VARCHAR(80) NOT NULL,
    environment         VARCHAR(16) NOT NULL CHECK (environment IN ('PAPER', 'DEMO', 'LIVE')),
    account_id          VARCHAR(64) NOT NULL,
    instrument_id       VARCHAR(80) NOT NULL REFERENCES instruments(instrument_id),
    broker_epic         VARCHAR(64) NOT NULL,
    direction           VARCHAR(8) NOT NULL CHECK (direction IN ('BUY', 'SELL')),
    size                NUMERIC(18, 8) NOT NULL CHECK (size > 0),
    entry_price         NUMERIC(18, 8) NOT NULL,
    stop_loss           NUMERIC(18, 8),
    take_profit         NUMERIC(18, 8),
    margin_used         NUMERIC(18, 6) NOT NULL DEFAULT 0,
    leverage_used       INTEGER,
    unrealized_pnl      NUMERIC(18, 6) NOT NULL DEFAULT 0,
    financing_cost      NUMERIC(18, 6) NOT NULL DEFAULT 0,
    origin              VARCHAR(32) NOT NULL,
    strategy_id         VARCHAR(80),
    status              VARCHAR(16) NOT NULL CHECK (status IN ('OPEN', 'CLOSED')),
    opened_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_reconciled_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_at           TIMESTAMPTZ,
    close_price         NUMERIC(18, 8),
    realized_pnl        NUMERIC(18, 6),
    UNIQUE (deal_id, environment)
);

CREATE INDEX IF NOT EXISTS idx_positions_open ON positions (environment, status) WHERE status = 'OPEN';

CREATE TABLE IF NOT EXISTS position_supervision_events (
    event_id            VARCHAR(64) PRIMARY KEY,
    position_id         VARCHAR(64) NOT NULL REFERENCES positions(position_id) ON DELETE CASCADE,
    deal_id             VARCHAR(80) NOT NULL,
    environment         VARCHAR(16) NOT NULL CHECK (environment IN ('PAPER', 'DEMO', 'LIVE')),
    broker_epic         VARCHAR(64) NOT NULL,
    action              VARCHAR(40) NOT NULL,
    executed            BOOLEAN NOT NULL DEFAULT FALSE,
    previous_stop_loss  NUMERIC(18, 8),
    new_stop_loss       NUMERIC(18, 8),
    current_r_multiple  NUMERIC(10, 4) NOT NULL,
    spread_to_atr_pct   NUMERIC(8, 2) NOT NULL,
    volatility_ratio    NUMERIC(8, 2) NOT NULL,
    rationale           TEXT NOT NULL,
    occurred_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS execution_ledger (
    ledger_entry_id     BIGSERIAL PRIMARY KEY,
    environment         VARCHAR(16) NOT NULL CHECK (environment IN ('PAPER', 'DEMO', 'LIVE')),
    account_id          VARCHAR(64) NOT NULL,
    command_id          VARCHAR(64) REFERENCES orders(command_id),
    position_id         VARCHAR(64) REFERENCES positions(position_id),
    broker_epic         VARCHAR(64) NOT NULL,
    entry_kind          VARCHAR(24) NOT NULL CHECK (entry_kind IN ('OPEN_FILL', 'PARTIAL_FILL', 'CLOSE_FILL', 'FINANCING', 'COMMISSION')),
    quantity            NUMERIC(18, 8) NOT NULL,
    execution_price     NUMERIC(18, 8) NOT NULL,
    realized_pnl        NUMERIC(18, 6) NOT NULL DEFAULT 0,
    spread_cost         NUMERIC(18, 6) NOT NULL DEFAULT 0,
    financing_cost      NUMERIC(18, 6) NOT NULL DEFAULT 0,
    executed_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 8. Strategies, Qualification Lifecycle & Parameter Audit History
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS strategies (
    strategy_id             VARCHAR(80) PRIMARY KEY,
    name                    VARCHAR(160) NOT NULL,
    version                 VARCHAR(32) NOT NULL,
    category                VARCHAR(40) NOT NULL,
    hypothesis              TEXT NOT NULL,
    lifecycle_stage         VARCHAR(24) NOT NULL CHECK (lifecycle_stage IN (
        'RESEARCH', 'BACKTESTED', 'DEMO_QUALIFIED', 'LIVE_QUALIFIED', 'ACTIVE', 'SUSPENDED', 'REJECTED', 'RETIRED'
    )),
    demo_qualified          BOOLEAN NOT NULL DEFAULT FALSE,
    demo_qualified_at       TIMESTAMPTZ,
    live_qualified          BOOLEAN NOT NULL DEFAULT FALSE,
    live_qualified_at       TIMESTAMPTZ,
    live_approved_by_owner  BOOLEAN NOT NULL DEFAULT FALSE,
    armed_environments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    auto_execute            BOOLEAN NOT NULL DEFAULT FALSE,
    assigned_epics_json     JSONB NOT NULL DEFAULT '[]'::jsonb,
    resolution              VARCHAR(24) NOT NULL,
    parameters_json         JSONB NOT NULL,
    certification_json      JSONB,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS strategy_parameter_audits (
    audit_id                VARCHAR(64) PRIMARY KEY,
    strategy_id             VARCHAR(80) NOT NULL REFERENCES strategies(strategy_id) ON DELETE CASCADE,
    occurred_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor                   VARCHAR(120) NOT NULL,
    strategy_version        VARCHAR(32) NOT NULL,
    reason                  TEXT NOT NULL,
    approval_policy         VARCHAR(80) NOT NULL,
    previous_params_json    JSONB NOT NULL,
    new_params_json         JSONB NOT NULL,
    supporting_data         TEXT NOT NULL,
    resulting_expectancy_r  NUMERIC(10, 4)
);

-- -----------------------------------------------------------------------------
-- 9. ATIE AI Autonomous Decisions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS atie_decisions (
    decision_id         VARCHAR(64) PRIMARY KEY,
    environment         VARCHAR(16) NOT NULL CHECK (environment IN ('PAPER', 'DEMO', 'LIVE')),
    epic                VARCHAR(64) NOT NULL,
    resolution          VARCHAR(24) NOT NULL,
    regime              VARCHAR(32) NOT NULL,
    verdict             VARCHAR(32) NOT NULL,
    execution_status    VARCHAR(32) NOT NULL,
    direction           VARCHAR(8),
    size                NUMERIC(18, 8),
    linked_command_id   VARCHAR(64) REFERENCES orders(command_id),
    summary             TEXT NOT NULL,
    provider_id         VARCHAR(64),
    decided_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 10. Append-Only SHA-256 Hash-Chained Audit Log & System Config Revisions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_events (
    audit_id            VARCHAR(64) PRIMARY KEY,
    sequence            BIGINT NOT NULL UNIQUE,
    occurred_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor               VARCHAR(120) NOT NULL,
    domain              VARCHAR(32) NOT NULL,
    environment         VARCHAR(16) NOT NULL,
    action              VARCHAR(80) NOT NULL,
    correlation_id      VARCHAR(80) NOT NULL,
    summary             TEXT NOT NULL,
    prev_hash           CHAR(64) NOT NULL,
    hash                CHAR(64) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_events_seq ON audit_events (sequence DESC);

CREATE TABLE IF NOT EXISTS system_config_revisions (
    revision_id             VARCHAR(64) PRIMARY KEY,
    scope                   VARCHAR(40) NOT NULL,
    environment             VARCHAR(16) NOT NULL,
    version                 INTEGER NOT NULL,
    summary                 TEXT NOT NULL,
    changed_keys_json       JSONB NOT NULL,
    previous_snapshot_json  JSONB NOT NULL,
    next_snapshot_json      JSONB NOT NULL,
    applied_by              VARCHAR(120) NOT NULL,
    applied_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 11. Exact 10^8 Scaled Double-Entry General Ledger & Forensic Trade Dossiers
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gl_journal_batches (
    batch_id            VARCHAR(64) PRIMARY KEY,
    external_ref        VARCHAR(128) NOT NULL UNIQUE,
    environment         VARCHAR(16) NOT NULL CHECK (environment IN ('PAPER', 'DEMO', 'LIVE')),
    account_id          VARCHAR(64) NOT NULL,
    event_type          VARCHAR(40) NOT NULL CHECK (event_type IN (
        'OPEN_MARGIN_ENCUMBRANCE', 'CLOSE_REALIZED_SETTLEMENT', 'PARTIAL_CLOSE_SETTLEMENT',
        'DEMO_TOPUP', 'DEPOSIT', 'WITHDRAWAL', 'OVERNIGHT_SWAP', 'COMMISSION_FEE', 'BASELINE_INIT'
    )),
    deal_id             VARCHAR(80),
    position_id         VARCHAR(64) REFERENCES positions(position_id),
    broker_epic         VARCHAR(64),
    total_debit_scaled  BIGINT NOT NULL CHECK (total_debit_scaled >= 0),
    total_credit_scaled BIGINT NOT NULL CHECK (total_credit_scaled >= 0),
    is_balanced         BOOLEAN NOT NULL GENERATED ALWAYS AS (total_debit_scaled = total_credit_scaled) STORED,
    note                TEXT NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (total_debit_scaled = total_credit_scaled)
);

CREATE TABLE IF NOT EXISTS gl_journal_entries (
    entry_id            VARCHAR(80) PRIMARY KEY,
    batch_id            VARCHAR(64) NOT NULL REFERENCES gl_journal_batches(batch_id) ON DELETE CASCADE,
    account_code        VARCHAR(8) NOT NULL CHECK (account_code IN ('1010', '1020', '1030', '3010', '4010', '5010', '5020', '5030')),
    account_name        VARCHAR(80) NOT NULL,
    debit_scaled        BIGINT NOT NULL DEFAULT 0 CHECK (debit_scaled >= 0),
    credit_scaled       BIGINT NOT NULL DEFAULT 0 CHECK (credit_scaled >= 0),
    currency            VARCHAR(16) NOT NULL DEFAULT 'USD',
    memo                TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gl_entries_batch_account ON gl_journal_entries (batch_id, account_code);

CREATE TABLE IF NOT EXISTS trade_dossiers (
    dossier_id              VARCHAR(64) PRIMARY KEY,
    position_id             VARCHAR(64) NOT NULL UNIQUE REFERENCES positions(position_id) ON DELETE CASCADE,
    deal_id                 VARCHAR(80) NOT NULL,
    environment             VARCHAR(16) NOT NULL CHECK (environment IN ('PAPER', 'DEMO', 'LIVE')),
    account_id              VARCHAR(64) NOT NULL,
    broker_epic             VARCHAR(64) NOT NULL,
    direction               VARCHAR(8) NOT NULL CHECK (direction IN ('BUY', 'SELL')),
    origin                  VARCHAR(32) NOT NULL,
    skill_id                VARCHAR(80) NOT NULL,
    conflict_policy         VARCHAR(48) NOT NULL,
    size_multiplier         NUMERIC(6, 4) NOT NULL DEFAULT 1.0,
    requested_size          NUMERIC(18, 8) NOT NULL,
    executed_price          NUMERIC(18, 8) NOT NULL,
    stop_loss               NUMERIC(18, 8),
    take_profit             NUMERIC(18, 8),
    mae_scaled              BIGINT NOT NULL DEFAULT 0,
    mfe_scaled              BIGINT NOT NULL DEFAULT 0,
    max_favorable_pips      NUMERIC(12, 2) NOT NULL DEFAULT 0,
    max_adverse_pips        NUMERIC(12, 2) NOT NULL DEFAULT 0,
    slippage_pips           NUMERIC(10, 2) NOT NULL DEFAULT 0,
    entry_spread_pips       NUMERIC(10, 2) NOT NULL DEFAULT 0,
    realized_pnl_scaled     BIGINT NOT NULL DEFAULT 0,
    realized_pips           NUMERIC(12, 2) NOT NULL DEFAULT 0,
    status                  VARCHAR(16) NOT NULL CHECK (status IN ('OPEN', 'CLOSED')),
    entry_rationale         TEXT NOT NULL,
    adjudication_json       JSONB,
    suppressed_theses_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
    risk_checks_json        JSONB NOT NULL DEFAULT '[]'::jsonb,
    supervision_timeline    JSONB NOT NULL DEFAULT '[]'::jsonb,
    opened_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_at               TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_trade_dossiers_env_status ON trade_dossiers (environment, status, opened_at DESC);

COMMIT;
