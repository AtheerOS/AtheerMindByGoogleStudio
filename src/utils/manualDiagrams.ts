export interface ManualMermaidSpec {
  id: string;
  title: string;
  subtitle: string;
  code: string;
}

export const MANUAL_MERMAID_DIAGRAMS: ManualMermaidSpec[] = [
  {
    id: 'system_architecture',
    title: 'End-to-End Platform Architecture (AI vs Deterministic Execution)',
    subtitle:
      'Decouples probabilistic market intelligence (ATIE 9-Agent Engine & Gemini) from Central Risk Preflight and durable broker OMS reconciliation (ADR-001).',
    code: `flowchart TB
  UI["Workstation UI (React + WebSocket Stream)"]
  AUTH["Operator Session & Encrypted Capital.com Vault"]
  FEED["Capital.com Quote & Candle Feed (PAPER / DEMO / LIVE)"]
  ATIE["ATIE 9-Agent Engine + Candlestick Microstructure"]
  ACTIVE["24/7 Active Trade Manager (Hold EV vs Opportunity Cost)"]
  RISK["Central Risk Authority (12-Check Preflight & Sizing)"]
  OMS["Execution Orchestrator & Durable Outbox"]
  BROKER["Capital.com REST / Paper Adapter + Audit Hash Chain"]

  UI --> AUTH
  FEED --> ATIE
  FEED --> ACTIVE
  UI --> RISK
  ATIE -->|"Actionable Proposal (Auto-Trade ON)"| RISK
  ATIE -->|"SIGNAL_ONLY Log (Auto-Trade OFF)"| UI
  ACTIVE -->|"PROTECT / TRAIL / PARTIAL / EARLY / STRUCTURAL / ROTATE / EMERGENCY"| OMS
  RISK -->|"Approved Command + Idempotency Key"| OMS
  OMS --> BROKER
  BROKER -->|"Live Fills, Sub-Account Margin & Reconcile"| UI`,
  },
  {
    id: 'onboarding_flow',
    title: 'Login-to-ATIE Onboarding & Capital Activation Sequence',
    subtitle:
      'Complete operator journey from initial authentication and broker vault sync through flexible capital setup and autonomous ATIE activation.',
    code: `sequenceDiagram
  autonumber
  participant Op as Operator
  participant Auth as Session & Vault
  participant Cap as Capital.com API
  participant CapPool as Capital & Risk Policy
  participant ATIE as Atheer Mind (ATIE)

  Op->>Auth: Unlock workstation with operator passcode
  Op->>Auth: Enter API Key, Identifier & Password (DEMO or LIVE)
  Auth->>Cap: Authenticate & discover all linked sub-accounts
  Cap-->>Op: Live quotes, dealing specs (minDealSize) & equity synced
  Op->>CapPool: Select sub-account + Flexible Pool (100% deployable)
  Op->>CapPool: Set Max Risk / Trade % & Exposure Policy
  Op->>ATIE: Enable Scanner ON + Auto-Trade ON (optional Active Mgmt)
  loop Every 25 Seconds
    ATIE->>ATIE: Scan watchlist, extract candles, evaluate open positions
    ATIE->>Cap: Dispatch risk-compliant entries & active management actions
  end`,
  },
  {
    id: 'regime_matrix',
    title: 'ATIE Market Regime Classification & Strategy Routing',
    subtitle:
      'Classifies completed causal candles using EMA slope, ATR volatility expansion, and Bollinger bandwidth before permitting directional setups.',
    code: `stateDiagram-v2
  [*] --> EvaluateBar
  EvaluateBar --> TRENDING_UP: Fast EMA > Slow EMA & ADX/Slope > Threshold
  EvaluateBar --> TRENDING_DOWN: Fast EMA < Slow EMA & Negative Slope
  EvaluateBar --> BREAKOUT: Volatility Expansion + Close Outside Band
  EvaluateBar --> RANGE_BOUND: Low Slope + Mean Reverting Oscillations
  EvaluateBar --> HIGH_VOLATILITY: ATR Spike > 2.2x Baseline
  EvaluateBar --> TRANSITIONAL_UNCERTAIN: Conflicting Multi-Timeframe Signals

  TRENDING_UP --> MomentumEntry: Aligned Strategy + Bull Microstructure
  TRENDING_DOWN --> MomentumEntry: Aligned Strategy + Bear Microstructure
  BREAKOUT --> BreakoutEntry: Volume/ATR Confirmed + Tight Spread
  RANGE_BOUND --> MeanReversionEntry: Z-Score Extreme + Wick Rejection
  HIGH_VOLATILITY --> WidenedStopsOrAbstain: Strict Spread-to-ATR Gate
  TRANSITIONAL_UNCERTAIN --> AbstainNoTrade: Capital Preservation First`,
  },
  {
    id: 'active_trade_ev',
    title: '24/7 Active Post-Entry Decision Loop (Hold EV vs Opportunity Cost)',
    subtitle:
      'Continuously evaluates open positions against candlestick buyer-seller battles and competing watchlist setups without waiting passively for static SL/TP.',
    code: `flowchart TD
  POS["Open Position + Live Bid/Ask + Completed Bar"]
  MICRO["Candlestick Microstructure (Wicks, Close Pos, Sweeps)"]
  PROB["Estimate P(Target) & P(Stop) -> Compute EV_hold (R)"]
  OPP["Scan Watchlist Best Alternative Setup -> Opp Cost (R)"]

  POS --> MICRO
  MICRO --> PROB
  PROB --> OPP
  OPP --> G0{"Critical Margin / Extreme Spread Shock?"}
  G0 -->|"Yes"| EMERG["EMERGENCY_EXIT (100% Risk-Reducing Close)"]
  G0 -->|"No"| G1{"Structural Invalidation? (Regime Flip + Opposing Sweep)"}
  G1 -->|"Yes"| EXIT["STRUCTURAL_EXIT (100% Market Close)"]
  G1 -->|"No"| G2{"Profit >= 0.55R & Cost-Adjusted Alt OppCost >= Threshold?"}
  G2 -->|"Yes"| ROT["OPPORTUNITY_ROTATION (Rotate Capital)"]
  G2 -->|"No"| G2B{"Momentum Deceleration / Large MFE Giveback?"}
  G2B -->|"Yes"| EARLY["EARLY_EXIT (Lock Profit)"]
  G2B -->|"No"| G3{"Profit >= 1.15R & Momentum Stall / Target 65%+?"}
  G3 -->|"Yes"| PC["PARTIAL_CLOSE (Quantized Step + Trail Runner)"]
  G3 -->|"No"| G4{"Profit >= TrailMinR & Monotonic SL Tightens?"}
  G4 -->|"Yes"| TRAIL["TRAIL_STOP / PROTECT_PROFIT (Never Loosens)"]
  G4 -->|"No"| HOLD["HOLD (Maintain Current Structure)"]`,
  },
];
