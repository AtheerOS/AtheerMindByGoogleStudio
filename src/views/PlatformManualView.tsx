import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Cpu,
  Layers,
  Lock,
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  Wallet,
} from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import type { ScreenId } from '../types/trading.ts';

interface ManualSection {
  id: string;
  title: string;
  badge: string;
  summary: string;
  keywords: string[];
  quickLink?: { label: string; screen: ScreenId };
  secondaryLink?: { label: string; screen: ScreenId };
  bullets: Array<{ heading: string; detail: string }>;
}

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
          'ATIE and Gemini generate market regime analysis, directional setups, and executive briefs. Neither AI model submits directly to Capital.com; every proposal routes through the Central Risk Authority preflight and Execution Orchestrator.',
      },
      {
        heading: 'Unified Single-Path Order Pipeline',
        detail:
          'Manual tickets, armed quantitative strategies, and autonomous ATIE proposals use the exact same deterministic risk validation, margin calculation, idempotency key tracking, and Capital.com broker execution adapter—with no artificial approval queues or secondary token gates.',
      },
      {
        heading: 'Full Multi-Asset Capital.com CFD Support',
        detail:
          'Covers Currencies (FX), Commodities, Cryptocurrencies, Equity Indices, Interest Rates, Stocks/ETFs, and Bonds with authentic broker dealing bounds synced directly from Capital.com.',
      },
    ],
  },
  {
    id: 'onboarding',
    title: '2. Quick-Start Onboarding & Broker Authentication',
    badge: 'GETTING STARTED',
    summary:
      'Connect your Capital.com credentials, unlock the operator session, sync live CFDs, and verify quote integrity before trading.',
    keywords: ['onboarding', 'setup', 'vault', 'credentials', 'api', 'passcode', 'unlock', 'sync'],
    quickLink: { label: 'Open API Credentials Vault', screen: 'api_credentials' },
    secondaryLink: { label: 'Open Capital.com CFDs', screen: 'market_watch' },
    bullets: [
      {
        heading: 'Step 1 — Unlock Operator Session',
        detail:
          'Click Unlock in the top bar (or press any protected action) and enter your operator passcode. This unlocks configuration updates, order submission, and strategy arming.',
      },
      {
        heading: 'Step 2 — Connect Capital.com Vault',
        detail:
          'Navigate to Operations -> API Credentials Vault, enter your Capital.com Demo or Live API key, identifier email, and password, then click Authenticate & Sync. Credentials are encrypted in the server vault.',
      },
      {
        heading: 'Step 3 — Verify Live Quotes & Dealing Specs',
        detail:
          'Open Workspace -> Capital.com CFDs to verify real-time Bid/Ask quotes, spreads, and synced dealing rules (minDealSize, sizeIncrement, leverageMax, quoteCurrency).',
      },
    ],
  },
  {
    id: 'accounts',
    title: '3. Environments & Multi Sub-Account Management',
    badge: 'ACCOUNTS',
    summary:
      'Operate seamlessly across isolated $100k PAPER, Capital.com DEMO, and Capital.com LIVE environments with full sub-account switching and real-time sync.',
    keywords: ['paper', 'demo', 'live', 'sub-account', 'subaccount', 'balance', 'equity', 'arm'],
    quickLink: { label: 'Open Paper / Demo / Live', screen: 'environment_selector' },
    secondaryLink: { label: 'Open Portfolio & Capital', screen: 'portfolio' },
    bullets: [
      {
        heading: 'Primary & Linked Sub-Accounts',
        detail:
          'If your Capital.com login manages multiple sub-accounts (for example, ATHEER Trading and secondary sub-accounts), ATHEER displays and synchronizes each sub-account independently. Switch active sub-accounts from the top bar selector, Portfolio & Capital, or directly on the Order Entry ticket.',
      },
      {
        heading: 'PAPER vs DEMO vs LIVE Safety Gate',
        detail:
          'PAPER runs an isolated $100,000 virtual simulation (resettable anytime in Portfolio). DEMO routes real API orders to Capital.com demo servers. LIVE requires explicit owner Live Arming in Operations -> Paper / Demo / Live before any real-money order can dispatch.',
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
      'ATHEER imposes zero artificial dollar minimums—you can trade down to Capital.com’s exact broker minimum deal size depending strictly on your account balance and risk limits.',
    keywords: ['minimum', 'minDealSize', 'small', 'size', 'btc', 'gold', 'units', 'margin', 'risk', 'notional', 'default'],
    quickLink: { label: 'Open Order Entry Ticket', screen: 'order_entry' },
    secondaryLink: { label: 'Open Trading & Automation Settings', screen: 'settings_trading' },
    bullets: [
      {
        heading: 'Exact Broker Minimums (No Artificial Floor)',
        detail:
          'Every CFD uses Capital.com’s verified minDealSize and sizeIncrement (e.g., 0.0001 units for BTCUSD, 0.01 for GOLD, 0.1 for major FX pairs, 1 for Stocks). Even on a small account (such as $1,000), small trades down to broker minDealSize execute normally.',
      },
      {
        heading: 'Units / Margin $ / Risk $ / Notional $ Modes',
        detail:
          'On the Order Entry ticket, switch freely between Units, Margin $, Stop-Loss Risk $, and Notional $. Use "Min (X)" to snap directly to the broker minimum deal size, or "Max Fit" to compute the largest size allowed under your current margin, reserve, exposure, and risk policy caps.',
      },
      {
        heading: 'Order Ticket Default Quantity',
        detail:
          'Configure your preferred Default Quantity in Preferences -> Trading & Automation (supports decimals down to 0.0001). When switching to a high-price CFD on a smaller account, Order Entry automatically adjusts oversized defaults toward the instrument’s safe step.',
      },
    ],
  },
  {
    id: 'allocation',
    title: '5. Portfolio Capital Allocation & Risk Policy Controls',
    badge: 'PORTFOLIO & RISK',
    summary:
      'Choose between deploying up to 100% of your portfolio flexibly across one or many assets, or enforcing strict per-asset-class capital shares.',
    keywords: ['allocation', 'portfolio', '100%', 'flexible', 'pool', 'budget', 'exposure', 'reserve', 'drawdown', 'risk policy'],
    quickLink: { label: 'Configure Capital Allocation', screen: 'settings_capital' },
    secondaryLink: { label: 'Configure Risk Policy', screen: 'settings_risk' },
    bullets: [
      {
        heading: 'Flexible Full-Portfolio Pool (Default)',
        detail:
          'In FLEXIBLE_POOL mode, your deployable pool equals (100% - Reserve Cash %). By default Reserve Cash is 0% (100% deployable), allowing you to allocate up to the full portfolio into a single asset class (like 100% Crypto or 100% Gold) or mix freely while asset-class percentages act as target weights.',
      },
      {
        heading: 'Strict Per-Asset-Class Budgets',
        detail:
          'Switch to ASSET_CLASS_BUDGETS mode when you want hard per-bucket margin ceilings (Commodities, FX, Indices/Rates, Equities/Crypto). Use 1-click presets such as "100% Crypto / Equities", "100% Commodities", "100% FX", or "Balanced 30/25/20/25".',
      },
      {
        heading: 'Core Risk Policy Ceilings (Per Environment)',
        detail:
          'Each environment (PAPER, DEMO, LIVE) maintains independent caps: Max Risk / Trade (%), Max Portfolio Exposure (% of equity in aggregate notional), Margin Reserve Minimum (% free equity remaining post-trade), Daily/Weekly Loss Caps, Max Drawdown %, and Max Concurrent Positions.',
      },
    ],
  },
  {
    id: 'atie',
    title: '6. ATIE Autonomous Trading & Signal-Only vs Auto-Trade',
    badge: 'ATIE ENGINE',
    summary:
      'Understand the 9-agent Intelligence Engine, 12-point institutional gate, automated risk-bounded sizing, and why cycles log SIGNAL_ONLY vs EXECUTED.',
    keywords: ['atie', 'signal_only', 'auto-trade', 'autoexecute', 'autonomous', 'agents', 'checklist', 'scan', 'cooldown'],
    quickLink: { label: 'Open Atheer AI (ATIE)', screen: 'ai_intelligence' },
    secondaryLink: { label: 'Open Orders & Execution', screen: 'orders_execution' },
    bullets: [
      {
        heading: 'Auto-Trade Toggle (SIGNAL_ONLY vs EXECUTED)',
        detail:
          'ATIE has two switches: Scanner ON/OFF (enabled) and Auto-Trade ON/OFF (autoExecute). When Scanner is ON and Auto-Trade is OFF, ATIE analyzes markets and logs actionable setups as SIGNAL_ONLY without sending broker orders. Turn Auto-Trade ON—or click "Enable Auto-Trade & Execute Now"—to route compliant proposals automatically.',
      },
      {
        heading: 'Automatic Compliant Sizing',
        detail:
          'Before proposing a trade, ATIE computes the largest order size that simultaneously obeys per-trade stop-loss risk, max portfolio exposure, margin reserve minimum, available margin, and capital allocation—never proposing an oversized lot when smaller compliant units (>= broker minDealSize) fit.',
      },
      {
        heading: '12-Point Gate & Per-Epic Cooldown',
        detail:
          'Every scan checks live quote freshness, market dealing status, regime clarity, higher-timeframe alignment, spread-to-ATR efficiency, reward-to-risk >= 1.5R, positive net EV after spread friction, exposure/margin/allocation caps, emergency halt, and live arming.',
      },
    ],
  },
  {
    id: 'strategies',
    title: '7. Quantitative Strategies & Walk-Forward Backtesting',
    badge: 'RESEARCH & ALGO',
    summary:
      'Validate quantitative strategies on historical Capital.com candles using out-of-sample Walk-Forward analysis, Monte Carlo stress tests, and spread/slippage checks.',
    keywords: ['strategy', 'strategies', 'backtest', 'walk-forward', 'monte carlo', 'arm', 'drift', 'qualification'],
    quickLink: { label: 'Open Strategies', screen: 'strategies' },
    secondaryLink: { label: 'Open Research & Backtest', screen: 'strategy_research' },
    bullets: [
      {
        heading: 'Multi-Regime Strategy Catalog',
        detail:
          'Strategies specify supported asset classes and market regimes (e.g., TRENDING_UP, TRENDING_DOWN, RANGING, HIGH_VOLATILITY) with bounded parameters and automatic drift monitoring (HEALTHY, THROTTLED, PAUSED).',
      },
      {
        heading: 'Research & Backtest Workbench',
        detail:
          'Run historical simulations with Walk-Forward rolling validation, 1x–3x spread/slippage stress tests, and Monte Carlo drawdown confidence bands before arming any strategy on Paper, Demo, or Live.',
      },
    ],
  },
  {
    id: 'supervision',
    title: '8. Position Supervision, Audit & Emergency Controls',
    badge: 'OPERATIONS & SAFETY',
    summary:
      'Monitor active trades with automated breakeven/trailing-stop supervision, full hash-chained audit logs, config rollback, and instant kill-switch controls.',
    keywords: ['positions', 'supervision', 'breakeven', 'trailing', 'emergency', 'kill', 'halt', 'flatten', 'audit', 'rollback', 'backup'],
    quickLink: { label: 'Open Positions Monitor', screen: 'positions' },
    secondaryLink: { label: 'Open Emergency Controls', screen: 'emergency_controls' },
    bullets: [
      {
        heading: 'Automated Position Supervision',
        detail:
          'Positions can automatically shift Stop-Loss to breakeven at target R-multiples, trail profits, or close on max holding time. Partial closes and direct SL/TP edits dispatch straight to Capital.com.',
      },
      {
        heading: 'Emergency Kill Switch & Flatten All',
        detail:
          'Operations -> Emergency Controls provides a 1-click Global Entry Halt (immediately blocks all new Manual, Strategy, and ATIE orders) and Flatten All Positions across the active environment.',
      },
      {
        heading: 'Configuration Revision History & Rollback',
        detail:
          'Every change to Risk Policy, Capital Allocation, Trading Defaults, Leverage, or Indicators writes a versioned revision in Preferences -> Configuration & History with 1-click rollback.',
      },
    ],
  },
  {
    id: 'screens',
    title: '9. Complete Navigation & Screen Directory',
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
          'Overview (KPIs & market pulse), Trading Workspace & Workspace Editor (customizable drag-and-dock layout), Capital.com CFDs (live 7-asset-class quote screener), Advanced Charting (multi-timeframe candles + overlays), Workspace Manager.',
      },
      {
        heading: 'TRADING Group',
        detail:
          'Order Entry (Units/Margin/Risk/Notional ticket + Risk Preflight), Orders & Execution (active working orders, history, durable outbox), Positions (live P&L, SL/TP editing, close/flatten), Portfolio & Capital (sub-accounts & allocation summary).',
      },
      {
        heading: 'INTELLIGENCE & OPERATIONS Groups',
        detail:
          'Intelligence: Atheer AI (ATIE), Strategies, Research & Backtest, Signals Center, Risk & VaR Analytics, Calendar & Events. Operations: Notifications, Broker & Accounts, API Credentials Vault, Paper / Demo / Live, Connection Diagnostics, System Health, Data Quality, Execution Monitor, Incident Center, Audit & Security, Active Sessions, Emergency Controls, Backup & Recovery.',
      },
      {
        heading: 'PREFERENCES Group',
        detail:
          'Risk Policy Settings, Position Sizing, Trading & Automation (Order Defaults, Capital Allocation Mode & Presets, Leverage & Indicators), App/Profile & Audio (including Cloud Journal sync), Configuration & History (versioned rollback), Clipboard & Transfer (JSON/CSV export), and this Platform Manual.',
      },
    ],
  },
  {
    id: 'troubleshooting',
    title: '10. Troubleshooting Blocked Orders & Common Messages',
    badge: 'TROUBLESHOOTING',
    summary:
      'Exact root causes and 1-click resolutions whenever an order logs SIGNAL_ONLY, RISK_BLOCKED, or fails preflight.',
    keywords: ['error', 'blocked', 'signal_only', 'risk_blocked', 'exposure', 'margin', 'allocation', 'disarmed', 'troubleshoot'],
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
          'Cause: Aggregate notional value of open positions + new order exceeds Max Portfolio Exposure % (for example, 0.1 BTC at $95k on a $10k account is 950% notional exposure). Resolution: Reduce trade size toward broker minDealSize (e.g. 0.0001–0.05 BTC) or raise Max Portfolio Exposure % in Preferences -> Risk Policy Settings (e.g. 100%–300% for leveraged CFDs).',
      },
      {
        heading: 'CAPITAL_ALLOCATION_EXCEEDED',
        detail:
          'Cause: Asset-Class Budget mode restricted that asset class (e.g. 5% Equity/Crypto cap) or Reserve Cash % blocked full deployment. Resolution: Open Preferences -> Trading & Automation -> Portfolio Capital Allocation, select "Flexible Full-Portfolio Pool" with 0% Reserve Cash (100% Deployable) or assign 100% to your chosen asset class.',
      },
      {
        heading: 'Max compliant size below broker minDealSize',
        detail:
          'Cause: At your current account balance and strict Per-Trade Risk % / Exposure % caps, even the smallest Capital.com lot (minDealSize) exceeds one risk ceiling. Resolution: Use a tighter Stop-Loss distance (if safe), switch to a smaller min-notional CFD, or adjust Max Risk / Exposure % in Risk Policy Settings.',
      },
      {
        heading: 'LIVE account DISARMED / Quote STALE',
        detail:
          'Cause: LIVE trading requires explicit Live Arming after connecting; stale quotes occur if broker connection dropped or market is closed. Resolution: Arm Live in Operations -> Paper / Demo / Live, or reconnect & sync in Operations -> API Credentials Vault.',
      },
    ],
  },
];

