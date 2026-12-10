import React, { useEffect, useState } from 'react';
import { Cloud, Copy, Radio, RefreshCw, RotateCcw, Send, Trash2, Volume2 } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';
import {
  deleteCloudJournalNote,
  listCloudJournalNotes,
  saveCloudGlBatchSummary,
  saveCloudJournalNote,
  saveCloudTradeDossier,
  type CloudTradeJournalNote,
} from '../lib/firebase.ts';
import { api, playAudioCue } from '../services/apiClient.ts';
import type {
  BrokerEnvironment,
  BrokerLeverageOption,
  CapitalAllocationMode,
  ScreenId,
} from '../types/trading.ts';
import type { AudioCueKind } from '../utils/audioSynthesizer.ts';

function SettingsNav({ active, onSelect }: { active: ScreenId; onSelect: (id: ScreenId) => void }) {
  const items: Array<{ id: ScreenId; label: string }> = [
    { id: 'settings_risk', label: 'Risk Policy' },
    { id: 'settings_sizing', label: 'Position Sizing' },
    { id: 'settings_trading', label: 'Trading & Automation' },
    { id: 'settings_application', label: 'App, Profile & Audio' },
    { id: 'config_history', label: 'Configuration & History' },
    { id: 'settings_clipboard', label: 'Clipboard & Transfer' },
  ];
  return (
    <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-3 space-y-1">
      <div className="px-2.5 pb-1.5 text-xs font-display font-semibold">Settings Navigation</div>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onSelect(item.id)}
          className={`w-full text-left px-2.5 py-1.5 rounded text-xs transition-colors ${
            active === item.id
              ? 'bg-[var(--bg-surface-elevated)] text-[var(--accent-teal)] font-semibold border border-[var(--border-subtle)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function RiskPolicySettingsView() {
  const { snapshot, setScreen, runAction } = useTrading();
  const [env, setEnv] = useState<BrokerEnvironment>(snapshot?.activeEnvironment ?? 'DEMO');
  const current = snapshot?.riskPolicy[env];
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [validationError, setValidationError] = useState<string | null>(null);

  if (!snapshot || !current) return null;

  const val = (k: keyof typeof current) =>
    draft[k] !== undefined ? draft[k] : String(current[k]);

  const applyPolicy = async () => {
    setValidationError(null);
    const maxRisk = Number(val('maxRiskPerTradePct'));
    const dailyCap = Number(val('dailyLossCapPct'));
    const weeklyCap = Number(val('weeklyLossCapPct'));
    const maxDd = Number(val('maxDrawdownPct'));
    const maxExp = Number(val('maxPortfolioExposurePct'));
    const minReserve = Number(val('marginReserveMinPct'));
    const maxPos = Number(val('maxConcurrentPositions'));

    if (!Number.isFinite(maxRisk) || maxRisk < 0.05 || maxRisk > 25) {
      setValidationError('Max Risk / Trade (%) must be between 0.05% and 25%.');
      return;
    }
    if (!Number.isFinite(dailyCap) || dailyCap < 0.1 || dailyCap > 80) {
      setValidationError('Daily Loss Cap (%) must be between 0.1% and 80%.');
      return;
    }
    if (!Number.isFinite(weeklyCap) || weeklyCap < 0.1 || weeklyCap > 90) {
      setValidationError('Weekly Loss Cap (%) must be between 0.1% and 90%.');
      return;
    }
    if (!Number.isFinite(maxDd) || maxDd < 0.5 || maxDd > 95) {
      setValidationError('Max Drawdown (%) must be between 0.5% and 95%.');
      return;
    }
    if (!Number.isFinite(maxExp) || maxExp < 1 || maxExp > 2000) {
      setValidationError('Max Portfolio Exposure (%) must be between 1% and 2000%.');
      return;
    }
    if (!Number.isFinite(minReserve) || minReserve < 0 || minReserve > 95) {
      setValidationError(
        'Margin Reserve Minimum (%) measures free equity remaining post-trade ((Equity − Used Margin) / Equity) and must be between 0% and 95%.'
      );
      return;
    }
    if (!Number.isInteger(maxPos) || maxPos < 1 || maxPos > 100) {
      setValidationError('Max Concurrent Positions must be a whole number between 1 and 100.');
      return;
    }

    const res = await runAction(
      () =>
        api.applyConfig({
          scope: 'RISK_POLICY',
          environment: env,
          payload: {
            maxRiskPerTradePct: maxRisk,
            dailyLossCapPct: dailyCap,
            weeklyLossCapPct: weeklyCap,
            maxDrawdownPct: maxDd,
            maxPortfolioExposurePct: maxExp,
            marginReserveMinPct: minReserve,
            maxConcurrentPositions: maxPos,
            requireStopLoss: draft.requireStopLoss !== undefined ? draft.requireStopLoss === 'true' : current.requireStopLoss,
            allowAutomatedTrading:
              draft.allowAutomatedTrading !== undefined
                ? draft.allowAutomatedTrading === 'true'
                : current.allowAutomatedTrading,
          },
          summary: `Updated ${env} Central Risk Policy`,
        }),
      `Applied ${env} Risk Policy revision`
    );
    if (res) {
      setDraft({});
    }
  };

  const fields: Array<{
    key: keyof typeof current;
    label: string;
    hint: string;
    min: number;
    max: number;
    step: string;
  }> = [
    {
      key: 'maxRiskPerTradePct',
      label: 'Max Risk / Trade (%)',
      hint: 'Stop-loss cash risk per order as % of equity (0.05–25%)',
      min: 0.05,
      max: 25,
      step: '0.05',
    },
    {
      key: 'dailyLossCapPct',
      label: 'Daily Loss Cap (%)',
      hint: 'Realized daily loss ceiling before new entries halt (0.1–80%)',
      min: 0.1,
      max: 80,
      step: '0.1',
    },
    {
      key: 'weeklyLossCapPct',
      label: 'Weekly Loss Cap (%)',
      hint: 'Rolling weekly loss ceiling (0.1–90%)',
      min: 0.1,
      max: 90,
      step: '0.1',
    },
    {
      key: 'maxDrawdownPct',
      label: 'Max Drawdown (%)',
      hint: 'Peak-to-current equity circuit breaker (0.5–95%)',
      min: 0.5,
      max: 95,
      step: '0.5',
    },
    {
      key: 'maxPortfolioExposurePct',
      label: 'Max Portfolio Exposure (%)',
      hint: 'Aggregate notional cap vs equity (1–2000%)',
      min: 1,
      max: 2000,
      step: '1',
    },
    {
      key: 'marginReserveMinPct',
      label: 'Margin Reserve Minimum (% Free Equity)',
      hint: 'Post-trade (Equity − Used Margin) / Equity floor (0–95%, e.g. 25%)',
      min: 0,
      max: 95,
      step: '1',
    },
    {
      key: 'maxConcurrentPositions',
      label: 'Max Concurrent Positions',
      hint: 'Maximum open positions allowed simultaneously (1–100)',
      min: 1,
      max: 100,
      step: '1',
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold">Risk Policy Configuration</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Scoped per environment. Changes create an immutable revision and audit event.
          </p>
        </div>
        <div className="flex bg-[var(--bg-surface)] p-1 rounded border border-[var(--border-subtle)]">
          {(['PAPER', 'DEMO', 'LIVE'] as const).map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => {
                setEnv(e);
                setDraft({});
                setValidationError(null);
              }}
              className={`px-3 py-1 text-xs font-mono rounded ${
                env === e ? 'bg-[var(--bg-surface-elevated)] text-[var(--accent-gold)] font-semibold' : 'text-[var(--text-secondary)]'
              }`}
            >
              {e}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-3">
          <SettingsNav active="settings_risk" onSelect={setScreen} />
        </div>

        <div className="lg:col-span-9 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
            <div>
              <h2 className="font-display text-sm font-semibold">Central Risk Policy ({env})</h2>
              <div className="text-[11px] font-mono text-[var(--text-muted)]">
                Active Revision v{current.revision} · Updated by {current.updatedBy}
              </div>
            </div>
            <button
              type="button"
              onClick={applyPolicy}
              className="px-4 py-2 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
            >
              Apply Policy Revision
            </button>
          </div>

          {validationError && (
            <div className="p-3 rounded bg-[var(--negative)]/10 border border-[var(--negative)]/40 text-xs text-[var(--negative)]">
              {validationError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            {fields.map((f) => (
              <div key={f.key}>
                <label className="block text-[var(--text-secondary)] font-medium mb-1">{f.label}</label>
                <input
                  type="number"
                  min={f.min}
                  max={f.max}
                  step={f.step}
                  value={val(f.key)}
                  onChange={(e) => {
                    setValidationError(null);
                    setDraft((d) => ({ ...d, [f.key]: e.target.value }));
                  }}
                  className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
                <div className="mt-1 text-[11px] text-[var(--text-muted)]">{f.hint}</div>
              </div>
            ))}

            <div className="space-y-2 pt-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={
                    draft.requireStopLoss !== undefined
                      ? draft.requireStopLoss === 'true'
                      : current.requireStopLoss
                  }
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, requireStopLoss: String(e.target.checked) }))
                  }
                />
                <span>Require Stop-Loss on every entry</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={
                    draft.allowAutomatedTrading !== undefined
                      ? draft.allowAutomatedTrading === 'true'
                      : current.allowAutomatedTrading
                  }
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, allowAutomatedTrading: String(e.target.checked) }))
                  }
                />
                <span>Allow Automated Strategy Execution ({env})</span>
              </label>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PositionSizingSettingsView() {
  const { snapshot, setScreen, runAction } = useTrading();
  const [model, setModel] = useState(snapshot?.positionSizing.sizingModel ?? 'FIXED_FRACTIONAL_RISK');
  const [includeCosts, setIncludeCosts] = useState(
    snapshot?.positionSizing.includeEstimatedCosts ?? true
  );

  useEffect(() => {
    if (!snapshot) return;
    setModel(snapshot.positionSizing.sizingModel);
    setIncludeCosts(snapshot.positionSizing.includeEstimatedCosts);
  }, [snapshot?.positionSizing.revision, snapshot?.positionSizing.sizingModel, snapshot?.positionSizing.includeEstimatedCosts]);

  if (!snapshot) return null;

  return (
    <div className="space-y-4">
      <h1 className="font-display text-xl font-bold">Position Sizing & Quantity Calculation</h1>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-3">
          <SettingsNav active="settings_sizing" onSelect={setScreen} />
        </div>
        <div className="lg:col-span-9 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[var(--text-secondary)] mb-1">Sizing Model</label>
              <select
                value={model}
                onChange={(e) => setModel(e.target.value as typeof model)}
                className="w-full px-3 py-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
              >
                <option value="FIXED_FRACTIONAL_RISK">Fixed-Fractional Risk (R / (D × V + C))</option>
                <option value="VOLATILITY_ATR">ATR Volatility Normalized</option>
                <option value="FIXED_UNITS">Fixed Lot Units</option>
              </select>
            </div>
            <div>
              <label className="block text-[var(--text-secondary)] mb-1">Quantity Rounding</label>
              <div className="px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                FLOOR_TO_STEP · Never round up to force minimum
              </div>
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={includeCosts}
              onChange={(e) => setIncludeCosts(e.target.checked)}
            />
            <span>Include estimated spread & financing allowance in size denominator</span>
          </label>
          <button
            type="button"
            onClick={() =>
              runAction(
                () =>
                  api.applyConfig({
                    scope: 'POSITION_SIZING',
                    payload: { sizingModel: model, includeEstimatedCosts: includeCosts },
                    summary: `Updated position sizing model to ${model}`,
                  }),
                'Saved position sizing settings'
              )
            }
            className="px-4 py-2 font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
          >
            Apply Sizing Policy
          </button>
        </div>
      </div>
    </div>
  );
}

export function TradingAutomationSettingsView() {
  const { snapshot, setScreen, runAction } = useTrading();
  const td = snapshot?.tradingDefaults;
  const ind = snapshot?.indicatorDefaults;
  const cap = snapshot?.capitalAllocation;
  const lev = snapshot?.leverageMargin;
  const activeEnv = snapshot?.activeEnvironment ?? 'DEMO';
  const brokerPrefs =
    activeEnv === 'PAPER' ? null : snapshot?.brokerPreferences?.[activeEnv] ?? null;

  const [defaultQty, setDefaultQty] = useState(String(td?.defaultQuantity ?? 0.1));
  const [slippageBps, setSlippageBps] = useState(String(td?.slippageToleranceBps ?? 15));
  const [smaPeriod, setSmaPeriod] = useState(String(ind?.smaPeriod ?? 20));
  const [emaFast, setEmaFast] = useState(String(ind?.emaFast ?? 20));
  const [emaSlow, setEmaSlow] = useState(String(ind?.emaSlow ?? 50));

  const [allocationMode, setAllocationMode] = useState<CapitalAllocationMode>(
    cap?.allocationMode ?? 'FLEXIBLE_POOL'
  );
  const [commodityBudgetPct, setCommodityBudgetPct] = useState(String(cap?.commodityBudgetPct ?? 30));
  const [fxBudgetPct, setFxBudgetPct] = useState(String(cap?.fxBudgetPct ?? 25));
  const [indexBudgetPct, setIndexBudgetPct] = useState(String(cap?.indexBudgetPct ?? 20));
  const [equityCryptoBudgetPct, setEquityCryptoBudgetPct] = useState(
    String(cap?.equityCryptoBudgetPct ?? 25)
  );
  const [reserveCashPct, setReserveCashPct] = useState(String(cap?.reserveCashPct ?? 0));

  const [preferredLeverageCap, setPreferredLeverageCap] = useState(String(lev?.preferredLeverageCap ?? 200));
  const [marginCallWarningPct, setMarginCallWarningPct] = useState(String(lev?.marginCallWarningPct ?? 120));
  const [autoReduceMarginBufferPct, setAutoReduceMarginBufferPct] = useState(
    String(lev?.autoReduceMarginBufferPct ?? 140)
  );
  const [respectBrokerMaxLeverage, setRespectBrokerMaxLeverage] = useState(
    lev?.respectBrokerMaxLeverage ?? true
  );
  const [hedgingMode, setHedgingMode] = useState<boolean>(brokerPrefs?.hedgingMode ?? false);
  const [brokerLeverages, setBrokerLeverages] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!td || !ind || !cap || !lev) return;
    setDefaultQty(String(td.defaultQuantity));
    setSlippageBps(String(td.slippageToleranceBps));
    setSmaPeriod(String(ind.smaPeriod));
    setEmaFast(String(ind.emaFast));
    setEmaSlow(String(ind.emaSlow));
    setAllocationMode(cap.allocationMode ?? 'FLEXIBLE_POOL');
    setCommodityBudgetPct(String(cap.commodityBudgetPct));
    setFxBudgetPct(String(cap.fxBudgetPct));
    setIndexBudgetPct(String(cap.indexBudgetPct));
    setEquityCryptoBudgetPct(String(cap.equityCryptoBudgetPct));
    setReserveCashPct(String(cap.reserveCashPct));
    setPreferredLeverageCap(String(lev.preferredLeverageCap));
    setMarginCallWarningPct(String(lev.marginCallWarningPct));
    setAutoReduceMarginBufferPct(String(lev.autoReduceMarginBufferPct));
    setRespectBrokerMaxLeverage(lev.respectBrokerMaxLeverage ?? true);
  }, [td, ind, cap, lev]);

  useEffect(() => {
    if (!brokerPrefs) return;
    setHedgingMode(brokerPrefs.hedgingMode);
    const next: Record<string, number> = {};
    for (const [k, opt] of Object.entries(brokerPrefs.leverages) as Array<
      [string, BrokerLeverageOption | undefined]
    >) {
      if (opt) next[k] = opt.current;
    }
    setBrokerLeverages(next);
  }, [brokerPrefs]);

  if (!snapshot || !td || !ind || !cap || !lev) return null;

  const allocTotal =
    Number(commodityBudgetPct || 0) +
    Number(fxBudgetPct || 0) +
    Number(indexBudgetPct || 0) +
    Number(equityCryptoBudgetPct || 0) +
    Number(reserveCashPct || 0);

  return (
    <div className="space-y-4">
      <h1 className="font-display text-xl font-bold">Trading Defaults, Allocation, Leverage & Indicators</h1>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-3">
          <SettingsNav active="settings_trading" onSelect={setScreen} />
        </div>
        <div className="lg:col-span-9 space-y-4">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4 text-xs">
            <h2 className="font-display text-sm font-semibold">Order Ticket Defaults</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">
                  Default Quantity (supports broker minimums e.g. 0.0001)
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.0001"
                  value={defaultQty}
                  onChange={(e) => setDefaultQty(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                  No artificial minimum sum is enforced; Order Entry automatically honors each instrument&apos;s exact Capital.com minimum deal size and your account capacity.
                </p>
              </div>
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Slippage Tolerance (bps)</label>
                <input
                  type="number"
                  value={slippageBps}
                  onChange={(e) => setSlippageBps(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                runAction(
                  () =>
                    api.applyConfig({
                      scope: 'TRADING_DEFAULTS',
                      payload: {
                        defaultQuantity: Number(defaultQty),
                        slippageToleranceBps: Number(slippageBps),
                      },
                      summary: 'Updated trading defaults',
                    }),
                  'Saved trading defaults'
                )
              }
              className="px-4 py-2 font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
            >
              Save Trading Defaults
            </button>
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-semibold">Portfolio Capital Allocation &amp; Budgets</h2>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Deploy up to 100% into a single asset or mix in Flexible Pool mode, or enforce strict per-class caps.
                </p>
              </div>
              <div className="flex items-center gap-3 font-mono text-[11px] font-semibold">
                <span className="text-[var(--accent-teal)]">
                  Deployable: {Math.max(0, 100 - Number(reserveCashPct || 0)).toFixed(1)}%
                </span>
                <span
                  className={
                    Math.abs(allocTotal - 100) <= 0.1
                      ? 'text-[var(--positive)]'
                      : 'text-[var(--negative)]'
                  }
                >
                  Total: {allocTotal.toFixed(1)}% / 100%
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setAllocationMode('FLEXIBLE_POOL')}
                className={`p-3 rounded-md border text-left transition-colors ${
                  allocationMode === 'FLEXIBLE_POOL'
                    ? 'border-[var(--accent-teal)] bg-[var(--accent-teal)]/10'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-input)]'
                }`}
              >
                <div className="font-semibold text-[var(--text-primary)]">
                  Flexible Full-Portfolio Pool (Recommended)
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                  Allows up to {(100 - Number(reserveCashPct || 0)).toFixed(0)}% of account margin in any single asset class or across all classes; percentages below act as target portfolio weights.
                </div>
              </button>
              <button
                type="button"
                onClick={() => setAllocationMode('ASSET_CLASS_BUDGETS')}
                className={`p-3 rounded-md border text-left transition-colors ${
                  allocationMode === 'ASSET_CLASS_BUDGETS'
                    ? 'border-[var(--accent-teal)] bg-[var(--accent-teal)]/10'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-input)]'
                }`}
              >
                <div className="font-semibold text-[var(--text-primary)]">
                  Strict Per-Asset-Class Budgets
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                  Strictly caps each asset class to its exact % share below (set any single class to 100% and others to 0% to concentrate fully).
                </div>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[var(--text-muted)] mr-1">Quick Presets:</span>
              {[
                { label: '100% Flexible Pool', mode: 'FLEXIBLE_POOL' as const, com: 30, fx: 25, idx: 20, eq: 25, res: 0 },
                { label: '100% Crypto / Equities', mode: 'ASSET_CLASS_BUDGETS' as const, com: 0, fx: 0, idx: 0, eq: 100, res: 0 },
                { label: '100% Commodities', mode: 'ASSET_CLASS_BUDGETS' as const, com: 100, fx: 0, idx: 0, eq: 0, res: 0 },
                { label: '100% FX', mode: 'ASSET_CLASS_BUDGETS' as const, com: 0, fx: 100, idx: 0, eq: 0, res: 0 },
                { label: '100% Indices', mode: 'ASSET_CLASS_BUDGETS' as const, com: 0, fx: 0, idx: 100, eq: 0, res: 0 },
                { label: 'Balanced 30/25/20/25', mode: 'ASSET_CLASS_BUDGETS' as const, com: 30, fx: 25, idx: 20, eq: 25, res: 0 },
                { label: 'Conservative (25% Reserve)', mode: 'FLEXIBLE_POOL' as const, com: 25, fx: 20, idx: 15, eq: 15, res: 25 },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setAllocationMode(p.mode);
                    setCommodityBudgetPct(String(p.com));
                    setFxBudgetPct(String(p.fx));
                    setIndexBudgetPct(String(p.idx));
                    setEquityCryptoBudgetPct(String(p.eq));
                    setReserveCashPct(String(p.res));
                  }}
                  className="px-2 py-1 rounded text-[11px] font-mono bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--accent-teal)]"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Commodities %</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="any"
                  value={commodityBudgetPct}
                  onChange={(e) => setCommodityBudgetPct(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
              </div>
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">FX %</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="any"
                  value={fxBudgetPct}
                  onChange={(e) => setFxBudgetPct(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
              </div>
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Indices / Rates %</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="any"
                  value={indexBudgetPct}
                  onChange={(e) => setIndexBudgetPct(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
              </div>
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Equities / Crypto %</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="any"
                  value={equityCryptoBudgetPct}
                  onChange={(e) => setEquityCryptoBudgetPct(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
              </div>
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Reserve Cash %</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="any"
                  value={reserveCashPct}
                  onChange={(e) => setReserveCashPct(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                runAction(
                  () =>
                    api.applyConfig({
                      scope: 'CAPITAL_ALLOCATION',
                      payload: {
                        allocationMode,
                        commodityBudgetPct: Number(commodityBudgetPct),
                        fxBudgetPct: Number(fxBudgetPct),
                        indexBudgetPct: Number(indexBudgetPct),
                        equityCryptoBudgetPct: Number(equityCryptoBudgetPct),
                        reserveCashPct: Number(reserveCashPct),
                      },
                      summary: `Updated capital allocation (${allocationMode})`,
                    }),
                  'Saved capital allocation policy'
                )
              }
              className="px-4 py-2 font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
            >
              Save Capital Allocation
            </button>
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-semibold">Leverage & Margin Guardrails</h2>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Effective Leverage = min(Broker Max Leverage, Preferred Leverage Cap) — enforced in Central Risk Preflight.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  runAction(() => api.syncBrokerLeverage(), 'Synced Capital.com broker leverage & margin rules')
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[var(--accent-teal)] text-[var(--accent-teal)] font-semibold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Sync Broker Specs
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Preferred Leverage Cap (x)</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  step="1"
                  value={preferredLeverageCap}
                  onChange={(e) => setPreferredLeverageCap(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
              </div>
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Margin Warning Threshold %</label>
                <input
                  type="number"
                  min={50}
                  max={500}
                  step="1"
                  value={marginCallWarningPct}
                  onChange={(e) => setMarginCallWarningPct(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
              </div>
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Auto-Reduce Margin Buffer %</label>
                <input
                  type="number"
                  min={50}
                  max={500}
                  step="1"
                  value={autoReduceMarginBufferPct}
                  onChange={(e) => setAutoReduceMarginBufferPct(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={respectBrokerMaxLeverage}
                onChange={(e) => setRespectBrokerMaxLeverage(e.target.checked)}
              />
              <span>Respect Capital.com Instrument Max Leverage (never exceed broker regulatory cap)</span>
            </label>

            {snapshot.instruments.length > 0 && (
              <div className="border border-[var(--border-subtle)] rounded overflow-hidden">
                <div className="px-3 py-2 bg-[var(--bg-surface-elevated)] border-b border-[var(--border-subtle)] font-semibold text-[11px]">
                  Live Broker Max vs Effective Leverage Preview (Cap = {Number(preferredLeverageCap) || lev.preferredLeverageCap}:1)
                </div>
                <table className="w-full text-[11px] font-mono tabular-nums">
                  <thead>
                    <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] text-left">
                      <th className="py-1.5 px-3 font-medium">Epic</th>
                      <th className="py-1.5 px-3 font-medium text-right">Broker Max</th>
                      <th className="py-1.5 px-3 font-medium text-right">Broker Margin</th>
                      <th className="py-1.5 px-3 font-medium text-right">Policy Cap</th>
                      <th className="py-1.5 px-3 font-medium text-right">Effective Lev</th>
                      <th className="py-1.5 px-3 font-medium text-right">Effective Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {['EURUSD', 'GOLD', 'US500', 'OIL_CRUDE', 'AAPL', 'BTCUSD']
                      .map((ep) => snapshot.instruments.find((i) => i.brokerEpic === ep))
                      .filter((i): i is NonNullable<typeof i> => Boolean(i))
                      .map((inst) => {
                        const capVal = Math.max(1, Number(preferredLeverageCap) || lev.preferredLeverageCap);
                        const bMax = Math.max(1, inst.spec.leverageMax);
                        const eff = respectBrokerMaxLeverage ? Math.min(bMax, capVal) : capVal;
                        const effMarginPct = Math.max(inst.spec.marginFactorPct, 100 / eff);
                        return (
                          <tr key={inst.instrumentId} className="border-b border-[var(--border-subtle)]/40">
                            <td className="py-1.5 px-3 font-semibold">{inst.brokerEpic}</td>
                            <td className="py-1.5 px-3 text-right">{bMax}:1</td>
                            <td className="py-1.5 px-3 text-right">{inst.spec.marginFactorPct.toFixed(2)}%</td>
                            <td className="py-1.5 px-3 text-right">{capVal}:1</td>
                            <td className="py-1.5 px-3 text-right text-[var(--accent-teal)] font-bold">
                              {eff}:1
                            </td>
                            <td className="py-1.5 px-3 text-right">{effMarginPct.toFixed(2)}%</td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            )}

            <button
              type="button"
              onClick={() =>
                runAction(
                  () =>
                    api.applyConfig({
                      scope: 'LEVERAGE_MARGIN',
                      payload: {
                        preferredLeverageCap: Number(preferredLeverageCap),
                        marginCallWarningPct: Number(marginCallWarningPct),
                        autoReduceMarginBufferPct: Number(autoReduceMarginBufferPct),
                        respectBrokerMaxLeverage,
                      },
                      summary: 'Updated leverage and margin thresholds',
                    }),
                  'Saved leverage & margin guardrails'
                )
              }
              className="px-4 py-2 font-semibold rounded-md border border-[var(--border-subtle)] hover:bg-[var(--bg-surface-elevated)]"
            >
              Save Leverage &amp; Margin
            </button>
          </div>

          {/* Capital.com Live Broker Trading Options (Normal/Hedging Mode & Asset-Class Leverage) */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-semibold">
                  Capital.com Trading Options ({activeEnv})
                </h2>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Synced with Capital.com /accounts/preferences — sets hedging mode and per-asset leverage (e.g. 200:1 Forex/Indices/Commodities, 20:1 Shares/Crypto).
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  runAction(() => api.syncBrokerLeverage(), 'Refreshed Capital.com trading options & leverage')
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[var(--border-subtle)] hover:border-[var(--accent-teal)] font-medium"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh from Broker
              </button>
            </div>

            {!brokerPrefs ? (
              <div className="p-3 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                Connect your Capital.com {activeEnv} API session and click Refresh from Broker to view and update live account leverage ratios &amp; trading mode.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                  <div>
                    <div className="font-semibold">Trading Mode</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Normal mode nets opposing positions; Hedging mode allows simultaneous BUY &amp; SELL trades.
                    </div>
                  </div>
                  <div className="flex items-center gap-1 bg-[var(--bg-surface)] p-1 rounded border border-[var(--border-subtle)]">
                    <button
                      type="button"
                      onClick={() => setHedgingMode(false)}
                      className={`px-3 py-1 rounded font-medium whitespace-nowrap ${
                        !hedgingMode
                          ? 'bg-[var(--bg-surface-elevated)] text-[var(--accent-teal)] font-semibold'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      Normal mode
                    </button>
                    <button
                      type="button"
                      onClick={() => setHedgingMode(true)}
                      className={`px-3 py-1 rounded font-medium whitespace-nowrap ${
                        hedgingMode
                          ? 'bg-[var(--bg-surface-elevated)] text-[var(--accent-gold)] font-semibold'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      Hedging mode
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {(
                    Object.entries(brokerPrefs.leverages) as Array<
                      [string, BrokerLeverageOption | undefined]
                    >
                  ).map(([key, opt]) => {
                    if (!opt) return null;
                    const selectedVal = brokerLeverages[key] ?? opt.current;
                    const choices = Array.from(new Set([...(opt.available ?? []), selectedVal])).sort(
                      (a, b) => b - a
                    );
                    const prettyLabel = key
                      .replace(/_/g, ' ')
                      .toLowerCase()
                      .replace(/\b\w/g, (c) => c.toUpperCase());
                    return (
                      <div
                        key={key}
                        className="p-3 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] space-y-1.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-[var(--text-secondary)]">{prettyLabel}</span>
                          <span className="font-mono text-[11px] text-[var(--accent-teal)] font-semibold">
                            {selectedVal}:1
                          </span>
                        </div>
                        <select
                          value={selectedVal}
                          onChange={(e) =>
                            setBrokerLeverages((prev) => ({
                              ...prev,
                              [key]: Number(e.target.value),
                            }))
                          }
                          className="w-full px-2.5 py-1.5 font-mono text-xs rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
                        >
                          {choices.map((ratio) => (
                            <option key={ratio} value={ratio}>
                              {ratio}:1
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    runAction(
                      () =>
                        api.updateAccountPreferences({
                          hedgingMode,
                          leverages: brokerLeverages,
                        }),
                      `Saved Capital.com ${activeEnv} trading options`
                    )
                  }
                  className="px-4 py-2 font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
                >
                  Save Broker Trading Options
                </button>
              </>
            )}
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4 text-xs">
            <h2 className="font-display text-sm font-semibold">Technical Indicator Defaults</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">SMA Period</label>
                <input
                  type="number"
                  value={smaPeriod}
                  onChange={(e) => setSmaPeriod(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
              </div>
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">EMA Fast</label>
                <input
                  type="number"
                  value={emaFast}
                  onChange={(e) => setEmaFast(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
              </div>
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">EMA Slow</label>
                <input
                  type="number"
                  value={emaSlow}
                  onChange={(e) => setEmaSlow(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                runAction(
                  () =>
                    api.applyConfig({
                      scope: 'INDICATORS',
                      payload: {
                        smaPeriod: Number(smaPeriod),
                        emaFast: Number(emaFast),
                        emaSlow: Number(emaSlow),
                      },
                      summary: 'Updated chart indicator periods',
                    }),
                  'Saved indicator defaults'
                )
              }
              className="px-4 py-2 font-semibold rounded-md border border-[var(--accent-teal)] text-[var(--accent-teal)]"
            >
              Save Indicator Periods
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ApplicationProfileAudioView() {
  const {
    snapshot,
    setScreen,
    theme,
    toggleTheme,
    runAction,
    notify,
    firebaseUser,
    firebaseAuthReady,
    signInGoogle,
    signOutGoogle,
  } = useTrading();
  const [displayName, setDisplayName] = useState(snapshot?.preferences.displayName ?? 'Project Owner');
  const [volume, setVolume] = useState(snapshot?.audioAlerts.masterVolume ?? 65);
  const [muted, setMuted] = useState(snapshot?.audioAlerts.muted ?? false);
  const [notes, setNotes] = useState<CloudTradeJournalNote[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteEpic, setNoteEpic] = useState('GOLD');
  const [noteSentiment, setNoteSentiment] = useState<'BULLISH' | 'BEARISH' | 'NEUTRAL'>('NEUTRAL');
  const [noteBody, setNoteBody] = useState('');
  const [tgCommand, setTgCommand] = useState('/status');
  const [tgReply, setTgReply] = useState<string | null>(null);
  const [refFeedsEnabled, setRefFeedsEnabled] = useState(true);
  const [cloudSyncing, setCloudSyncing] = useState(false);

  useEffect(() => {
    if (!snapshot) return;
    setDisplayName(snapshot.preferences.displayName);
    setVolume(snapshot.audioAlerts.masterVolume);
    setMuted(snapshot.audioAlerts.muted);
  }, [
    snapshot?.preferences.displayName,
    snapshot?.audioAlerts.masterVolume,
    snapshot?.audioAlerts.muted,
  ]);

  const refreshNotes = async (uid: string) => {
    setNotesLoading(true);
    try {
      const list = await listCloudJournalNotes(uid);
      setNotes(list);
    } catch {
      // Handled gracefully if rules/auth disallow
    } finally {
      setNotesLoading(false);
    }
  };

  useEffect(() => {
    if (firebaseUser) {
      void refreshNotes(firebaseUser.uid);
    } else {
      setNotes([]);
    }
  }, [firebaseUser?.uid]);

  if (!snapshot) return null;

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !noteTitle.trim() || !noteBody.trim()) return;
    try {
      await saveCloudJournalNote(firebaseUser.uid, {
        noteId: `note_${Date.now().toString(36)}`,
        epic: noteEpic.trim() || 'GOLD',
        environment: snapshot.activeEnvironment,
        sentiment: noteSentiment,
        title: noteTitle.trim(),
        body: noteBody.trim(),
      });
      setNoteTitle('');
      setNoteBody('');
      await refreshNotes(firebaseUser.uid);
      notify('SUCCESS', 'Saved Trade Journal note to Cloud Firestore');
    } catch (err) {
      notify('ERROR', 'Failed to save journal note', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    if (!firebaseUser) return;
    try {
      await deleteCloudJournalNote(firebaseUser.uid, noteId);
      setNotes((prev) => prev.filter((n) => n.noteId !== noteId));
      notify('SUCCESS', 'Deleted Trade Journal note');
    } catch (err) {
      notify('ERROR', 'Failed to delete journal note', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-4">
      <h1 className="font-display text-xl font-bold">Application, Profile, Cloud Sync &amp; Audio Preferences</h1>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-3">
          <SettingsNav active="settings_application" onSelect={setScreen} />
        </div>
        <div className="lg:col-span-9 space-y-4 text-xs">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4">
            <h2 className="font-display text-sm font-semibold">Profile &amp; Appearance</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Operator Display Name</label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full px-3 py-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
              </div>
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Active Theme</label>
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="w-full px-3 py-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] text-left font-medium"
                >
                  {theme === 'dark' ? 'Obsidian Dark (ATHEER Default) — Switch to Light' : 'Light Theme — Switch to Dark'}
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                runAction(
                  () =>
                    api.applyConfig({
                      scope: 'USER_PREFS',
                      payload: { displayName, theme },
                      summary: 'Updated profile & appearance',
                    }),
                  'Saved profile preferences'
                )
              }
              className="px-4 py-2 font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
            >
              Save Profile
            </button>
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cloud className="w-4 h-4 text-[var(--accent-teal)]" />
                <div>
                  <h2 className="font-display text-sm font-semibold">Google Cloud Sync (Firestore)</h2>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Syncs workstation theme, defaults, workspace layouts, backtest summaries, and trade journal notes across browsers. Capital.com secrets never touch cloud storage.
                  </p>
                </div>
              </div>
              {firebaseAuthReady &&
                (firebaseUser ? (
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-[var(--positive)]">
                      {firebaseUser.email ?? firebaseUser.uid.slice(0, 10)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void signOutGoogle()}
                      className="px-3 py-1.5 rounded border border-[var(--border-subtle)] hover:border-[var(--negative)] text-[var(--text-secondary)]"
                    >
                      Sign Out
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void signInGoogle()}
                    className="px-3.5 py-2 font-semibold rounded-md bg-[var(--accent-teal)] text-[var(--accent-gold-fg)]"
                  >
                    Sign in with Google
                  </button>
                ))}
            </div>

            {firebaseUser && (
              <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    Cloud Trade Journal ({notes.length}) &amp; Ledger/Dossier Backup
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={cloudSyncing}
                      onClick={async () => {
                        if (!firebaseUser) return;
                        setCloudSyncing(true);
                        try {
                          const batches = (snapshot.glBatches ?? []).slice(0, 15);
                          const dossiers = (snapshot.tradeDossiers ?? []).slice(0, 15);
                          await Promise.all([
                            ...batches.map((b) => saveCloudGlBatchSummary(firebaseUser.uid, b)),
                            ...dossiers.map((d) => saveCloudTradeDossier(firebaseUser.uid, d)),
                          ]);
                          notify(
                            'SUCCESS',
                            'Synced GL Batches & Dossiers to Firestore',
                            `${batches.length} batches · ${dossiers.length} dossiers backed up`
                          );
                        } catch (err) {
                          notify(
                            'ERROR',
                            'Cloud ledger sync failed',
                            err instanceof Error ? err.message : undefined
                          );
                        } finally {
                          setCloudSyncing(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--accent-teal)] text-[var(--accent-teal)] text-[11px] font-semibold disabled:opacity-40"
                    >
                      <Cloud className="w-3 h-3" />
                      {cloudSyncing ? 'Syncing...' : 'Sync GL & Dossiers'}
                    </button>
                    <button
                      type="button"
                      disabled={notesLoading}
                      onClick={() => void refreshNotes(firebaseUser.uid)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] text-[11px]"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Refresh
                    </button>
                  </div>
                </div>
                <form onSubmit={handleSaveNote} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <input
                    type="text"
                    required
                    value={noteTitle}
                    onChange={(e) => setNoteTitle(e.target.value)}
                    placeholder="Setup or thesis title..."
                    className="sm:col-span-2 px-2.5 py-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                  />
                  <input
                    type="text"
                    value={noteEpic}
                    onChange={(e) => setNoteEpic(e.target.value.toUpperCase())}
                    placeholder="Epic (GOLD)"
                    className="px-2.5 py-1.5 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                  />
                  <select
                    value={noteSentiment}
                    onChange={(e) => setNoteSentiment(e.target.value as CloudTradeJournalNote['sentiment'])}
                    className="px-2.5 py-1.5 font-mono rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                  >
                    <option value="BULLISH">BULLISH</option>
                    <option value="BEARISH">BEARISH</option>
                    <option value="NEUTRAL">NEUTRAL</option>
                  </select>
                  <textarea
                    required
                    rows={2}
                    value={noteBody}
                    onChange={(e) => setNoteBody(e.target.value)}
                    placeholder="Execution notes, invalidation triggers, or post-trade review..."
                    className="sm:col-span-3 px-2.5 py-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] font-semibold self-end"
                  >
                    Save Journal Entry
                  </button>
                </form>

                {notes.length > 0 && (
                  <div className="space-y-1.5 max-h-56 overflow-y-auto">
                    {notes.map((n) => (
                      <div
                        key={n.noteId}
                        className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 font-mono text-[11px]">
                            <span className="font-semibold text-[var(--accent-teal)]">{n.epic}</span>
                            <span className="text-[var(--text-muted)]">· {n.environment} · {n.sentiment}</span>
                          </div>
                          <div className="font-semibold mt-0.5">{n.title}</div>
                          <div className="text-[var(--text-secondary)] mt-0.5">{n.body}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteNote(n.noteId)}
                          className="p-1 text-[var(--text-muted)] hover:text-[var(--negative)] shrink-0"
                          aria-label={`Delete ${n.title}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bidirectional Telegram Operations Console */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-semibold">
                  Bidirectional Telegram Operations Console
                </h2>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Dispatch operator commands directly or via authenticated Telegram bot webhook (bot token remains strictly server-side).
                </p>
              </div>
              <span
                className={`font-mono text-[11px] font-semibold ${
                  snapshot.telegramStatus?.enabled ? 'text-[var(--positive)]' : 'text-[var(--text-muted)]'
                }`}
              >
                {snapshot.telegramStatus?.enabled ? 'TELEGRAM CONNECTED' : 'LOCAL CONSOLE READY'}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {['/status', '/pause_all', '/flatten', '/topup_demo', '/help'].map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  onClick={async () => {
                    setTgCommand(cmd);
                    const res = await runAction(
                      () => api.sendTelegramCommand(cmd),
                      `Executed Telegram command ${cmd}`
                    );
                    if (res?.reply) setTgReply(res.reply);
                  }}
                  className="px-2.5 py-1 rounded font-mono text-[11px] bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--accent-teal)] whitespace-nowrap"
                >
                  {cmd}
                </button>
              ))}
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!tgCommand.trim()) return;
                const res = await runAction(
                  () => api.sendTelegramCommand(tgCommand.trim()),
                  `Dispatched ${tgCommand.trim()}`
                );
                if (res?.reply) setTgReply(res.reply);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={tgCommand}
                onChange={(e) => setTgCommand(e.target.value)}
                placeholder="/status or /approve <proposalId>"
                className="flex-1 px-3 py-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] font-mono"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[var(--accent-teal)] text-[#04140E] font-semibold whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                Dispatch
              </button>
            </form>

            {tgReply && (
              <pre className="p-3 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] font-mono text-[11px] whitespace-pre-wrap text-[var(--text-secondary)]">
                {tgReply}
              </pre>
            )}
          </div>

          {/* Optional External Reference Feeds */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radio className="w-4 h-4 text-[var(--accent-teal)]" />
                <div>
                  <h2 className="font-display text-sm font-semibold">
                    External Reference Feeds (Read-Only Macro Basis)
                  </h2>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Pluggable public order-flow &amp; futures basis reference (degrades cleanly to OTC synthetic flow when offline).
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const next = !refFeedsEnabled;
                    setRefFeedsEnabled(next);
                    void runAction(
                      () => api.toggleReferenceFeeds(next),
                      `Reference feeds ${next ? 'enabled' : 'disabled'}`
                    );
                  }}
                  className={`px-3 py-1.5 rounded border font-mono text-[11px] font-semibold ${
                    refFeedsEnabled
                      ? 'border-[var(--positive)] text-[var(--positive)]'
                      : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                  }`}
                >
                  {refFeedsEnabled ? 'FEEDS: ON' : 'FEEDS: OFF'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void runAction(() => api.refreshReferenceFeeds(), 'Refreshed external reference feeds')
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-[var(--border-subtle)] hover:border-[var(--accent-teal)]"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh
                </button>
              </div>
            </div>
            {(snapshot.referenceFeeds ?? []).length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-[11px] tabular-nums">
                {snapshot.referenceFeeds!.map((rf) => (
                  <div
                    key={rf.symbol}
                    className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] flex items-center justify-between"
                  >
                    <span>
                      {rf.source} · {rf.symbol} → {rf.mappedEpic}
                    </span>
                    <span className="text-[var(--accent-teal)]">
                      {rf.lastPrice} · {rf.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold">Audio Alert Management (Web Audio Harmonic Chimes)</h2>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['FILL', 'TP', 'BREAK_EVEN', 'COPILOT', 'RISK_BREAKER'] as AudioCueKind[]).map((cue) => (
                  <button
                    key={cue}
                    type="button"
                    onClick={() => playAudioCue(cue, volume)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--border-subtle)] hover:border-[var(--accent-teal)] font-mono text-[11px] whitespace-nowrap"
                  >
                    <Volume2 className="w-3 h-3" />
                    {cue}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Master Volume ({volume}%)</label>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={volume}
                  onChange={(e) => setVolume(Number(e.target.value))}
                  className="w-full"
                />
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={muted} onChange={(e) => setMuted(e.target.checked)} />
                <span>Mute non-critical workstation audio</span>
              </label>
            </div>
            <button
              type="button"
              onClick={() =>
                runAction(
                  () =>
                    api.applyConfig({
                      scope: 'AUDIO_ALERTS',
                      payload: { masterVolume: volume, muted },
                      summary: 'Updated audio alert profile',
                    }),
                  'Saved audio profile'
                )
              }
              className="px-4 py-2 font-semibold rounded-md border border-[var(--accent-teal)] text-[var(--accent-teal)]"
            >
              Save Audio Profile
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ConfigHistoryView() {
  const { snapshot, setScreen, runAction } = useTrading();
  if (!snapshot) return null;

  return (
    <div className="space-y-4">
      <h1 className="font-display text-xl font-bold">Configuration Management & Revision History</h1>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-3">
          <SettingsNav active="config_history" onSelect={setScreen} />
        </div>
        <div className="lg:col-span-9 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                <th className="py-2.5 px-3 font-medium">Revision</th>
                <th className="py-2.5 px-3 font-medium">Scope / Env</th>
                <th className="py-2.5 px-3 font-medium">Summary</th>
                <th className="py-2.5 px-3 font-medium">Applied</th>
                <th className="py-2.5 px-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.configRevisions.map((rev) => (
                <tr key={rev.revisionId} className="border-b border-[var(--border-subtle)]/50">
                  <td className="py-2.5 px-3 font-mono font-semibold">{rev.revisionId}</td>
                  <td className="py-2.5 px-3 font-mono text-[11px]">
                    {rev.scope} · {rev.environment}
                  </td>
                  <td className="py-2.5 px-3">{rev.summary}</td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--text-muted)]">
                    {new Date(rev.appliedAt).toLocaleTimeString()}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {Object.keys(rev.previousSnapshot).length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          runAction(() => api.rollbackConfig(rev.revisionId), `Rolled back ${rev.revisionId}`)
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[var(--border-subtle)] hover:border-[var(--accent-gold)]"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Rollback
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function ClipboardTransferView() {
  const { snapshot, setScreen, safeCopyText } = useTrading();
  if (!snapshot) return null;

  const copyTsv = () => {
    const rows = snapshot.instruments.slice(0, 8).map((i) => {
      const q = snapshot.quotes[i.brokerEpic];
      return `${i.brokerEpic}\t${q?.bid ?? ''}\t${q?.ask ?? ''}\t${q?.spread ?? ''}\t${q?.source ?? ''}`;
    });
    safeCopyText('Market Snapshot TSV', ['Epic\tBid\tAsk\tSpread\tSource', ...rows].join('\n'));
  };

  return (
    <div className="space-y-4">
      <h1 className="font-display text-xl font-bold">Clipboard & Safe Data Transfer</h1>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-3">
          <SettingsNav active="settings_clipboard" onSelect={setScreen} />
        </div>
        <div className="lg:col-span-9 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold">Clipboard Policy</h2>
              <p className="text-[var(--text-secondary)]">
                Table CSV/TSV and chart PNG exports are enabled. API keys, session tokens, and passwords are strictly blocked from copy.
              </p>
            </div>
            <button
              type="button"
              onClick={copyTsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy Market TSV
            </button>
          </div>
          <div className="p-3 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] font-mono">
            SECRET COPY GUARD: ACTIVE (X-CAP-API-KEY / CST / X-SECURITY-TOKEN excluded)
          </div>
        </div>
      </div>
    </div>
  );
}
