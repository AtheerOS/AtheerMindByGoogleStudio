import type { Instrument, LeverageMarginConfig, MarketQuote, RiskSizingDiagnostics } from './types.ts';

export interface StrictFxRateResult {
  status: 'AVAILABLE' | 'STALE' | 'UNAVAILABLE';
  rate: number | null;
  pairUsed: string | null;
  reason: string;
}

/**
 * Strictly resolves conversion factor from an instrument's quote currency into
 * the account settlement currency without ever defaulting silently to 1.0 when pairs differ.
 */
export function resolveQuoteToAccountRateStrict(
  quoteCurrency: string,
  accountCurrency: string,
  quotes: Record<string, MarketQuote>,
  maxAgeMs = 60_000
): StrictFxRateResult {
  const from = (quoteCurrency || 'USD').toUpperCase();
  const to = (accountCurrency || 'USD').toUpperCase();
  if (from === to) {
    return {
      status: 'AVAILABLE',
      rate: 1,
      pairUsed: from,
      reason: `Same settlement currency (${from})`,
    };
  }

  let sawStale = false;
  let stalePair: string | null = null;
  const nowMs = Date.now();

  const inspectQuote = (epic: string): number | null => {
    const q = quotes[epic];
    if (!q || !Number.isFinite(q.bid) || !Number.isFinite(q.ask) || q.bid <= 0 || q.ask <= 0 || q.bid > q.ask) {
      return null;
    }
    const ageMs = nowMs - Date.parse(q.ingestedAt || q.timestamp);
    if (q.quality !== 'VALID' || (Number.isFinite(ageMs) && ageMs > maxAgeMs)) {
      sawStale = true;
      stalePair = epic;
      return null;
    }
    return (q.bid + q.ask) / 2;
  };

  const direct = inspectQuote(`${from}${to}`);
  if (direct && direct > 0) {
    return { status: 'AVAILABLE', rate: direct, pairUsed: `${from}${to}`, reason: `Direct quote ${from}${to}` };
  }

  const inverse = inspectQuote(`${to}${from}`);
  if (inverse && inverse > 0) {
    return { status: 'AVAILABLE', rate: 1 / inverse, pairUsed: `${to}${from}`, reason: `Inverse quote ${to}${from}` };
  }

  const toUsd = (ccy: string): { rate: number; pair: string } | null => {
    if (ccy === 'USD') return { rate: 1, pair: 'USD' };
    const d = inspectQuote(`${ccy}USD`);
    if (d && d > 0) return { rate: d, pair: `${ccy}USD` };
    const inv = inspectQuote(`USD${ccy}`);
    if (inv && inv > 0) return { rate: 1 / inv, pair: `USD${ccy}` };
    return null;
  };

  const fromUsd = toUsd(from);
  const toUsdRes = toUsd(to);
  if (fromUsd && toUsdRes && toUsdRes.rate > 0) {
    return {
      status: 'AVAILABLE',
      rate: fromUsd.rate / toUsdRes.rate,
      pairUsed: `${fromUsd.pair}/${toUsdRes.pair}`,
      reason: `Cross conversion via USD (${fromUsd.pair} / ${toUsdRes.pair})`,
    };
  }

  if (sawStale) {
    return {
      status: 'STALE',
      rate: null,
      pairUsed: stalePair,
      reason: `FX conversion pair ${stalePair ?? `${from}${to}`} is stale or degraded`,
    };
  }

  return {
    status: 'UNAVAILABLE',
    rate: null,
    pairUsed: null,
    reason: `No live FX conversion quote available for ${from} -> ${to}`,
  };
}

/**
 * Resolves live FX conversion factor from an instrument's quote currency
 * into the active Capital.com account settlement currency using real broker quotes.
 */
export function getQuoteToAccountRate(
  quoteCurrency: string,
  accountCurrency: string,
  quotes: Record<string, MarketQuote>
): number {
  const strict = resolveQuoteToAccountRateStrict(quoteCurrency, accountCurrency, quotes, Infinity);
  if (strict.status === 'AVAILABLE' && strict.rate !== null) {
    return strict.rate;
  }
  return 1;
}

