import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Brain,
  CandlestickChart as CandleIcon,
  CheckCircle2,
  Cpu,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
  Zap,
} from 'lucide-react';
import { InfoTip } from '../components/Tooltip.tsx';
import { useTrading } from '../context/TradingContext.tsx';
import { api } from '../services/apiClient.ts';
import type {
  AtieAnalysisSnapshot,
  CandleResolution,
  ChiefIntelligenceCycle,
  MarketRegime,
  RiskPreflightResult,
} from '../types/trading.ts';

function regimeColor(regime: MarketRegime): string {
  switch (regime) {
    case 'TRENDING_UP':
    case 'BREAKOUT':
      return 'text-[var(--positive)]';
    case 'TRENDING_DOWN':
      return 'text-[var(--negative)]';
    case 'HIGH_VOLATILITY':
    case 'EVENT_DRIVEN':
    case 'TRANSITIONAL_UNCERTAIN':
      return 'text-[var(--warning)]';
    default:
      return 'text-[var(--accent-teal)]';
  }
}

export function AtheerAiView() {
  const { snapshot, selectedEpic, setSelectedEpic, setScreen, notify, runAction } = useTrading();
  const [resolution, setResolution] = useState<CandleResolution>('MINUTE_15');
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<AtieAnalysisSnapshot | null>(null);
  const [intelCycle, setIntelCycle] = useState<ChiefIntelligenceCycle | null>(null);
  const [cycleLoading, setCycleLoading] = useState(false);
  const [geminiBrief, setGeminiBrief] = useState<string | null>(null);
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [preflight, setPreflight] = useState<RiskPreflightResult | null>(null);
  const [checkingPreflight, setCheckingPreflight] = useState(false);

  if (!snapshot) return null;

  const env = snapshot.activeEnvironment;
  const sessionActive = env === 'PAPER' || Boolean(snapshot.vaultStatus[env].sessionActive);
  const activeAccount = snapshot.accounts.find((a) => a.environment === env);
  const liveNeedsArming = env === 'LIVE' && !activeAccount?.liveArmed;
  const atieCfg = snapshot.atieConfig;
  const activeEpic = snapshot.instruments.some((i) => i.brokerEpic === selectedEpic)
    ? selectedEpic
    : snapshot.instruments[0]?.brokerEpic ?? '';

  const runAnalysis = async () => {
    if (!activeEpic) {
      notify('WARNING', 'No instrument selected', 'Connect Capital.com API in Vault to analyze live markets.');
      return;
    }
    setAnalyzing(true);
    setPreflight(null);
    setBriefError(null);
    try {
      const res = await api.analyzeAtie(activeEpic, resolution);
      setAnalysis(res);
      setGeminiBrief(null);
      notify(
        'SUCCESS',
        `ATIE evaluated ${res.epic} (${res.regime})`,
        res.verdict === 'ACTIONABLE_PROPOSAL'
          ? 'Actionable risk-bounded trade proposal generated.'
          : 'Explicit NO_TRADE_WAIT discipline recommended.'
      );
    } catch (err) {
      notify('ERROR', 'ATIE analysis failed', err instanceof Error ? err.message : undefined);
    } finally {
      setAnalyzing(false);
    }
  };

  const requestGeminiBrief = async () => {
    if (!activeEpic) return;
    setBriefLoading(true);
    setBriefError(null);
    try {
      const res = await runAction(
        () => api.generateGeminiBrief(activeEpic, resolution),
        `Generated AI executive brief for ${activeEpic}`
      );
      if (res) {
        setGeminiBrief(res.brief);
      }
    } catch (err) {
      setBriefError(err instanceof Error ? err.message : 'Unable to generate Gemini brief');
    } finally {
      setBriefLoading(false);
    }
  };

  const runCentralPreflight = async () => {
    if (!analysis?.proposal) return;
    setCheckingPreflight(true);
    try {
      const res = await runAction(
        () =>
          api.proposeAtieOrder({
            epic: analysis.epic,
            direction: analysis.proposal!.direction,
            size: analysis.proposal!.suggestedSize,
            stopLoss: analysis.proposal!.stopLoss,
            takeProfit: analysis.proposal!.takeProfit,
          }),
        `Evaluated ATIE ${analysis.proposal.direction} proposal via Central Risk Authority`
      );
      if (res) {
        setPreflight(res.preflight);
      }
    } finally {
      setCheckingPreflight(false);
    }
  };

  const runIntelligenceCycle = async () => {
    if (!activeEpic) return;
    setCycleLoading(true);
    try {
      const res = await runAction(
        () => api.runIntelligenceCycle(activeEpic, resolution),
        `Chief Intelligence Agent completed 5-skill synthesis for ${activeEpic}`
      );
      if (res?.cycle) {
        setIntelCycle(res.cycle);
        setAnalysis(res.cycle.analysis);
      }
    } finally {
      setCycleLoading(false);
    }
  };

  const confirmExecuteOrder = async () => {
    if (!analysis?.proposal || !activeAccount) return;
    const inst = snapshot.instruments.find((i) => i.brokerEpic === analysis.epic);
    if (!inst) {
      notify('ERROR', 'Instrument metadata unavailable', `Unable to resolve ${analysis.epic}`);
      return;
    }
    const idempotencyKey = `atie-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const res = await runAction(
      () =>
        api.submitOrder({
          environment: env,
          accountId: activeAccount.accountId,
          instrumentId: inst.instrumentId,
          origin: 'ATIE_AUTONOMOUS',
          direction: analysis.proposal!.direction,
          orderType: 'MARKET',
          requestedSize: analysis.proposal!.suggestedSize,
          stopLoss: analysis.proposal!.stopLoss,
          takeProfit: analysis.proposal!.takeProfit,
          idempotencyKey,
        }),
      `Submitted risk-validated ATIE order (${analysis.proposal!.direction} ${analysis.proposal!.suggestedSize} ${analysis.epic})`
    );
    if (res) {
      setPreflight(null);
      setScreen('orders_execution');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Brain className="w-5 h-5 text-[var(--accent-gold)]" />
            <h1 className="font-display text-xl font-bold">
              Atheer AI Adaptive Trading Intelligence Engine (ATIE)
            </h1>
            <InfoTip
              title="9-Agent Institutional Decision Engine"
              content="ATIE evaluates live Capital.com price bars, market regime, 12-point institutional criteria, and adaptive strategy drift across 9 specialist agents. Every actionable proposal still passes Central Risk Authority preflight before any broker order is submitted."
              dismissHint="Switch instrument or timeframe anytime to re-evaluate."
            />
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            Quantitative multi-agent analysis grounded strictly in authentic Capital.com {env} market data. Zero bypass of Central Risk Authority.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeEpic}
            onChange={(e) => {
              setSelectedEpic(e.target.value);
              setPreflight(null);
            }}
            disabled={snapshot.instruments.length === 0}
            className="px-3 py-2 text-xs font-mono rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] disabled:opacity-50"
          >
            {snapshot.instruments.length === 0 ? (
              <option value="">No synced instruments</option>
            ) : (
              snapshot.instruments.map((inst) => (
                <option key={inst.instrumentId} value={inst.brokerEpic}>
                  {inst.brokerEpic} — {inst.displayName}
                </option>
              ))
            )}
          </select>

          <select
            value={resolution}
            onChange={(e) => setResolution(e.target.value as CandleResolution)}
            className="px-3 py-2 text-xs font-mono rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
          >
            <option value="MINUTE">1m</option>
            <option value="MINUTE_5">5m</option>
            <option value="MINUTE_15">15m</option>
            <option value="HOUR">1h</option>
            <option value="HOUR_4">4h</option>
            <option value="DAY">1D</option>
          </select>

          <button
            type="button"
            disabled={analyzing || !sessionActive || !activeEpic}
            onClick={runAnalysis}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] disabled:opacity-40"
          >
            <Cpu className="w-3.5 h-3.5" />
            {analyzing ? 'Evaluating 9 Agents...' : 'Run ATIE Analysis'}
          </button>

          <button
            type="button"
            disabled={cycleLoading || !sessionActive || !activeEpic}
            onClick={runIntelligenceCycle}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md border border-[var(--accent-gold)] text-[var(--accent-gold)] hover:bg-[var(--accent-gold)]/10 disabled:opacity-40"
          >
            <Zap className="w-3.5 h-3.5" />
            {cycleLoading ? 'Running 5 Skills...' : 'Chief Intelligence Cycle'}
          </button>

          <button
            type="button"
            disabled={briefLoading || !sessionActive || !activeEpic}
            onClick={requestGeminiBrief}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md border border-[var(--accent-teal)] text-[var(--accent-teal)] hover:bg-[var(--accent-teal)]/10 disabled:opacity-40"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {briefLoading ? 'Drafting Brief...' : 'Gemini Executive Brief'}
          </button>
        </div>
      </div>

      {/* ATIE Autonomous Trading Engine Control Panel */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-[var(--accent-gold)]" />
            <div>
              <div className="font-display text-sm font-semibold">
                ATIE Autonomous Trading Engine ({env})
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                Scans Capital.com CFDs every 25s across all 9 agents and routes every ACTIONABLE_PROPOSAL through Central Risk Authority & unified Execution Orchestrator.
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`font-mono text-[11px] font-bold ${
                !atieCfg.enabled
                  ? 'text-[var(--text-muted)]'
                  : liveNeedsArming
                  ? 'text-[var(--warning)]'
                  : atieCfg.autoExecute
                  ? 'text-[var(--positive)]'
                  : 'text-[var(--accent-teal)]'
              }`}
            >
              {!atieCfg.enabled
                ? 'PAUSED'
                : liveNeedsArming
                ? 'LIVE DISARMED (OWNER ARM REQUIRED)'
                : atieCfg.autoExecute
                ? `ACTIVE · AUTO-TRADING (${env})`
                : 'ACTIVE · SIGNAL-ONLY'}
            </span>

            <button
              type="button"
              onClick={() =>
                runAction(
                  () => api.updateAtieConfig({ enabled: !atieCfg.enabled }),
                  atieCfg.enabled ? 'Paused ATIE autonomous scanner' : 'Enabled ATIE autonomous scanner'
                )
              }
              className={`px-3 py-1.5 text-xs font-semibold rounded-md border ${
                atieCfg.enabled
                  ? 'border-[var(--positive)] text-[var(--positive)] bg-[var(--positive)]/10'
                  : 'border-[var(--border-subtle)] text-[var(--text-secondary)] bg-[var(--bg-input)]'
              }`}
            >
              Scanner: {atieCfg.enabled ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={() =>
                runAction(
                  () => api.updateAtieConfig({ autoExecute: !atieCfg.autoExecute }),
                  atieCfg.autoExecute ? 'Switched ATIE to signal-only mode' : 'Enabled ATIE policy-gated auto-execution'
                )
              }
              className={`px-3 py-1.5 text-xs font-semibold rounded-md border whitespace-nowrap ${
                atieCfg.autoExecute
                  ? 'border-[var(--accent-gold)] text-[var(--accent-gold)] bg-[var(--accent-gold)]/10'
                  : 'border-[var(--border-subtle)] text-[var(--text-secondary)] bg-[var(--bg-input)]'
              }`}
            >
              Auto-Trade: {atieCfg.autoExecute ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={() =>
                runAction(
                  () =>
                    api.updateAtieConfig({
                      activeTradeManagementEnabled: !(atieCfg.activeTradeManagementEnabled !== false),
                    }),
                  atieCfg.activeTradeManagementEnabled !== false
                    ? 'Paused autonomous post-entry Active Trade Management'
                    : 'Enabled 24/7 Active Trade Management (EV + Candlestick trailing/exits)'
                )
              }
              className={`px-3 py-1.5 text-xs font-semibold rounded-md border whitespace-nowrap ${
                atieCfg.activeTradeManagementEnabled !== false
                  ? 'border-[var(--accent-teal)] text-[var(--accent-teal)] bg-[var(--accent-teal)]/10'
                  : 'border-[var(--border-subtle)] text-[var(--text-secondary)] bg-[var(--bg-input)]'
              }`}
            >
              Active Mgmt: {atieCfg.activeTradeManagementEnabled !== false ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              disabled={!sessionActive}
              onClick={async () => {
                const res = await runAction(() => api.runAtieAutoCycle(), 'Completed ATIE autonomous trading cycle');
                if (res) {
                  notify(
                    res.executed > 0 ? 'SUCCESS' : 'INFO',
                    `ATIE Cycle: ${res.evaluated} CFD(s) evaluated, ${res.executed} order(s) executed`,
                    res.skipped
                  );
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] disabled:opacity-40"
            >
              <Play className="w-3.5 h-3.5" />
              Run Autonomous Cycle Now
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[var(--text-secondary)]">
            <label className="flex items-center gap-1.5">
              <span>Timeframe:</span>
              <select
                value={atieCfg.resolution}
                onChange={(e) =>
                  runAction(
                    () => api.updateAtieConfig({ resolution: e.target.value as CandleResolution }),
                    `Updated ATIE autonomous timeframe to ${e.target.value}`
                  )
                }
                className="px-2 py-1 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
              >
                <option value="MINUTE_5">5m</option>
                <option value="MINUTE_15">15m</option>
                <option value="HOUR">1h</option>
                <option value="HOUR_4">4h</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <span>Max ATIE Positions:</span>
              <select
                value={atieCfg.maxConcurrentPositions}
                onChange={(e) =>
                  runAction(
                    () => api.updateAtieConfig({ maxConcurrentPositions: Number(e.target.value) }),
                    'Updated ATIE max concurrent positions'
                  )
                }
                className="px-2 py-1 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
              >
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <span>Cooldown: {atieCfg.cooldownMinutes}m/epic</span>
          </div>

          <div className="font-mono text-[11px] text-[var(--text-muted)]">
            Last scan: {atieCfg.lastScanAt ? new Date(atieCfg.lastScanAt).toLocaleTimeString() : 'Awaiting active Capital.com session'}
          </div>
        </div>

        {atieCfg.enabled && !atieCfg.autoExecute && !liveNeedsArming && (
          <div className="p-2.5 rounded bg-[var(--warning)]/10 border border-[var(--warning)]/40 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[var(--warning)]">
              ATIE Scanner is in <strong>SIGNAL-ONLY</strong> mode (Auto-Trade OFF) — actionable proposals are logged without submitting market orders.
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  runAction(
                    () => api.updateAtieConfig({ autoExecute: true }),
                    'Enabled ATIE policy-gated auto-execution'
                  )
                }
                className="px-3 py-1 rounded border border-[var(--accent-gold)] text-[var(--accent-gold)] font-semibold hover:bg-[var(--accent-gold)]/10"
              >
                Enable Auto-Trade
              </button>
              <button
                type="button"
                onClick={() =>
                  runAction(async () => {
                    await api.updateAtieConfig({ autoExecute: true });
                    return api.runAtieAutoCycle();
                  }, 'Enabled Auto-Trade and ran immediate ATIE execution cycle')
                }
                className="px-3 py-1 rounded bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] font-semibold"
              >
                Enable Auto-Trade &amp; Execute Now
              </button>
            </div>
          </div>
        )}

        {liveNeedsArming && (
          <div className="p-2.5 rounded bg-[var(--warning)]/10 border border-[var(--warning)]/40 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[var(--warning)]">
              LIVE account is currently DISARMED. Click Arm LIVE Execution in Demo / Live Selector to activate live broker order routing.
            </span>
            <button
              type="button"
              onClick={() => setScreen('environment_selector')}
              className="px-3 py-1 rounded bg-[var(--live-crimson)] text-white font-semibold"
            >
              Arm LIVE Execution
            </button>
          </div>
        )}
      </div>

      {!sessionActive && (
        <div className="bg-[var(--bg-surface)] border border-[var(--warning)]/50 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <div className="font-semibold text-[var(--warning)]">
              Capital.com {env} Session Inactive
            </div>
            <div className="text-[var(--text-secondary)]">
              Authenticate your Capital.com {env} credentials in the API Vault so ATIE can ingest authentic live market candles and Bid/Ask quotes.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setScreen('api_credentials')}
            className="px-3.5 py-2 rounded-md font-semibold bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
          >
            Open API Vault
          </button>
        </div>
      )}

      {briefError && (
        <div className="bg-[var(--bg-surface)] border border-[var(--warning)]/50 rounded-lg p-3 text-xs text-[var(--warning)]">
          Gemini Executive Brief unavailable: {briefError}
        </div>
      )}

      {geminiBrief && (
        <div className="bg-[var(--bg-surface)] border border-[var(--accent-teal)]/40 rounded-lg p-4 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-display font-semibold text-[var(--accent-teal)]">
              <Sparkles className="w-4 h-4" />
              Executive Desk Brief ({activeEpic} · {resolution})
            </div>
            <button
              type="button"
              onClick={() => setGeminiBrief(null)}
              className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              Dismiss
            </button>
          </div>
          <div className="text-xs text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed">
            {geminiBrief}
          </div>
        </div>
      )}

      {(intelCycle || snapshot.intelligenceCycle) && (() => {
        const c = intelCycle ?? snapshot.intelligenceCycle!;
        return (
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2">
                <Brain className="w-4 h-4 text-[var(--accent-gold)]" />
                <h2 className="font-display text-sm font-semibold">
                  Chief Intelligence Agent · 5-Skill Advisory Cycle ({c.epic} · {c.resolution})
                </h2>
              </div>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                Posture {c.overallPosture} · Conf {c.confidencePct}% · {c.executiveBrief?.model ?? 'ATIE'} · {c.cycleId}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5 text-xs">
              {c.skillRuns.map((sk) => (
                <div
                  key={sk.skillId}
                  className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] space-y-1"
                >
                  <div className="flex items-center justify-between gap-1 font-mono text-[10px]">
                    <span
                      className={
                        sk.status === 'PASS'
                          ? 'text-[var(--positive)] font-bold'
                          : sk.status === 'BLOCK'
                          ? 'text-[var(--negative)] font-bold'
                          : 'text-[var(--warning)] font-bold'
                      }
                    >
                      {sk.status}
                    </span>
                    <span className="text-[var(--text-muted)] tabular-nums">{sk.score}/100</span>
                  </div>
                  <div className="font-semibold text-[var(--text-primary)] truncate">{sk.name}</div>
                  <div className="text-[11px] text-[var(--text-secondary)] line-clamp-3">{sk.summary}</div>
                </div>
              ))}
            </div>
            {c.executiveBrief && (
              <div className="p-3 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-[var(--accent-teal)]">{c.executiveBrief.executiveSummary}</div>
                  <span className="font-mono text-[10px] font-semibold text-[var(--accent-gold)]">
                    {c.executiveBrief.suggestedAction}
                  </span>
                </div>
                <p className="text-[var(--text-secondary)] leading-relaxed">{c.executiveBrief.regimeInterpretation}</p>
                <div className="text-[11px]">
                  <div className="font-mono font-semibold text-[var(--text-muted)] mb-1">KEY RISKS &amp; UNCERTAINTIES</div>
                  <ul className="list-disc list-inside text-[var(--text-secondary)] space-y-0.5">
                    {c.executiveBrief.keyRisks.map((r, idx) => (
                      <li key={idx}>{r}</li>
                    ))}
                  </ul>
                </div>
                <div className="text-[10px] font-mono text-[var(--text-muted)] pt-1 border-t border-[var(--border-subtle)]/50">
                  {c.executiveBrief.disclaimer}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {!analysis ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-10 text-center space-y-2">
          <div className="font-display text-sm font-semibold">
            Ready to Evaluate {activeEpic || 'Market'} Across All 9 Specialist Agents
          </div>
          <p className="text-xs text-[var(--text-muted)] max-w-xl mx-auto">
            Click "Run ATIE Analysis" above to classify the quantitative Market Regime, score the 12-Point Institutional Opportunity Checklist, verify adaptive strategy drift, and produce either an invalidated Trade Proposal or explicit NO_TRADE_WAIT discipline.
          </p>
        </div>
      ) : (
        <>
          {/* Top Row: Market Regime & Verdict / Trade Proposal */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Market Regime & Uncertainty Panel */}
            <div className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
                <div className="font-display text-sm font-semibold">
                  Market Regime & Uncertainty
                </div>
                <span className={`font-mono text-[11px] font-bold ${regimeColor(analysis.regime)}`}>
                  {analysis.regime} · {analysis.regimeConfidencePct}%
                </span>
              </div>

              <p className="text-xs text-[var(--text-secondary)]">{analysis.regimeRationale}</p>

              <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                <div className="p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                  <div className="text-[10px] text-[var(--text-muted)]">Primary / HTF</div>
                  <div className="font-semibold mt-0.5">
                    {analysis.multiTimeframeSummary.primaryBias} / {analysis.multiTimeframeSummary.higherTfTrend}
                  </div>
                </div>
                <div className="p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                  <div className="text-[10px] text-[var(--text-muted)]">ADX / RSI</div>
                  <div className="font-semibold mt-0.5">
                    {analysis.multiTimeframeSummary.adxProxy} / {analysis.multiTimeframeSummary.rsi}
                  </div>
                </div>
                <div className="p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                  <div className="text-[10px] text-[var(--text-muted)]">ATR% / Spread%</div>
                  <div className="font-semibold mt-0.5">
                    {analysis.multiTimeframeSummary.atrPct}% / {analysis.multiTimeframeSummary.spreadToAtrPct}%
                  </div>
                </div>
              </div>

              {analysis.microstructure && (
                <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                      <CandleIcon className="w-3.5 h-3.5 text-[var(--accent-teal)]" />
                      Candlestick Buyer–Seller Battle
                    </span>
                    <span className="font-mono text-[11px] font-bold text-[var(--accent-gold)] tabular-nums">
                      {analysis.microstructure.battleVerdict} · {analysis.microstructure.momentumScore}/100
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-[11px] font-mono tabular-nums">
                    <div>
                      <div className="text-[10px] text-[var(--text-muted)]">Body</div>
                      <div className="font-semibold">{Math.round(analysis.microstructure.bodyRatio * 100)}%</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[var(--text-muted)]">Upper Wick</div>
                      <div className="font-semibold text-[var(--negative)]">
                        {Math.round(analysis.microstructure.upperWickRatio * 100)}%
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[var(--text-muted)]">Lower Wick</div>
                      <div className="font-semibold text-[var(--positive)]">
                        {Math.round(analysis.microstructure.lowerWickRatio * 100)}%
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[var(--text-muted)]">Sweep</div>
                      <div className="font-semibold truncate">{analysis.microstructure.liquiditySweep}</div>
                    </div>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    {analysis.microstructure.summary}
                  </div>
                </div>
              )}

              {analysis.uncertaintyNotes.length > 0 && (
                <div className="p-2.5 rounded bg-[var(--warning)]/10 border border-[var(--warning)]/30 space-y-1">
                  <div className="text-[11px] font-semibold text-[var(--warning)] flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Explicit Uncertainty &amp; Limitations
                  </div>
                  <ul className="list-disc list-inside text-[11px] text-[var(--text-secondary)] space-y-0.5">
                    {analysis.uncertaintyNotes.map((u, idx) => (
                      <li key={idx}>{u}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="text-[11px] font-mono text-[var(--text-muted)] pt-1 border-t border-[var(--border-subtle)]/60">
                Provenance: {analysis.dataProvenance.join(' · ')}
              </div>
            </div>

            {/* Verdict & Risk-Gated Execution Card */}
            <div className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[var(--accent-teal)]" />
                  <h2 className="font-display text-sm font-semibold">
                    ATIE Decision Verdict ({analysis.epic})
                  </h2>
                </div>
                <span
                  className={`font-mono text-xs font-bold ${
                    analysis.verdict === 'ACTIONABLE_PROPOSAL'
                      ? 'text-[var(--positive)]'
                      : 'text-[var(--warning)]'
                  }`}
                >
                  {analysis.verdict === 'ACTIONABLE_PROPOSAL' ? 'ACTIONABLE PROPOSAL' : 'NO TRADE — WAIT'}
                </span>
              </div>

              <p className="text-xs text-[var(--text-secondary)]">{analysis.verdictReason}</p>

              {analysis.proposal ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs font-mono tabular-nums">
                    <div className="p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                      <div className="text-[10px] text-[var(--text-muted)]">Side</div>
                      <div
                        className={`font-bold mt-0.5 ${
                          analysis.proposal.direction === 'BUY'
                            ? 'text-[var(--positive)]'
                            : 'text-[var(--negative)]'
                        }`}
                      >
                        {analysis.proposal.direction}
                      </div>
                    </div>
                    <div className="p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                      <div className="text-[10px] text-[var(--text-muted)]">Entry</div>
                      <div className="font-semibold mt-0.5">{analysis.proposal.entryPrice}</div>
                    </div>
                    <div className="p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                      <div className="text-[10px] text-[var(--text-muted)]">Stop-Loss</div>
                      <div className="font-semibold mt-0.5 text-[var(--negative)]">
                        {analysis.proposal.stopLoss}
                      </div>
                    </div>
                    <div className="p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                      <div className="text-[10px] text-[var(--text-muted)]">Take-Profit</div>
                      <div className="font-semibold mt-0.5 text-[var(--positive)]">
                        {analysis.proposal.takeProfit}
                      </div>
                    </div>
                    <div className="p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                      <div className="text-[10px] text-[var(--text-muted)]">R:R / Net EV</div>
                      <div className="font-semibold mt-0.5">
                        {analysis.proposal.rewardRiskRatio}R / {analysis.proposal.expectedValueNetCostR}R
                      </div>
                    </div>
                    <div className="p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                      <div className="text-[10px] text-[var(--text-muted)]">Suggested Size</div>
                      <div className="font-semibold mt-0.5">{analysis.proposal.suggestedSize}</div>
                    </div>
                  </div>

                  <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px] space-y-1">
                    <div className="font-semibold text-[var(--text-primary)]">
                      Trade Invalidation Conditions
                    </div>
                    <ul className="list-disc list-inside text-[var(--text-secondary)] space-y-0.5">
                      {analysis.proposal.invalidationConditions.map((cond, idx) => (
                        <li key={idx}>{cond}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={checkingPreflight}
                      onClick={runCentralPreflight}
                      className="px-4 py-2 text-xs font-semibold rounded-md border border-[var(--accent-teal)] text-[var(--accent-teal)] hover:bg-[var(--accent-teal)]/10 disabled:opacity-40"
                    >
                      {checkingPreflight ? 'Checking Risk Engine...' : 'Evaluate Risk Preflight'}
                    </button>
                    <button
                      type="button"
                      disabled={preflight?.decision === 'REJECT'}
                      onClick={confirmExecuteOrder}
                      className="px-4 py-2 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] disabled:opacity-40"
                    >
                      Execute Proposal ({env})
                    </button>
                  </div>

                  {preflight && (
                    <div className="p-3 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] space-y-2 text-xs">
                      <div className="flex items-center justify-between font-mono">
                        <span>
                          Central Risk Authority:{' '}
                          <strong
                            className={
                              preflight.decision === 'APPROVE'
                                ? 'text-[var(--positive)]'
                                : 'text-[var(--negative)]'
                            }
                          >
                            {preflight.decision}
                          </strong>
                        </span>
                        <span>
                          Eff. Leverage {preflight.effectiveLeverage ?? '—'}x · Margin $
                          {preflight.estimatedMargin.toFixed(2)} · Risk $
                          {preflight.worstCaseRiskCash.toFixed(2)} ({preflight.worstCaseRiskPct}%)
                        </span>
                      </div>
                      {preflight.reasons.length > 0 && (
                        <div className="text-[11px] text-[var(--negative)]">
                          {preflight.reasons.join(' · ')}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] flex items-start gap-2.5 text-xs">
                  <ShieldAlert className="w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">Capital Preservation Discipline Active</div>
                    <div className="text-[var(--text-secondary)] mt-0.5">
                      ATIE does not force trades when edge, regime clarity, spread efficiency, or portfolio risk alignment fails the 12-point institutional threshold.
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 12-Point Institutional Opportunity Checklist */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold">
                12-Point Institutional Opportunity Checklist
              </h2>
              <span className="font-mono text-xs text-[var(--text-muted)]">
                {analysis.twelvePointChecklist.filter((c) => c.status === 'PASS').length}/12 Passed
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {analysis.twelvePointChecklist.map((chk) => (
                <div
                  key={chk.step}
                  className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs flex items-start gap-2"
                >
                  {chk.status === 'PASS' ? (
                    <CheckCircle2 className="w-4 h-4 text-[var(--positive)] shrink-0 mt-0.5" />
                  ) : chk.status === 'WARN' ? (
                    <AlertTriangle className="w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-4 h-4 text-[var(--negative)] shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold truncate">
                      {chk.step}. {chk.name}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">{chk.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 9-Agent Distributed Architecture Grid */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold">
                9-Agent Distributed Intelligence Architecture
              </h2>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                Analysis {analysis.analysisId}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {analysis.agentReports.map((rep) => (
                <div
                  key={rep.agent}
                  className="p-3 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display font-semibold">{rep.agent}</span>
                    <span
                      className={`font-mono text-[11px] font-bold ${
                        rep.status === 'READY'
                          ? 'text-[var(--positive)]'
                          : rep.status === 'CAUTION'
                          ? 'text-[var(--warning)]'
                          : 'text-[var(--negative)]'
                      }`}
                    >
                      {rep.status} · {rep.confidencePct}%
                    </span>
                  </div>
                  <div className="font-medium text-[var(--text-primary)]">{rep.headline}</div>
                  <ul className="space-y-1 text-[11px] text-[var(--text-secondary)]">
                    {rep.findings.map((f, i) => (
                      <li key={i}>• {f}</li>
                    ))}
                  </ul>
                  <div className="text-[10px] font-mono text-[var(--text-muted)] pt-1 border-t border-[var(--border-subtle)]/50">
                    Sources: {rep.dataSources.join(', ')}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Active Trade Management — Post-Entry Candlestick & EV Opportunity Matrix */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <CandleIcon className="w-4 h-4 text-[var(--accent-teal)]" />
              <h2 className="font-display text-sm font-semibold">
                Active Trade Management — Hold EV vs Opportunity Cost ({env})
              </h2>
            </div>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Evaluates open positions using buyer–seller candle microstructure, probabilistic target vs stop hit rates, monotonic ATR trailing stops, partial closes, and competing setup opportunity cost.
            </p>
          </div>
          <button
            type="button"
            disabled={!sessionActive}
            onClick={() =>
              runAction(
                () => api.getActiveTradeDecisions(),
                'Refreshed adaptive post-entry EV & candlestick management evaluation'
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border border-[var(--accent-teal)] text-[var(--accent-teal)] hover:bg-[var(--accent-teal)]/10 disabled:opacity-40 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Evaluate Open Positions
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                <th className="py-2.5 px-3 font-medium">Instrument</th>
                <th className="py-2.5 px-3 font-medium">Candle Battle</th>
                <th className="py-2.5 px-3 font-medium text-right">P(TP) / P(SL)</th>
                <th className="py-2.5 px-3 font-medium text-right">Open R</th>
                <th className="py-2.5 px-3 font-medium text-right">Hold EV</th>
                <th className="py-2.5 px-3 font-medium text-right">Best Alt / Opp Cost</th>
                <th className="py-2.5 px-3 font-medium">Recommended Action</th>
                <th className="py-2.5 px-3 font-medium text-right">Execute</th>
              </tr>
            </thead>
            <tbody>
              {(snapshot.activeTradeDecisions ?? []).filter((d) => d.environment === env).length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-7 text-center text-[var(--text-muted)]">
                    No active trade EV evaluations yet. Open a position in {env} or click "Evaluate Open Positions".
                  </td>
                </tr>
              ) : (
                (snapshot.activeTradeDecisions ?? [])
                  .filter((d) => d.environment === env)
                  .map((dec) => (
                    <tr key={dec.decisionId} className="border-b border-[var(--border-subtle)]/50">
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-mono font-semibold">{dec.brokerEpic}</div>
                        <div className="text-[10px] font-mono text-[var(--text-muted)]">
                          {dec.direction} · {dec.assetClass}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px]">{dec.microstructureVerdict}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <span className="text-[var(--positive)]">{Math.round(dec.probTargetHit * 100)}%</span>
                        {' / '}
                        <span className="text-[var(--negative)]">{Math.round(dec.probStopHit * 100)}%</span>
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                          dec.unrealizedR >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                        }`}
                      >
                        {dec.unrealizedR >= 0 ? '+' : ''}{dec.unrealizedR}R
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                          dec.expectedValueHoldR >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                        }`}
                      >
                        {dec.expectedValueHoldR >= 0 ? '+' : ''}{dec.expectedValueHoldR}R
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[11px]">
                        {dec.bestAlternativeEpic
                          ? `${dec.bestAlternativeEpic} (+${dec.bestAlternativeEvR}R · Cost ${dec.opportunityCostR}R)`
                          : 'No superior alt'}
                      </td>
                      <td className="py-2.5 px-3">
                        <div
                          className={`font-mono text-[11px] font-bold ${
                            dec.action === 'TAKE_PROFIT_NOW' || dec.action === 'PARTIAL_CLOSE'
                              ? 'text-[var(--accent-gold)]'
                              : dec.action === 'TRAIL_STOP'
                              ? 'text-[var(--accent-teal)]'
                              : dec.action === 'EXIT_FLAT'
                              ? 'text-[var(--negative)]'
                              : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          {dec.action} {dec.executed ? '· APPLIED' : ''}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] max-w-md">
                          {dec.rationale}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                        {dec.action !== 'HOLD' && !dec.executed && (
                          <button
                            type="button"
                            onClick={() =>
                              runAction(
                                () => api.executeActivePositionAction(dec.positionId, dec.action as Exclude<typeof dec.action, 'HOLD'>),
                                `Executed ${dec.action} on ${dec.brokerEpic}`
                              )
                            }
                            className="px-2.5 py-1 rounded bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] font-semibold text-[11px] whitespace-nowrap"
                          >
                            Apply {dec.action}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ATIE Autonomous Decision & Execution Ledger */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-[var(--accent-gold)]" />
            <h2 className="font-display text-sm font-semibold">
              ATIE Autonomous Decision & Execution Log
            </h2>
          </div>
          <span className="text-[11px] text-[var(--text-muted)] font-mono">
            {atieCfg.recentDecisions.length} recent cycle event(s)
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                <th className="py-2.5 px-3 font-medium">Time</th>
                <th className="py-2.5 px-3 font-medium">Env / Epic</th>
                <th className="py-2.5 px-3 font-medium">Regime</th>
                <th className="py-2.5 px-3 font-medium">Verdict</th>
                <th className="py-2.5 px-3 font-medium">Action / Status</th>
                <th className="py-2.5 px-3 font-medium">Risk & OMS Summary</th>
              </tr>
            </thead>
            <tbody>
              {atieCfg.recentDecisions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                    No autonomous ATIE evaluations recorded yet. Connect Capital.com session or click "Run Autonomous Cycle Now".
                  </td>
                </tr>
              ) : (
                atieCfg.recentDecisions.slice(0, 15).map((dec) => (
                  <tr key={dec.decisionId} className="border-b border-[var(--border-subtle)]/50">
                    <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap">
                      {new Date(dec.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-semibold whitespace-nowrap">
                      {dec.environment} · {dec.epic}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px]">{dec.regime}</td>
                    <td className="py-2.5 px-3 font-mono text-[11px]">
                      {dec.verdict === 'ACTIONABLE_PROPOSAL'
                        ? `${dec.direction} ${dec.size ?? ''}`
                        : 'NO_TRADE_WAIT'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] font-bold">
                      <span
                        className={
                          dec.executionStatus === 'EXECUTED'
                            ? 'text-[var(--positive)]'
                            : dec.executionStatus === 'RISK_BLOCKED'
                            ? 'text-[var(--negative)]'
                            : 'text-[var(--warning)]'
                        }
                      >
                        {dec.executionStatus}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-[var(--text-secondary)]">{dec.summary}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Adaptive Strategy Drift & Health Monitoring */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[var(--accent-teal)]" />
            <h2 className="font-display text-sm font-semibold">
              Adaptive Strategy Drift & Performance Decay Monitor
            </h2>
          </div>
          <span className="text-[11px] text-[var(--text-muted)] font-mono">
            Rolling live trade & signal telemetry
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                <th className="py-2.5 px-3 font-medium">Strategy</th>
                <th className="py-2.5 px-3 font-medium">Drift Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Rolling Win Rate</th>
                <th className="py-2.5 px-3 font-medium text-right">Expectancy (R)</th>
                <th className="py-2.5 px-3 font-medium text-right">Consec. Losses</th>
                <th className="py-2.5 px-3 font-medium">Diagnostic Note</th>
              </tr>
            </thead>
            <tbody>
              {(analysis?.strategyHealth ?? snapshot.strategyHealth ?? []).map((h) => (
                <tr key={h.strategyId} className="border-b border-[var(--border-subtle)]/50">
                  <td className="py-2.5 px-3 font-mono font-semibold">{h.strategyId}</td>
                  <td className="py-2.5 px-3 font-mono text-[11px] font-bold">
                    <span
                      className={
                        h.driftStatus === 'NOMINAL'
                          ? 'text-[var(--positive)]'
                          : h.driftStatus === 'WARNING'
                          ? 'text-[var(--warning)]'
                          : 'text-[var(--negative)]'
                      }
                    >
                      {h.driftStatus}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    {h.rollingWinRatePct}%
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    {h.rollingExpectancyR}R
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    {h.consecutiveLosses}
                  </td>
                  <td className="py-2.5 px-3 text-[var(--text-secondary)]">{h.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
