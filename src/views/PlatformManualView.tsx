import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Cpu,
  Download,
  FileCode2,
  FileText,
  Layers,
  Lock,
  Palette,
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import architectureHeroImg from '../assets/images/atheer_architecture_hero_1796633454351.jpg';
import candlestickBattleImg from '../assets/images/candlestick_battle_diagram_1796633452765.jpg';
import activeEvCurveImg from '../assets/images/active_ev_curve_diagram_1796633452226.jpg';
import { MermaidDiagram } from '../components/MermaidDiagram.tsx';
import { useTrading } from '../context/TradingContext.tsx';
import type { ScreenId } from '../types/trading.ts';
import { MANUAL_MERMAID_DIAGRAMS } from '../utils/manualDiagrams.ts';
import { generatePlatformPdfGuide } from '../utils/pdfGuideGenerator.ts';
import { downloadVisionDossierPdf } from '../utils/visionDossierPdfGenerator.ts';

interface BlueprintDocItem {
  id: string;
  code: string;
  title: string;
  description: string;
  filename: string;
  href: string;
  format: 'PDF' | 'MD';
}

const BLUEPRINT_MD_DOCS: BlueprintDocItem[] = [
  {
    id: 'master-md',
    code: 'ATP-MASTER-4.0',
    title: 'Complete Consolidated Dossier',
    description: 'Single unified Markdown edition covering Vision, Design System, Languages, Architecture, and UX.',
    filename: 'ATHEER-Trading-Pro-Complete-Vision-Design-Dossier.md',
    href: '/downloads/ATHEER-Trading-Pro-Complete-Vision-Design-Dossier.md',
    format: 'MD',
  },
  {
    id: 'vision-md',
    code: 'ATP-VIS-01',
    title: '01. Vision, Goals & Aspirations',
    description: 'Core problem statement, ADR-001 safety pillars, hybrid AI thesis, and long-term roadmap.',
    filename: '01_VISION_GOALS_AND_ASPIRATIONS.md',
    href: '/downloads/01_VISION_GOALS_AND_ASPIRATIONS.md',
    format: 'MD',
  },
  {
    id: 'design-md',
    code: 'ATP-DS-02',
    title: '02. Design Style & UI System',
    description: 'Obsidian Dark & Light hex tokens, self-hosted WOFF2 typography, tabular-nums, and Canvas2D Glyph Atlas.',
    filename: '02_DESIGN_STYLE_AND_UI_SYSTEM.md',
    href: '/downloads/02_DESIGN_STYLE_AND_UI_SYSTEM.md',
    format: 'MD',
  },
  {
    id: 'arch-md',
    code: 'ATP-ARCH-03',
    title: '03. Languages, Stack & Architecture',
    description: 'TypeScript 7 ESM, React 19, Markdown Skill DSL, SQL DDL, Gatekeeper, ConflictAdjudicator & 10^8 GL.',
    filename: '03_LANGUAGES_STACK_AND_ARCHITECTURE.md',
    href: '/downloads/03_LANGUAGES_STACK_AND_ARCHITECTURE.md',
    format: 'MD',
  },
  {
    id: 'ux-md',
    code: 'ATP-UX-04',
    title: '04. UX Insights & Ergonomics',
    description: 'Zero-jitter data stability, draggable chart SL/TP, Zen Focus Mode, Co-Pilot sign-off & audio cues.',
    filename: '04_UX_INSIGHTS_AND_WORKFLOW_ERGONOMICS.md',
    href: '/downloads/04_UX_INSIGHTS_AND_WORKFLOW_ERGONOMICS.md',
    format: 'MD',
  },
];

interface ManualSection {
  id: string;
  title: string;
  badge: string;
  summary: string;
  keywords: string[];
  quickLink?: { label: string; screen: ScreenId };
  secondaryLink?: { label: string; screen: ScreenId };
  bullets: Array<{ heading: string; detail: string; formula?: string }>;
}

const ASSET_ACTIVE_SPECS_ROWS = [
  { assetClass: 'CURRENCY (FX)', trailMult: '1.5x ATR', partialPct: '50%', maxSpreadAtr: '0.35', trailMinR: '+0.90R', oppSwitchR: '0.25R' },
  { assetClass: 'COMMODITY', trailMult: '1.8x ATR', partialPct: '50%', maxSpreadAtr: '0.30', trailMinR: '+0.90R', oppSwitchR: '0.25R' },
  { assetClass: 'CRYPTO', trailMult: '2.2x ATR', partialPct: '40%', maxSpreadAtr: '0.25', trailMinR: '+1.00R', oppSwitchR: '0.30R' },
  { assetClass: 'INDEX', trailMult: '1.6x ATR', partialPct: '50%', maxSpreadAtr: '0.30', trailMinR: '+0.90R', oppSwitchR: '0.25R' },
  { assetClass: 'INTEREST_RATE', trailMult: '1.4x ATR', partialPct: '50%', maxSpreadAtr: '0.30', trailMinR: '+0.85R', oppSwitchR: '0.22R' },
  { assetClass: 'EQUITY', trailMult: '1.7x ATR', partialPct: '50%', maxSpreadAtr: '0.25', trailMinR: '+0.90R', oppSwitchR: '0.25R' },
  { assetClass: 'ETF', trailMult: '1.6x ATR', partialPct: '50%', maxSpreadAtr: '0.28', trailMinR: '+0.90R', oppSwitchR: '0.25R' },
  { assetClass: 'BOND', trailMult: '1.3x ATR', partialPct: '50%', maxSpreadAtr: '0.30', trailMinR: '+0.85R', oppSwitchR: '0.22R' },
];