export function stepDecimals(step: number): number {
  const s = step.toString();
  if (s.includes('e-')) {
    const exp = Number(s.split('e-')[1]);
    return Number.isFinite(exp) ? Math.min(8, exp) : 4;
  }
  return s.includes('.') ? Math.min(8, s.split('.')[1].length) : 0;
}

export function floorToDealStep(rawSize: number, stepInput: number, maxDealSize: number): number {
  if (!Number.isFinite(rawSize) || rawSize <= 0) return 0;
  const step = Math.max(0.000001, stepInput || 0.01);
  const dec = stepDecimals(step);
  const floored = Math.floor(rawSize / step + 1e-9) * step;
  const clamped = Math.min(maxDealSize || Infinity, floored);
  return Math.max(0, Number(clamped.toFixed(dec)));
}

export function resolveInstrumentLeverage(
  inst: Pick<Instrument, 'spec'>,
  leverageCfg?: LeverageMarginConfig | null
): {
  brokerLeverageMax: number;
  brokerMarginFactor: number;
  policyLeverageCap: number;
  effectiveLeverage: number;
  effectiveMarginFactor: number;
} {
  const brokerMarginPct = Math.max(0.01, inst.spec.marginFactorPct || 0.5);
  const brokerLeverageMax =
    inst.spec.leverageMax && inst.spec.leverageMax > 0
      ? inst.spec.leverageMax
      : Number((100 / brokerMarginPct).toFixed(2));
  const brokerMarginFactor = brokerMarginPct / 100;

  const policyLeverageCap = Math.max(1, Number(leverageCfg?.preferredLeverageCap || 200));
  const respectBrokerMax = leverageCfg?.respectBrokerMaxLeverage !== false;
  const effectiveLeverage = respectBrokerMax
    ? Number(Math.min(policyLeverageCap, brokerLeverageMax).toFixed(2))
    : Number(policyLeverageCap.toFixed(2));
  const policyMarginFactor = 1 / Math.max(1, effectiveLeverage);
  const effectiveMarginFactor = respectBrokerMax
    ? Math.max(brokerMarginFactor, policyMarginFactor)
    : policyMarginFactor;

  return {
    brokerLeverageMax,
    brokerMarginFactor,
    policyLeverageCap,
    effectiveLeverage,
    effectiveMarginFactor,
  };
}

export type CapitalAllocationBucket = 'COMMODITY' | 'FX' | 'INDEX' | 'EQUITY_CRYPTO';

export function getAssetClassAllocationBucket(cls: Instrument['assetClass']): CapitalAllocationBucket {
  if (cls === 'COMMODITY') return 'COMMODITY';
  if (cls === 'CURRENCY') return 'FX';
  if (cls === 'INDEX' || cls === 'BOND' || cls === 'INTEREST_RATE') return 'INDEX';
  return 'EQUITY_CRYPTO';
}

export function getAssetClassBudgetPctFromConfig(
  cls: Instrument['assetClass'],
  alloc: {
    allocationMode?: 'FLEXIBLE_POOL' | 'ASSET_CLASS_BUDGETS';
    commodityBudgetPct: number;
    fxBudgetPct: number;
    indexBudgetPct: number;
    equityCryptoBudgetPct: number;
    reserveCashPct?: number;
  }
): number {
  const bucket = getAssetClassAllocationBucket(cls);
  if (bucket === 'COMMODITY') return alloc.commodityBudgetPct;
  if (bucket === 'FX') return alloc.fxBudgetPct;
  if (bucket === 'INDEX') return alloc.indexBudgetPct;
  return alloc.equityCryptoBudgetPct;
}

export function resolveEffectiveAllocationLimit(
  cls: Instrument['assetClass'],
  alloc: {
    allocationMode?: 'FLEXIBLE_POOL' | 'ASSET_CLASS_BUDGETS';
    commodityBudgetPct: number;
    fxBudgetPct: number;
    indexBudgetPct: number;
    equityCryptoBudgetPct: number;
    reserveCashPct?: number;
  }
): {
  mode: 'FLEXIBLE_POOL' | 'ASSET_CLASS_BUDGETS';
  limitPct: number;
} {
  const mode = alloc.allocationMode ?? 'FLEXIBLE_POOL';
  if (mode === 'FLEXIBLE_POOL') {
    const reserve = Math.max(0, Math.min(100, Number(alloc.reserveCashPct ?? 0)));
    return {
      mode,
      limitPct: Number((100 - reserve).toFixed(2)),
    };
  }
  return {
    mode,
    limitPct: getAssetClassBudgetPctFromConfig(cls, alloc),
  };
}

