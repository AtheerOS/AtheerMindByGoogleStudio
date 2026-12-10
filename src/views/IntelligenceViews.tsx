import React, { useEffect, useState } from 'react';
import {
  Brain,
  FileCode2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import { SkillEditor } from '../components/SkillEditor.tsx';
import { InfoTip, Tooltip } from '../components/Tooltip.tsx';
import { useTrading } from '../context/TradingContext.tsx';
import { saveCloudBacktestSummary } from '../lib/firebase.ts';
import { api } from '../services/apiClient.ts';
import type {
  BacktestResult,
  CandleResolution,
  PortfolioRiskMetrics,
  SkillAutonomyMode,
} from '../types/trading.ts';

export function StrategiesView() {
  const { snapshot, runAction, setScreen, setSelectedEpic } = useTrading();
  const [selectedId, setSelectedId] = useState('ATP-STRAT-BTC-MOMENTUM');
  const [paramDraft, setParamDraft] = useState<Record<string, string>>({});
  const [epicsDraft, setEpicsDraft] = useState<string[] | null>(null);
  const [resDraft, setResDraft] = useState<CandleResolution | null>(null);
  const [addEpicInput, setAddEpicInput] = useState('');
  const [studioSkillId, setStudioSkillId] = useState<string | null>(null);

  if (!snapshot) return null;

  const env = snapshot.activeEnvironment;
  const strat =
    snapshot.strategies.find((s) => s.strategyId === selectedId) ?? snapshot.strategies[0];
  const eligibilities = snapshot.strategyEligibilities.filter(
    (e) => e.strategyId === strat.strategyId
  );
  const isArmed = strat.armedEnvironments.includes(env);
  const activeEpics = epicsDraft ?? strat.assignedEpics;
  const activeResolution = resDraft ?? strat.resolution;

  const selectStrategy = (id: string) => {
    setSelectedId(id);
    setParamDraft({});
    setEpicsDraft(null);
    setResDraft(null);
    setAddEpicInput('');
  };

  const addEpicToStrategy = (epic: string) => {
    const clean = epic.trim().toUpperCase();
    if (!clean) return;
    if (!activeEpics.includes(clean)) {
      setEpicsDraft([...activeEpics, clean]);
    }
    setAddEpicInput('');
  };

  const removeEpicFromStrategy = (epic: string) => {
    if (activeEpics.length <= 1) return;
    setEpicsDraft(activeEpics.filter((e) => e !== epic));
  };

  const saveConfig = async () => {
    const next: Record<string, number> = {};
    for (const [k, v] of Object.entries(strat.parameters)) {
      next[k] = paramDraft[k] !== undefined ? Number(paramDraft[k]) : Number(v);
    }
    const res = await runAction(
      () => api.updateStrategyParams(strat.strategyId, next, activeEpics, activeResolution),
      `Saved ${strat.strategyId} configuration`
    );
    if (res) {
      setParamDraft({});
      setEpicsDraft(null);
      setResDraft(null);
    }
  };

  const resetDefaults = async () => {
    const res = await runAction(
      () => api.resetStrategyParams(strat.strategyId),
      `Reset ${strat.strategyId} parameters to defaults`
    );
    if (res) {
      setParamDraft({});
    }
  };

  const availableEpics = snapshot.instruments
    .map((i) => i.brokerEpic)
    .filter((epic) => !activeEpics.includes(epic));

  const liveAcc = snapshot.accounts.find((a) => a.environment === 'LIVE');
  const liveNeedsArming = env === 'LIVE' && !liveAcc?.liveArmed;
  const envUniverse =
    snapshot.atieConfig?.automatedEpicsByEnv?.[env] ?? snapshot.atieConfig?.monitoredEpics ?? [];
  const missingFromUniverse = activeEpics.filter((ep) => !envUniverse.includes(ep.toUpperCase()));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold">Automated & Manual Trading Strategies</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Owner-customizable strategy parameters, Capital.com CFD assignment, certification gates, and {env} runtime arming.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (strat.assignedEpics[0]) setSelectedEpic(strat.assignedEpics[0]);
              setScreen('ai_intelligence');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md border border-[var(--accent-teal)] text-[var(--accent-teal)]"
          >
            <Brain className="w-3.5 h-3.5" />
            Analyze with ATIE
          </button>
          <button
            type="button"
            onClick={() => setScreen('strategy_research')}
            className="px-3.5 py-2 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
          >
            Open Backtest Lab
          </button>
        </div>
      </div>

      {(envUniverse.length === 0 || missingFromUniverse.length > 0) && (
        <div className="bg-[var(--bg-surface)] border border-[var(--warning)]/50 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <div className="font-semibold text-[var(--warning)]">
              {envUniverse.length === 0
                ? `${env} Owner Automated Universe is Empty — Automated Strategy Entries Paused`
                : `${missingFromUniverse.length} Assigned Epic(s) Not in ${env} Automated Universe (${missingFromUniverse.join(', ')})`}
            </div>
            <div className="text-[var(--text-secondary)] mt-0.5">
              Automated signal scanning & order routing only run on instruments authorized in the {env} Owner Automated Trading Universe.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {missingFromUniverse.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  runAction(
                    () =>
                      api.updateAutomatedUniverse(
                        env,
                        Array.from(new Set([...envUniverse, ...missingFromUniverse.map((e) => e.toUpperCase())]))
                      ),
                    `Added ${missingFromUniverse.join(', ')} to ${env} Automated Universe`
                  )
                }
                className="px-3 py-1.5 rounded-md font-semibold border border-[var(--accent-teal)] text-[var(--accent-teal)] hover:bg-[var(--accent-teal)]/10"
              >
                Allow {missingFromUniverse.join(', ')} in {env}
              </button>
            )}
            <button
              type="button"
              onClick={() => setScreen('ai_intelligence')}
              className="px-3 py-1.5 rounded-md font-semibold bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
            >
              Configure Universe
            </button>
          </div>
        </div>
      )}

      {liveNeedsArming && (
        <div className="bg-[var(--bg-surface)] border border-[var(--warning)]/50 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <div className="font-semibold text-[var(--warning)]">
              LIVE Environment Disarmed — Owner Activation Required
            </div>
            <div className="text-[var(--text-secondary)] mt-0.5">
              All Capital.com CFD strategies are armed for LIVE, and LIVE automated trading policy is enabled. Activate LIVE in Demo / Live Selector to route live orders.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setScreen('environment_selector')}
            className="px-3.5 py-2 rounded-md font-semibold bg-[var(--live-crimson)] text-white shrink-0"
          >
            Arm LIVE Execution
          </button>
        </div>
      )}

      {/* ATHEER Studio IDE: Markdown Skill Playbooks */}
      {(snapshot.skills ?? []).length > 0 && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
            <div>
              <h2 className="font-display text-sm font-semibold">
                ATHEER Studio IDE · Markdown Skill Playbooks ({snapshot.skills!.length})
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Switch autonomy (OFF / SHADOW / CO_PILOT / AUTO), validate causal anti-lookahead safety, or draft new playbooks via Natural-Language Skill Architect.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStudioSkillId(`custom_${Date.now().toString(36)}`)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[var(--accent-violet)] text-white whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Architect New Skill
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {snapshot.skills!.map((sk) => (
              <div
                key={sk.skillId}
                className="p-3 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-display font-semibold truncate">{sk.title}</div>
                    <div className="font-mono text-[10px] text-[var(--text-muted)]">
                      {sk.skillId}.md · {sk.targetAsset} · {sk.horizon}
                    </div>
                  </div>
                  {sk.quarantined || !sk.antiLookaheadPassed ? (
                    <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-[var(--negative)] shrink-0">
                      <ShieldAlert className="w-3 h-3" /> QUARANTINED
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-[var(--positive)] shrink-0">
                      <ShieldCheck className="w-3 h-3" /> CAUSAL OK
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]">
                  <div className="flex items-center gap-1">
                    {(['OFF', 'SHADOW', 'CO_PILOT', 'AUTO'] as SkillAutonomyMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() =>
                          void runAction(
                            () => api.setSkillAutonomy(sk.skillId, mode),
                            `${sk.skillId} autonomy set to ${mode}`
                          )
                        }
                        className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${
                          sk.autonomyMode === mode
                            ? 'border-[var(--accent-teal)] text-[var(--accent-teal)] font-semibold bg-[var(--bg-surface)]'
                            : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setStudioSkillId(sk.skillId)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] hover:border-[var(--accent-gold)] text-[11px] whitespace-nowrap"
                  >
                    <FileCode2 className="w-3 h-3 text-[var(--accent-gold)]" />
                    Edit
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-5 space-y-2.5 max-h-[760px] overflow-y-auto pr-1">
          {snapshot.strategies.map((s) => {
            const active = s.strategyId === strat.strategyId;
            const armed = s.armedEnvironments.includes(env);
            const cert = s.certification;
            return (
              <div
                key={s.strategyId}
                onClick={() => selectStrategy(s.strategyId)}
                className={`cursor-pointer p-3.5 rounded-lg border transition-colors ${
                  active
                    ? 'bg-[var(--bg-surface-elevated)] border-[var(--accent-gold)]'
                    : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display font-semibold text-sm">{s.name}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    {s.autoExecute && (
                      <span className="font-mono text-[10px] font-semibold text-[var(--accent-gold)]">
                        AUTO
                      </span>
                    )}
                    <span
                      className={`font-mono text-[11px] font-semibold ${
                        armed ? 'text-[var(--positive)]' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {armed ? `ARMED · ${env}` : 'DISARMED'}
                    </span>
                  </div>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                  <span className="text-[var(--accent-teal)]">{s.category}</span>
                  <span className="text-[var(--text-muted)]">·</span>
                  <span className="text-[var(--text-secondary)]">
                    {s.lifecycleStage ?? s.qualification?.stage ?? 'RESEARCH'}
                  </span>
                  <span className="text-[var(--text-muted)]">·</span>
                  <span
                    className={
                      cert?.certified
                        ? 'text-[var(--positive)] font-semibold'
                        : cert
                        ? 'text-[var(--warning)] font-semibold'
                        : 'text-[var(--text-muted)]'
                    }
                  >
                    {cert
                      ? cert.certified
                        ? `CERTIFIED ${cert.score}/100`
                        : `CONDITIONAL ${cert.score}/100`
                      : 'UNVERIFIED'}
                  </span>
                </div>
                <div className="mt-1 text-[11px] font-mono text-[var(--text-muted)] truncate">
                  {s.assignedEpics.join(', ')} · {s.resolution}
                </div>
                <p className="mt-1.5 text-xs text-[var(--text-secondary)] line-clamp-2">
                  {s.hypothesis}
                </p>
              </div>
            );
          })}
        </div>

        <div className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display text-base font-bold">{strat.name}</h2>
                <InfoTip
                  title="Arm vs Auto-Execute"
                  content="Armed scans live completed bars and alerts in Signals Center. Auto-Execute automatically sizes and submits every risk-approved signal through Capital.com."
                  dismissHint="Click Disarm or Auto-Execute Off anytime to pause automated trading."
                />
              </div>
              <div className="text-xs font-mono text-[var(--text-muted)]">
                {strat.strategyId} · v{strat.version} · {strat.category}
              </div>
              {strat.supportedRegimes && strat.supportedRegimes.length > 0 && (
                <div className="mt-1.5 font-mono text-[10px] text-[var(--text-muted)]">
                  REGIMES:{' '}
                  <span className="text-[var(--accent-teal)]">
                    {strat.supportedRegimes.join(' · ')}
                  </span>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Tooltip
                title={strat.autoExecute ? 'Disable Auto-Execute' : 'Enable Auto-Execute'}
                content="Routes risk-approved signals for this strategy directly to Capital.com without manual confirmation."
                dismissHint="Click again anytime to switch back to signal-only alerts."
              >
                <button
                  type="button"
                  disabled={strat.requiresMultiVenue}
                  onClick={() =>
                    runAction(
                      () => api.toggleStrategyAutoExecute(strat.strategyId, !strat.autoExecute),
                      `${strat.autoExecute ? 'Disabled' : 'Enabled'} auto-execution for ${strat.strategyId}`
                    )
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md border disabled:opacity-40 ${
                    strat.autoExecute
                      ? 'border-[var(--accent-gold)] text-[var(--accent-gold)] bg-[var(--accent-gold)]/10'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)] bg-[var(--bg-input)]'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5" />
                  {strat.autoExecute ? 'Auto-Execute: ON' : 'Auto-Execute: OFF'}
                </button>
              </Tooltip>

              <Tooltip
                title={isArmed ? `Disarm in ${env}` : `Arm in ${env}`}
                content="Enables live bar scanning on Capital.com for the selected environment."
                dismissHint="Click Disarm anytime to stop generating signals."
              >
                <button
                  type="button"
                  disabled={strat.requiresMultiVenue}
                  onClick={() =>
                    runAction(
                      () => api.toggleStrategy(strat.strategyId, env),
                      `${isArmed ? 'Disarmed' : 'Armed'} ${strat.strategyId} in ${env}`
                    )
                  }
                  className={`px-3.5 py-2 text-xs font-semibold rounded-md border disabled:opacity-40 ${
                    isArmed
                      ? 'border-[var(--negative)] text-[var(--negative)] bg-[var(--negative)]/10'
                      : 'border-[var(--positive)] text-[var(--positive)] bg-[var(--positive)]/10'
                  }`}
                >
                  {isArmed ? `Disarm in ${env}` : `Arm in ${env}`}
                </button>
              </Tooltip>
            </div>
          </div>

          {strat.requiresMultiVenue && (
            <div className="p-3 rounded bg-[var(--warning)]/10 border border-[var(--warning)]/40 text-xs text-[var(--warning)]">
              <strong>MULTI-VENUE INELIGIBLE GATE:</strong> Cross-Exchange Arbitrage is strictly gated INELIGIBLE on single-broker Capital.com execution because simultaneous external venue legs do not exist. It will never fabricate synthetic cross-venue fills.
            </div>
          )}

          <p className="text-xs text-[var(--text-secondary)]">{strat.hypothesis}</p>

          {/* Owner Asset & Timeframe Customization */}
          <div className="p-3.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold">Assigned Markets & Timeframe</span>
              <select
                value={activeResolution}
                onChange={(e) => setResDraft(e.target.value as CandleResolution)}
                className="px-2.5 py-1 text-xs font-mono rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
              >
                <option value="MINUTE">1m</option>
                <option value="MINUTE_5">5m</option>
                <option value="MINUTE_15">15m</option>
                <option value="HOUR">1h</option>
                <option value="HOUR_4">4h</option>
                <option value="DAY">1D</option>
              </select>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {activeEpics.map((epic) => (
                <span
                  key={epic}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono text-[11px]"
                >
                  {epic}
                  {activeEpics.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeEpicFromStrategy(epic)}
                      className="text-[var(--text-muted)] hover:text-[var(--negative)]"
                      aria-label={`Remove ${epic}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {availableEpics.length > 0 && (
                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value) addEpicToStrategy(e.target.value);
                  }}
                  className="px-2.5 py-1 text-xs font-mono rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
                >
                  <option value="">+ Add Capital.com Instrument...</option>
                  {availableEpics.map((ep) => (
                    <option key={ep} value={ep}>
                      {ep}
                    </option>
                  ))}
                </select>
              )}
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  value={addEpicInput}
                  onChange={(e) => setAddEpicInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') addEpicToStrategy(addEpicInput);
                  }}
                  placeholder="Custom epic (e.g. ETHUSD)"
                  className="px-2.5 py-1 text-xs font-mono rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] w-44"
                />
                <button
                  type="button"
                  onClick={() => addEpicToStrategy(addEpicInput)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-[var(--border-subtle)] hover:border-[var(--accent-teal)]"
                >
                  <Plus className="w-3 h-3" />
                  Add
                </button>
              </div>
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="text-xs font-semibold">Strategy Parameters (Bounds-Validated)</span>
              <div className="flex items-center gap-2">
                {strat.defaultParameters && (
                  <button
                    type="button"
                    onClick={resetDefaults}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset Defaults
                  </button>
                )}
                <button
                  type="button"
                  onClick={saveConfig}
                  className="px-3 py-1 text-xs font-semibold rounded bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
                >
                  Save Strategy Config
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {Object.entries(strat.parameters).map(([k, v]) => {
                const bound = strat.parameterBounds?.[k];
                return (
                  <div key={k}>
                    <label className="block text-[11px] font-mono text-[var(--text-secondary)] mb-1">
                      {bound?.label ?? k}
                    </label>
                    <input
                      type="number"
                      min={bound?.min}
                      max={bound?.max}
                      step={bound?.step ?? 0.1}
                      value={paramDraft[k] ?? String(v)}
                      onChange={(e) => setParamDraft((p) => ({ ...p, [k]: e.target.value }))}
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                    />
                    {bound && (
                      <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                        [{bound.min}–{bound.max}] · {bound.description}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <div className="text-xs font-semibold mb-2">
              Instrument Compatibility Evaluation ({env})
            </div>
            <div className="max-h-52 overflow-y-auto border border-[var(--border-subtle)] rounded-md divide-y divide-[var(--border-subtle)]">
              {eligibilities.length === 0 ? (
                <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
                  Connect Capital.com API credentials in Vault to evaluate real instrument compatibility.
                </div>
              ) : (
                eligibilities.map((e) => (
                  <div key={e.instrumentId} className="flex items-center justify-between px-3 py-2 text-xs">
                    <div>
                      <span className="font-mono font-semibold">{e.brokerEpic}</span>
                      <span className="ml-2 text-[11px] text-[var(--text-muted)]">{e.reasons[0]}</span>
                    </div>
                    <span
                      className={`font-mono text-[11px] font-semibold ${
                        e.result === 'ELIGIBLE'
                          ? 'text-[var(--positive)]'
                          : e.result === 'UNKNOWN'
                          ? 'text-[var(--warning)]'
                          : 'text-[var(--negative)]'
                      }`}
                    >
                      {e.result}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Qualification Lifecycle & Parameter Governance Audit */}
          <div className="p-3.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold">Strategy Qualification Lifecycle (DEMO vs LIVE Independent)</div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  Stage: <strong className="font-mono text-[var(--accent-gold)]">{strat.lifecycleStage ?? strat.qualification?.stage ?? 'RESEARCH'}</strong> · DEMO Qualified: <strong>{strat.qualification?.demoQualified ? 'YES' : 'NO'}</strong> · LIVE Qualified: <strong>{strat.qualification?.liveQualified ? 'YES' : 'NO'}</strong>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <button
                  type="button"
                  disabled={strat.requiresMultiVenue}
                  onClick={() =>
                    runAction(
                      () =>
                        api.transitionStrategyLifecycle(strat.strategyId, {
                          targetStage: 'DEMO_QUALIFIED',
                          reason: 'Owner promoted strategy to DEMO_QUALIFIED',
                        }),
                      `${strat.strategyId} -> DEMO_QUALIFIED`
                    )
                  }
                  className="px-2 py-1 rounded border border-[var(--demo-blue)] text-[var(--demo-blue)] disabled:opacity-40"
                >
                  Qualify DEMO
                </button>
                <button
                  type="button"
                  disabled={strat.requiresMultiVenue}
                  onClick={() =>
                    runAction(
                      () =>
                        api.transitionStrategyLifecycle(strat.strategyId, {
                          targetStage: 'LIVE_QUALIFIED',
                          reason: 'Owner approved independent LIVE qualification',
                          approveLiveByOwner: true,
                        }),
                      `${strat.strategyId} -> LIVE_QUALIFIED`
                    )
                  }
                  className="px-2 py-1 rounded border border-[var(--live-crimson)] text-[var(--live-crimson)] disabled:opacity-40"
                >
                  Qualify LIVE
                </button>
                <button
                  type="button"
                  onClick={() =>
                    runAction(
                      () =>
                        api.transitionStrategyLifecycle(strat.strategyId, {
                          targetStage: 'SUSPENDED',
                          reason: 'Owner suspended strategy from execution',
                        }),
                      `Suspended ${strat.strategyId}`
                    )
                  }
                  className="px-2 py-1 rounded border border-[var(--warning)] text-[var(--warning)]"
                >
                  Suspend
                </button>
                <button
                  type="button"
                  onClick={() =>
                    runAction(
                      () =>
                        api.transitionStrategyLifecycle(strat.strategyId, {
                          targetStage: 'RETIRED',
                          reason: 'Owner retired strategy version',
                        }),
                      `Retired ${strat.strategyId}`
                    )
                  }
                  className="px-2 py-1 rounded border border-[var(--border-subtle)] text-[var(--text-muted)]"
                >
                  Retire
                </button>
              </div>
            </div>

            {strat.parameterAuditHistory && strat.parameterAuditHistory.length > 0 && (
              <div className="max-h-36 overflow-y-auto border border-[var(--border-subtle)] rounded bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)] text-[11px]">
                {strat.parameterAuditHistory.slice(0, 8).map((aud) => (
                  <div key={aud.auditId} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <span className="truncate">
                      <strong className="font-mono text-[var(--accent-teal)]">{aud.actor}</strong> · {aud.reason} ({aud.supportingData})
                    </span>
                    <span className="font-mono text-[var(--text-muted)] shrink-0">
                      {new Date(aud.timestamp).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {studioSkillId && (
        <SkillEditor
          skillId={studioSkillId}
          initialSkill={snapshot.skills?.find((s) => s.skillId === studioSkillId)}
          onClose={() => setStudioSkillId(null)}
        />
      )}
    </div>
  );
}

export function StrategyResearchView() {
  const { snapshot, notify, setScreen, firebaseUser } = useTrading();
  const [strategyId, setStrategyId] = useState('ATP-STRAT-GOLD-TREND');
  const [epic, setEpic] = useState('');
  const [resolution, setResolution] = useState<CandleResolution>('MINUTE_15');
  const [capital, setCapital] = useState('25000');
  const [riskPct, setRiskPct] = useState('1.0');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<BacktestResult | null>(null);

  useEffect(() => {
    const strat = snapshot?.strategies.find((s) => s.strategyId === strategyId);
    if (strat?.assignedEpics[0]) {
      setEpic(strat.assignedEpics[0]);
      setResolution(strat.resolution);
    }
  }, [strategyId, snapshot?.strategies]);

  if (!snapshot) return null;

  const activeEpic =
    snapshot.instruments.some((i) => i.brokerEpic === epic)
      ? epic
      : snapshot.instruments[0]?.brokerEpic ?? '';

  const runTest = async () => {
    if (!activeEpic) {
      notify('WARNING', 'No instrument selected', 'Connect Capital.com API to load instruments.');
      return;
    }
    setRunning(true);
    try {
      const res = await api.runBacktest({
        strategyId,
        epic: activeEpic,
        resolution,
        initialCapital: Number(capital),
        riskPerTradePct: Number(riskPct),
      });
      setResult(res);
      if (firebaseUser) {
        void saveCloudBacktestSummary(firebaseUser.uid, res).catch(() => {});
      }
      notify('SUCCESS', `Backtest completed (${res.totalTrades} historical trades)`);
    } catch (err) {
      notify('ERROR', 'Backtest failed', err instanceof Error ? err.message : undefined);
    } finally {
      setRunning(false);
    }
  };

  const curveSvg = () => {
    if (!result || result.equityCurve.length < 2) return null;
    const pts = result.equityCurve;
    const w = 720;
    const h = 180;
    const vals = pts.map((p) => p.equity);
    const min = Math.min(...vals) * 0.998;
    const max = Math.max(...vals) * 1.002;
    const span = Math.max(1, max - min);
    const poly = pts
      .map((p, i) => {
        const x = (i / (pts.length - 1)) * w;
        const y = h - 14 - ((p.equity - min) / span) * (h - 28);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    const splitX = ((result.inSampleBars / result.barsTested) * w).toFixed(1);

    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-44 bg-[var(--bg-input)] rounded border border-[var(--border-subtle)]">
        <line
          x1={splitX}
          y1="0"
          x2={splitX}
          y2={h}
          stroke="var(--accent-gold)"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        <polyline fill="none" stroke="var(--accent-teal)" strokeWidth="2" points={poly} />
      </svg>
    );
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-bold">
          Strategy Research, ATV Validation & Walk-Forward Lab
        </h1>
        <p className="text-xs text-[var(--text-secondary)]">
          Zero look-ahead simulation on authentic Capital.com historical bars with Bid/Ask spreads, slippage, financing, Walk-Forward windows, 1,000-run Monte Carlo stress test, and 8-gate Certification.
        </p>
      </div>

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end">
        <div className="lg:col-span-2">
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Strategy</label>
          <select
            value={strategyId}
            onChange={(e) => setStrategyId(e.target.value)}
            className="w-full px-3 py-2 text-xs rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)]"
          >
            {snapshot.strategies.map((s) => (
              <option key={s.strategyId} value={s.strategyId}>
                {s.name} (v{s.version})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Instrument</label>
          <select
            value={activeEpic}
            onChange={(e) => setEpic(e.target.value)}
            disabled={snapshot.instruments.length === 0}
            className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] disabled:opacity-50"
          >
            {snapshot.instruments.length === 0 ? (
              <option value="">Connect Capital.com API</option>
            ) : (
              snapshot.instruments.map((i) => (
                <option key={i.instrumentId} value={i.brokerEpic}>
                  {i.brokerEpic}
                </option>
              ))
            )}
          </select>
        </div>

        <div>
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Timeframe</label>
          <select
            value={resolution}
            onChange={(e) => setResolution(e.target.value as CandleResolution)}
            className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)]"
          >
            <option value="MINUTE">1m</option>
            <option value="MINUTE_5">5m</option>
            <option value="MINUTE_15">15m</option>
            <option value="HOUR">1h</option>
            <option value="HOUR_4">4h</option>
            <option value="DAY">1D</option>
          </select>
        </div>

        <div>
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Capital ($)</label>
          <input
            type="number"
            min="100"
            step="1000"
            value={capital}
            onChange={(e) => setCapital(e.target.value)}
            className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)]"
          />
        </div>

        <div>
          <label className="block text-xs text-[var(--text-secondary)] mb-1">Risk / Trade %</label>
          <input
            type="number"
            step="0.25"
            value={riskPct}
            onChange={(e) => setRiskPct(e.target.value)}
            className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)]"
          />
        </div>

        <button
          type="button"
          onClick={runTest}
          disabled={running || !activeEpic}
          className="inline-flex items-center justify-center gap-1.5 py-2 px-4 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] disabled:opacity-40"
        >
          <Play className="w-3.5 h-3.5" />
          {running ? 'Testing...' : 'Run ATV'}
        </button>
      </div>

      {snapshot.instruments.length === 0 && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 flex items-center justify-between gap-3 text-xs">
          <span className="text-[var(--text-secondary)]">
            Authenticate your Capital.com session in API Vault to backtest strategies on authentic historical price bars.
          </span>
          <button
            type="button"
            onClick={() => setScreen('api_credentials')}
            className="px-3.5 py-1.5 rounded-md font-semibold bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] shrink-0"
          >
            Open API Vault
          </button>
        </div>
      )}

      {!result ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-10 text-center text-xs text-[var(--text-muted)]">
          Select a strategy and synced Capital.com instrument above, then click Run ATV to compute Walk-Forward metrics, Monte Carlo drawdown distribution, Regime Breakdown, and 8-Gate Certification.
        </div>
      ) : (
        <div className="space-y-4">
          {/* Expanded ATV KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              ['Final Equity', `$${result.finalCapital.toLocaleString()}`],
              ['Net Return', `${result.netReturnPct >= 0 ? '+' : ''}${result.netReturnPct}%`],
              ['Sharpe / Sortino', `${result.sharpeRatio} / ${result.sortinoRatio}`],
              ['Profit Factor', String(result.profitFactor)],
              ['Win Rate / Trades', `${result.winRatePct}% (${result.totalTrades})`],
              ['Max Drawdown', `${result.maxDrawdownPct}%`],
              ['Expectancy ($ / R)', `$${result.expectancyCash} / ${result.expectancyR}R`],
              ['Avg Win / Loss', `$${result.avgWinCash} / -$${result.avgLossCash}`],
              ['Max Consec Losses', String(result.maxConsecutiveLosses)],
              ['Exposure / Avg Bars', `${result.exposurePct}% / ${result.avgTradeDurationBars}`],
              ['Risk of Ruin', `${result.riskOfRuinPct}%`],
              ['IS vs OOS Return', `${result.inSampleReturnPct}% / ${result.outOfSampleReturnPct}%`],
            ].map(([label, val]) => (
              <div key={label} className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-3">
                <div className="text-[11px] text-[var(--text-muted)]">{label}</div>
                <div className="mt-1 font-mono text-sm font-bold tabular-nums">{val}</div>
              </div>
            ))}
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-display font-semibold">
                Walk-Forward Equity Curve · {result.inSampleBars} In-Sample / {result.outOfSampleBars} Out-of-Sample Bars
              </span>
              <span className="font-mono text-[11px] text-[var(--accent-gold)]">
                Tx Costs: ${(result.totalSpreadCost + result.totalSlippageCost + result.totalFinancingCost).toFixed(2)} · Turnover ${result.turnoverNotional.toLocaleString()}
              </span>
            </div>
            {curveSvg()}
          </div>

          {/* Monte Carlo + Certification Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
                <h2 className="font-display text-sm font-semibold">
                  Monte Carlo Stress Test ({result.monteCarlo.runs} Runs)
                </h2>
                <span className="font-mono text-[11px] text-[var(--accent-teal)]">
                  Slippage-Stressed Resampling
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs font-mono tabular-nums">
                <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                  <div className="text-[10px] text-[var(--text-muted)]">P5 Tail Return</div>
                  <div className="font-bold mt-0.5">{result.monteCarlo.p5ReturnPct}%</div>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                  <div className="text-[10px] text-[var(--text-muted)]">Median / P95 Return</div>
                  <div className="font-bold mt-0.5">
                    {result.monteCarlo.medianReturnPct}% / {result.monteCarlo.p95ReturnPct}%
                  </div>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                  <div className="text-[10px] text-[var(--text-muted)]">P95 Max Drawdown</div>
                  <div className="font-bold mt-0.5 text-[var(--warning)]">
                    {result.monteCarlo.p95MaxDrawdownPct}%
                  </div>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                  <div className="text-[10px] text-[var(--text-muted)]">Profitable / Ruin Prob</div>
                  <div className="font-bold mt-0.5">
                    {result.monteCarlo.profitableProbabilityPct}% / {result.monteCarlo.ruinProbabilityPct}%
                  </div>
                </div>
              </div>
            </div>

            {result.certification && (
              <div className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
                  <h2 className="font-display text-sm font-semibold">
                    8-Gate Institutional Strategy Certification
                  </h2>
                  <span
                    className={`font-mono text-xs font-bold ${
                      result.certification.certified
                        ? 'text-[var(--positive)]'
                        : 'text-[var(--warning)]'
                    }`}
                  >
                    {result.certification.certified ? 'CERTIFIED' : 'CONDITIONAL'} ·{' '}
                    {result.certification.score}/100
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)]">
                  {result.certification.summary}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {result.certification.gates.map((g) => (
                    <div
                      key={g.gate}
                      className="p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{g.label}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">{g.detail}</div>
                      </div>
                      <span
                        className={`font-mono text-[10px] font-bold shrink-0 ${
                          g.passed ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                        }`}
                      >
                        {g.passed ? 'PASS' : 'FAIL'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Walk-Forward Windows & Regime Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-6 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border-subtle)] font-display text-sm font-semibold">
                Walk-Forward Windows ({result.walkForwardWindows.length})
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                    <th className="py-2 px-3 font-medium">Window</th>
                    <th className="py-2 px-3 font-medium text-right">Trades</th>
                    <th className="py-2 px-3 font-medium text-right">Return</th>
                    <th className="py-2 px-3 font-medium text-right">PF</th>
                    <th className="py-2 px-3 font-medium text-right">Max DD</th>
                  </tr>
                </thead>
                <tbody>
                  {result.walkForwardWindows.map((w) => (
                    <tr key={w.windowIndex} className="border-b border-[var(--border-subtle)]/50 font-mono tabular-nums">
                      <td className="py-2 px-3">{w.splitLabel}</td>
                      <td className="py-2 px-3 text-right">{w.trades}</td>
                      <td
                        className={`py-2 px-3 text-right font-semibold ${
                          w.netReturnPct >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                        }`}
                      >
                        {w.netReturnPct >= 0 ? '+' : ''}{w.netReturnPct}%
                      </td>
                      <td className="py-2 px-3 text-right">{w.profitFactor}</td>
                      <td className="py-2 px-3 text-right">{w.maxDrawdownPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="lg:col-span-6 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border-subtle)] font-display text-sm font-semibold">
                Regime Performance Breakdown ({result.regimeBreakdown.length})
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                    <th className="py-2 px-3 font-medium">Market Regime</th>
                    <th className="py-2 px-3 font-medium text-right">Trades</th>
                    <th className="py-2 px-3 font-medium text-right">Win %</th>
                    <th className="py-2 px-3 font-medium text-right">Exp (R)</th>
                    <th className="py-2 px-3 font-medium text-right">Net P&L</th>
                  </tr>
                </thead>
                <tbody>
                  {result.regimeBreakdown.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-[var(--text-muted)]">
                        No completed trades to attribute by regime.
                      </td>
                    </tr>
                  ) : (
                    result.regimeBreakdown.map((rb) => (
                      <tr key={rb.regime} className="border-b border-[var(--border-subtle)]/50 font-mono tabular-nums">
                        <td className="py-2 px-3 text-[var(--accent-teal)]">{rb.regime}</td>
                        <td className="py-2 px-3 text-right">{rb.trades}</td>
                        <td className="py-2 px-3 text-right">{rb.winRatePct}%</td>
                        <td className="py-2 px-3 text-right">{rb.expectancyR}R</td>
                        <td
                          className={`py-2 px-3 text-right font-semibold ${
                            rb.netPnl >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                          }`}
                        >
                          {rb.netPnl >= 0 ? '+' : ''}${rb.netPnl.toFixed(2)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--border-subtle)] font-display text-sm font-semibold">
              Historical Bar Trade Ledger ({result.trades.length} shown)
            </div>
            <div className="overflow-x-auto max-h-72">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                    <th className="py-2 px-3 font-medium">Split / Regime</th>
                    <th className="py-2 px-3 font-medium">Side</th>
                    <th className="py-2 px-3 font-medium text-right">Size</th>
                    <th className="py-2 px-3 font-medium text-right">Entry</th>
                    <th className="py-2 px-3 font-medium text-right">Exit</th>
                    <th className="py-2 px-3 font-medium text-right">Costs</th>
                    <th className="py-2 px-3 font-medium text-right">Net P&L (R)</th>
                  </tr>
                </thead>
                <tbody>
                  {result.trades.map((t, idx) => (
                    <tr key={idx} className="border-b border-[var(--border-subtle)]/50">
                      <td className="py-2 px-3 font-mono text-[11px]">
                        {t.split} {t.regime ? `· ${t.regime}` : ''}
                      </td>
                      <td className={`py-2 px-3 font-mono ${t.direction === 'BUY' ? 'text-[var(--positive)]' : 'text-[var(--negative)]'}`}>
                        {t.direction}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{t.size}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{t.entryPrice}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{t.exitPrice}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-[var(--text-muted)]">
                        ${(t.spreadAndSlippageCost + t.financingCost).toFixed(2)}
                      </td>
                      <td
                        className={`py-2 px-3 text-right font-mono tabular-nums font-semibold ${
                          t.netPnl >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                        }`}
                      >
                        {t.netPnl >= 0 ? '+' : ''}${t.netPnl.toFixed(2)} ({t.rMultiple}R)
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Probability Calibration, Cost Stress Tests & Parameter Sensitivity */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {result.calibration && (
              <div className="lg:col-span-4 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
                  <h2 className="font-display text-sm font-semibold">Probability Calibration</h2>
                  <span className="font-mono text-[11px] font-bold text-[var(--accent-teal)]">
                    {result.calibration.calibrationQuality}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                  <div className="p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                    <div className="text-[10px] text-[var(--text-muted)]">Brier Score</div>
                    <div className="font-bold">{result.calibration.brierScore}</div>
                  </div>
                  <div className="p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                    <div className="text-[10px] text-[var(--text-muted)]">ECE</div>
                    <div className="font-bold">{result.calibration.expectedCalibrationError}</div>
                  </div>
                  <div className="p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                    <div className="text-[10px] text-[var(--text-muted)]">OOS Win %</div>
                    <div className="font-bold">{result.calibration.outOfSampleWinRatePct}%</div>
                  </div>
                </div>
                <div className="space-y-1 text-[11px] font-mono">
                  {result.calibration.buckets.map((b) => (
                    <div key={b.bucketLabel} className="flex justify-between px-2 py-1 rounded bg-[var(--bg-input)]">
                      <span>{b.bucketLabel} (n={b.sampleCount})</span>
                      <span>Pred {(b.predictedMeanProb * 100).toFixed(0)}% / Emp {(b.empiricalWinRate * 100).toFixed(0)}%</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {result.stressTests && result.stressTests.length > 0 && (
              <div className="lg:col-span-4 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-[var(--border-subtle)] font-display text-sm font-semibold">
                  Spread &amp; Slippage Stress Tests
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                      <th className="py-2 px-3 font-medium">Scenario</th>
                      <th className="py-2 px-3 font-medium text-right">Return</th>
                      <th className="py-2 px-3 font-medium text-right">PF</th>
                      <th className="py-2 px-3 font-medium text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.stressTests.map((st) => (
                      <tr key={st.scenarioName} className="border-b border-[var(--border-subtle)]/50 font-mono tabular-nums">
                        <td className="py-2 px-3">{st.scenarioName}</td>
                        <td className={`py-2 px-3 text-right ${st.netReturnPct >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'}`}>
                          {st.netReturnPct >= 0 ? '+' : ''}{st.netReturnPct}%
                        </td>
                        <td className="py-2 px-3 text-right">{st.profitFactor}</td>
                        <td className={`py-2 px-3 text-right font-semibold ${st.survived ? 'text-[var(--positive)]' : 'text-[var(--negative)]'}`}>
                          {st.survived ? 'SURVIVED' : 'FAILED'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {result.parameterSensitivity && result.parameterSensitivity.length > 0 && (
              <div className="lg:col-span-4 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-[var(--border-subtle)] font-display text-sm font-semibold">
                  Parameter Sensitivity (±20% Sweep)
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                      <th className="py-2 px-3 font-medium">Variant</th>
                      <th className="py-2 px-3 font-medium text-right">Value</th>
                      <th className="py-2 px-3 font-medium text-right">Return</th>
                      <th className="py-2 px-3 font-medium text-right">DD</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.parameterSensitivity.map((ps, idx) => (
                      <tr key={`${ps.parameterKey}-${idx}`} className="border-b border-[var(--border-subtle)]/50 font-mono tabular-nums">
                        <td className="py-2 px-3">{ps.parameterKey} ({ps.variantLabel})</td>
                        <td className="py-2 px-3 text-right">{ps.parameterValue}</td>
                        <td className={`py-2 px-3 text-right ${ps.netReturnPct >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'}`}>
                          {ps.netReturnPct >= 0 ? '+' : ''}{ps.netReturnPct}%
                        </td>
                        <td className="py-2 px-3 text-right">{ps.maxDrawdownPct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function SignalsCenterView() {
  const { snapshot, runAction } = useTrading();
  if (!snapshot) return null;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-bold">Signals Center</h1>
        <p className="text-xs text-[var(--text-secondary)]">
          Algorithmic trade signals generated from completed bars with deterministic conflict detection.
        </p>
      </div>

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        {snapshot.signals.length === 0 ? (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">
            Armed strategies are scanning completed 15m candles. Signals will populate here as triggers fire.
          </div>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                <th className="py-2.5 px-3 font-medium">Strategy</th>
                <th className="py-2.5 px-3 font-medium">Instrument</th>
                <th className="py-2.5 px-3 font-medium">Direction</th>
                <th className="py-2.5 px-3 font-medium text-right">Trigger / SL / TP</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.signals.map((sig) => (
                <tr key={sig.signalId} className="border-b border-[var(--border-subtle)]/50">
                  <td className="py-2.5 px-3">
                    <div className="font-mono font-semibold">{sig.strategyId}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">{sig.rationale}</div>
                  </td>
                  <td className="py-2.5 px-3 font-semibold">{sig.brokerEpic}</td>
                  <td
                    className={`py-2.5 px-3 font-mono font-semibold ${
                      sig.direction === 'BUY' ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                    }`}
                  >
                    {sig.direction}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    {sig.triggerPrice} / {sig.suggestedStop} / {sig.suggestedTarget}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px]">{sig.status}</td>
                  <td className="py-2.5 px-3 text-right space-x-1.5 whitespace-nowrap">
                    {sig.status === 'ACTIVE' && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            runAction(() => api.executeSignal(sig.signalId), `Executed ${sig.brokerEpic} signal`)
                          }
                          className="px-2.5 py-1 rounded bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] font-semibold"
                        >
                          Execute via Risk
                        </button>
                        <button
                          type="button"
                          onClick={() => runAction(() => api.dismissSignal(sig.signalId))}
                          className="px-2 py-1 rounded border border-[var(--border-subtle)]"
                        >
                          Dismiss
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function RiskCenterView() {
  const { snapshot, setScreen, runAction } = useTrading();
  const [liveRisk, setLiveRisk] = useState<PortfolioRiskMetrics | null>(null);

  if (!snapshot) return null;

  const env = snapshot.activeEnvironment;
  const account = snapshot.accounts.find((a) => a.environment === env);
  const policy = snapshot.riskPolicy[env];
  const risk = liveRisk && liveRisk.environment === env ? liveRisk : snapshot.portfolioRisk;
  const dailyLossPct =
    account && account.balance > 0
      ? Math.max(0, (-account.realizedPnlToday / account.balance) * 100)
      : 0;
  const drawdownPct =
    risk?.currentDrawdownPct ??
    (account && account.peakEquity > 0
      ? Math.max(0, ((account.peakEquity - account.equity) / account.peakEquity) * 100)
      : 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold">Real-Time Portfolio Risk &amp; VaR Analytics ({env})</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Central Risk Authority guardrails, parametric Value at Risk, Expected Shortfall, concentration limits, and kill switches.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              const res = await runAction(
                () => api.fetchPortfolioRisk(),
                `Refreshed ${env} Portfolio VaR analytics`
              );
              if (res?.risk) setLiveRisk(res.risk);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md border border-[var(--accent-teal)] text-[var(--accent-teal)] hover:bg-[var(--accent-teal)]/10"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh Portfolio VaR
          </button>
          <button
            type="button"
            onClick={() => setScreen('settings_risk')}
            className="px-3.5 py-2 text-xs font-medium rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
          >
            Edit Risk Policy
          </button>
          <button
            type="button"
            onClick={() =>
              runAction(
                () =>
                  api.triggerEmergency({
                    action: snapshot.emergency.globalNewEntriesBlocked ? 'RESUME_ALL' : 'SUSPEND_ALL',
                  }),
                snapshot.emergency.globalNewEntriesBlocked ? 'Resumed new entries' : 'Suspended all new entries'
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-[var(--negative)] text-white"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            {snapshot.emergency.globalNewEntriesBlocked ? 'Resume Entries' : 'Suspend New Entries'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4">
          <div className="text-xs text-[var(--text-secondary)]">Max Risk / Trade</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums">{policy.maxRiskPerTradePct}%</div>
          <div className="text-[11px] text-[var(--text-muted)] mt-1">Policy Rev {policy.revision}</div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4">
          <div className="text-xs text-[var(--text-secondary)]">Daily Loss vs Cap</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
            {dailyLossPct.toFixed(2)}% / {policy.dailyLossCapPct}%
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-1">Realized today</div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4">
          <div className="text-xs text-[var(--text-secondary)]">Drawdown vs Limit</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
            {drawdownPct.toFixed(2)}% / {policy.maxDrawdownPct}%
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-1">Peak-to-equity</div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4">
          <div className="text-xs text-[var(--text-secondary)]">New Entries Status</div>
          <div
            className={`mt-1 font-mono text-xl font-bold ${
              snapshot.emergency.globalNewEntriesBlocked ? 'text-[var(--negative)]' : 'text-[var(--positive)]'
            }`}
          >
            {snapshot.emergency.globalNewEntriesBlocked ? 'BLOCKED' : 'PERMITTED'}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-1">Central Risk gate</div>
        </div>
      </div>

      {risk && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              ['1D Hist. VaR (95%)', `$${risk.historicalVar95Usd.toFixed(2)}`, `${risk.historicalVar95Pct.toFixed(2)}% eq`],
              ['1D Hist. VaR (99%)', `$${risk.historicalVar99Usd.toFixed(2)}`, `Param $${risk.parametricVar99Usd.toFixed(0)}`],
              ['Expected Shortfall 95%', `$${risk.expectedShortfall95Usd.toFixed(2)}`, `${risk.expectedShortfall95Pct.toFixed(2)}% CVaR`],
              ['Parametric VaR (95%)', `$${risk.parametricVar95Usd.toFixed(2)}`, `Div. benefit ${risk.diversificationBenefitPct.toFixed(1)}%`],
              ['Gross / Net Notional', `$${risk.grossNotionalUsd.toFixed(0)}`, `Net $${risk.netNotionalUsd.toFixed(0)}`],
              ['Gross Leverage / Margin', `${risk.grossLeverage.toFixed(2)}x`, `Util ${risk.marginUtilizationPct.toFixed(1)}%`],
            ].map(([label, val, sub]) => (
              <div key={label} className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-3">
                <div className="text-[11px] text-[var(--text-muted)]">{label}</div>
                <div className="mt-1 font-mono text-base font-bold tabular-nums">{val}</div>
                <div className="text-[10px] font-mono text-[var(--text-secondary)] mt-0.5">{sub}</div>
              </div>
            ))}
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 flex-wrap">
              <h2 className="font-display text-sm font-semibold">
                Position Risk Attribution &amp; VaR Contribution ({risk.openPositionCount} open)
              </h2>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                {risk.dataCoverageNote}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                    <th className="py-2.5 px-3 font-medium">Epic / Side</th>
                    <th className="py-2.5 px-3 font-medium text-right">Notional ({account?.currency ?? 'USD'})</th>
                    <th className="py-2.5 px-3 font-medium text-right">Margin Used</th>
                    <th className="py-2.5 px-3 font-medium text-right">Weight</th>
                    <th className="py-2.5 px-3 font-medium text-right">Ann. Vol</th>
                    <th className="py-2.5 px-3 font-medium text-right">1D VaR 95%</th>
                  </tr>
                </thead>
                <tbody>
                  {risk.positions.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                        No open positions in {env}. Portfolio 1D VaR is $0.00.
                      </td>
                    </tr>
                  ) : (
                    risk.positions.map((pos) => (
                      <tr key={pos.positionId} className="border-b border-[var(--border-subtle)]/50 font-mono tabular-nums">
                        <td className="py-2.5 px-3">
                          <span className="font-semibold">{pos.brokerEpic}</span>{' '}
                          <span className={pos.direction === 'BUY' ? 'text-[var(--positive)]' : 'text-[var(--negative)]'}>
                            {pos.direction}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">${pos.notionalUsd.toFixed(2)}</td>
                        <td className="py-2.5 px-3 text-right">${pos.marginUsed.toFixed(2)}</td>
                        <td className="py-2.5 px-3 text-right">{pos.weightPct.toFixed(1)}%</td>
                        <td className="py-2.5 px-3 text-right">{pos.annualizedVolPct.toFixed(1)}%</td>
                        <td className="py-2.5 px-3 text-right text-[var(--warning)]">${pos.var95ContributionUsd.toFixed(2)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function CalendarNewsView() {
  const { snapshot } = useTrading();
  if (!snapshot) return null;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-bold">Economic Calendar & Event Risk</h1>
        <p className="text-xs text-[var(--text-secondary)]">
          Scheduled macro & EIA releases with explicit provenance. Consensus is never fabricated when unlicensed.
        </p>
      </div>

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
              <th className="py-2.5 px-4 font-medium">Scheduled (UTC)</th>
              <th className="py-2.5 px-4 font-medium">Currency</th>
              <th className="py-2.5 px-4 font-medium">Event</th>
              <th className="py-2.5 px-4 font-medium">Impact</th>
              <th className="py-2.5 px-4 font-medium text-right">Previous</th>
              <th className="py-2.5 px-4 font-medium text-right">Actual</th>
              <th className="py-2.5 px-4 font-medium">Affected Epics</th>
            </tr>
          </thead>
          <tbody>
            {snapshot.economicCalendar.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 px-4 text-center text-[var(--text-muted)]">
                  No licensed macro calendar feed configured. Capital.com does not expose an economic calendar API, and synthetic calendar events are disabled.
                </td>
              </tr>
            ) : (
              snapshot.economicCalendar.map((ev) => (
                <tr key={ev.eventId} className="border-b border-[var(--border-subtle)]/50">
                  <td className="py-2.5 px-4 font-mono tabular-nums">
                    {new Date(ev.scheduledAt).toUTCString().slice(5, 22)}
                  </td>
                  <td className="py-2.5 px-4 font-mono font-semibold">{ev.currency}</td>
                  <td className="py-2.5 px-4 font-medium">{ev.title}</td>
                  <td
                    className={`py-2.5 px-4 font-mono font-semibold ${
                      ev.impact === 'HIGH' ? 'text-[var(--negative)]' : 'text-[var(--warning)]'
                    }`}
                  >
                    {ev.impact}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">{ev.previous}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    {ev.actual ?? 'Not released'}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-[11px] text-[var(--accent-teal)]">
                    {ev.affectedEpics.join(', ')}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
