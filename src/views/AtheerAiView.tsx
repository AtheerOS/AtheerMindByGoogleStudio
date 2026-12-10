import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Crosshair,
  FileCode2,
  Maximize2,
  Minimize2,
  Play,
  Power,
  RefreshCw,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { CandlestickChart } from '../components/CandlestickChart.tsx';
import { SkillEditor } from '../components/SkillEditor.tsx';
import { TradeDossierModal } from '../components/TradeDossierModal.tsx';
import { useTrading } from '../context/TradingContext.tsx';
import { api } from '../services/apiClient.ts';
import type {
  ConflictResolutionPolicy,
  OrderDirection,
  QuickCalcPreview,
  SkillExecutionMode,
  TradeDossier,
} from '../types/trading.ts';

function inferStepDecimals(price: number): number {
  const abs = Math.abs(price);
  return abs < 0.05 ? 5 : abs < 5 ? 4 : abs < 200 ? 3 : 2;
}

export function AtheerAiView() {
  const {
    snapshot,
    selectedEpic,
    setSelectedEpic,
    selectedResolution,
    zenMode,
    toggleZenMode,
    runAction,
    notify,
    setScreen,
  } = useTrading();

  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState<'POSITIONS' | 'DOSSIERS'>('POSITIONS');
  const [selectedDossier, setSelectedDossier] = useState<TradeDossier | null>(null);

  // QuickCalc Live Sizing Ticket State
  const [qcDirection, setQcDirection] = useState<OrderDirection>('BUY');
  const [qcRiskMode, setQcRiskMode] = useState<'PCT' | 'CASH'>('PCT');
  const [qcRiskValue, setQcRiskValue] = useState('0.5');
  const [qcSl, setQcSl] = useState('');
  const [qcTp, setQcTp] = useState('');
  const [qcPreview, setQcPreview] = useState<QuickCalcPreview | null>(null);
  const [qcLoading, setQcLoading] = useState(false);

  const runtime = snapshot?.skillRuntime;
  const skills = snapshot?.skills ?? [];
  const activeSkill =
    skills.find((s) => s.skillId === runtime?.activeSkillId) ?? skills[0] ?? null;

  const activeEpic = selectedEpic || runtime?.targetEpic || 'OIL_CRUDE';
  const activeQuote = snapshot?.quotes[activeEpic];
  const activeInstrument = snapshot?.instruments.find((i) => i.brokerEpic === activeEpic);
  const activeEnv = snapshot?.activeEnvironment ?? 'DEMO';
  const activeAcc = snapshot?.accounts.find((a) => a.environment === activeEnv);

  // Seed default SL/TP around live market price whenever epic or direction switches
  useEffect(() => {
    if (!activeQuote) return;
    const mid = qcDirection === 'BUY' ? activeQuote.ask : activeQuote.bid;
    if (!Number.isFinite(mid) || mid <= 0) return;
    const decimals = inferStepDecimals(mid);
    const stopOffset = Math.max(mid * 0.004, activeQuote.spread * 4 || 0.001);
    const targetOffset = stopOffset * 2;
    setQcSl(
      (qcDirection === 'BUY' ? mid - stopOffset : mid + stopOffset).toFixed(decimals)
    );
    setQcTp(
      (qcDirection === 'BUY' ? mid + targetOffset : mid - targetOffset).toFixed(decimals)
    );
  }, [activeEpic, qcDirection, Boolean(activeQuote)]);

  // Debounced live QuickCalc sizing preview
  useEffect(() => {
    const slNum = Number(qcSl);
    const tpNum = Number(qcTp);
    const riskNum = Number(qcRiskValue);
    if (
      !snapshot ||
      !activeEpic ||
      !Number.isFinite(slNum) ||
      !Number.isFinite(tpNum) ||
      !Number.isFinite(riskNum) ||
      riskNum <= 0
    ) {
      setQcPreview(null);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      setQcLoading(true);
      api
        .quickCalcPreview({
          environment: activeEnv,
          epic: activeEpic,
          direction: qcDirection,
          riskMode: qcRiskMode,
          riskValue: riskNum,
          stopLoss: slNum,
          takeProfit: tpNum,
        })
        .then((res) => {
          if (!cancelled) setQcPreview(res.preview);
        })
        .catch(() => {
          if (!cancelled) setQcPreview(null);
        })
        .finally(() => {
          if (!cancelled) setQcLoading(false);
        });
    }, 280);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeEnv, activeEpic, qcDirection, qcRiskMode, qcRiskValue, qcSl, qcTp, snapshot?.activeEnvironment]);

  const instrumentOptions = useMemo(() => {
    const list = snapshot?.instruments ?? [];
    const priority = ['OIL_CRUDE', 'GOLD', 'EURUSD', 'US500', 'BTCUSD', 'XAGUSD'];
    const sorted = [...list].sort((a, b) => {
      const ia = priority.indexOf(a.brokerEpic);
      const ib = priority.indexOf(b.brokerEpic);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.brokerEpic.localeCompare(b.brokerEpic);
    });
    return sorted;
  }, [snapshot?.instruments]);

  if (!snapshot) return null;

  const openPositions = snapshot.positions.filter(
    (p) => p.environment === activeEnv && p.status === 'OPEN'
  );
  const pendingCoPilot = (snapshot.coPilotProposals ?? []).filter(
    (p) => p.status === 'PENDING' && p.environment === activeEnv
  );
  const recentDossiers = (snapshot.tradeDossiers ?? []).filter(
    (d) => d.environment === activeEnv
  );
  const adjudication = runtime?.lastAdjudication ?? null;
  const smc = runtime?.lastSmcSummary ?? null;
  const newsGuard = runtime?.lastNewsGuardStatus ?? null;
  const flow = snapshot.syntheticFlow?.[activeEpic];
  const refFeeds = snapshot.referenceFeeds ?? [];

  const handleEvaluateNow = async () => {
    setEvaluating(true);
    try {
      const res = await runAction(
        () =>
          api.evaluateSkill({
            epic: activeEpic,
            resolution: selectedResolution,
            executeSignal: true,
            preferGemini: true,
          }),
        `Evaluated ${activeSkill?.title ?? 'skill'} on ${activeEpic}`
      );
      if (res?.executionError) {
        notify('WARNING', 'Execution blocked by Risk Firewall', res.executionError);
      }
    } finally {
      setEvaluating(false);
    }
  };

  const handleQuickExecute = async () => {
    if (!activeInstrument || !activeAcc || !qcPreview || !qcPreview.withinBrokerBounds) {
      notify(
        'WARNING',
        'Order sizing unavailable',
        'Check Stop Loss / Take Profit levels and ensure instrument specs are loaded.'
      );
      return;
    }
    await runAction(
      () =>
        api.submitOrder({
          environment: activeEnv,
          accountId: activeAcc.accountId,
          instrumentId: activeInstrument.instrumentId,
          origin: 'MANUAL',
          direction: qcDirection,
          orderType: 'MARKET',
          requestedSize: qcPreview.calculatedSize,
          stopLoss: Number(qcSl),
          takeProfit: Number(qcTp),
        }),
      `Executed ${qcDirection} ${qcPreview.calculatedSize} ${activeEpic}`
    );
  };

  return (
    <div className="space-y-3">
      {/* Workstation Control Strip */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-mono uppercase text-[var(--text-muted)]">Skill</span>
            <select
              aria-label="Active Trading Skill"
              value={runtime?.activeSkillId ?? ''}
              onChange={(e) =>
                void runAction(
                  () =>
                    api.selectSkill({
                      skillId: e.target.value,
                      targetEpic: activeEpic,
                    }),
                  `Activated skill ${e.target.value}`
                )
              }
              className="w-[215px] px-2.5 py-1.5 text-xs font-mono tabular-nums rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
            >
              {skills.map((s) => (
                <option key={s.skillId} value={s.skillId}>
                  {s.title} [{s.autonomyMode}]
                </option>
              ))}
            </select>
            {activeSkill && (
              <button
                type="button"
                onClick={() => setEditingSkillId(activeSkill.skillId)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--accent-gold)] whitespace-nowrap"
              >
                <FileCode2 className="w-3.5 h-3.5 text-[var(--accent-gold)]" />
                Edit Skill
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-mono uppercase text-[var(--text-muted)]">Asset</span>
            <select
              aria-label="Workstation Asset"
              value={activeEpic}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedEpic(next);
                if (runtime?.activeSkillId) {
                  void runAction(() =>
                    api.selectSkill({ skillId: runtime.activeSkillId, targetEpic: next })
                  );
                }
              }}
              className="w-[210px] px-2.5 py-1.5 text-xs font-mono tabular-nums rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
            >
              {instrumentOptions.length === 0 ? (
                <option value={activeEpic}>{activeEpic}</option>
              ) : (
                instrumentOptions.map((inst) => (
                  <option key={inst.instrumentId} value={inst.brokerEpic}>
                    {inst.brokerEpic} — {inst.displayName}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-mono uppercase text-[var(--text-muted)]">Lot</span>
            <select
              aria-label="Lot Sizing Mode"
              value={runtime?.lotMode ?? 'FIXED_MIN_LOT'}
              onChange={(e) => {
                if (!runtime?.activeSkillId) return;
                void runAction(
                  () =>
                    api.selectSkill({
                      skillId: runtime.activeSkillId,
                      lotMode: e.target.value as SkillExecutionMode,
                    }),
                  `Lot mode updated to ${e.target.value}`
                );
              }}
              className="w-[138px] px-2 py-1.5 text-xs font-mono tabular-nums rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
            >
              <option value="FIXED_MIN_LOT">FIXED_MIN_LOT</option>
              <option value="COMPOUNDING">COMPOUNDING</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-mono uppercase text-[var(--text-muted)]">
              Conflict
            </span>
            <select
              aria-label="Conflict Resolution Policy"
              value={runtime?.conflictPolicy ?? 'DOMINANT_CONVICTION_SIZE_HAIRCUT'}
              onChange={(e) =>
                void runAction(
                  () => api.setConflictPolicy(e.target.value as ConflictResolutionPolicy),
                  `Conflict policy updated`
                )
              }
              className="w-[195px] px-2 py-1.5 text-xs font-mono tabular-nums rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
            >
              <option value="DOMINANT_CONVICTION_SIZE_HAIRCUT">CONVICTION HAIRCUT</option>
              <option value="STRICT_CONSENSUS_FLAT">STRICT CONSENSUS FLAT</option>
              <option value="HEDGED_SUBACCOUNT_ISOLATION">HEDGED SUB-ACCOUNT</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              void runAction(
                () => api.setLaserFocus(!runtime?.laserFocusActive, activeEpic),
                runtime?.laserFocusActive
                  ? 'Laser Focus disabled'
                  : `Laser Focus locked on ${activeEpic}`
              )
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono font-semibold rounded border whitespace-nowrap ${
              runtime?.laserFocusActive
                ? 'border-[var(--accent-violet)] text-[var(--accent-violet)] bg-[var(--accent-violet)]/10'
                : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            {runtime?.laserFocusActive ? 'Laser Focus: ON' : 'Laser Focus'}
          </button>

          <button
            type="button"
            disabled={evaluating}
            onClick={handleEvaluateNow}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded border border-[var(--accent-teal)] text-[var(--accent-teal)] hover:bg-[var(--accent-teal)]/10 disabled:opacity-40 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${evaluating ? 'animate-spin' : ''}`} />
            {evaluating ? 'Evaluating...' : 'Evaluate Now'}
          </button>

          <button
            type="button"
            onClick={() =>
              void runAction(
                () => api.toggleSkillBot(!runtime?.isBotActive),
                runtime?.isBotActive ? 'ATHEER Bot paused' : 'ATHEER Bot armed & active'
              )
            }
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded whitespace-nowrap ${
              runtime?.isBotActive
                ? 'bg-[var(--negative)] text-white'
                : 'bg-[var(--positive)] text-[#04140E]'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            {runtime?.isBotActive ? 'Pause Bot' : 'Arm Bot'}
          </button>

          <button
            type="button"
            onClick={toggleZenMode}
            aria-label="Toggle Zen Mode"
            className="p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {zenMode ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Main 75/25 Workstation Canvas */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-start">
        {/* Left 9 Columns: 4-Layer Chart + QuickCalc Order Ticket */}
        <div className="xl:col-span-9 space-y-3">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-3.5">
            <CandlestickChart
              epic={snapshot.instruments.length > 0 ? activeEpic : ''}
              height={zenMode ? 620 : 450}
            />
          </div>

          {/* QuickCalc Risk Sizing & Execution Ticket */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-[var(--accent-gold)]" />
                <span className="font-display text-xs font-semibold">
                  QuickCalc Live Risk Sizing &amp; Instant Ticket · {activeEpic}
                </span>
              </div>
              <div className="min-w-[34ch] text-right text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                Balance ${(activeAcc?.balance ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ·
                Avail ${(activeAcc?.availableMargin ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 items-end text-xs">
              <div>
                <label className="block text-[10px] font-mono text-[var(--text-muted)] mb-1">
                  Direction
                </label>
                <div className="grid grid-cols-2 gap-1">
                  {(['BUY', 'SELL'] as const).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => setQcDirection(dir)}
                      className={`py-1.5 rounded font-mono font-semibold border whitespace-nowrap ${
                        qcDirection === dir
                          ? dir === 'BUY'
                            ? 'bg-[var(--positive)]/15 border-[var(--positive)] text-[var(--positive)]'
                            : 'bg-[var(--negative)]/15 border-[var(--negative)] text-[var(--negative)]'
                          : 'bg-[var(--bg-input)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {dir}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-mono text-[var(--text-muted)] mb-1">
                  Risk Basis
                </label>
                <select
                  value={qcRiskMode}
                  onChange={(e) => setQcRiskMode(e.target.value as 'PCT' | 'CASH')}
                  className="w-full px-2 py-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] font-mono"
                >
                  <option value="PCT">% Equity</option>
                  <option value="CASH">USD Cash</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-mono text-[var(--text-muted)] mb-1">
                  Risk {qcRiskMode === 'PCT' ? '(%)' : '($)'}
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  value={qcRiskValue}
                  onChange={(e) => setQcRiskValue(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-[10px] font-mono text-[var(--text-muted)] mb-1">
                  Stop Loss
                </label>
                <input
                  type="number"
                  step="any"
                  value={qcSl}
                  onChange={(e) => setQcSl(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-[10px] font-mono text-[var(--text-muted)] mb-1">
                  Take Profit
                </label>
                <input
                  type="number"
                  step="any"
                  value={qcTp}
                  onChange={(e) => setQcTp(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] font-mono tabular-nums"
                />
              </div>

              <div className="min-w-[14ch] p-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] font-mono tabular-nums">
                <div className="text-[10px] text-[var(--text-muted)]">Calc Lot · R:R</div>
                <div className="text-xs font-bold text-[var(--accent-teal)]">
                  {qcLoading
                    ? '...'
                    : qcPreview
                    ? `${qcPreview.calculatedSize} · ${qcPreview.rewardToRisk.toFixed(2)}R`
                    : '—'}
                </div>
              </div>

              <button
                type="button"
                disabled={!qcPreview || !qcPreview.withinBrokerBounds || !activeInstrument}
                onClick={handleQuickExecute}
                className={`py-2 px-3 rounded font-semibold text-xs whitespace-nowrap disabled:opacity-40 ${
                  qcDirection === 'BUY'
                    ? 'bg-[var(--positive)] text-[#04140E]'
                    : 'bg-[var(--negative)] text-white'
                }`}
              >
                <Play className="w-3 h-3 inline mr-1" />
                Execute {qcDirection}
              </button>
            </div>

            {qcPreview && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[var(--text-secondary)] pt-1 border-t border-[var(--border-subtle)]">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="inline-block min-w-[12ch]">Entry {qcPreview.entryPrice}</span>
                  <span className="inline-block min-w-[11ch]">Stop {qcPreview.stopDistancePips.toFixed(1)}p</span>
                  <span className="inline-block min-w-[12ch]">Risk ${qcPreview.riskAmountUsd.toFixed(2)}</span>
                  <span className="inline-block min-w-[16ch]">Margin Est ${qcPreview.estimatedMarginUsd.toFixed(2)}</span>
                </span>
                {qcPreview.warnings.length > 0 && (
                  <span className="text-[var(--warning)]">{qcPreview.warnings[0]}</span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right 3 Columns: Co-Pilot Cards, Agent Mind Stream & RiskWarden */}
        <div className="xl:col-span-3 space-y-3">
          {/* Inline Co-Pilot Proposals */}
          {pendingCoPilot.length > 0 && (
            <div className="bg-[var(--bg-surface)] border border-[var(--accent-gold)]/60 rounded-lg p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-display text-xs font-semibold text-[var(--accent-gold)]">
                  Co-Pilot Approval Queue ({pendingCoPilot.length})
                </span>
                <span className="font-mono text-[10px] text-[var(--text-muted)]">AWAITING SIGN-OFF</span>
              </div>
              {pendingCoPilot.slice(0, 3).map((prop) => (
                <div
                  key={prop.proposalId}
                  className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between font-mono">
                    <span className="font-semibold">
                      {prop.epic} ·{' '}
                      <span
                        className={
                          prop.direction === 'BUY' ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                        }
                      >
                        {prop.direction}
                      </span>{' '}
                      {prop.recommendedSize}
                    </span>
                    <span className="tabular-nums text-[var(--accent-teal)]">
                      {prop.confidenceScore}%
                    </span>
                  </div>
                  <div className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                    Entry {prop.entryPrice} · SL {prop.stopLoss} · TP {prop.takeProfit}
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
                    {prop.rationale}
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        void runAction(
                          () => api.resolveCoPilotProposal(prop.proposalId, 'APPROVE'),
                          `Approved ${prop.epic} proposal`
                        )
                      }
                      className="py-1 px-2 rounded bg-[var(--positive)] text-[#04140E] font-semibold text-[11px] whitespace-nowrap"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void runAction(
                          () => api.resolveCoPilotProposal(prop.proposalId, 'APPROVE_HALF'),
                          `Approved 50% size for ${prop.epic}`
                        )
                      }
                      className="py-1 px-2 rounded border border-[var(--accent-gold)] text-[var(--accent-gold)] font-semibold text-[11px] whitespace-nowrap"
                    >
                      Half Size
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void runAction(
                          () => api.resolveCoPilotProposal(prop.proposalId, 'DISMISS'),
                          `Dismissed ${prop.epic} proposal`
                        )
                      }
                      className="py-1 px-2 rounded border border-[var(--border-subtle)] text-[var(--text-muted)] text-[11px] whitespace-nowrap"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Agent Mind Stream & 4-Stage Adjudicator */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-3.5 space-y-2.5 text-xs">
            <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-[var(--accent-teal)]" />
                <span className="font-display font-semibold">Agent Mind Stream</span>
              </div>
              <span className="font-mono text-[10px] text-[var(--accent-gold)]">
                {runtime?.aiGatekeeperMode ?? 'LOCAL_PREFILTER'}
              </span>
            </div>

            <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
              <span className="text-[var(--text-muted)]">Last Action</span>
              <span
                className={`font-semibold ${
                  runtime?.lastDecisionAction?.includes('BUY')
                    ? 'text-[var(--positive)]'
                    : runtime?.lastDecisionAction?.includes('SELL')
                    ? 'text-[var(--negative)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {runtime?.lastDecisionAction ?? 'HOLD'}
                {runtime?.lastProviderUsed ? ` · ${runtime.lastProviderUsed}` : ''}
              </span>
            </div>

            <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] leading-relaxed">
              {runtime?.lastAiReasoning ||
                'Local pre-filter standby. Click Evaluate Now or arm the bot to inspect SMC structure and multi-agent adjudication.'}
            </div>

            {adjudication && (
              <div className="space-y-1.5 pt-1 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between font-mono text-[10px]">
                  <span className="text-[var(--text-muted)]">4-STAGE ADJUDICATOR</span>
                  <span className="text-[var(--accent-teal)]">
                    {(adjudication.sizeMultiplier * 100).toFixed(0)}% Size · {adjudication.regime}
                  </span>
                </div>
                <div className="space-y-1 text-[10px] text-[var(--text-secondary)]">
                  <div>1. {adjudication.stageNotes.stage1HorizonTriage}</div>
                  <div>2. {adjudication.stageNotes.stage2RegimeWeighting}</div>
                  <div>3. {adjudication.stageNotes.stage3CrossAssetCritique}</div>
                  <div>4. {adjudication.stageNotes.stage4PolicyResolution}</div>
                </div>
                {adjudication.suppressedTheses.length > 0 && (
                  <div className="text-[10px] font-mono text-[var(--accent-violet)]">
                    {adjudication.suppressedTheses.length} ghosted competing thesis plotted on chart
                  </div>
                )}
              </div>
            )}
          </div>

          {/* RiskWarden Guardrails & Reference Flow */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--positive)]" />
                <span className="font-display font-semibold">RiskWarden &amp; Micro-Flow</span>
              </div>
              <button
                type="button"
                onClick={() => setScreen('risk_center')}
                className="text-[10px] font-mono text-[var(--accent-teal)] hover:underline"
              >
                VaR &amp; Limits
              </button>
            </div>

            <div className="space-y-1.5 font-mono text-[11px] tabular-nums">
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Daily Trades</span>
                <span className="min-w-[10ch] text-right">
                  {runtime?.dailyTradesCount ?? 0} / {runtime?.maxDailyTrades ?? 15}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Spread vs Cap</span>
                <span className="min-w-[12ch] text-right">
                  {smc ? `${smc.spreadPips.toFixed(1)}p` : activeQuote ? activeQuote.spread.toFixed(3) : '—'} /{' '}
                  {runtime?.maxSpreadPips ?? 6}p
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Consecutive Losses</span>
                <span
                  className={`min-w-[12ch] text-right ${
                    (runtime?.consecutiveLosses ?? 0) >= 2
                      ? 'text-[var(--negative)] font-semibold'
                      : ''
                  }`}
                >
                  {runtime?.consecutiveLosses ?? 0} / 2 Breaker
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">News Sentinel</span>
                <span
                  className={`min-w-[14ch] text-right truncate ${
                    newsGuard?.isBlocked ? 'text-[var(--negative)] font-semibold' : 'text-[var(--positive)]'
                  }`}
                >
                  {newsGuard?.isBlocked
                    ? `BLOCKED (${newsGuard.minutesToEvent ?? 0}m)`
                    : newsGuard?.nextEventTitle
                    ? `${newsGuard.nextEventTitle.slice(0, 18)} (${newsGuard.minutesToEvent}m)`
                    : 'CLEAR'}
                </span>
              </div>
              {flow && (
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Synth CVD · Intensity</span>
                  <span
                    className={`min-w-[15ch] text-right ${
                      flow.synthCvd >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                    }`}
                  >
                    {flow.synthCvd >= 0 ? '+' : ''}
                    {flow.synthCvd.toFixed(1)} · {flow.tickArrivalIntensity.toFixed(1)}/s
                  </span>
                </div>
              )}
              {refFeeds.length > 0 && (
                <div className="pt-1.5 border-t border-[var(--border-subtle)] space-y-1">
                  <div className="text-[10px] text-[var(--text-muted)]">EXTERNAL REF FEEDS</div>
                  {refFeeds.slice(0, 2).map((rf) => (
                    <div key={rf.symbol} className="flex justify-between text-[10px]">
                      <span>
                        {rf.source} · {rf.mappedEpic}
                      </span>
                      <span>
                        {rf.lastPrice} ({rf.orderFlowImbalance >= 0 ? '+' : ''}
                        {(rf.orderFlowImbalance * 100).toFixed(0)}%)
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible Bottom Drawer: Open Positions & Trade Dossiers */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDrawerTab('POSITIONS')}
              className={`px-3 py-1 text-xs font-semibold rounded whitespace-nowrap ${
                drawerTab === 'POSITIONS'
                  ? 'bg-[var(--bg-surface-elevated)] text-[var(--accent-teal)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              Open Positions ({openPositions.length})
            </button>
            <button
              type="button"
              onClick={() => setDrawerTab('DOSSIERS')}
              className={`px-3 py-1 text-xs font-semibold rounded whitespace-nowrap ${
                drawerTab === 'DOSSIERS'
                  ? 'bg-[var(--bg-surface-elevated)] text-[var(--accent-gold)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              Forensic Trade Dossiers ({recentDossiers.length})
            </button>
          </div>
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {drawerOpen ? (
              <>
                <ChevronDown className="w-4 h-4" /> Collapse
              </>
            ) : (
              <>
                <ChevronUp className="w-4 h-4" /> Expand
              </>
            )}
          </button>
        </div>

        {drawerOpen && drawerTab === 'POSITIONS' && (
          <div className="overflow-x-auto">
            {openPositions.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                No open positions in {activeEnv}. Drag chart SL/TP handles or submit a QuickCalc ticket above.
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                    <th className="py-2 px-3 font-medium">Instrument</th>
                    <th className="py-2 px-3 font-medium">Side</th>
                    <th className="py-2 px-3 font-medium text-right">Size</th>
                    <th className="py-2 px-3 font-medium text-right">Entry</th>
                    <th className="py-2 px-3 font-medium text-right">SL / TP</th>
                    <th className="py-2 px-3 font-medium text-right">Unrealized P&amp;L</th>
                    <th className="py-2 px-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {openPositions.map((pos) => (
                    <tr key={pos.positionId} className="border-b border-[var(--border-subtle)]/50 font-mono tabular-nums">
                      <td className="py-2 px-3 font-semibold">{pos.brokerEpic}</td>
                      <td
                        className={`py-2 px-3 font-semibold ${
                          pos.direction === 'BUY' ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                        }`}
                      >
                        {pos.direction}
                      </td>
                      <td className="py-2 px-3 text-right">{pos.size}</td>
                      <td className="py-2 px-3 text-right">{pos.entryPrice}</td>
                      <td className="py-2 px-3 text-right">
                        {pos.stopLoss ?? '—'} / {pos.takeProfit ?? '—'}
                      </td>
                      <td
                        className={`py-2 px-3 text-right font-semibold ${
                          pos.unrealizedPnl >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                        }`}
                      >
                        {pos.unrealizedPnl >= 0 ? '+' : ''}${pos.unrealizedPnl.toFixed(2)}
                      </td>
                      <td className="py-2 px-3 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            void runAction(
                              () => api.partialClosePosition(pos.positionId, { closeFraction: 0.5 }),
                              `Closed 50% of ${pos.brokerEpic}`
                            )
                          }
                          className="px-2 py-1 rounded border border-[var(--accent-gold)]/50 text-[var(--accent-gold)]"
                        >
                          50% Close
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void runAction(
                              () => api.closePosition(pos.positionId),
                              `Closed ${pos.brokerEpic}`
                            )
                          }
                          className="px-2 py-1 rounded border border-[var(--negative)]/50 text-[var(--negative)]"
                        >
                          Close
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {drawerOpen && drawerTab === 'DOSSIERS' && (
          <div className="overflow-x-auto">
            {recentDossiers.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                No forensic trade dossiers captured yet for {activeEnv}. Every trade fill records a complete Black Box dossier.
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                    <th className="py-2 px-3 font-medium">Epic / Side</th>
                    <th className="py-2 px-3 font-medium">Skill</th>
                    <th className="py-2 px-3 font-medium text-right">Entry</th>
                    <th className="py-2 px-3 font-medium text-right">MFE / MAE</th>
                    <th className="py-2 px-3 font-medium text-right">Realized</th>
                    <th className="py-2 px-3 font-medium">Status</th>
                    <th className="py-2 px-3 font-medium text-right">Black Box</th>
                  </tr>
                </thead>
                <tbody>
                  {recentDossiers.slice(0, 15).map((dos) => (
                    <tr key={dos.dossierId} className="border-b border-[var(--border-subtle)]/50 font-mono tabular-nums">
                      <td className="py-2 px-3">
                        <span className="font-semibold">{dos.brokerEpic}</span>{' '}
                        <span
                          className={
                            dos.direction === 'BUY' ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                          }
                        >
                          {dos.direction}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-[var(--text-secondary)]">{dos.skillId}</td>
                      <td className="py-2 px-3 text-right">{dos.executedPrice}</td>
                      <td className="py-2 px-3 text-right">
                        <span className="text-[var(--positive)]">+{dos.maxFavorablePips.toFixed(1)}</span>
                        {' / '}
                        <span className="text-[var(--negative)]">-{dos.maxAdversePips.toFixed(1)}</span>
                      </td>
                      <td
                        className={`py-2 px-3 text-right font-semibold ${
                          dos.realizedPips >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                        }`}
                      >
                        {dos.realizedPips >= 0 ? '+' : ''}
                        {dos.realizedPips.toFixed(1)}p
                      </td>
                      <td className="py-2 px-3">{dos.status}</td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedDossier(dos)}
                          className="px-2.5 py-1 rounded border border-[var(--border-subtle)] hover:border-[var(--accent-teal)]"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {editingSkillId && (
        <SkillEditor
          skillId={editingSkillId}
          initialSkill={skills.find((s) => s.skillId === editingSkillId)}
          onClose={() => setEditingSkillId(null)}
        />
      )}

      {selectedDossier && (
        <TradeDossierModal
          dossier={selectedDossier}
          onClose={() => setSelectedDossier(null)}
        />
      )}
    </div>
  );
}