export type SizeBindingConstraint =
  | 'PER_TRADE_RISK'
  | 'PORTFOLIO_EXPOSURE'
  | 'MARGIN_RESERVE'
  | 'ASSET_CLASS_ALLOCATION'
  | 'MAX_DEAL_SIZE'
  | 'INSUFFICIENT_EQUITY_OR_PRICE';

export interface CompliantOrderSizeInput {
  equity: number;
  availableMargin: number;
  usedMargin: number;
  executablePrice: number;
  contractSize: number;
  quoteToAccountRate: number;
  stopDistance: number;
  spreadPerUnit?: number;
  includeSpreadInRisk?: boolean;
  effectiveMaxRiskPerTradePct: number;
  effectiveMarginFactor: number;
  maxPortfolioExposurePct: number;
  marginReserveMinPct: number;
  existingOpenNotional: number;
  assetClassBudgetPct: number;
  existingClassMargin: number;
  sizeIncrement: number;
  maxDealSize: number;
}

export interface CompliantOrderSizeResult {
  recommendedSize: number;
  maxByRisk: number;
  maxByExposure: number;
  maxByMargin: number;
  maxByAllocation: number;
  bindingConstraint: SizeBindingConstraint;
}

/**
 * Computes the largest deal size (strictly floored to broker dealing increment) that
 * simultaneously satisfies:
 *  1) Per-trade stop-loss risk ceiling
 *  2) Aggregate portfolio notional exposure cap
 *  3) Available margin & post-trade free margin reserve floor
 *  4) Asset-class capital allocation margin budget
 * Never rounds up above any policy cap.
 */