const SECTIONS: ManualSection[] = [
  {
    id: 'architecture',
    title: '1. Platform Architecture & AI / Deterministic Separation',
    badge: 'CORE DESIGN',
    summary:
      'ATHEER Trading Pro separates probabilistic market intelligence (ATIE & Gemini) from deterministic order execution, risk preflight, and durable OMS reconciliation.',
    keywords: ['architecture', 'deterministic', 'oms', 'ai', 'atie', 'preflight', 'adr'],
    quickLink: { label: 'Open Atheer AI (ATIE)', screen: 'ai_intelligence' },
    secondaryLink: { label: 'Open Risk & VaR Center', screen: 'risk_center' },
    bullets: [
      {
        heading: 'Decoupled Intelligence vs. Execution',
        detail:
          'ATIE and Gemini generate market regime analysis, candlestick battle verdicts, directional setups, and active management proposals. Neither AI model holds raw broker keys or bypasses risk controls; entries route through Central Risk Preflight while protective exits execute through RiskAndOmsEngine.',
      },
      {
        heading: 'Unified Single-Path Order Pipeline (ADR-001)',
        detail:
          'Manual tickets, armed quantitative strategies, and autonomous ATIE proposals use the exact same deterministic risk validation, margin calculation, idempotency key tracking, and Capital.com broker execution adapter—with zero artificial approval queues or secondary token gates.',
      },
      {
        heading: 'Full Multi-Asset Capital.com CFD Support',
        detail:
          'Covers all 7 CFD asset classes: Currencies (FX), Commodities, Cryptocurrencies, Equity Indices, Interest Rates, Stocks/ETFs, and Bonds with authentic broker dealing bounds synced directly from Capital.com.',
      },
    ],
  },
  {
    id: 'onboarding',
    title: '2. Quick-Start Onboarding: Login to AI Activation',
    badge: 'GETTING STARTED',
    summary:
      'Step-by-step operator workflow from initial workstation passcode unlock through Capital.com vault connection, sub-account selection, and autonomous AI activation.',
    keywords: ['onboarding', 'login', 'setup', 'vault', 'credentials', 'api', 'passcode', 'unlock', 'sync'],
    quickLink: { label: 'Open API Credentials Vault', screen: 'api_credentials' },
    secondaryLink: { label: 'Open Capital.com CFDs', screen: 'market_watch' },
    bullets: [
      {
        heading: 'Step 1 — Unlock Operator Session',
        detail:
          'Click Unlock in the top bar (or press any protected action) and enter your operator passcode. Unlocking issues an authenticated operator session token authorizing configuration updates, order dispatch, and strategy arming.',
      },
      {
        heading: 'Step 2 — Connect Capital.com Vault',
        detail:
          'Navigate to Operations -> API Credentials Vault, choose DEMO or LIVE, enter your Capital.com API key, account email/identifier, and password, then click Authenticate & Sync. Secrets are encrypted inside the server-side vault store.',
      },
      {
        heading: 'Step 3 — Verify Live Quotes & Activate ATIE',
        detail:
          'Open Workspace -> Capital.com CFDs to verify live Bid/Ask quotes and dealing specs (minDealSize, sizeIncrement, leverageMax). Then configure your Risk Policy and open Intelligence -> Atheer AI (ATIE) to turn Scanner, Auto-Trade, and Active Trade Management ON.',
      },
    ],
  },
  {
    id: 'accounts',
    title: '3. Environments & Multi Sub-Account Management',
    badge: 'ACCOUNTS',
    summary:
      'Operate cleanly across isolated $100k PAPER, Capital.com DEMO, and Capital.com LIVE environments with full sub-account switching and real-time sync.',
    keywords: ['paper', 'demo', 'live', 'sub-account', 'subaccount', 'balance', 'equity', 'arm'],
    quickLink: { label: 'Open Paper / Demo / Live', screen: 'environment_selector' },
    secondaryLink: { label: 'Open Portfolio & Capital', screen: 'portfolio' },
    bullets: [
      {
        heading: 'Primary & Linked Sub-Accounts',
        detail:
          'If your Capital.com login manages multiple sub-accounts, ATHEER displays and synchronizes each sub-account independently. Switch active sub-accounts from the top bar selector, Portfolio & Capital, or directly on the Order Entry ticket.',
      },
      {
        heading: 'PAPER vs DEMO vs LIVE Safety Gate',
        detail:
          'PAPER runs an isolated $100,000 virtual simulation (resettable anytime in Portfolio). DEMO routes real API orders to Capital.com demo servers. LIVE requires explicit owner Live Arming in Operations -> Paper / Demo / Live before real-money entries dispatch.',
      },
      {
        heading: 'Real-Time Broker Reconciliation',
        detail:
          'Background reconciliation continuously aligns open positions, working orders, balances, equity, and available margin with Capital.com across all linked sub-accounts.',
      },
    ],
  },
  {
    id: 'sizing',
    title: '4. Minimum Trade Sizes & Small-Account Flexibility',
    badge: 'TRADE SIZING',
    summary:
      'ATHEER imposes zero artificial dollar minimums—you can trade down to Capital.com exact broker minDealSize depending strictly on account balance and risk limits.',
    keywords: ['minimum', 'minDealSize', 'small', 'size', 'btc', 'gold', 'units', 'margin', 'risk', 'notional', 'default'],
    quickLink: { label: 'Open Order Entry Ticket', screen: 'order_entry' },
    secondaryLink: { label: 'Open Trading & Automation Settings', screen: 'settings_trading' },
    bullets: [
      {
        heading: 'Exact Broker Minimums (No Artificial Floor)',
        detail:
          'Every CFD enforces Capital.com verified minDealSize and sizeIncrement (e.g., 0.0001 units for BTCUSD, 0.01 for GOLD, 0.1 for major FX pairs, 1 for Stocks). Even on smaller balances, trades down to broker minDealSize execute normally.',
      },
      {
        heading: 'Units / Margin $ / Risk $ / Notional $ Modes',
        detail:
          'Switch freely between Units, Margin $, Stop-Loss Risk $, and Notional $ on Order Entry. Use "Min (X)" to snap directly to minDealSize, or "Max Fit" to solve the largest size allowed under current margin, reserve, exposure, and risk policy caps.',
      },
      {
        heading: 'Order Ticket Default Quantity',
        detail:
          'Configure Default Quantity in Preferences -> Trading & Automation (supports decimals down to 0.0001). Switching to high-price CFDs automatically scales oversized defaults safely downward toward the instrument minimum step.',
      },
    ],
  },
  {
    id: 'allocation',
    title: '5. Portfolio Capital Allocation & Risk Policy Controls',
    badge: 'PORTFOLIO & RISK',
    summary:
      'Choose between deploying up to 100% of your portfolio flexibly across one or many assets, or enforcing strict per-asset-class capital ceilings.',
    keywords: ['allocation', 'portfolio', '100%', 'flexible', 'pool', 'budget', 'exposure', 'reserve', 'drawdown', 'risk policy'],
    quickLink: { label: 'Configure Capital Allocation', screen: 'settings_capital' },
    secondaryLink: { label: 'Configure Risk Policy', screen: 'settings_risk' },
    bullets: [
      {
        heading: 'Flexible Full-Portfolio Pool (Default)',
        detail:
          'In FLEXIBLE_POOL mode, your deployable pool equals (100% - Reserve Cash %). By default Reserve Cash is 0% (100% deployable), allowing allocation of up to the full portfolio into a single asset class (e.g. 100% Crypto or 100% Commodities) or any multi-asset mix.',
      },
      {
        heading: 'Strict Per-Asset-Class Budgets',
        detail:
          'Switch to ASSET_CLASS_BUDGETS mode when you want hard per-bucket margin ceilings (Commodities, FX, Indices/Rates, Equities/Crypto) with 1-click presets including 100% single-class deployments or Balanced 30/25/20/25.',
      },
      {
        heading: 'Central Risk Policy Ceilings (Per Environment)',
        detail:
          'Each environment maintains independent caps: Max Risk / Trade (%), Max Portfolio Exposure (% of equity in aggregate notional), Margin Reserve Minimum (% free equity post-trade), Daily/Weekly Loss Caps, Max Drawdown %, and Max Concurrent Positions.',
      },
    ],
  },
  {
    id: 'atheer_mind',
    title: '6. Inside Atheer Mind / ATIE: 9 Agents, 5 Skills & 12-Point Gate',
    badge: 'ATHEER MIND',
    summary:
      'Deep technical breakdown of how Atheer Mind classifies regimes, validates 12 institutional hard gates, calculates net expected value, and triggers SIGNAL_ONLY vs EXECUTED.',
    keywords: ['atie', 'atheer mind', 'agents', 'skills', 'gate', 'signal_only', 'auto-trade', 'autoexecute', 'z-score', 'ev'],
    quickLink: { label: 'Open Atheer AI (ATIE)', screen: 'ai_intelligence' },
    secondaryLink: { label: 'Open Orders & Execution', screen: 'orders_execution' },
    bullets: [
      {
        heading: '9 Specialist Analytical Agents + 5 Intelligence Skills',
        detail:
          'Every 25-second scan runs Regime Classification, Trend Alignment, Mean-Reversion Z-Score, Candlestick Microstructure, Spread/Liquidity Efficiency, Higher-Timeframe Confluence, Macro Blackout Filtering, Portfolio Correlation Guard, and Risk-Bounded Kelly/Fixed-R Sizing across 5 intelligence skills.',
      },
      {
        heading: '12-Point Institutional Gate & Asymmetric Net EV',
        detail:
          'Proposals require >= 1.5R reward-to-risk and positive expected value after spread/slippage friction: NetEV(R) = P(win)*RewardR - (1 - P(win))*1.0 - SpreadDragR > 0. Auto-sizing solves the largest valid step quantity compliant with all caps.',
        formula: 'NetEV(R) = P(win) * RewardR - (1 - P(win)) - (Spread / RiskUnit)',
      },
      {
        heading: 'SIGNAL_ONLY vs EXECUTED Mode',
        detail:
          'When Scanner is ON and Auto-Trade (autoExecute) is OFF, passing setups log as SIGNAL_ONLY without dispatching orders. Enable Auto-Trade—or click "Enable Auto-Trade & Execute Now"—to route compliant proposals automatically through RiskAndOmsEngine.',
      },
    ],
  },
  {
    id: 'candlestick_microstructure',
    title: '7. Causal Candlestick Buyer–Seller Battle Microstructure',
    badge: 'MICROSTRUCTURE',
    summary:
      'Reads completed candles without future-bar lookahead to measure buyer/seller dominance, wick rejection, and prior-swing liquidity sweeps.',
    keywords: ['candlestick', 'microstructure', 'wick', 'body', 'sweep', 'absorption', 'buyer', 'seller', 'causal'],
    quickLink: { label: 'Inspect Live Microstructure', screen: 'ai_intelligence' },
    secondaryLink: { label: 'Open Advanced Charting', screen: 'charting' },
    bullets: [
      {
        heading: 'Strict Zero-Leakage Candle Anatomy',
        detail:
          'All microstructure metrics compute strictly on completed index t <= N - 2 so live incomplete bars or future candles never distort signals. Every candle is decomposed into normalized body ratio, upper/lower rejection wicks, close location in bar range, and ATR-scaled body impulse.',
        formula:
          'bodyRatio = |C - O| / R   |   upperWick = (H - max(O,C)) / R   |   lowerWick = (min(O,C) - L) / R   |   closePos = (C - L) / R',
      },
      {
        heading: 'Liquidity Sweep & Order-Flow Absorption Detection',
        detail:
          'Comparing bar t against the prior 12 completed swings detects institutional stop-runs: BULL_SWEEP_REJECT triggers when price breaks below prior 12-bar Low yet closes back above prior Low with closePos >= 55%. BEAR_SWEEP_REJECT mirrors upside false breakouts.',
        formula:
          'BULL_SWEEP_REJECT: Low < Prior12Low AND Close >= Prior12Low AND closePosInRange >= 0.55',
      },
      {
        heading: 'Composite Momentum Score (-100 to +100)',
        detail:
          'Combines signed ATR body strength, close position bias, 1-bar/5-bar ATR momentum, and +/-18 absorption bonuses into BUYER_ABSORPTION, SELLER_ABSORPTION, BUYER_DOMINANCE, SELLER_DOMINANCE, BALANCED_CONTEST, or DOJI_INDECISION.',
      },
    ],
  },
  {
    id: 'active_management',
    title: '8. 24/7 Adaptive Active Trade Management (Hold EV vs Opp Cost)',
    badge: 'ACTIVE AI MANAGER',
    summary:
      'Replaces static entry-and-forget trading with continuous post-entry probability re-pricing, asset-class ATR trailing stops, partial profit taking, and capital rotation.',
    keywords: ['active management', 'trailing stop', 'partial close', 'take profit', 'hold ev', 'opportunity cost', 'exit'],
    quickLink: { label: 'View Active Trade Board', screen: 'ai_intelligence' },
    secondaryLink: { label: 'Manage Open Positions', screen: 'positions' },
    bullets: [
      {
        heading: 'Hold Expected Value vs Competing Opportunity Cost',
        detail:
          'Continuously updates heuristic P(Target) and P(Stop) from unrealized R, MFE/MAE excursions, S/R reaction, higher-timeframe alignment, and financing/spread drag, then compares Net Hold EV against feasible competing setups across the automated universe.',
        formula:
          'EV_hold = P(TP)*RemUpsideR - P(SL)*DownsideR - SpreadDragR - HoldingDragR   |   OppCost = max(0, NetBestAltEV - max(0, EV_hold))',
      },
      {
        heading: 'Eight Deterministic Active Protection & Exit States',
        detail:
          '1) EMERGENCY_EXIT: critical margin breach or extreme spread shock. 2) STRUCTURAL_EXIT: opposing regime flip + absorption + negative EV. 3) OPPORTUNITY_ROTATION: feasible superior alternative exceeds switch threshold net of switching costs. 4) EARLY_EXIT: momentum deceleration or large MFE profit giveback. 5) PARTIAL_CLOSE: step-quantized scale-out >= +1.15R. 6) TRAIL_STOP: monotonic ATR-scaled stop tightening. 7) PROTECT_PROFIT: moves stop to entry cost buffer / profit floor. 8) HOLD: structure aligned.',
      },
      {
        heading: 'Hedging Protection, Pending Reconciliation & ADR-001 Precedence',
        detail:
          'Protective exits and monotonic SL tightening bypass new-entry halts so open capital is never trapped. Closes and partial closes require terminal broker ACCEPTED confirmations and verify netting size reduction before marking CLOSED or CONFIRMED—preserving RECONCILIATION_REQUIRED otherwise.',
      },
    ],
  },
  {
    id: 'strategies',
    title: '9. Quantitative Strategies & Walk-Forward Backtesting',
    badge: 'RESEARCH & ALGO',
    summary:
      'Validate quantitative strategies on historical Capital.com candles using rolling out-of-sample Walk-Forward analysis, Monte Carlo stress tests, and spread/slippage checks.',
    keywords: ['strategy', 'strategies', 'backtest', 'walk-forward', 'monte carlo', 'arm', 'drift', 'qualification'],
    quickLink: { label: 'Open Strategies', screen: 'strategies' },
    secondaryLink: { label: 'Open Research & Backtest', screen: 'strategy_research' },
    bullets: [
      {
        heading: 'Multi-Regime Strategy Catalog',
        detail:
          'Strategies declare compatible asset classes and market regimes (TRENDING_UP, TRENDING_DOWN, BREAKOUT, RANGE_BOUND, HIGH_VOLATILITY) with bounded parameters and automatic execution drift monitoring (HEALTHY, THROTTLED, PAUSED).',
      },
      {
        heading: 'Research & Backtest Workbench',
        detail:
          'Run historical simulations with Walk-Forward rolling validation, 1x–3x spread/slippage stress multipliers, and Monte Carlo drawdown percentiles before arming any strategy on Paper, Demo, or Live.',
      },
    ],
  },
  {
    id: 'supervision',
    title: '10. Position Supervision, Audit Ledger & Emergency Controls',
    badge: 'OPERATIONS & SAFETY',
    summary:
      'Monitor active trades with automated breakeven/trailing-stop supervision, SHA-256 hash-chained audit logs, config rollback, and instant kill-switch controls.',
    keywords: ['positions', 'supervision', 'breakeven', 'trailing', 'emergency', 'kill', 'halt', 'flatten', 'audit', 'rollback'],
    quickLink: { label: 'Open Positions Monitor', screen: 'positions' },
    secondaryLink: { label: 'Open Emergency Controls', screen: 'emergency_controls' },
    bullets: [
      {
        heading: 'Automated Position Supervision & 1-Click Partial Close',
        detail:
          'Positions support live Breakeven shifts, ATR trailing stops, step-quantized 50% Partial Close buttons, and direct 1-click Active AI action execution dispatching cleanly through durable OMS outbox records.',
      },
      {
        heading: 'Emergency Kill Switch & Flatten All',
        detail:
          'Operations -> Emergency Controls provides a 1-click Global Entry Halt (immediately blocks new Manual, Strategy, and ATIE entries) and Flatten All Positions across the active environment while keeping risk-reducing closes operational.',
      },
      {
        heading: 'Configuration Revision History & Rollback',
        detail:
          'Every modification to Risk Policy, Capital Allocation, Trading Defaults, Leverage, or Indicators appends a versioned snapshot in Preferences -> Configuration & History with 1-click restore.',
      },
    ],
  },
  {
    id: 'screens',
    title: '11. Complete Navigation & Screen Directory',
    badge: 'SCREEN REFERENCE',
    summary:
      'Quick reference to every screen across the 5 workstation sidebar groups (plus Cmd+K / Search CFDs anytime).',
    keywords: ['navigation', 'screens', 'sidebar', 'overview', 'workspace', 'charting', 'diagnostics', 'health', 'clipboard'],
    quickLink: { label: 'Open Overview Dashboard', screen: 'overview' },
    secondaryLink: { label: 'Open Drag-Dock Workspace', screen: 'trading_workspace' },
    bullets: [
      {
        heading: 'WORKSPACE Group',
        detail:
          'Overview, Trading Workspace, Workspace Editor, Capital.com CFDs (live 7-asset-class screener), Advanced Charting, and Workspace Manager.',
      },
      {
        heading: 'TRADING Group',
        detail:
          'Order Entry (Units/Margin/Risk/Notional ticket + Risk Preflight), Orders & Execution (working orders & durable outbox), Positions (live P&L, SL/TP editing, partial/full close, Active AI badges), Portfolio & Capital.',
      },
      {
        heading: 'INTELLIGENCE, OPERATIONS & PREFERENCES Groups',
        detail:
          'Intelligence: Atheer AI (ATIE), Strategies, Research & Backtest, Signals Center, Risk & VaR Analytics, Calendar. Operations: Credentials Vault, Paper/Demo/Live, Diagnostics, System Health, Audit & Security, Emergency Controls, Backup. Preferences: Risk Policy, Position Sizing, Trading & Automation, App Profile, Config History, Clipboard & Transfer, Platform Manual.',
      },
    ],
  },
  {
    id: 'troubleshooting',
    title: '12. Troubleshooting Blocked Orders & Common Messages',
    badge: 'TROUBLESHOOTING',
    summary:
      'Exact root causes and 1-click resolutions whenever an order logs SIGNAL_ONLY, RISK_BLOCKED, or fails preflight.',
    keywords: ['error', 'blocked', 'signal_only', 'risk_blocked', 'exposure', 'margin', 'allocation', 'disarmed', 'hedging'],
    quickLink: { label: 'Check Risk Policy Settings', screen: 'settings_risk' },
    secondaryLink: { label: 'Check Execution Monitor', screen: 'orders_execution' },
    bullets: [
      {
        heading: 'ATIE log shows SIGNAL_ONLY',
        detail:
          'Cause: ATIE Scanner is enabled, but Auto-Trade (autoExecute) is OFF. Resolution: Open Atheer AI (ATIE) and click "Enable Auto-Trade & Execute Now" (or toggle Auto-Trade ON).',
      },
      {
        heading: 'RISK_BLOCKED: Max portfolio exposure exceeded',
        detail:
          'Cause: Aggregate notional value of open positions + new order exceeds Max Portfolio Exposure %. Resolution: Reduce trade size toward broker minDealSize or adjust Max Portfolio Exposure % in Preferences -> Risk Policy Settings.',
      },
      {
        heading: 'CAPITAL_ALLOCATION_EXCEEDED',
        detail:
          'Cause: Asset-Class Budget mode restricted that bucket or Reserve Cash % blocked full deployment. Resolution: Open Preferences -> Trading & Automation -> Portfolio Capital Allocation, select "Flexible Full-Portfolio Pool" with 0% Reserve Cash (100% Deployable) or apply a 100% preset.',
      },
      {
        heading: 'Hedging mode active on broker account (Partial Close)',
        detail:
          'Cause: Capital.com account has hedgingMode = true, where opposing market orders open a separate hedged leg instead of reducing the open ticket. Resolution: Use Full Close or Trail Stop, or switch your Capital.com account settings to netting mode.',
      },
      {
        heading: 'LIVE account DISARMED / Quote STALE',
        detail:
          'Cause: LIVE trading requires explicit Live Arming after connecting; stale quotes occur if broker connection dropped or market is closed. Resolution: Arm Live in Operations -> Paper / Demo / Live, or reconnect & sync in Operations -> API Credentials Vault.',
      },
    ],
  },
];

