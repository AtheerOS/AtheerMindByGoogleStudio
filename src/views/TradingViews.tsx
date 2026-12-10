import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Coins, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { TradeDossierModal } from '../components/TradeDossierModal.tsx';
import { InfoTip, Tooltip } from '../components/Tooltip.tsx';
import { useTrading } from '../context/TradingContext.tsx';
import { api } from '../services/apiClient.ts';
import type {
  OrderDirection,
  OrderType,
  RiskPreflightResult,
  TradeDossier,
} from '../types/trading.ts';
import { computeOrderPreview, floorToDealStep, stepDecimals } from '../utils/sizing.ts';

type SizingInputMode = 'UNITS' | 'MARGIN' | 'RISK' | 'NOTIONAL';

export function OrderEntryView() {
  const {
    snapshot,
    selectedEpic,
    setSelectedEpic,
    setCommandPaletteOpen,
    refreshSnapshot,
    runAction,
    setScreen,
    notify,
  } = useTrading();
  const [direction, setDirection] = useState<OrderDirection>('BUY');
  const [orderType, setOrderType] = useState<OrderType>('MARKET');
  const [size, setSize] = useState<string>(String(snapshot?.tradingDefaults?.defaultQuantity ?? 0.1));
  const [sizingMode, setSizingMode] = useState<SizingInputMode>('UNITS');
  const [sizingAmount, setSizingAmount] = useState<string>('50');
  const [limitPrice, setLimitPrice] = useState<string>('');
  const [stopLoss, setStopLoss] = useState<string>('');
  const [takeProfit, setTakeProfit] = useState<string>('');
  const [preflight, setPreflight] = useState<RiskPreflightResult | null>(null);
  const [checking, setChecking] = useState(false);
  const lastSyncedKeyRef = useRef<string>('');
  const fetchedDetailsRef = useRef<Set<string>>(new Set());

  const env = snapshot?.activeEnvironment ?? 'DEMO';
  const account = snapshot?.accounts.find((a) => a.environment === env);
  const subAccounts = account?.subAccounts ?? [];
  const [targetAccountId, setTargetAccountId] = useState<string>(account?.accountId ?? '');

  useEffect(() => {
    if (!account) return;
    const stillValid = subAccounts.some((s) => s.accountId === targetAccountId);
    if (!targetAccountId || !stillValid) {
      setTargetAccountId(account.accountId);
    }
  }, [env, account?.accountId, subAccounts, targetAccountId, account]);

  const effectiveAccount = useMemo(() => {
    if (!account) return undefined;
    const sub = subAccounts.find((s) => s.accountId === targetAccountId);
    if (!sub || sub.accountId === account.accountId) return account;
    const equity = sub.equity ?? Number((sub.balance + sub.profitLoss).toFixed(2));
    return {
      ...account,
      accountId: sub.accountId,
      accountName: sub.accountName,
      currency: sub.currency,
      balance: sub.balance,
      equity,
      availableMargin: sub.available,
      usedMargin: sub.usedMargin ?? Math.max(0, Number((equity - sub.available).toFixed(2))),
      unrealizedPnl: sub.profitLoss,
    };
  }, [account, subAccounts, targetAccountId]);

  const inst = snapshot?.instruments.find((i) => i.brokerEpic === selectedEpic);
  const quote = snapshot?.quotes[selectedEpic];
  const sessionActive = env === 'PAPER' || Boolean(snapshot?.vaultStatus[env]?.sessionActive);

  // Hydrate authentic Capital.com dealing bounds (minDealSize e.g. 0.0001 BTC, leverageMax, quoteCurrency)
  useEffect(() => {
    if (!sessionActive || !inst) return;
    const key = `${env}:${inst.brokerEpic}`;
    if (
      (inst.eligibilityReason || '').includes('Verified dealing rules') ||
      fetchedDetailsRef.current.has(key)
    ) {
      return;
    }
    fetchedDetailsRef.current.add(key);
    void api
      .getInstrumentDetails(inst.brokerEpic)
      .then(() => refreshSnapshot())
      .catch(() => {});
  }, [env, inst, sessionActive, refreshSnapshot]);

  // Auto-populate safe Stop-Loss & Take-Profit suggestions when switching instrument or direction
  useEffect(() => {
    const targetKey = `${selectedEpic}:${direction}`;
    if (!quote) {
      if (lastSyncedKeyRef.current !== `${targetKey}:empty`) {
        lastSyncedKeyRef.current = `${targetKey}:empty`;
        setLimitPrice('');
        setStopLoss('');
        setTakeProfit('');
        setPreflight(null);
      }
      return;
    }
    const populatedKey = `${targetKey}:ready`;
    if (lastSyncedKeyRef.current === populatedKey) return;
    lastSyncedKeyRef.current = populatedKey;
    const entry = direction === 'BUY' ? quote.ask : quote.bid;
    const dist = entry * 0.006;
    const abs = Math.abs(entry);
    const decimals = abs < 0.05 ? 7 : abs < 5 ? 4 : abs < 200 ? 2 : 1;
    setLimitPrice(entry.toFixed(decimals));
    setStopLoss((direction === 'BUY' ? entry - dist : entry + dist).toFixed(decimals));
    setTakeProfit((direction === 'BUY' ? entry + dist * 2 : entry - dist * 2).toFixed(decimals));
    setPreflight(null);
  }, [selectedEpic, direction, quote]);

  const preview = useMemo(() => {
    if (!inst || !effectiveAccount || !snapshot) return null;
    return computeOrderPreview({
      inst,
      quote,
      direction,
      orderType,
      limitPrice: limitPrice ? Number(limitPrice) : undefined,
      stopLoss: stopLoss ? Number(stopLoss) : undefined,
      size: Number(size),
      accountCurrency: effectiveAccount.currency,
      equity: effectiveAccount.equity,
      leverageCfg: snapshot.leverageMargin,
      quotes: snapshot.quotes,
    });
  }, [inst, effectiveAccount, snapshot, quote, direction, orderType, limitPrice, stopLoss, size]);

  // Align order size safely to the selected instrument's dealing bounds and account exposure when switching instruments
  useEffect(() => {
    if (!inst) return;
    const minSz = inst.spec.minDealSize || 0.01;
    const step = inst.spec.sizeIncrement || minSz;
    const current = Number(size);
    const stepDec = stepDecimals(step);
    const safeDefault = Number(Math.max(minSz, step).toFixed(stepDec));
    const estMargin = preview ? preview.requiredMargin : 0;
    const estNotional = preview ? preview.notional : 0;
    const eq = effectiveAccount?.equity ?? 1000;
    const maxExpPct = snapshot?.riskPolicy[env]?.maxPortfolioExposurePct ?? 100;
    if (
      !Number.isFinite(current) ||
      current < minSz ||
      current > inst.spec.maxDealSize ||
      (quote && estMargin > Math.max(50, eq * 0.5)) ||
      (quote && estNotional > eq * (maxExpPct / 100))
    ) {
      setSize(String(safeDefault));
      setSizingMode('UNITS');
      setPreflight(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEpic, inst?.instrumentId, inst?.spec.minDealSize, inst?.spec.sizeIncrement, effectiveAccount?.accountId]);

  const minDealMetrics = useMemo(() => {
    if (!inst || !preview) return null;
    const minSz = inst.spec.minDealSize || 0.01;
    const minNotional = preview.notionalPerUnit * minSz;
    const minMargin = preview.marginPerUnit * minSz;
    const minRisk =
      preview.stopDist > 0
        ? preview.stopDist * minSz * (inst.spec.contractSize || 1) * preview.fxRate
        : 0;
    return { minSz, minNotional, minMargin, minRisk };
  }, [inst, preview]);

  // Recalculate Units dynamically whenever user types in Margin / Risk / Notional mode
  const applySizingModeAmount = (mode: SizingInputMode, rawVal: string) => {
    setSizingAmount(rawVal);
    setPreflight(null);
    if (!preview || !inst) return;
    const amt = Number(rawVal);
    if (!Number.isFinite(amt) || amt <= 0) return;
    let computed = 0;
    if (mode === 'MARGIN') computed = preview.unitsFromMargin(amt);
    else if (mode === 'RISK') computed = preview.unitsFromRiskCash(amt);
    else if (mode === 'NOTIONAL') computed = preview.unitsFromNotional(amt);
    setSize(String(Math.max(inst.spec.minDealSize, computed)));
  };

  const applyMaxFitSize = () => {
    if (!inst || !preview || !effectiveAccount || !snapshot) return;
    const policy = snapshot.riskPolicy[env];
    const eq = effectiveAccount.equity;
    const openOnEnv = snapshot.positions.filter(
      (p) =>
        p.environment === env &&
        p.status === 'OPEN' &&
        (subAccounts.length <= 1 || p.accountId === effectiveAccount.accountId)
    );
    const existingOpenNotional = openOnEnv.reduce((sum, p) => {
      const pInst = snapshot.instruments.find((i) => i.brokerEpic === p.brokerEpic);
      return sum + (p.currentBid || p.entryPrice) * p.size * (pInst?.spec.contractSize ?? 1);
    }, 0);
    const maxByMargin =
      preview.marginPerUnit > 0 ? effectiveAccount.availableMargin / preview.marginPerUnit : Infinity;
    const reserveAllowance = Math.max(
      0,
      eq * (1 - (policy?.marginReserveMinPct ?? 25) / 100) - (effectiveAccount.usedMargin ?? 0)
    );
    const maxByReserve =
      preview.marginPerUnit > 0 ? reserveAllowance / preview.marginPerUnit : Infinity;
    const maxByExposure =
      preview.notionalPerUnit > 0
        ? Math.max(0, eq * ((policy?.maxPortfolioExposurePct ?? 100) / 100) - existingOpenNotional) /
          preview.notionalPerUnit
        : Infinity;
    const riskCapPct = policy
      ? env === 'LIVE'
        ? policy.maxRiskPerTradePct * Math.min(1, policy.liveSafetyCapMultiplier || 1)
        : policy.maxRiskPerTradePct
      : 100;
    const maxByRisk =
      preview.stopDist > 0
        ? (eq * (riskCapPct / 100)) /
          (preview.stopDist * (inst.spec.contractSize || 1) * preview.fxRate)
        : Infinity;
    const alloc = snapshot.capitalAllocation;
    const allocMode = alloc.allocationMode ?? 'FLEXIBLE_POOL';
    const allocPct =
      allocMode === 'FLEXIBLE_POOL'
        ? Math.max(0, 100 - alloc.reserveCashPct)
        : inst.assetClass === 'COMMODITY'
        ? alloc.commodityBudgetPct
        : inst.assetClass === 'CURRENCY'
        ? alloc.fxBudgetPct
        : inst.assetClass === 'INDEX' || inst.assetClass === 'BOND' || inst.assetClass === 'INTEREST_RATE'
        ? alloc.indexBudgetPct
        : alloc.equityCryptoBudgetPct;
    const usedAllocMargin = openOnEnv.reduce((sum, p) => sum + Math.max(0, p.marginUsed), 0);
    const maxByAlloc =
      preview.marginPerUnit > 0
        ? Math.max(0, eq * (allocPct / 100) - usedAllocMargin) / preview.marginPerUnit
        : Infinity;

    const rawMax = Math.min(
      inst.spec.maxDealSize,
      maxByMargin,
      maxByReserve,
      maxByExposure,
      maxByRisk,
      maxByAlloc
    );
    const step = inst.spec.sizeIncrement || inst.spec.minDealSize || 0.01;
    const floored = floorToDealStep(rawMax, step, inst.spec.maxDealSize);
    setSizingMode('UNITS');
    setSize(String(Math.max(inst.spec.minDealSize, floored)));
    setPreflight(null);
  };

  if (!snapshot || !account || !effectiveAccount) return null;

  if (!inst) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="font-display text-xl font-bold">Order Proposal & Risk Preflight Ticket</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Both Demo and Live order routing require an authenticated Capital.com broker session and synced instruments.
          </p>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-8 text-center space-y-3">
          <div className="font-display text-base font-semibold">
            No Capital.com Instruments Available ({env})
          </div>
          <p className="text-xs text-[var(--text-secondary)] max-w-lg mx-auto">
            Authenticate your Capital.com {env} credentials in the API Credentials Vault to sync real instruments, live Bid/Ask quotes, and route real buy/sell orders.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setScreen('api_credentials')}
              className="px-4 py-2 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
            >
              Open API Vault
            </button>
            <button
              type="button"
              onClick={() => runAction(() => api.syncInstruments(), 'Synced Capital.com CFDs')}
              className="px-4 py-2 text-xs font-medium rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)]"
            >
              Sync Capital.com CFDs
            </button>
          </div>
        </div>
      </div>
    );
  }

  const runPreflight = async () => {
    setChecking(true);
    try {
      const res = await api.evaluateRisk({
        environment: env,
        accountId: effectiveAccount.accountId,
        instrumentId: inst.instrumentId,
        origin: 'MANUAL',
        direction,
        orderType,
        requestedSize: Number(size),
        limitOrStopPrice: orderType === 'MARKET' ? undefined : Number(limitPrice),
        stopLoss: stopLoss ? Number(stopLoss) : undefined,
        takeProfit: takeProfit ? Number(takeProfit) : undefined,
      });
      setPreflight(res);
    } catch (err) {
      setPreflight(null);
      notify(
        'ERROR',
        'Risk preflight failed',
        err instanceof Error ? err.message : 'Unable to evaluate Central Risk Authority.'
      );
    } finally {
      setChecking(false);
    }
  };

  const handleSubmit = async () => {
    const idempotencyKey = `ord-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const res = await runAction(
      () =>
        api.submitOrder({
          environment: env,
          accountId: effectiveAccount.accountId,
          instrumentId: inst.instrumentId,
          origin: 'MANUAL',
          direction,
          orderType,
          requestedSize: Number(size),
          limitOrStopPrice: orderType === 'MARKET' ? undefined : Number(limitPrice),
          stopLoss: stopLoss ? Number(stopLoss) : undefined,
          takeProfit: takeProfit ? Number(takeProfit) : undefined,
          idempotencyKey,
        }),
      `Submitted ${direction} ${size} ${inst.brokerEpic}`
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
            <h1 className="font-display text-xl font-bold">Order Entry & Risk Preflight Ticket</h1>
            <InfoTip
              title="Direct Atomic Risk-Validated Execution"
              content="Orders are validated inline by the Central Risk Authority and dispatched atomically through the unified Execution Orchestrator & durable outbox. Preflight lets you preview margin and stop risk before submitting."
              dismissHint="Switch instrument or reset values anytime before clicking Submit Order."
            />
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            Every order passes deterministic Central Risk Authority checks and durable outbox dispatch atomically on submission.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {subAccounts.length > 1 && (
            <select
              aria-label="Order Target Sub-Account"
              value={effectiveAccount.accountId}
              onChange={(e) => {
                setTargetAccountId(e.target.value);
                setPreflight(null);
              }}
              className="px-3 py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-mono"
            >
              {subAccounts.map((sa) => (
                <option key={sa.accountId} value={sa.accountId}>
                  Route to: {sa.accountName} (${(sa.equity ?? sa.balance).toFixed(2)} {sa.currency})
                </option>
              ))}
            </select>
          )}
          <div
            className={`px-3 py-1.5 rounded-md border text-xs font-mono font-semibold ${
              env === 'PAPER'
                ? 'border-[var(--paper-cyan)] text-[var(--paper-cyan)] bg-[var(--paper-cyan)]/10'
                : env === 'LIVE'
                ? account.liveArmed
                  ? 'border-[var(--live-crimson)] text-[var(--live-crimson)] bg-[var(--live-crimson)]/10'
                  : 'border-[var(--warning)] text-[var(--warning)] bg-[var(--warning)]/10'
                : 'border-[var(--demo-blue)] text-[var(--demo-blue)] bg-[var(--demo-blue)]/10'
            }`}
          >
            {env} · {effectiveAccount.accountName} · Equity ${effectiveAccount.equity.toFixed(2)}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Order Proposal Form */}
        <div className="lg:col-span-6 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-[var(--text-secondary)]">
                  Instrument (Spec {inst.spec.specVersion})
                </label>
                <button
                  type="button"
                  onClick={() => setCommandPaletteOpen(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-teal)] hover:underline"
                >
                  <Search className="w-3 h-3" />
                  Search All CFDs
                </button>
              </div>
              <select
                value={selectedEpic}
                onChange={(e) => {
                  setSelectedEpic(e.target.value);
                  setPreflight(null);
                }}
                className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)]"
              >
                {snapshot.instruments.map((i) => (
                  <option key={i.instrumentId} value={i.brokerEpic}>
                    {i.brokerEpic} — {i.displayName} ({i.spec.leverageMax}:1)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Order Type
              </label>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                {(['MARKET', 'LIMIT', 'STOP'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setOrderType(t);
                      setPreflight(null);
                    }}
                    className={`py-1.5 text-xs font-mono rounded ${
                      orderType === t
                        ? 'bg-[var(--bg-surface)] text-[var(--accent-gold)] font-semibold'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setDirection('SELL');
                setPreflight(null);
              }}
              className={`p-3 rounded-md border text-left transition-colors ${
                direction === 'SELL'
                  ? 'border-[var(--negative)] bg-[var(--negative)]/10'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-input)]'
              }`}
            >
              <div className="text-[11px] font-mono text-[var(--text-muted)]">SELL (Bid)</div>
              <div className="text-lg font-mono font-bold tabular-nums text-[var(--negative)]">
                {quote?.bid ?? '—'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setDirection('BUY');
                setPreflight(null);
              }}
              className={`p-3 rounded-md border text-left transition-colors ${
                direction === 'BUY'
                  ? 'border-[var(--positive)] bg-[var(--positive)]/10'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-input)]'
              }`}
            >
              <div className="text-[11px] font-mono text-[var(--text-muted)]">BUY (Ask)</div>
              <div className="text-lg font-mono font-bold tabular-nums text-[var(--positive)]">
                {quote?.ask ?? '—'}
              </div>
            </button>
          </div>

          {/* Capital.com Trade Size & Margin Calculator */}
          <div className="space-y-2.5 p-3 rounded-md bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                Capital.com Size Mode (Step {inst.spec.sizeIncrement} · Min {inst.spec.minDealSize})
              </span>
              <div className="flex items-center gap-1 bg-[var(--bg-input)] p-0.5 rounded border border-[var(--border-subtle)]">
                {(
                  [
                    { id: 'UNITS', label: 'Units' },
                    { id: 'MARGIN', label: 'Margin $' },
                    { id: 'RISK', label: 'Risk $' },
                    { id: 'NOTIONAL', label: 'Notional $' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSizingMode(m.id);
                      if (m.id === 'MARGIN' && preview) {
                        setSizingAmount(preview.requiredMargin.toFixed(2));
                      } else if (m.id === 'RISK' && preview) {
                        setSizingAmount(Math.max(1, preview.worstCaseRiskCash).toFixed(2));
                      } else if (m.id === 'NOTIONAL' && preview) {
                        setSizingAmount(preview.notional.toFixed(2));
                      }
                    }}
                    className={`px-2 py-0.5 text-[11px] font-mono rounded whitespace-nowrap ${
                      sizingMode === m.id
                        ? 'bg-[var(--bg-surface)] text-[var(--accent-gold)] font-semibold'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {sizingMode === 'UNITS' ? (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-medium text-[var(--text-secondary)]">
                      Quantity (Units)
                    </label>
                    <div className="flex items-center gap-1 text-[10px] font-mono">
                      <button
                        type="button"
                        onClick={() => {
                          setSize(String(inst.spec.minDealSize));
                          setPreflight(null);
                        }}
                        className="px-1.5 py-0.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--accent-teal)]"
                      >
                        Min ({inst.spec.minDealSize})
                      </button>
                      <button
                        type="button"
                        onClick={applyMaxFitSize}
                        className="px-1.5 py-0.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--accent-gold)]"
                      >
                        Max Fit
                      </button>
                      {preview && preview.stopDist > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const rUnits = preview.unitsFromRiskCash(effectiveAccount.equity * 0.005);
                            setSize(String(Math.max(inst.spec.minDealSize, rUnits)));
                            setPreflight(null);
                          }}
                          className="px-1.5 py-0.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--accent-teal)]"
                        >
                          0.5% Risk
                        </button>
                      )}
                      {preview && preview.stopDist > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const rUnits = preview.unitsFromRiskCash(effectiveAccount.equity * 0.01);
                            setSize(String(Math.max(inst.spec.minDealSize, rUnits)));
                            setPreflight(null);
                          }}
                          className="px-1.5 py-0.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--accent-teal)]"
                        >
                          1% Risk
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="number"
                    step={inst.spec.sizeIncrement}
                    min={inst.spec.minDealSize}
                    value={size}
                    onChange={(e) => {
                      setSize(e.target.value);
                      setPreflight(null);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] outline-none focus:border-[var(--accent-gold)]"
                  />
                </div>
              ) : (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-medium text-[var(--text-secondary)]">
                      Target {sizingMode === 'MARGIN' ? 'Margin' : sizingMode === 'RISK' ? 'Stop-Loss Risk' : 'Notional'} ({effectiveAccount.currency})
                    </label>
                    <span className="text-[11px] font-mono text-[var(--accent-teal)]">
                      → {size} units
                    </span>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={sizingAmount}
                    onChange={(e) => applySizingModeAmount(sizingMode, e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] outline-none focus:border-[var(--accent-gold)]"
                  />
                  {minDealMetrics && (
                    <div className="mt-1 text-[10px] font-mono text-[var(--text-muted)]">
                      Broker min threshold:{' '}
                      {sizingMode === 'MARGIN'
                        ? `$${minDealMetrics.minMargin.toFixed(2)} margin`
                        : sizingMode === 'RISK'
                        ? `$${minDealMetrics.minRisk.toFixed(2)} stop risk`
                        : `$${minDealMetrics.minNotional.toFixed(2)} notional`}{' '}
                      ({minDealMetrics.minSz} units)
                    </div>
                  )}
                </div>
              )}

              {orderType !== 'MARKET' ? (
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Trigger Level ({orderType})
                  </label>
                  <input
                    type="number"
                    step={inst.spec.tickSize}
                    value={limitPrice}
                    onChange={(e) => {
                      setLimitPrice(e.target.value);
                      setPreflight(null);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] outline-none"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Quote Provenance &amp; Volume
                  </label>
                  <div className="px-3 py-2 text-xs font-mono rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    {quote?.source ?? '—'} · Spread {quote?.spread ?? '—'} · Quote {inst.quoteCurrency}
                    {quote?.lastTradedVolume != null ? ` · Vol ${quote.lastTradedVolume}` : ''}
                  </div>
                </div>
              )}
            </div>

            {preview && (
              <div className="space-y-2 pt-1">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono tabular-nums">
                  <div className="px-2.5 py-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                    <div className="text-[10px] text-[var(--text-muted)]">Leverage</div>
                    <div className="font-semibold text-[var(--accent-teal)]">
                      {preview.leverage.effectiveLeverage}:1{' '}
                      <span className="text-[var(--text-muted)] font-normal">
                        (Max {preview.leverage.brokerLeverageMax}:1)
                      </span>
                    </div>
                  </div>
                  <div className="px-2.5 py-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                    <div className="text-[10px] text-[var(--text-muted)]">Est. Margin</div>
                    <div className="font-semibold">
                      ${preview.requiredMargin.toFixed(2)}{' '}
                      <span className="text-[var(--text-muted)] font-normal">
                        ({(preview.leverage.effectiveMarginFactor * 100).toFixed(2)}%)
                      </span>
                    </div>
                  </div>
                  <div className="px-2.5 py-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                    <div className="text-[10px] text-[var(--text-muted)]">Notional ({effectiveAccount.currency})</div>
                    <div className="font-semibold">${preview.notional.toFixed(2)}</div>
                  </div>
                  <div className="px-2.5 py-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                    <div className="text-[10px] text-[var(--text-muted)]">
                      {preview.fxRate !== 1 ? `SL Risk · FX ${preview.fxRate.toFixed(4)}` : 'Est. SL Risk'}
                    </div>
                    <div className="font-semibold">
                      ${preview.worstCaseRiskCash.toFixed(2)} ({preview.worstCaseRiskPct.toFixed(2)}%)
                    </div>
                  </div>
                </div>
                {minDealMetrics && (
                  <div className="px-2.5 py-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]/70 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[var(--text-secondary)]">
                    <span>
                      Broker Min Deal: <strong className="text-[var(--text-primary)]">{minDealMetrics.minSz}</strong> · Step {inst.spec.sizeIncrement}
                    </span>
                    <span>
                      Min Notional ~${minDealMetrics.minNotional.toFixed(2)} · Min Margin ~${minDealMetrics.minMargin.toFixed(2)}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Stop-Loss (Required by Risk Policy)
              </label>
              <input
                type="number"
                step={inst.spec.tickSize}
                value={stopLoss}
                onChange={(e) => {
                  setStopLoss(e.target.value);
                  setPreflight(null);
                }}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Take-Profit (Optional)
              </label>
              <input
                type="number"
                step={inst.spec.tickSize}
                value={takeProfit}
                onChange={(e) => {
                  setTakeProfit(e.target.value);
                  setPreflight(null);
                }}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] outline-none"
              />
            </div>
          </div>

          <div className="pt-2 flex items-center gap-3">
            <Tooltip
              className="flex-1"
              title="Evaluate Risk Impact"
              content="Advisory preflight checking dealing rules, margin reserve, FX conversion, and worst-case stop risk."
            >
              <button
                type="button"
                onClick={runPreflight}
                disabled={checking}
                className="w-full py-2.5 px-4 text-xs font-semibold rounded-md border border-[var(--accent-teal)] text-[var(--accent-teal)] hover:bg-[var(--accent-teal)]/10"
              >
                {checking ? 'Evaluating Risk...' : 'Evaluate Risk Preflight'}
              </button>
            </Tooltip>
            <Tooltip
              className="flex-1"
              title="Submit Order Atomically"
              content="Validates Central Risk Policy inline and dispatches once through the Execution Orchestrator & durable outbox."
            >
              <button
                type="button"
                disabled={checking || !Number.isFinite(Number(size)) || Number(size) <= 0 || preflight?.decision === 'REJECT'}
                onClick={handleSubmit}
                className="w-full py-2.5 px-4 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)] disabled:opacity-40"
              >
                Submit {direction} Order ({env})
              </button>
            </Tooltip>
          </div>
        </div>

        {/* Right: Central Risk Preflight & Impact Breakdown */}
        <div className="lg:col-span-6 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--accent-teal)]" />
              <h2 className="font-display text-sm font-semibold">Preflight & Exposure Impact</h2>
            </div>
            <span
              className={`font-mono text-xs font-bold ${
                !preflight
                  ? 'text-[var(--text-muted)]'
                  : preflight.decision === 'APPROVE'
                  ? 'text-[var(--positive)]'
                  : 'text-[var(--negative)]'
              }`}
            >
              {preflight ? preflight.decision : 'READY FOR INLINE CHECK'}
            </span>
          </div>

          {!preflight ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              Click "Evaluate Risk Preflight" to preview margin impact, FX conversion, and stop-loss risk before submitting, or submit directly for inline Central Risk Authority validation.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs font-mono tabular-nums">
                <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                  <div className="text-[11px] text-[var(--text-muted)]">Executable Price</div>
                  <div className="font-semibold mt-0.5">{preflight.executablePrice}</div>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Policy Margin {preflight.brokerEstimatedMargin !== undefined ? `(Broker $${preflight.brokerEstimatedMargin.toFixed(2)})` : ''}
                  </div>
                  <div className="font-semibold mt-0.5">${preflight.estimatedMargin.toFixed(2)}</div>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                  <div className="text-[11px] text-[var(--text-muted)]">Effective / Broker Max Lev</div>
                  <div className="font-semibold mt-0.5 text-[var(--accent-teal)]">
                    {preflight.effectiveLeverage ?? '—'}:1 / {preflight.brokerLeverageMax ?? inst.spec.leverageMax}:1
                  </div>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Estimated Notional{preflight.quoteToAccountRate && preflight.quoteToAccountRate !== 1 ? ` (FX ${preflight.quoteToAccountRate.toFixed(4)})` : ''}
                  </div>
                  <div className="font-semibold mt-0.5">${preflight.estimatedNotional.toFixed(2)}</div>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                  <div className="text-[11px] text-[var(--text-muted)]">Worst-Case Risk</div>
                  <div className="font-semibold mt-0.5">
                    ${preflight.worstCaseRiskCash.toFixed(2)} ({preflight.worstCaseRiskPct}%)
                  </div>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
                  <div className="text-[11px] text-[var(--text-muted)]">Est. Spread Cost</div>
                  <div className="font-semibold mt-0.5">${preflight.estimatedSpreadCost.toFixed(2)}</div>
                </div>
              </div>

              {preflight.sizingDiagnostics && (
                <div className="p-3 rounded bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">Small-Account Policy Sizing Diagnostics</span>
                    <span
                      className={`font-mono text-[11px] font-semibold ${
                        preflight.sizingDiagnostics.smallAccountFeasible
                          ? 'text-[var(--positive)]'
                          : 'text-[var(--warning)]'
                      }`}
                    >
                      {preflight.sizingDiagnostics.smallAccountFeasible
                        ? 'FEASIBLE AT MIN DEAL'
                        : 'BELOW MIN DEAL POLICY FLOOR'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                    {preflight.sizingDiagnostics.diagnosticMessage}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono tabular-nums">
                    <div>
                      <span className="text-[var(--text-muted)] block">Binding Ceiling</span>
                      <span className="font-semibold">{preflight.sizingDiagnostics.bindingConstraint}</span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] block">Min Deal Margin</span>
                      <span className="font-semibold">${preflight.sizingDiagnostics.minDealMargin.toFixed(2)}</span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] block">Min Deal Risk</span>
                      <span className="font-semibold">${preflight.sizingDiagnostics.minDealRiskCash.toFixed(2)}</span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] block">Policy Min Equity</span>
                      <span className="font-semibold">${preflight.sizingDiagnostics.minimumEquityForMinDealPolicy.toFixed(2)}</span>
                    </div>
                  </div>
                </div>
              )}

              {preflight.recommendedSize !== Number(size) && preflight.recommendedSize > 0 && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs">
                  <span>
                    Risk-bounded recommended size:{' '}
                    <strong className="font-mono">{preflight.recommendedSize}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSize(String(preflight.recommendedSize));
                      setPreflight(null);
                    }}
                    className="px-2.5 py-1 rounded bg-[var(--accent-teal)] text-[var(--accent-gold-fg)] font-semibold"
                  >
                    Apply Size
                  </button>
                </div>
              )}

              <div className="space-y-1.5 max-h-72 overflow-y-auto">
                {preflight.checks.map((c) => (
                  <div
                    key={c.code}
                    className="flex items-start justify-between gap-3 p-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs"
                  >
                    <div className="flex items-start gap-2">
                      {c.status === 'PASS' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[var(--positive)] mt-0.5 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 text-[var(--negative)] mt-0.5 shrink-0" />
                      )}
                      <div>
                        <div className="font-medium">{c.label}</div>
                        <div className="text-[11px] text-[var(--text-secondary)]">{c.detail}</div>
                      </div>
                    </div>
                    <span
                      className={`font-mono text-[11px] font-semibold ${
                        c.status === 'PASS' ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                      }`}
                    >
                      {c.status}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function OrdersExecutionView() {
  const { snapshot, runAction, setScreen } = useTrading();
  const [subFilter, setSubFilter] = useState<string>('ALL');
  if (!snapshot) return null;

  const env = snapshot.activeEnvironment;
  const activeAcc = snapshot.accounts.find((a) => a.environment === env);
  const subAccounts = activeAcc?.subAccounts ?? [];
  const subNameMap = new Map(
    snapshot.accounts.flatMap((a) => [
      [a.accountId, a.accountName] as const,
      ...(a.subAccounts ?? []).map((sa) => [sa.accountId, sa.accountName] as const),
    ])
  );
  const visibleOrders =
    subFilter === 'ALL'
      ? snapshot.orders
      : snapshot.orders.filter((o) => o.accountId === subFilter);
  const hasUnknown = snapshot.orders.some((o) => o.state === 'UNKNOWN');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold">Orders & Execution Lifecycle</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Broker-confirmed OMS states across primary and all linked Capital.com sub-accounts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {subAccounts.length > 1 && (
            <select
              value={subFilter}
              onChange={(e) => setSubFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
            >
              <option value="ALL">All Sub-Accounts ({snapshot.orders.length})</option>
              {subAccounts.map((sa) => (
                <option key={sa.accountId} value={sa.accountId}>
                  {sa.accountName}
                </option>
              ))}
            </select>
          )}
          <Tooltip
            title="Sync Broker & Reconcile"
            content="Queries Capital.com primary and all sub-accounts, open positions, working orders, and deal confirmations."
          >
            <button
              type="button"
              onClick={() =>
                runAction(() => api.reconcileBrokerNow(), 'Synced Capital.com broker state')
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-teal)]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Sync &amp; Reconcile Broker
            </button>
          </Tooltip>
          <button
            type="button"
            onClick={() => setScreen('order_entry')}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[var(--accent-gold)] text-[var(--accent-gold-fg)]"
          >
            New Order
          </button>
        </div>
      </div>

      {hasUnknown && (
        <div className="p-3 rounded-lg border border-[var(--negative)] bg-[var(--negative)]/10 text-xs flex flex-wrap items-center justify-between gap-3">
          <div>
            <strong>UNKNOWN — RECONCILIATION REQUIRED:</strong> One or more orders experienced a transport timeout. No blind retry is allowed until broker confirmation is queried.
          </div>
          <button
            type="button"
            onClick={() =>
              runAction(() => api.reconcileBrokerNow(), 'Queried Capital.com broker confirmations')
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[var(--accent-teal)] text-[var(--accent-gold-fg)] font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Query Broker Now
          </button>
        </div>
      )}

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                <th className="py-2.5 px-3 font-medium">Command / Time</th>
                <th className="py-2.5 px-3 font-medium">Env / Account</th>
                <th className="py-2.5 px-3 font-medium">Instrument</th>
                <th className="py-2.5 px-3 font-medium">Side / Type</th>
                <th className="py-2.5 px-3 font-medium text-right">Size</th>
                <th className="py-2.5 px-3 font-medium text-right">Price</th>
                <th className="py-2.5 px-3 font-medium">Broker Ref</th>
                <th className="py-2.5 px-3 font-medium">OMS State</th>
                <th className="py-2.5 px-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {visibleOrders.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-[var(--text-muted)]">
                    No Capital.com order commands recorded yet.
                  </td>
                </tr>
              ) : (
                visibleOrders.map((ord) => (
                  <tr key={ord.commandId} className="border-b border-[var(--border-subtle)]/50">
                    <td className="py-2.5 px-3">
                      <div className="font-mono font-semibold">{ord.commandId}</div>
                      <div className="text-[11px] font-mono text-[var(--text-muted)]">
                        {new Date(ord.createdAt).toLocaleTimeString()} · {ord.origin}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px]">
                      <div>{ord.environment}</div>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        {ord.accountName ?? subNameMap.get(ord.accountId) ?? ord.accountId}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-semibold">{ord.brokerEpic}</td>
                    <td className="py-2.5 px-3 font-mono">
                      <span
                        className={
                          ord.direction === 'BUY' ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                        }
                      >
                        {ord.direction}
                      </span>{' '}
                      · {ord.orderType}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{ord.size}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {ord.executedPrice ?? ord.requestedPrice}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--text-secondary)]">
                      {ord.dealId ?? ord.dealReference ?? '—'}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`font-mono text-[11px] font-semibold ${
                          ord.state === 'RECONCILED' || ord.state === 'CONFIRMED'
                            ? 'text-[var(--positive)]'
                            : ord.state === 'UNKNOWN' || ord.state === 'REJECTED'
                            ? 'text-[var(--negative)]'
                            : 'text-[var(--warning)]'
                        }`}
                      >
                        {ord.state}
                      </span>
                      {(ord.rejectReason || ord.brokerResponseSummary) && (
                        <div className="text-[10px] text-[var(--text-muted)] max-w-[240px] truncate" title={ord.rejectReason || ord.brokerResponseSummary}>
                          {ord.rejectReason || ord.brokerResponseSummary}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {ord.state === 'UNKNOWN' && (
                        <button
                          type="button"
                          onClick={() =>
                            runAction(() => api.reconcileOrder(ord.commandId), `Reconciled ${ord.commandId}`)
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--accent-teal)] text-[var(--accent-gold-fg)] font-semibold"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Reconcile
                        </button>
                      )}
                      {ord.orderType !== 'MARKET' && ord.state === 'CONFIRMED' && (
                        <button
                          type="button"
                          onClick={() =>
                            runAction(() => api.cancelOrder(ord.commandId), `Cancelled ${ord.commandId}`)
                          }
                          className="px-2.5 py-1 rounded border border-[var(--border-strong)] hover:text-[var(--negative)]"
                        >
                          Cancel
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

      {(snapshot.outboxCommands ?? []).length > 0 && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold">
              Execution Outbox &amp; Recovery Journal ({snapshot.outboxCommands?.length ?? 0})
            </h2>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              Durable pre-dispatch ledger
            </span>
          </div>
          <div className="overflow-x-auto max-h-60">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                  <th className="py-2 px-3 font-medium">Outbox / Command</th>
                  <th className="py-2 px-3 font-medium">Env / Epic</th>
                  <th className="py-2 px-3 font-medium">Status</th>
                  <th className="py-2 px-3 font-medium text-right">Attempts</th>
                  <th className="py-2 px-3 font-medium">Detail</th>
                </tr>
              </thead>
              <tbody>
                {(snapshot.outboxCommands ?? []).slice(0, 20).map((ob) => {
                  const epic = String(ob.payload?.epic ?? '—');
                  const dir = String(ob.payload?.direction ?? '');
                  const sz = ob.payload?.size !== undefined ? String(ob.payload.size) : '';
                  return (
                    <tr key={ob.outboxId} className="border-b border-[var(--border-subtle)]/50 font-mono text-[11px]">
                      <td className="py-2 px-3">
                        <div className="font-semibold">{ob.outboxId}</div>
                        <div className="text-[10px] text-[var(--text-muted)]">{ob.commandId}</div>
                      </td>
                      <td className="py-2 px-3">
                        {ob.environment} · {epic} {dir || sz ? `(${dir} ${sz})` : `· ${ob.operation}`}
                      </td>
                      <td
                        className={`py-2 px-3 font-semibold ${
                          ob.status === 'CONFIRMED'
                            ? 'text-[var(--positive)]'
                            : ob.status === 'FAILED' || ob.status === 'RECONCILIATION_REQUIRED'
                            ? 'text-[var(--negative)]'
                            : 'text-[var(--warning)]'
                        }`}
                      >
                        {ob.status}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums">{ob.attempts}</td>
                      <td className="py-2 px-3 text-[var(--text-secondary)] font-sans">
                        {ob.lastError ?? ob.operation}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function PositionsView() {
  const { snapshot, runAction } = useTrading();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editSl, setEditSl] = useState('');
  const [editTp, setEditTp] = useState('');
  const [subFilter, setSubFilter] = useState<string>('ALL');

  if (!snapshot) return null;

  const env = snapshot.activeEnvironment;
  const activeAcc = snapshot.accounts.find((a) => a.environment === env);
  const subAccounts = activeAcc?.subAccounts ?? [];
  const subNameMap = new Map(subAccounts.map((sa) => [sa.accountId, sa.accountName]));

  const allOpen = snapshot.positions.filter((p) => p.environment === env && p.status === 'OPEN');
  const allClosed = snapshot.positions.filter((p) => p.environment === env && p.status === 'CLOSED');
  const open = subFilter === 'ALL' ? allOpen : allOpen.filter((p) => p.accountId === subFilter);
  const closed =
    subFilter === 'ALL' ? allClosed : allClosed.filter((p) => p.accountId === subFilter);
  const totalUnrealized = open.reduce((acc, p) => acc + p.unrealizedPnl, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold">Positions Management ({env})</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Broker-confirmed open positions across primary and all linked sub-accounts, SL/TP amendments, and closures.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {subAccounts.length > 1 && (
            <select
              value={subFilter}
              onChange={(e) => setSubFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
            >
              <option value="ALL">All Sub-Accounts ({allOpen.length} open)</option>
              {subAccounts.map((sa) => (
                <option key={sa.accountId} value={sa.accountId}>
                  {sa.accountName} ({allOpen.filter((p) => p.accountId === sa.accountId).length})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() =>
              runAction(
                () => api.reconcileBrokerNow(),
                `Synchronized all ${env} sub-accounts`
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-teal)]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Sync All Sub-Accounts
          </button>
          <div className="font-mono text-sm font-semibold tabular-nums">
            Open P&L:{' '}
            <span className={totalUnrealized >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'}>
              {totalUnrealized >= 0 ? '+' : ''}${totalUnrealized.toFixed(2)}
            </span>
          </div>
        </div>
      </div>

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] font-display text-sm font-semibold">
          Open Positions ({open.length})
        </div>
        {open.length === 0 ? (
          <div className="py-8 text-center text-xs text-[var(--text-muted)]">No open positions.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                  <th className="py-2.5 px-3 font-medium">Deal ID</th>
                  <th className="py-2.5 px-3 font-medium">Account</th>
                  <th className="py-2.5 px-3 font-medium">Instrument</th>
                  <th className="py-2.5 px-3 font-medium">Side</th>
                  <th className="py-2.5 px-3 font-medium text-right">Size</th>
                  <th className="py-2.5 px-3 font-medium text-right">Leverage</th>
                  <th className="py-2.5 px-3 font-medium text-right">Margin</th>
                  <th className="py-2.5 px-3 font-medium text-right">Entry / Mark</th>
                  <th className="py-2.5 px-3 font-medium text-right">Stop / Target</th>
                  <th className="py-2.5 px-3 font-medium">Active AI (EV / Action)</th>
                  <th className="py-2.5 px-3 font-medium text-right">P&L</th>
                  <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {open.map((p) => {
                  const isEdit = editingId === p.positionId;
                  const posInst = snapshot.instruments.find((i) => i.brokerEpic === p.brokerEpic);
                  const posLev = p.leverageUsed ?? posInst?.spec.leverageMax ?? 200;
                  const acctLabel = p.accountName ?? subNameMap.get(p.accountId) ?? activeAcc?.accountName ?? p.accountId;
                  const activeDec = (snapshot.activeTradeDecisions ?? []).find(
                    (d) => d.positionId === p.positionId
                  );
                  const reconStatus = p.reconciliationStatus ?? 'CONFIRMED';
                  const isReconLocked =
                    reconStatus === 'RECONCILIATION_REQUIRED' ||
                    reconStatus === 'CLOSE_PENDING' ||
                    reconStatus === 'PARTIAL_CLOSE_PENDING';
                  const actionColorClass = !activeDec
                    ? 'text-[var(--text-secondary)]'
                    : activeDec.action === 'EMERGENCY_EXIT' || activeDec.action === 'STRUCTURAL_EXIT'
                    ? 'text-[var(--negative)]'
                    : activeDec.action === 'OPPORTUNITY_ROTATION' ||
                      activeDec.action === 'EARLY_EXIT' ||
                      activeDec.action === 'PARTIAL_CLOSE'
                    ? 'text-[var(--accent-gold)]'
                    : activeDec.action === 'TRAIL_STOP' || activeDec.action === 'PROTECT_PROFIT'
                    ? 'text-[var(--accent-teal)]'
                    : 'text-[var(--text-secondary)]';
                  return (
                    <tr key={p.positionId} className="border-b border-[var(--border-subtle)]/50">
                      <td className="py-2.5 px-3 font-mono text-[11px]">
                        <div>{p.dealId}</div>
                        {isReconLocked && (
                          <div className="text-[10px] font-semibold text-[var(--accent-gold)]">
                            {reconStatus}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--text-secondary)]">
                        {acctLabel}
                      </td>
                      <td className="py-2.5 px-3 font-semibold">{p.brokerEpic}</td>
                      <td
                        className={`py-2.5 px-3 font-mono font-semibold ${
                          p.direction === 'BUY' ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                        }`}
                      >
                        {p.direction}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{p.size}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--accent-teal)]">
                        {posLev}:1
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        ${p.marginUsed.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div>{p.entryPrice}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          → {p.direction === 'BUY' ? p.currentBid : p.currentAsk}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {isEdit ? (
                          <div className="inline-flex gap-1">
                            <input
                              type="number"
                              value={editSl}
                              onChange={(e) => setEditSl(e.target.value)}
                              placeholder="SL"
                              className="w-20 px-1.5 py-0.5 bg-[var(--bg-input)] border border-[var(--border-strong)] rounded"
                            />
                            <input
                              type="number"
                              value={editTp}
                              onChange={(e) => setEditTp(e.target.value)}
                              placeholder="TP"
                              className="w-20 px-1.5 py-0.5 bg-[var(--bg-input)] border border-[var(--border-strong)] rounded"
                            />
                          </div>
                        ) : (
                          <span>
                            {p.stopLoss ?? '—'} / {p.takeProfit ?? '—'}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] tabular-nums">
                        {activeDec ? (
                          <div>
                            <div className={`font-bold ${actionColorClass}`}>
                              {activeDec.action} · Hold EV {activeDec.expectedValueHoldR >= 0 ? '+' : ''}{activeDec.expectedValueHoldR}R
                            </div>
                            <div className="text-[10px] text-[var(--text-muted)]">
                              Heuristic P(TP) {Math.round(activeDec.probTargetHit * 100)}% · {activeDec.microstructureVerdict}
                              {typeof activeDec.mfeR === 'number' ? ` · MFE +${activeDec.mfeR}R` : ''}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[var(--text-muted)]">
                            {typeof p.mfeR === 'number' ? `MFE +${p.mfeR}R / MAE -${p.maeR ?? 0}R` : 'Pending EV scan'}
                          </span>
                        )}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                          p.unrealizedPnl >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                        }`}
                      >
                        <div>{p.unrealizedPnl >= 0 ? '+' : ''}${p.unrealizedPnl.toFixed(2)}</div>
                        {typeof p.realizedPartialPnl === 'number' && p.realizedPartialPnl !== 0 && (
                          <div className="text-[10px] text-[var(--text-muted)] font-normal">
                            Partial {p.realizedPartialPnl >= 0 ? '+' : ''}${p.realizedPartialPnl.toFixed(2)}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right space-x-1 whitespace-nowrap">
                        {isEdit ? (
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await runAction(
                                () =>
                                  api.amendPosition(
                                    p.positionId,
                                    editSl ? Number(editSl) : null,
                                    editTp ? Number(editTp) : null
                                  ),
                                `Amended ${p.brokerEpic} levels`
                              );
                              if (res) {
                                setEditingId(null);
                              }
                            }}
                            className="px-2 py-1 rounded bg-[var(--accent-teal)] text-[var(--accent-gold-fg)] font-semibold whitespace-nowrap"
                          >
                            Save
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isReconLocked}
                            onClick={() => {
                              setEditingId(p.positionId);
                              setEditSl(p.stopLoss ? String(p.stopLoss) : '');
                              setEditTp(p.takeProfit ? String(p.takeProfit) : '');
                            }}
                            className="px-2 py-1 rounded border border-[var(--border-subtle)] disabled:opacity-40 whitespace-nowrap"
                          >
                            Amend
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isReconLocked}
                          onClick={() =>
                            runAction(
                              () => api.partialClosePosition(p.positionId, { closeFraction: 0.5 }),
                              `Partially closed 50% of ${p.brokerEpic}`
                            )
                          }
                          className="px-2 py-1 rounded border border-[var(--accent-gold)]/50 text-[var(--accent-gold)] hover:bg-[var(--accent-gold)]/10 disabled:opacity-40 whitespace-nowrap"
                        >
                          Partial 50%
                        </button>
                        {activeDec && activeDec.action !== 'HOLD' && !activeDec.executed && (
                          <button
                            type="button"
                            disabled={isReconLocked}
                            onClick={() =>
                              runAction(
                                () =>
                                  api.executeActivePositionAction(
                                    p.positionId,
                                    activeDec.action as Exclude<typeof activeDec.action, 'HOLD'>
                                  ),
                                `Applied ${activeDec.action} to ${p.brokerEpic}`
                              )
                            }
                            className="px-2 py-1 rounded bg-[var(--accent-teal)] text-[var(--accent-gold-fg)] font-semibold disabled:opacity-40 whitespace-nowrap"
                          >
                            {activeDec.action === 'TRAIL_STOP'
                              ? 'Trail SL'
                              : activeDec.action === 'PROTECT_PROFIT'
                              ? 'Protect SL'
                              : activeDec.action}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isReconLocked}
                          onClick={() => runAction(() => api.closePosition(p.positionId), `Closed ${p.brokerEpic}`)}
                          className="px-2 py-1 rounded border border-[var(--negative)]/50 text-[var(--negative)] hover:bg-[var(--negative)]/10 disabled:opacity-40 whitespace-nowrap"
                        >
                          Close
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {closed.length > 0 && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] font-display text-sm font-semibold">
            Recently Closed ({closed.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] text-left">
                  <th className="py-2 px-3 font-medium">Instrument</th>
                  <th className="py-2 px-3 font-medium">Account</th>
                  <th className="py-2 px-3 font-medium">Side</th>
                  <th className="py-2 px-3 font-medium text-right">Size</th>
                  <th className="py-2 px-3 font-medium text-right">Entry</th>
                  <th className="py-2 px-3 font-medium text-right">Close</th>
                  <th className="py-2 px-3 font-medium text-right">Realized P&L</th>
                </tr>
              </thead>
              <tbody>
                {closed.slice(0, 15).map((p) => (
                  <tr key={p.positionId} className="border-b border-[var(--border-subtle)]/50">
                    <td className="py-2 px-3 font-semibold">{p.brokerEpic}</td>
                    <td className="py-2 px-3 font-mono text-[11px] text-[var(--text-secondary)]">
                      {p.accountName ?? subNameMap.get(p.accountId) ?? activeAcc?.accountName ?? p.accountId}
                    </td>
                    <td className="py-2 px-3 font-mono">{p.direction}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{p.size}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{p.entryPrice}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{p.closePrice}</td>
                    <td
                      className={`py-2 px-3 text-right font-mono tabular-nums font-semibold ${
                        (p.realizedPnl ?? 0) >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                      }`}
                    >
                      {(p.realizedPnl ?? 0) >= 0 ? '+' : ''}${(p.realizedPnl ?? 0).toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {snapshot.positionSupervisionConfig && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-display text-sm font-semibold">
                Active Position Supervision Engine
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                Continuous monitoring of R-multiple breakeven/trailing SL protection, spread/ATR widening, volatility spikes, margin pressure, and stale quotes.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() =>
                  runAction(
                    () =>
                      api.updateSupervisionConfig({
                        enabled: !snapshot.positionSupervisionConfig!.enabled,
                      }),
                    `Position Supervision ${snapshot.positionSupervisionConfig!.enabled ? 'paused' : 'enabled'}`
                  )
                }
                className={`px-2.5 py-1.5 rounded border font-mono font-semibold ${
                  snapshot.positionSupervisionConfig.enabled
                    ? 'border-[var(--positive)] text-[var(--positive)] bg-[var(--positive)]/10'
                    : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                }`}
              >
                {snapshot.positionSupervisionConfig.enabled ? 'Supervision: ON' : 'Supervision: OFF'}
              </button>
              <button
                type="button"
                onClick={() =>
                  runAction(
                    () =>
                      api.updateSupervisionConfig({
                        autoAdjustProtection: !snapshot.positionSupervisionConfig!.autoAdjustProtection,
                      }),
                    `Auto-SL Protection ${snapshot.positionSupervisionConfig!.autoAdjustProtection ? 'disabled' : 'enabled'}`
                  )
                }
                className={`px-2.5 py-1.5 rounded border font-mono font-semibold ${
                  snapshot.positionSupervisionConfig.autoAdjustProtection
                    ? 'border-[var(--accent-gold)] text-[var(--accent-gold)] bg-[var(--accent-gold)]/10'
                    : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                }`}
              >
                {snapshot.positionSupervisionConfig.autoAdjustProtection ? 'Auto-SL: ON' : 'Auto-SL: OFF'}
              </button>
              <button
                type="button"
                onClick={() =>
                  runAction(() => api.runSupervisionSweep(), 'Ran active position supervision scan')
                }
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-[var(--accent-teal)] text-[var(--accent-gold-fg)] font-semibold"
              >
                <RefreshCw className="w-3 h-3" />
                Run Supervision Scan Now
              </button>
            </div>
          </div>

          <div className="px-4 py-2.5 bg-[var(--bg-surface-elevated)] border-b border-[var(--border-subtle)] flex flex-wrap gap-4 text-[11px] font-mono text-[var(--text-secondary)]">
            <span>Breakeven Trigger: {snapshot.positionSupervisionConfig.breakevenTriggerR}R</span>
            <span>Trailing Trigger: {snapshot.positionSupervisionConfig.trailingTriggerR}R</span>
            <span>Trail Offset: {snapshot.positionSupervisionConfig.trailingDistanceR}R</span>
            <span>Spread/ATR Warn: {snapshot.positionSupervisionConfig.maxSpreadToAtrWarningPct}%</span>
            <span>Vol Spike Mult: {snapshot.positionSupervisionConfig.volatilitySpikeMultiplier}x</span>
          </div>

          <div className="overflow-x-auto max-h-64">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                  <th className="py-2 px-3 font-medium">Time</th>
                  <th className="py-2 px-3 font-medium">Instrument</th>
                  <th className="py-2 px-3 font-medium">Action / Status</th>
                  <th className="py-2 px-3 font-medium text-right">SL Transition</th>
                  <th className="py-2 px-3 font-medium text-right">R / Vol / Spread</th>
                  <th className="py-2 px-3 font-medium">Rationale</th>
                </tr>
              </thead>
              <tbody>
                {(snapshot.positionSupervisionEvents ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-[var(--text-muted)]">
                      No supervision events logged yet. Click "Run Supervision Scan Now" or stream open positions.
                    </td>
                  </tr>
                ) : (
                  (snapshot.positionSupervisionEvents ?? []).slice(0, 20).map((ev) => (
                    <tr key={ev.eventId} className="border-b border-[var(--border-subtle)]/50">
                      <td className="py-2 px-3 font-mono text-[11px] whitespace-nowrap">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </td>
                      <td className="py-2 px-3 font-semibold">{ev.brokerEpic}</td>
                      <td className="py-2 px-3 font-mono text-[11px]">
                        <span
                          className={
                            ev.executed
                              ? 'text-[var(--positive)] font-semibold'
                              : ev.action.startsWith('ALERT_')
                              ? 'text-[var(--warning)] font-semibold'
                              : 'text-[var(--text-secondary)]'
                          }
                        >
                          {ev.action}
                        </span>{' '}
                        {ev.executed ? '· APPLIED' : ''}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {ev.previousStopLoss ?? '—'} → {ev.newStopLoss ?? '—'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-[11px]">
                        {ev.currentRMultiple}R · {ev.volatilityRatio}x · {ev.spreadToAtrPct}%
                      </td>
                      <td className="py-2 px-3 text-[var(--text-secondary)]">{ev.rationale}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function PortfolioView() {
  const { snapshot, setScreen, runAction } = useTrading();
  const [cashflowType, setCashflowType] = useState<'DEPOSIT' | 'WITHDRAWAL'>('DEPOSIT');
  const [cashflowAmount, setCashflowAmount] = useState<string>('5000');
  const [cashflowNote, setCashflowNote] = useState<string>('');
  const [topUpUsd, setTopUpUsd] = useState<string>('10000');
  const [selectedDossier, setSelectedDossier] = useState<TradeDossier | null>(null);
  const [expandedBatchId, setExpandedBatchId] = useState<string | null>(null);

  if (!snapshot) return null;

  const env = snapshot.activeEnvironment;
  const activeAcc = snapshot.accounts.find((a) => a.environment === env);
  const subAccounts = activeAcc?.subAccounts ?? [];
  const alloc = snapshot.capitalAllocation;
  const perf = snapshot.performanceSummaries?.[env];
  const envLedger = (snapshot.ledgerTransactions ?? []).filter((t) => t.environment === env);
  const trialBalance = snapshot.trialBalance ?? [];
  const glBatches = (snapshot.glBatches ?? []).filter((b) => b.environment === env);
  const envDossiers = (snapshot.tradeDossiers ?? []).filter((d) => d.environment === env);
  const totalSubEquity =
    subAccounts.length > 0
      ? subAccounts.reduce((sum, sa) => sum + (sa.equity ?? sa.balance + sa.profitLoss), 0)
      : activeAcc?.equity ?? 0;

  // Skill Attribution computed from recorded TradeDossiers
  const skillAttribution = Array.from(
    envDossiers.reduce((map, d) => {
      const cur = map.get(d.skillId) ?? {
        skillId: d.skillId,
        trades: 0,
        closed: 0,
        wins: 0,
        pips: 0,
        usd: 0,
      };
      cur.trades += 1;
      if (d.status === 'CLOSED') {
        cur.closed += 1;
        if (d.realizedPnlScaled > 0) cur.wins += 1;
      }
      cur.pips += d.realizedPips;
      cur.usd += d.realizedPnlScaled / 1e8;
      map.set(d.skillId, cur);
      return map;
    }, new Map<string, { skillId: string; trades: number; closed: number; wins: number; pips: number; usd: number }>())
  ).map(([, v]) => v);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold">Portfolio &amp; Capital Overview</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Broker-confirmed equity across active and all linked Capital.com sub-accounts ({env} combined:{' '}
            <span className="font-mono font-semibold tabular-nums text-[var(--text-primary)]">
              ${totalSubEquity.toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </span>
            ).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {subAccounts.length > 1 && (
            <select
              value={activeAcc?.accountId ?? ''}
              onChange={(e) =>
                runAction(
                  () => api.switchSubAccount(env, e.target.value),
                  `Switched ${env} sub-account`
                )
              }
              className="px-3 py-1.5 text-xs font-mono rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
            >
              {subAccounts.map((sa) => (
                <option key={sa.accountId} value={sa.accountId}>
                  {sa.accountName} ({sa.currency})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() =>
              runAction(
                () => api.syncLedger(),
                `Synced ${env} capital performance ledger`
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-teal)]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Sync Ledger
          </button>
          <button
            type="button"
            onClick={() =>
              runAction(
                () => api.reconcileBrokerNow(),
                'Synchronized primary and all linked Capital.com sub-accounts'
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-teal)]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Sync All Sub-Accounts
          </button>
          <button
            type="button"
            onClick={() => setScreen('settings_capital')}
            className="px-3.5 py-1.5 text-xs font-medium rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-teal)]"
          >
            Configure Allocation
          </button>
          {(env === 'PAPER' || env === 'DEMO') && (
            <div className="inline-flex items-center gap-1.5 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-md p-1">
              <input
                type="number"
                min="100"
                step="1000"
                value={topUpUsd}
                onChange={(e) => setTopUpUsd(e.target.value)}
                aria-label="Demo Top-Up Amount USD"
                className="w-24 px-2 py-1 text-xs font-mono tabular-nums rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
              />
              <button
                type="button"
                onClick={() => {
                  const amt = Number(topUpUsd);
                  if (!Number.isFinite(amt) || amt <= 0) return;
                  void runAction(
                    () =>
                      api.demoTopUp({
                        environment: env,
                        amountUsd: amt,
                        accountId: activeAcc?.accountId,
                        note: `${env} ledger capital top-up`,
                      }),
                    `Posted $${amt.toLocaleString()} ${env} Top-Up to Double-Entry GL`
                  );
                }}
                className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold rounded bg-[var(--accent-teal)] text-[#04140E] whitespace-nowrap"
              >
                <Coins className="w-3.5 h-3.5" />
                Top-Up {env}
              </button>
            </div>
          )}
          {(env === 'PAPER' || snapshot.accounts.some((a) => a.environment === 'PAPER')) && (
            <button
              type="button"
              onClick={() =>
                runAction(() => api.resetPaperAccount(100000), 'Reset PAPER balance to $100,000.00')
              }
              className="px-3.5 py-1.5 text-xs font-semibold rounded-md border border-[var(--paper-cyan)]/50 text-[var(--paper-cyan)] hover:bg-[var(--paper-cyan)]/10 whitespace-nowrap"
            >
              Reset $100k Paper
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4">
          <div className="text-xs text-[var(--text-secondary)]">
            Active Balance ({activeAcc?.accountName ?? env})
          </div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
            ${(activeAcc?.balance ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
          </div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4">
          <div className="text-xs text-[var(--text-secondary)]">
            Active Equity {subAccounts.length > 1 ? `· ${subAccounts.length} Linked` : ''}
          </div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
            ${(activeAcc?.equity ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
          </div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4">
          <div className="text-xs text-[var(--text-secondary)]">Available Margin</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[var(--positive)]">
            ${(activeAcc?.availableMargin ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
          </div>
        </div>
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4">
          <div className="text-xs text-[var(--text-secondary)]">Used Margin</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
            ${(activeAcc?.usedMargin ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
          </div>
        </div>
      </div>

      {/* Performance Ledger Analytics (Separates External Cashflows from True Trading Return) */}
      {perf && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
            <div>
              <h2 className="font-display text-sm font-semibold">
                Performance Ledger &amp; Return Attribution ({env})
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">{perf.dataCoverageNote}</p>
            </div>
            <span className="font-mono text-[11px] text-[var(--text-secondary)]">
              Reporting TZ: {perf.timezone} · Today: {perf.todayDateKey}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs font-mono tabular-nums">
            <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              <div className="text-[10px] text-[var(--text-muted)]">Realized Today</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  perf.realizedPnlToday >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                }`}
              >
                {perf.realizedPnlToday >= 0 ? '+' : ''}${perf.realizedPnlToday.toFixed(2)}
              </div>
            </div>
            <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              <div className="text-[10px] text-[var(--text-muted)]">Net Trading P&amp;L</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  perf.realizedTradingPnlTotal >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                }`}
              >
                {perf.realizedTradingPnlTotal >= 0 ? '+' : ''}${perf.realizedTradingPnlTotal.toFixed(2)}
              </div>
            </div>
            <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              <div className="text-[10px] text-[var(--text-muted)]">Time-Weighted (TWR)</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  perf.twrReturnPct >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                }`}
              >
                {perf.twrReturnPct >= 0 ? '+' : ''}{perf.twrReturnPct.toFixed(2)}%
              </div>
            </div>
            <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              <div className="text-[10px] text-[var(--text-muted)]">Modified Dietz</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  perf.modifiedDietzReturnPct >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                }`}
              >
                {perf.modifiedDietzReturnPct >= 0 ? '+' : ''}{perf.modifiedDietzReturnPct.toFixed(2)}%
              </div>
            </div>
            <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              <div className="text-[10px] text-[var(--text-muted)]">Comm / Financing</div>
              <div className="text-sm font-semibold mt-0.5">
                -${perf.totalCommissions.toFixed(2)} / {perf.totalFinancing >= 0 ? '+' : ''}${perf.totalFinancing.toFixed(2)}
              </div>
            </div>
            <div className="p-2.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              <div className="text-[10px] text-[var(--text-muted)]">Deposits / Withdrawals</div>
              <div className="text-sm font-semibold mt-0.5">
                +${perf.depositsTotal.toFixed(0)} / -${perf.withdrawalsTotal.toFixed(0)}
              </div>
            </div>
          </div>

          {env === 'PAPER' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const amt = Number(cashflowAmount);
                if (!Number.isFinite(amt) || amt <= 0) return;
                void runAction(
                  () => api.applyPaperCashflow({ type: cashflowType, amount: amt, note: cashflowNote || undefined }),
                  `${cashflowType === 'DEPOSIT' ? 'Deposited' : 'Withdrew'} $${amt.toFixed(2)} on PAPER`
                );
                setCashflowNote('');
              }}
              className="flex flex-wrap items-end gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs"
            >
              <div>
                <label className="block text-[10px] text-[var(--text-muted)] mb-1">Paper Cashflow</label>
                <select
                  value={cashflowType}
                  onChange={(e) => setCashflowType(e.target.value as 'DEPOSIT' | 'WITHDRAWAL')}
                  className="px-2.5 py-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] font-mono"
                >
                  <option value="DEPOSIT">DEPOSIT</option>
                  <option value="WITHDRAWAL">WITHDRAWAL</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] text-[var(--text-muted)] mb-1">Amount (USD)</label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  value={cashflowAmount}
                  onChange={(e) => setCashflowAmount(e.target.value)}
                  className="w-32 px-2.5 py-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] font-mono tabular-nums"
                />
              </div>
              <div className="flex-1 min-w-[160px]">
                <label className="block text-[10px] text-[var(--text-muted)] mb-1">Memo (Optional)</label>
                <input
                  type="text"
                  value={cashflowNote}
                  onChange={(e) => setCashflowNote(e.target.value)}
                  placeholder="External funding note"
                  className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)]"
                />
              </div>
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded bg-[var(--accent-teal)] text-[var(--accent-gold-fg)] font-semibold whitespace-nowrap"
              >
                Post Cashflow
              </button>
            </form>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 overflow-x-auto">
          <h2 className="font-display text-sm font-semibold pb-3 border-b border-[var(--border-subtle)]">
            Synchronized Primary &amp; Linked Sub-Accounts (Capital.com)
          </h2>
          <table className="w-full text-xs mt-2">
            <thead>
              <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] text-left">
                <th className="py-2 pr-2 font-medium">Env</th>
                <th className="py-2 px-2 font-medium">Account</th>
                <th className="py-2 px-2 font-medium text-right">Pos / Ord</th>
                <th className="py-2 px-2 font-medium text-right">Equity</th>
                <th className="py-2 px-2 font-medium text-right">Available</th>
                <th className="py-2 pl-2 font-medium text-right">Status / Action</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.accounts.flatMap((a) => {
                const subs =
                  a.subAccounts && a.subAccounts.length > 0
                    ? a.subAccounts
                    : [
                        {
                          accountId: a.accountId,
                          accountName: a.accountName,
                          currency: a.currency,
                          balance: a.balance,
                          deposit: a.balance,
                          profitLoss: a.unrealizedPnl,
                          available: a.availableMargin,
                          preferred: true,
                          equity: a.equity,
                          openPositionCount: snapshot.positions.filter(
                            (p) => p.environment === a.environment && p.accountId === a.accountId && p.status === 'OPEN'
                          ).length,
                          workingOrderCount: snapshot.orders.filter(
                            (o) =>
                              o.environment === a.environment &&
                              o.accountId === a.accountId &&
                              o.orderType !== 'MARKET' &&
                              o.state === 'CONFIRMED'
                          ).length,
                        },
                      ];
                return subs.map((sa) => {
                  const isActiveSub = sa.accountId === a.accountId;
                  const subEq = sa.equity ?? sa.balance + sa.profitLoss;
                  return (
                    <tr
                      key={`${a.environment}-${sa.accountId}`}
                      className={`border-b border-[var(--border-subtle)]/50 ${
                        isActiveSub ? 'bg-[var(--accent-teal)]/5' : ''
                      }`}
                    >
                      <td className="py-2.5 pr-2 font-mono font-semibold">{a.environment}</td>
                      <td className="py-2.5 px-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold">{sa.accountName}</span>
                          {sa.preferred && (
                            <span className="font-mono text-[10px] text-[var(--text-muted)]">
                              · PRIMARY
                            </span>
                          )}
                          {isActiveSub && (
                            <span className="font-mono text-[10px] text-[var(--accent-teal)] font-semibold">
                              · ACTIVE
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] font-mono text-[var(--text-muted)]">
                          {sa.currency} · {sa.accountId}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                        {sa.openPositionCount ?? 0} / {sa.workingOrderCount ?? 0}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold">
                        ${subEq.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                        ${sa.available.toFixed(2)}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-mono text-[11px] whitespace-nowrap">
                        {a.connected && !isActiveSub ? (
                          <button
                            type="button"
                            onClick={() =>
                              runAction(
                                () => api.switchSubAccount(a.environment, sa.accountId),
                                `Switched ${a.environment} active sub-account to ${sa.accountName}`
                              )
                            }
                            className="px-2 py-0.5 rounded border border-[var(--border-subtle)] hover:border-[var(--accent-teal)] text-[10px]"
                          >
                            Select Active
                          </button>
                        ) : a.environment === 'PAPER' ? (
                          <span className="text-[var(--paper-cyan)] font-semibold">VIRTUAL</span>
                        ) : a.environment === 'LIVE' ? (
                          <span className={a.liveArmed ? 'text-[var(--negative)] font-semibold' : 'text-[var(--warning)]'}>
                            {a.liveArmed ? 'ARMED' : a.connected ? 'DISARMED' : 'OFFLINE'}
                          </span>
                        ) : (
                          <span className={a.connected ? 'text-[var(--positive)]' : 'text-[var(--text-muted)]'}>
                            {a.connected ? 'CONNECTED' : 'OFFLINE'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                });
              })}
            </tbody>
          </table>
        </div>

        <div className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
            <h2 className="font-display text-sm font-semibold">
              Capital Allocation Policy
            </h2>
            <span className="px-2 py-0.5 rounded font-mono text-[10px] font-semibold bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--accent-teal)]">
              {(alloc.allocationMode ?? 'FLEXIBLE_POOL') === 'FLEXIBLE_POOL'
                ? `FLEXIBLE POOL (${Math.max(0, 100 - alloc.reserveCashPct)}% DEPLOYABLE)`
                : 'PER-CLASS BUDGETS'}
            </span>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            {(alloc.allocationMode ?? 'FLEXIBLE_POOL') === 'FLEXIBLE_POOL'
              ? `Up to ${Math.max(0, 100 - alloc.reserveCashPct)}% of account margin can be deployed into any single asset or mix; percentages below serve as target weights.`
              : 'Each asset class is strictly capped to its assigned % share below.'}
          </p>
          {[
            ['Commodities (Gold / Oil)', alloc.commodityBudgetPct],
            ['FX Currencies', alloc.fxBudgetPct],
            ['Equity Indices & Rates', alloc.indexBudgetPct],
            ['Equities / ETFs / Crypto', alloc.equityCryptoBudgetPct],
            ['Unallocated Cash Reserve', alloc.reserveCashPct],
          ].map(([label, pct]) => (
            <div key={String(label)} className="space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">{label}</span>
                <span className="font-mono tabular-nums font-semibold">{pct}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--bg-input)] overflow-hidden">
                <div
                  className="h-full bg-[var(--accent-teal)]"
                  style={{ width: `${Math.min(100, Number(pct))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Double-Entry General Ledger (10^8 Fixed-Point) & Trial Balance */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold">
                Double-Entry GL Trial Balance (10⁸ Fixed-Point)
              </h2>
              <div className="text-[11px] font-mono text-[var(--text-muted)]">
                Exact Debit = Credit integer invariant
              </div>
            </div>
            <span
              className={`font-mono text-xs font-semibold ${
                snapshot.ledgerIntegral !== false ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
              }`}
            >
              {snapshot.ledgerIntegral !== false ? 'BALANCED' : 'IMBALANCE'}
            </span>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                <th className="py-2 px-3 font-medium">Acct</th>
                <th className="py-2 px-3 font-medium text-right">Debit</th>
                <th className="py-2 px-3 font-medium text-right">Credit</th>
                <th className="py-2 px-3 font-medium text-right">Net</th>
              </tr>
            </thead>
            <tbody>
              {trialBalance.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-[var(--text-muted)]">
                    No Double-Entry GL postings yet.
                  </td>
                </tr>
              ) : (
                trialBalance.map((row) => (
                  <tr key={row.accountCode} className="border-b border-[var(--border-subtle)]/50 font-mono tabular-nums">
                    <td className="py-2 px-3">
                      <span className="font-semibold text-[var(--accent-teal)]">{row.accountCode}</span>{' '}
                      <span className="font-sans text-[var(--text-secondary)]">{row.accountName}</span>
                    </td>
                    <td className="py-2 px-3 text-right">${row.debitTotal.toFixed(2)}</td>
                    <td className="py-2 px-3 text-right">${row.creditTotal.toFixed(2)}</td>
                    <td className="py-2 px-3 text-right font-semibold">${row.netBalance.toFixed(2)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold">
              GL Journal Batches ({env} · {glBatches.length})
            </h2>
            <span className="text-[11px] font-mono text-[var(--text-muted)]">
              Click a batch to inspect balanced debit/credit legs
            </span>
          </div>
          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                  <th className="py-2 px-3 font-medium">Event / Note</th>
                  <th className="py-2 px-3 font-medium text-right">Debit</th>
                  <th className="py-2 px-3 font-medium text-right">Credit</th>
                  <th className="py-2 px-3 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody>
                {glBatches.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-[var(--text-muted)]">
                      No GL batches posted for {env} yet. Execute a trade or Top-Up {env}.
                    </td>
                  </tr>
                ) : (
                  glBatches.slice(0, 25).map((batch) => {
                    const expanded = expandedBatchId === batch.batchId;
                    return (
                      <React.Fragment key={batch.batchId}>
                        <tr
                          onClick={() =>
                            setExpandedBatchId(expanded ? null : batch.batchId)
                          }
                          className="cursor-pointer border-b border-[var(--border-subtle)]/50 hover:bg-[var(--bg-input)]/40 font-mono tabular-nums"
                        >
                          <td className="py-2 px-3">
                            <div className="font-semibold text-[var(--accent-gold)]">
                              {batch.eventType} {batch.brokerEpic ? `· ${batch.brokerEpic}` : ''}
                            </div>
                            <div className="font-sans text-[11px] text-[var(--text-muted)] truncate max-w-xs">
                              {batch.note}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right">
                            ${(batch.totalDebitScaled / 1e8).toFixed(2)}
                          </td>
                          <td className="py-2 px-3 text-right">
                            ${(batch.totalCreditScaled / 1e8).toFixed(2)}
                          </td>
                          <td
                            className={`py-2 px-3 text-right font-semibold ${
                              batch.isBalanced ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                            }`}
                          >
                            {batch.isBalanced ? 'BALANCED' : 'ERR'}
                          </td>
                        </tr>
                        {expanded && (
                          <tr className="bg-[var(--bg-input)]/60 border-b border-[var(--border-subtle)]">
                            <td colSpan={4} className="p-2.5">
                              <div className="space-y-1 font-mono text-[11px]">
                                {batch.entries.map((e) => (
                                  <div key={e.entryId} className="flex items-center justify-between gap-2">
                                    <span>
                                      {e.accountCode} {e.accountName} · {e.memo}
                                    </span>
                                    <span className="tabular-nums">
                                      Dr ${(e.debitScaled / 1e8).toFixed(2)} / Cr $
                                      {(e.creditScaled / 1e8).toFixed(2)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Skill Attribution & Forensic Black Box Trade Dossiers */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] font-display text-sm font-semibold">
            Skill Attribution ({env})
          </div>
          {skillAttribution.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              Attribution populates automatically from Trade Dossiers.
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                  <th className="py-2 px-3 font-medium">Skill</th>
                  <th className="py-2 px-3 font-medium text-right">Trades</th>
                  <th className="py-2 px-3 font-medium text-right">Win %</th>
                  <th className="py-2 px-3 font-medium text-right">Pips / USD</th>
                </tr>
              </thead>
              <tbody>
                {skillAttribution.map((row) => {
                  const winPct = row.closed > 0 ? Math.round((row.wins / row.closed) * 100) : 0;
                  return (
                    <tr key={row.skillId} className="border-b border-[var(--border-subtle)]/50 font-mono tabular-nums">
                      <td className="py-2 px-3 font-semibold">{row.skillId}</td>
                      <td className="py-2 px-3 text-right">{row.trades}</td>
                      <td className="py-2 px-3 text-right">{winPct}%</td>
                      <td
                        className={`py-2 px-3 text-right font-semibold ${
                          row.pips >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                        }`}
                      >
                        {row.pips >= 0 ? '+' : ''}
                        {row.pips.toFixed(1)}p (${row.usd.toFixed(2)})
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="lg:col-span-8 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold">
              Forensic Black Box Trade Dossiers ({env} · {envDossiers.length})
            </h2>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              MAE/MFE, Ghosted Theses, 8 Risk Checks &amp; Export
            </span>
          </div>
          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                  <th className="py-2 px-3 font-medium">Epic / Side</th>
                  <th className="py-2 px-3 font-medium">Skill / Origin</th>
                  <th className="py-2 px-3 font-medium text-right">MFE / MAE</th>
                  <th className="py-2 px-3 font-medium text-right">Realized</th>
                  <th className="py-2 px-3 font-medium">Status</th>
                  <th className="py-2 px-3 font-medium text-right">Black Box</th>
                </tr>
              </thead>
              <tbody>
                {envDossiers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                      No forensic trade dossiers recorded for {env} yet.
                    </td>
                  </tr>
                ) : (
                  envDossiers.slice(0, 30).map((dos) => (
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
                      <td className="py-2 px-3 text-[var(--text-secondary)]">
                        {dos.skillId} · {dos.origin}
                      </td>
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
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Capital & Transaction Ledger */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <span className="font-display text-sm font-semibold">
            Capital &amp; Trade Settlement Ledger ({env} · {envLedger.length})
          </span>
          <span className="text-[11px] font-mono text-[var(--text-muted)]">
            Deduplicated by externalRef · External cashflows isolated from trading P&amp;L
          </span>
        </div>
        <div className="overflow-x-auto max-h-72">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-left">
                <th className="py-2 px-3 font-medium">Time</th>
                <th className="py-2 px-3 font-medium">Type</th>
                <th className="py-2 px-3 font-medium">Instrument / Ref</th>
                <th className="py-2 px-3 font-medium text-right">Gross</th>
                <th className="py-2 px-3 font-medium text-right">Comm / Fin</th>
                <th className="py-2 px-3 font-medium text-right">Net Impact</th>
                <th className="py-2 px-3 font-medium">Note</th>
              </tr>
            </thead>
            <tbody>
              {envLedger.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-[var(--text-muted)]">
                    No ledger events recorded for {env} yet. Execute a trade, post a cashflow, or click Sync Ledger.
                  </td>
                </tr>
              ) : (
                envLedger.slice(0, 40).map((tx) => (
                  <tr key={tx.txId} className="border-b border-[var(--border-subtle)]/50 hover:bg-[var(--bg-input)]/40">
                    <td className="py-2 px-3 font-mono text-[11px] whitespace-nowrap tabular-nums">
                      {new Date(tx.executedAt).toLocaleString()}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] font-semibold">{tx.type}</td>
                    <td className="py-2 px-3 font-mono text-[11px]">
                      {tx.brokerEpic ?? tx.accountId}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {tx.grossAmount >= 0 ? '+' : ''}${tx.grossAmount.toFixed(2)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-[var(--text-muted)]">
                      -${tx.commission.toFixed(2)} / {tx.financing >= 0 ? '+' : ''}${tx.financing.toFixed(2)}
                    </td>
                    <td
                      className={`py-2 px-3 text-right font-mono tabular-nums font-semibold ${
                        tx.netAmount >= 0 ? 'text-[var(--positive)]' : 'text-[var(--negative)]'
                      }`}
                    >
                      {tx.netAmount >= 0 ? '+' : ''}${tx.netAmount.toFixed(2)}
                    </td>
                    <td className="py-2 px-3 text-[var(--text-secondary)] max-w-xs truncate">
                      {tx.note}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedDossier && (
        <TradeDossierModal
          dossier={selectedDossier}
          onClose={() => setSelectedDossier(null)}
        />
      )}
    </div>
  );
}