export function computeMaxCompliantOrderSize(
  input: CompliantOrderSizeInput
): CompliantOrderSizeResult {
  const {
    equity,
    availableMargin,
    usedMargin,
    executablePrice,
    contractSize,
    quoteToAccountRate,
    stopDistance,
    spreadPerUnit = 0,
    includeSpreadInRisk = false,
    effectiveMaxRiskPerTradePct,
    effectiveMarginFactor,
    maxPortfolioExposurePct,
    marginReserveMinPct,
    existingOpenNotional,
    assetClassBudgetPct,
    existingClassMargin,
    sizeIncrement,
    maxDealSize,
  } = input;

  if (
    !Number.isFinite(equity) ||
    equity <= 0 ||
    !Number.isFinite(executablePrice) ||
    executablePrice <= 0 ||
    !Number.isFinite(contractSize) ||
    contractSize <= 0 ||
    !Number.isFinite(quoteToAccountRate) ||
    quoteToAccountRate <= 0
  ) {
    return {
      recommendedSize: 0,
      maxByRisk: 0,
      maxByExposure: 0,
      maxByMargin: 0,
      maxByAllocation: 0,
      bindingConstraint: 'INSUFFICIENT_EQUITY_OR_PRICE',
    };
  }

  const unitNotional = executablePrice * contractSize * quoteToAccountRate;
  const safeMarginFactor = Math.max(0.0001, effectiveMarginFactor);
  const unitMargin = unitNotional * safeMarginFactor;
  const unitSpreadAllowance = includeSpreadInRisk
    ? Math.max(0, spreadPerUnit) * contractSize * quoteToAccountRate
    : 0;
  const riskPerUnit =
    stopDistance > 0
      ? stopDistance * contractSize * quoteToAccountRate + unitSpreadAllowance
      : unitMargin;

  const maxCashRisk = equity * (Math.max(0, effectiveMaxRiskPerTradePct) / 100);
  const maxByRisk = riskPerUnit > 0 ? maxCashRisk / riskPerUnit : Infinity;

  const maxPortfolioNotionalCash = equity * (Math.max(0, maxPortfolioExposurePct) / 100);
  const exposureHeadroom = Math.max(0, maxPortfolioNotionalCash - Math.max(0, existingOpenNotional));
  const maxByExposure = unitNotional > 0 ? exposureHeadroom / unitNotional : Infinity;

  const clampedReservePct = Math.min(100, Math.max(0, marginReserveMinPct));
  const maxTotalUsedMargin = equity * (1 - clampedReservePct / 100);
  const reserveHeadroom = Math.max(0, maxTotalUsedMargin - Math.max(0, usedMargin));
  const marginHeadroom = Math.min(Math.max(0, availableMargin), reserveHeadroom);
  const maxByMargin = unitMargin > 0 ? marginHeadroom / unitMargin : Infinity;

  const classBudgetCash = equity * (Math.max(0, assetClassBudgetPct) / 100);
  const classHeadroom = Math.max(0, classBudgetCash - Math.max(0, existingClassMargin));
  const maxByAllocation = unitMargin > 0 ? classHeadroom / unitMargin : Infinity;

  const dealCap = maxDealSize > 0 ? maxDealSize : Infinity;
  const rawMax = Math.min(maxByRisk, maxByExposure, maxByMargin, maxByAllocation, dealCap);

  let bindingConstraint: SizeBindingConstraint = 'PER_TRADE_RISK';
  let minVal = maxByRisk;
  if (maxByExposure < minVal) {
    minVal = maxByExposure;
    bindingConstraint = 'PORTFOLIO_EXPOSURE';
  }
  if (maxByMargin < minVal) {
    minVal = maxByMargin;
    bindingConstraint = 'MARGIN_RESERVE';
  }
  if (maxByAllocation < minVal) {
    minVal = maxByAllocation;
    bindingConstraint = 'ASSET_CLASS_ALLOCATION';
  }
  if (dealCap < minVal) {
    bindingConstraint = 'MAX_DEAL_SIZE';
  }

  const step = Math.max(0.000001, sizeIncrement || 0.01);
  const dec = stepDecimals(step);
  let floored = floorToDealStep(rawMax, step, dealCap);

  // Guard against floating-point edge overshoots (from +1e-9 in floorToDealStep)
  for (let i = 0; i < 3 && floored >= step; i++) {
    const postNotionalPct = ((Math.max(0, existingOpenNotional) + floored * unitNotional) / equity) * 100;
    const postMargin = floored * unitMargin;
    const postReservePct = ((equity - (Math.max(0, usedMargin) + postMargin)) / equity) * 100;
    const postClassMarginPct = ((Math.max(0, existingClassMargin) + postMargin) / equity) * 100;
    const postRiskPct = ((floored * riskPerUnit) / equity) * 100;

    if (
      postNotionalPct <= maxPortfolioExposurePct + 1e-6 &&
      postMargin <= Math.max(0, availableMargin) + 1e-6 &&
      postReservePct >= clampedReservePct - 1e-6 &&
      postClassMarginPct <= assetClassBudgetPct + 1e-6 &&
      postRiskPct <= effectiveMaxRiskPerTradePct + 1e-6
    ) {
      break;
    }
    floored = Math.max(0, Number((floored - step).toFixed(dec)));
  }

  return {
    recommendedSize: floored,
    maxByRisk,
    maxByExposure,
    maxByMargin,
    maxByAllocation,
    bindingConstraint,
  };
}