export function PlatformManualView() {
  const { snapshot, setScreen } = useTrading();
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState<string>('ALL');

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
            b.heading.toLowerCase().includes(q) || b.detail.toLowerCase().includes(q)
        )
      );
    });
  }, [query, activeId]);

  const allocMode = alloc?.allocationMode ?? 'FLEXIBLE_POOL';
  const deployablePct = Math.max(0, 100 - (alloc?.reserveCashPct ?? 0));

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[var(--accent-gold)]" />
            <h1 className="font-display text-xl font-bold">
              ATHEER Trading Pro — Operations &amp; Configuration Manual
            </h1>
          </div>
          <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-3xl">
            Complete reference for institutional risk governance, minimum trade sizing, flexible full-portfolio capital allocation, ATIE autonomous trading, multi sub-account management, and troubleshooting.
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (activeId !== 'ALL') setActiveId('ALL');
            }}
            placeholder="Search manual (e.g. SIGNAL_ONLY, 100%, min)..."
            className="w-full pl-8 pr-3 py-2 text-xs rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] outline-none focus:border-[var(--accent-gold)]"
          />
        </div>
      </div>

      {/* Live Workstation Status Summary inside Manual */}
      {snapshot && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <div className="flex items-center justify-between text-[var(--text-muted)]">
              <span>Active Account ({env})</span>
              <Wallet className="w-3.5 h-3.5 text-[var(--accent-teal)]" />
            </div>
            <div className="font-mono font-bold text-sm mt-1 truncate">
              {account?.accountName ?? env} · ${(account?.equity ?? 0).toFixed(2)}
            </div>
            <button
              type="button"
              onClick={() => setScreen('portfolio')}
              className="mt-1.5 text-[11px] text-[var(--accent-teal)] hover:underline"
            >
              Manage Sub-Accounts →
            </button>
          </div>

          <div className="p-3.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <div className="flex items-center justify-between text-[var(--text-muted)]">
              <span>ATIE Auto-Trade Gate</span>
              <Cpu className="w-3.5 h-3.5 text-[var(--accent-gold)]" />
            </div>
            <div className="font-mono font-bold text-sm mt-1 flex items-center gap-1.5">
              {atie?.autoExecute ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-[var(--positive)]" />
                  <span className="text-[var(--positive)]">AUTO-TRADE ON</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 text-[var(--warning)]" />
                  <span className="text-[var(--warning)]">SIGNAL-ONLY (OFF)</span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => setScreen('ai_intelligence')}
              className="mt-1.5 text-[11px] text-[var(--accent-teal)] hover:underline"
            >
              Open ATIE Controls →
            </button>
          </div>

          <div className="p-3.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <div className="flex items-center justify-between text-[var(--text-muted)]">
              <span>Capital Allocation Mode</span>
              <Layers className="w-3.5 h-3.5 text-[var(--accent-teal)]" />
            </div>
            <div className="font-mono font-bold text-sm mt-1">
              {allocMode === 'FLEXIBLE_POOL' ? 'Flexible Pool' : 'Per-Class Budgets'} · {deployablePct}%
            </div>
            <button
              type="button"
              onClick={() => setScreen('settings_capital')}
              className="mt-1.5 text-[11px] text-[var(--accent-teal)] hover:underline"
            >
              Configure 100% / Mix →
            </button>
          </div>

          <div className="p-3.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <div className="flex items-center justify-between text-[var(--text-muted)]">
              <span>Risk Policy ({env})</span>
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--positive)]" />
            </div>
            <div className="font-mono font-bold text-sm mt-1">
              Risk {policy?.maxRiskPerTradePct ?? 1}% · Exp {policy?.maxPortfolioExposurePct ?? 100}%
            </div>
            <button
              type="button"
              onClick={() => setScreen('settings_risk')}
              className="mt-1.5 text-[11px] text-[var(--accent-teal)] hover:underline"
            >
              Adjust Risk Caps →
            </button>
          </div>
        </div>
      )}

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

          <div className="pt-3 mt-2 border-t border-[var(--border-subtle)] space-y-1.5 px-2 text-[11px] text-[var(--text-muted)]">
            <div className="flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              <Activity className="w-3 h-3 text-[var(--accent-teal)]" />
              Markdown Source
            </div>
            <div className="font-mono text-[10px]">docs/PLATFORM_MANUAL.md</div>
            <div className="flex items-center gap-1.5 pt-1">
              <Lock className="w-3 h-3" />
              <span>Always synced with build</span>
            </div>
          </div>
        </div>

        {/* Manual Content Cards */}
        <div className="lg:col-span-9 space-y-4">
          {filteredSections.length === 0 ? (
            <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-8 text-center text-xs text-[var(--text-muted)]">
              No manual chapters matched &ldquo;{query}&rdquo;. Clear the search box to view all 10 chapters.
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
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
                      >
                        <Settings className="w-3 h-3" />
                        {sec.quickLink.label}
                      </button>
                    )}
                    {sec.secondaryLink && (
                      <button
                        type="button"
                        onClick={() => setScreen(sec.secondaryLink!.screen)}
                        className="px-2.5 py-1 rounded text-[11px] font-medium border border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--accent-teal)]"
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