type VisualTabId = 'architecture' | 'onboarding' | 'candlestick' | 'active_ev';

const VISUAL_TABS: Array<{ id: VisualTabId; label: string }> = [
  { id: 'architecture', label: 'Architecture Blueprint' },
  { id: 'onboarding', label: 'Login -> ATIE Sequence' },
  { id: 'candlestick', label: 'Candlestick Battle' },
  { id: 'active_ev', label: '24/7 Active EV & Regimes' },
];

export function PlatformManualView() {
  const { snapshot, setScreen, notify } = useTrading();
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState<string>('ALL');
  const [visualTab, setVisualTab] = useState<VisualTabId>('architecture');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingVisionPdf, setExportingVisionPdf] = useState(false);

  const env = snapshot?.activeEnvironment ?? 'DEMO';
  const account = snapshot?.accounts.find((a) => a.environment === env);
  const policy = snapshot?.riskPolicy[env];
  const alloc = snapshot?.capitalAllocation;
  const atie = snapshot?.atieConfig;

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SECTIONS.filter((sec) => {
      if (activeId !== 'ALL' && sec.id !== activeId) return false;
      if (!q) return true;
      return (
        sec.title.toLowerCase().includes(q) ||
        sec.summary.toLowerCase().includes(q) ||
        sec.keywords.some((k) => k.includes(q)) ||
        sec.bullets.some(
          (b) =>
            b.heading.toLowerCase().includes(q) ||
            b.detail.toLowerCase().includes(q) ||
            (b.formula && b.formula.toLowerCase().includes(q))
        )
      );
    });
  }, [query, activeId]);

  const allocMode = alloc?.allocationMode ?? 'FLEXIBLE_POOL';
  const deployablePct = Math.max(0, 100 - (alloc?.reserveCashPct ?? 0));

  const handleDownloadPdf = async () => {
    if (exportingPdf) return;
    setExportingPdf(true);
    try {
      await generatePlatformPdfGuide(snapshot);
      notify(
        'SUCCESS',
        'Technical PDF Guide Downloaded',
        'Saved ATHEER-Trading-Pro-Complete-Technical-Guide.pdf with diagrams and illustrations.'
      );
    } catch (err) {
      notify(
        'ERROR',
        'PDF Export Failed',
        err instanceof Error ? err.message : 'Unable to generate PDF document'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDownloadVisionPdf = async () => {
    if (exportingVisionPdf) return;
    setExportingVisionPdf(true);
    try {
      await downloadVisionDossierPdf(snapshot);
      notify(
        'SUCCESS',
        'Vision & Design System PDF Downloaded',
        'Saved ATHEER-Trading-Pro-Vision-Design-Dossier.pdf with color tokens, typography, languages, and UX dossier.'
      );
    } catch (err) {
      notify(
        'ERROR',
        'Vision PDF Export Failed',
        err instanceof Error ? err.message : 'Unable to generate Vision Dossier PDF'
      );
    } finally {
      setExportingVisionPdf(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header + PDF Download CTA */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[var(--accent-gold)] shrink-0" />
            <h1 className="font-display text-xl font-bold">
              ATHEER Trading Pro — Operations &amp; Technical Guide
            </h1>
          </div>
          <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-3xl">
            Complete reference covering initial login, Capital.com vault sync, small-account sizing, Atheer Mind (ATIE), causal candlestick microstructure, 24/7 active post-entry trade management, and execution safety.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (activeId !== 'ALL') setActiveId('ALL');
              }}
              placeholder="Search manual (EV, sweep, SIGNAL_ONLY)..."
              className="w-full pl-8 pr-3 py-2 text-xs rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] outline-none focus:border-[var(--accent-gold)]"
            />
          </div>

          <button
            type="button"
            disabled={exportingPdf}
            onClick={handleDownloadPdf}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] hover:brightness-105 disabled:opacity-60 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            {exportingPdf ? 'Building Visual PDF...' : 'Download Technical PDF Guide'}
          </button>
        </div>
      </div>

      {/* Live Workstation Status Summary */}
      {snapshot && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <div className="flex items-center justify-between text-[var(--text-muted)]">
              <span>Active Account ({env})</span>
              <Wallet className="w-3.5 h-3.5 text-[var(--accent-teal)]" />
            </div>
            <div className="font-mono font-bold text-sm mt-1 truncate tabular-nums">
              {account?.accountName ?? env} · ${(account?.equity ?? 0).toFixed(2)}
            </div>
            <button
              type="button"
              onClick={() => setScreen('portfolio')}
              className="mt-1.5 text-[11px] text-[var(--accent-teal)] hover:underline whitespace-nowrap"
            >
              Manage Sub-Accounts →
            </button>
          </div>

          <div className="p-3.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <div className="flex items-center justify-between text-[var(--text-muted)]">
              <span>ATIE Auto-Trade &amp; Active AI</span>
              <Cpu className="w-3.5 h-3.5 text-[var(--accent-gold)]" />
            </div>
            <div className="font-mono font-bold text-sm mt-1 flex items-center gap-1.5">
              {atie?.autoExecute ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-[var(--positive)] shrink-0" />
                  <span className="text-[var(--positive)]">AUTO-TRADE ON</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 text-[var(--warning)] shrink-0" />
                  <span className="text-[var(--warning)]">SIGNAL-ONLY (OFF)</span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => setScreen('ai_intelligence')}
              className="mt-1.5 text-[11px] text-[var(--accent-teal)] hover:underline whitespace-nowrap"
            >
              Active Mgmt {atie?.activeTradeManagementEnabled !== false ? 'ON' : 'OFF'} · Open ATIE →
            </button>
          </div>

          <div className="p-3.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <div className="flex items-center justify-between text-[var(--text-muted)]">
              <span>Capital Allocation Mode</span>
              <Layers className="w-3.5 h-3.5 text-[var(--accent-teal)]" />
            </div>
            <div className="font-mono font-bold text-sm mt-1 tabular-nums">
              {allocMode === 'FLEXIBLE_POOL' ? 'Flexible Pool' : 'Per-Class Budgets'} · {deployablePct}%
            </div>
            <button
              type="button"
              onClick={() => setScreen('settings_capital')}
              className="mt-1.5 text-[11px] text-[var(--accent-teal)] hover:underline whitespace-nowrap"
            >
              Configure 100% / Mix →
            </button>
          </div>

          <div className="p-3.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <div className="flex items-center justify-between text-[var(--text-muted)]">
              <span>Risk Policy ({env})</span>
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--positive)]" />
            </div>
            <div className="font-mono font-bold text-sm mt-1 tabular-nums">
              Risk {policy?.maxRiskPerTradePct ?? 1}% · Exp {policy?.maxPortfolioExposurePct ?? 100}%
            </div>
            <button
              type="button"
              onClick={() => setScreen('settings_risk')}
              className="mt-1.5 text-[11px] text-[var(--accent-teal)] hover:underline whitespace-nowrap"
            >
              Adjust Risk Caps →
            </button>
          </div>
        </div>
      )}

      {/* Vision, Design System, Languages & UX Downloadable Dossier Center */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Palette className="w-4 h-4 text-[var(--accent-teal)] shrink-0" />
              <h2 className="font-display text-base font-bold">
                Vision, Design System, Languages &amp; UX Dossier Downloads
              </h2>
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-3xl">
              Complete cohesive documentation suite outlining ATHEER Trading Pro&apos;s strategic vision, Obsidian UI design tokens, self-hosted anti-jitter typography, full-stack languages, and trader UX ergonomics—available in both PDF and Markdown (.md) formats.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={exportingVisionPdf}
              onClick={handleDownloadVisionPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[var(--accent-teal)] text-[#07090d] hover:brightness-105 disabled:opacity-60 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              {exportingVisionPdf ? 'Building Dossier PDF...' : 'Download Vision & Design PDF'}
            </button>
            <a
              href="/downloads/ATHEER-Trading-Pro-Vision-Design-Dossier.pdf"
              download="ATHEER-Trading-Pro-Vision-Design-Dossier.pdf"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-teal)] whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5 text-[var(--accent-teal)] shrink-0" />
              Direct Static PDF
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {BLUEPRINT_MD_DOCS.map((doc) => (
            <div
              key={doc.id}
              className="p-3.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[var(--text-muted)]">
                  <span>{doc.code}</span>
                  <span className="text-[var(--accent-teal)] font-semibold">.{doc.format.toLowerCase()}</span>
                </div>
                <div className="text-xs font-semibold text-[var(--text-primary)] mt-1">
                  {doc.title}
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] mt-1 leading-relaxed">
                  {doc.description}
                </p>
              </div>
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]/70">
                <span className="font-mono text-[10px] text-[var(--text-muted)] truncate">
                  {doc.filename}
                </span>
                <a
                  href={doc.href}
                  download={doc.filename}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-gold)] whitespace-nowrap shrink-0"
                >
                  <FileCode2 className="w-3 h-3 text-[var(--accent-gold)] shrink-0" />
                  Download .md
                </a>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Visual Architecture, Onboarding, Candlestick & Active EV Diagrams Showcase */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
          <div>
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[var(--accent-gold)]" />
              <h2 className="font-display text-base font-bold">
                Visual System Blueprints &amp; Mermaid Flow Diagrams
              </h2>
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Interactive architecture schematics, login-to-AI workflow diagrams, candlestick microstructure anatomy, and active EV curves (all included inside the downloadable PDF).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {VISUAL_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setVisualTab(tab.id)}
                className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                  visualTab === tab.id
                    ? 'bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] font-semibold'
                    : 'bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {visualTab === 'architecture' && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                4-Tier Institutional Trading Blueprint
              </div>
              <img
                src={architectureHeroImg}
                alt="ATHEER 4-Tier Quantitative Trading Architecture"
                className="w-full rounded-md border border-[var(--border-subtle)] object-cover"
              />
              <p className="text-[11px] text-[var(--text-secondary)]">
                Data ingestion &amp; multi-sub-account sync feed Atheer Mind and the 24/7 Active Trade Manager, while Central Risk Authority governs execution through durable broker outbox reconciliation.
              </p>
            </div>
            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                {MANUAL_MERMAID_DIAGRAMS[0].title}
              </div>
              <MermaidDiagram chart={MANUAL_MERMAID_DIAGRAMS[0].code} />
              <p className="text-[11px] text-[var(--text-secondary)]">
                {MANUAL_MERMAID_DIAGRAMS[0].subtitle}
              </p>
            </div>
          </div>
        )}

        {visualTab === 'onboarding' && (
          <div className="space-y-3">
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              {MANUAL_MERMAID_DIAGRAMS[1].title}
            </div>
            <MermaidDiagram chart={MANUAL_MERMAID_DIAGRAMS[1].code} />
            <p className="text-[11px] text-[var(--text-secondary)]">
              {MANUAL_MERMAID_DIAGRAMS[1].subtitle}
            </p>
          </div>
        )}

        {visualTab === 'candlestick' && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Buyer–Seller Wick Absorption &amp; Liquidity Sweep Rejection
              </div>
              <img
                src={candlestickBattleImg}
                alt="Candlestick Buyer Seller Battle and Liquidity Sweep Diagram"
                className="w-full rounded-md border border-[var(--border-subtle)] object-cover"
              />
            </div>
            <div className="space-y-3">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Causal Anatomy Equations (Bar t &lt;= N - 2)
              </div>
              <div className="rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] p-3.5 space-y-2 text-xs">
                <div className="font-mono text-[11px] text-[var(--accent-teal)]">
                  bodyRatio = |Close - Open| / max(High - Low, 1e-8)
                </div>
                <div className="font-mono text-[11px] text-[var(--accent-teal)]">
                  lowerWickRatio = (min(Open, Close) - Low) / Range
                </div>
                <div className="font-mono text-[11px] text-[var(--accent-teal)]">
                  upperWickRatio = (High - max(Open, Close)) / Range
                </div>
                <div className="font-mono text-[11px] text-[var(--accent-gold)]">
                  BULL_SWEEP_REJECT: Low &lt; Prior12Low &amp;&amp; Close &gt;= Prior12Low &amp;&amp; closePos &gt;= 0.55
                </div>
                <div className="font-mono text-[11px] text-[var(--negative)]">
                  BEAR_SWEEP_REJECT: High &gt; Prior12High &amp;&amp; Close &lt;= Prior12High &amp;&amp; closePos &lt;= 0.45
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] pt-1 leading-relaxed">
                  Strictly excludes incomplete live bars and future indices so backtests and live ATIE evaluations operate on identical causal inputs.
                </p>
              </div>
            </div>
          </div>
        )}

        {visualTab === 'active_ev' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  Monotonic ATR Trailing Stop &amp; EV Hold vs Opportunity Cost
                </div>
                <img
                  src={activeEvCurveImg}
                  alt="Active Trade Management EV Curve and Trailing Stop Staircase"
                  className="w-full rounded-md border border-[var(--border-subtle)] object-cover"
                />
              </div>
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  {MANUAL_MERMAID_DIAGRAMS[3].title}
                </div>
                <MermaidDiagram chart={MANUAL_MERMAID_DIAGRAMS[3].code} />
              </div>
            </div>
            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                {MANUAL_MERMAID_DIAGRAMS[2].title}
              </div>
              <MermaidDiagram chart={MANUAL_MERMAID_DIAGRAMS[2].code} />
            </div>
          </div>
        )}
      </section>

      {/* 7-Asset-Class Capital.com Active Management Calibration Table */}
      <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-bold">
              Capital.com 7-Asset-Class Active Trade Management Calibration
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Asset-class-specific ATR trailing multipliers, partial scale-out fractions, spread-to-ATR limits, and opportunity-cost rotation thresholds.
            </p>
          </div>
          <span className="text-[11px] font-mono text-[var(--accent-teal)]">
            ASSET_CLASS_ACTIVE_SPECS
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
                <th className="py-2 pr-3 font-medium">Asset Class</th>
                <th className="py-2 px-3 font-medium">ATR Trail Mult</th>
                <th className="py-2 px-3 font-medium">Default Partial Close</th>
                <th className="py-2 px-3 font-medium">Max Spread / ATR</th>
                <th className="py-2 px-3 font-medium">Trail Min Profit</th>
                <th className="py-2 pl-3 font-medium">Opp-Cost Switch Threshold</th>
              </tr>
            </thead>
            <tbody>
              {ASSET_ACTIVE_SPECS_ROWS.map((row) => (
                <tr
                  key={row.assetClass}
                  className="border-b border-[var(--border-subtle)]/60 hover:bg-[var(--bg-surface-elevated)]"
                >
                  <td className="py-2 pr-3 font-mono font-semibold text-[var(--text-primary)]">
                    {row.assetClass}
                  </td>
                  <td className="py-2 px-3 font-mono text-[var(--accent-gold)]">{row.trailMult}</td>
                  <td className="py-2 px-3 font-mono">{row.partialPct}</td>
                  <td className="py-2 px-3 font-mono">{row.maxSpreadAtr}</td>
                  <td className="py-2 px-3 font-mono text-[var(--positive)]">{row.trailMinR}</td>
                  <td className="py-2 pl-3 font-mono text-[var(--accent-teal)]">{row.oppSwitchR}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Main TOC + Chapters Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Table of Contents */}
        <div className="lg:col-span-3 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-3 space-y-1 lg:sticky lg:top-4">
          <div className="px-2.5 pb-1.5 text-xs font-display font-semibold flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-[var(--accent-gold)]" />
            Manual Chapters
          </div>
          <button
            type="button"
            onClick={() => setActiveId('ALL')}
            className={`w-full text-left px-2.5 py-1.5 rounded text-xs transition-colors ${
              activeId === 'ALL'
                ? 'bg-[var(--bg-surface-elevated)] text-[var(--accent-gold)] font-semibold border border-[var(--border-subtle)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            All Chapters ({SECTIONS.length})
          </button>
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setActiveId(s.id)}
              className={`w-full text-left px-2.5 py-1.5 rounded text-xs transition-colors truncate ${
                activeId === s.id
                  ? 'bg-[var(--bg-surface-elevated)] text-[var(--accent-teal)] font-semibold border border-[var(--border-subtle)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {s.title}
            </button>
          ))}

          <div className="pt-3 mt-2 border-t border-[var(--border-subtle)] space-y-2 px-2 text-[11px] text-[var(--text-muted)]">
            <div className="flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              <FileText className="w-3 h-3 text-[var(--accent-teal)]" />
              Exportable Dossiers
            </div>
            <button
              type="button"
              disabled={exportingVisionPdf}
              onClick={handleDownloadVisionPdf}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-teal)] text-[11px] font-medium whitespace-nowrap"
            >
              <Download className="w-3 h-3 text-[var(--accent-teal)]" />
              {exportingVisionPdf ? 'Building...' : 'Vision & Design PDF'}
            </button>
            <a
              href="/downloads/ATHEER-Trading-Pro-Complete-Vision-Design-Dossier.md"
              download="ATHEER-Trading-Pro-Complete-Vision-Design-Dossier.md"
              className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-teal)] text-[11px] font-medium whitespace-nowrap"
            >
              <FileCode2 className="w-3 h-3 text-[var(--accent-teal)]" />
              Master Dossier (.md)
            </a>
            <button
              type="button"
              disabled={exportingPdf}
              onClick={handleDownloadPdf}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-gold)] text-[11px] font-medium whitespace-nowrap"
            >
              <Download className="w-3 h-3 text-[var(--accent-gold)]" />
              {exportingPdf ? 'Generating...' : 'Technical Ops PDF'}
            </button>
            <div className="flex items-center gap-1.5 pt-0.5">
              <Activity className="w-3 h-3 text-[var(--accent-teal)]" />
              <span className="font-mono text-[10px]">docs/blueprint/</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Lock className="w-3 h-3" />
              <span>Always synced with build</span>
            </div>
          </div>
        </div>

        {/* Manual Content Cards */}
        <div className="lg:col-span-9 space-y-4">
          {filteredSections.length === 0 ? (
            <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-8 text-center text-xs text-[var(--text-muted)]">
              No manual chapters matched &ldquo;{query}&rdquo;. Clear the search box to view all {SECTIONS.length} chapters.
            </div>
          ) : (
            filteredSections.map((sec) => (
              <section
                key={sec.id}
                className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
                  <div>
                    <span className="inline-block px-2 py-0.5 rounded font-mono text-[10px] font-semibold bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--accent-teal)] mb-1.5">
                      {sec.badge}
                    </span>
                    <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                      {sec.title}
                    </h2>
                    <p className="text-xs text-[var(--text-secondary)] mt-1">{sec.summary}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {sec.quickLink && (
                      <button
                        type="button"
                        onClick={() => setScreen(sec.quickLink!.screen)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] whitespace-nowrap"
                      >
                        <Settings className="w-3 h-3" />
                        {sec.quickLink.label}
                      </button>
                    )}
                    {sec.secondaryLink && (
                      <button
                        type="button"
                        onClick={() => setScreen(sec.secondaryLink!.screen)}
                        className="px-2.5 py-1 rounded text-[11px] font-medium border border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--accent-teal)] whitespace-nowrap"
                      >
                        {sec.secondaryLink.label}
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5">
                  {sec.bullets.map((b) => (
                    <div
                      key={b.heading}
                      className="p-3 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)]/70"
                    >
                      <div className="text-xs font-semibold text-[var(--text-primary)]">
                        {b.heading}
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                        {b.detail}
                      </p>
                      {b.formula && (
                        <div className="mt-2 px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono text-[11px] text-[var(--accent-teal)] overflow-x-auto">
                          {b.formula}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