export function computeSmallAccountSizingDiagnostics(params: {
  equity: number;
  executablePrice: number;
  contractSize: number;
  quoteToAccountRate: number;
  stopDistance: number;
  spreadPerUnit?: number;
  includeSpreadInRisk?: boolean;
  effectiveMaxRiskPerTradePct: number;
  effectiveMarginFactor: number;
  maxPortfolioExposurePct: number;
  marginReserveMinPct: number;
  assetClassBudgetPct: number;
  minDealSize: number;
  sizeIncrement: number;
  sizingResult: CompliantOrderSizeResult;
}): RiskSizingDiagnostics {
  const {
    equity,
    executablePrice,
    contractSize,
    quoteToAccountRate,
    stopDistance,
    spreadPerUnit = 0,
    includeSpreadInRisk = false,
    effectiveMaxRiskPerTradePct,
    effectiveMarginFactor,
    maxPortfolioExposurePct,
    marginReserveMinPct,
    assetClassBudgetPct,
    minDealSize,
    sizeIncrement,
    sizingResult,
  } = params;

  const safeMinDeal = Math.max(1e-6, minDealSize || 0.01);
  const unitNotional =
    executablePrice > 0 && contractSize > 0 && quoteToAccountRate > 0
      ? executablePrice * contractSize * quoteToAccountRate
      : 0;
  const safeMarginFactor = Math.max(0.0001, effectiveMarginFactor);
  const unitMargin = unitNotional * safeMarginFactor;
  const unitSpreadAllowance = includeSpreadInRisk
    ? Math.max(0, spreadPerUnit) * contractSize * quoteToAccountRate
    : 0;
  const riskPerUnit =
    stopDistance > 0
      ? stopDistance * contractSize * quoteToAccountRate + unitSpreadAllowance
      : unitMargin;

  const minDealNotional = Number((safeMinDeal * unitNotional).toFixed(4));
  const minDealMargin = Number((safeMinDeal * unitMargin).toFixed(4));
  const minDealRiskCash = Number((safeMinDeal * riskPerUnit).toFixed(4));

  const reqEqRisk =
    effectiveMaxRiskPerTradePct > 0
      ? minDealRiskCash / (effectiveMaxRiskPerTradePct / 100)
      : Infinity;
  const reqEqExp =
    maxPortfolioExposurePct > 0
      ? minDealNotional / (maxPortfolioExposurePct / 100)
      : Infinity;
  const deployableMarginPct = Math.max(0.01, 100 - Math.min(99.99, Math.max(0, marginReserveMinPct)));
  const reqEqMargin = minDealMargin / (deployableMarginPct / 100);
  const reqEqAlloc =
    assetClassBudgetPct > 0 ? minDealMargin / (assetClassBudgetPct / 100) : Infinity;

  const candidates = [reqEqRisk, reqEqExp, reqEqMargin, reqEqAlloc].filter((v) =>
    Number.isFinite(v)
  );
  const minimumEquityForMinDealPolicy =
    candidates.length > 0 ? Number(Math.max(...candidates).toFixed(2)) : 0;

  const smallAccountFeasible =
    sizingResult.recommendedSize >= safeMinDeal - 1e-9 && equity > 0;

  const roundCap = (val: number) =>
    Number.isFinite(val) ? Number(Math.max(0, val).toFixed(6)) : 999999;

  let diagnosticMessage: string;
  if (smallAccountFeasible) {
    diagnosticMessage = `Broker min deal (${safeMinDeal}) fits policy caps on $${equity.toFixed(
      2
    )} equity (min margin $${minDealMargin.toFixed(2)}, min stop risk $${minDealRiskCash.toFixed(
      2
    )}; max compliant size ${sizingResult.recommendedSize}, bound by ${sizingResult.bindingConstraint}).`;
  } else {
    diagnosticMessage = `Broker min deal (${safeMinDeal}) requires $${minDealMargin.toFixed(
      2
    )} margin, $${minDealNotional.toFixed(2)} notional, and $${minDealRiskCash.toFixed(
      2
    )} stop risk — current $${equity.toFixed(
      2
    )} equity needs ~$${minimumEquityForMinDealPolicy.toFixed(
      2
    )} under active policy (${sizingResult.bindingConstraint} ceiling; max compliant size ${sizingResult.recommendedSize} < min ${safeMinDeal}). Risk limits are never rounded upward.`;
  }

  return {
    maxByRisk: roundCap(sizingResult.maxByRisk),
    maxByExposure: roundCap(sizingResult.maxByExposure),
    maxByMargin: roundCap(sizingResult.maxByMargin),
    maxByAllocation: roundCap(sizingResult.maxByAllocation),
    bindingConstraint: sizingResult.bindingConstraint,
    minDealSize: safeMinDeal,
    sizeIncrement: Math.max(1e-6, sizeIncrement || safeMinDeal),
    minDealMargin,
    minDealNotional,
    minDealRiskCash,
    minimumEquityForMinDealPolicy,
    smallAccountFeasible,
    diagnosticMessage,
  };
}

