import type { Instrument, LeverageMarginConfig, MarketQuote } from '../types/trading.ts';

/**
 * Mirrors server/sizingAndFx.ts for instant live order ticket calculations
 * (Units <-> Margin $ <-> Risk %/$ <-> Notional $, plus quote->account FX conversion).
 */
export function getClientQuoteToAccountRate(
  quoteCurrency: string,
  accountCurrency: string,
  quotes: Record<string, MarketQuote | undefined>
): number {
  const from = (quoteCurrency || 'USD').toUpperCase();
  const to = (accountCurrency || 'USD').toUpperCase();
  if (from === to) return 1;

  const midOf = (epic: string): number | null => {
    const q = quotes[epic];
    if (!q || !Number.isFinite(q.bid) || !Number.isFinite(q.ask) || q.bid <= 0 || q.ask <= 0) {
      return null;
    }
    return (q.bid + q.ask) / 2;
  };

  const direct = midOf(`${from}${to}`);
  if (direct && direct > 0) return direct;

  const inverse = midOf(`${to}${from}`);
  if (inverse && inverse > 0) return 1 / inverse;

  const toUsd = (ccy: string): number | null => {
    if (ccy === 'USD') return 1;
    const d = midOf(`${ccy}USD`);
    if (d && d > 0) return d;
    const inv = midOf(`USD${ccy}`);
    if (inv && inv > 0) return 1 / inv;
    return null;
  };

  const fromInUsd = toUsd(from);
  const acctInUsd = toUsd(to);
  if (fromInUsd && acctInUsd && acctInUsd > 0) {
    return fromInUsd / acctInUsd;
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

export function resolveClientLeverage(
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

export function computeOrderPreview(params: {
  inst: Instrument;
  quote?: MarketQuote;
  direction: 'BUY' | 'SELL';
  orderType: 'MARKET' | 'LIMIT' | 'STOP';
  limitPrice?: number;
  stopLoss?: number;
  size: number;
  accountCurrency: string;
  equity: number;
  leverageCfg?: LeverageMarginConfig | null;
  quotes: Record<string, MarketQuote | undefined>;
}) {
  const {
    inst,
    quote,
    direction,
    orderType,
    limitPrice,
    stopLoss,
    size,
    accountCurrency,
    equity,
    leverageCfg,
    quotes,
  } = params;

  const entryPrice =
    orderType === 'MARKET'
      ? direction === 'BUY'
        ? quote?.ask ?? 0
        : quote?.bid ?? 0
      : limitPrice && Number.isFinite(limitPrice) && limitPrice > 0
      ? limitPrice
      : direction === 'BUY'
      ? quote?.ask ?? 0
      : quote?.bid ?? 0;

  const contractSize = inst.spec.contractSize || 1;
  const fxRate = getClientQuoteToAccountRate(inst.quoteCurrency, accountCurrency, quotes);
  const leverage = resolveClientLeverage(inst, leverageCfg);
  const validSize = Number.isFinite(size) && size > 0 ? size : 0;

  const notional = entryPrice * validSize * contractSize * fxRate;
  const requiredMargin = notional * leverage.effectiveMarginFactor;
  const marginPerUnit = entryPrice * contractSize * fxRate * leverage.effectiveMarginFactor;
  const notionalPerUnit = entryPrice * contractSize * fxRate;

  const stopDist =
    stopLoss && Number.isFinite(stopLoss) && stopLoss > 0 && entryPrice > 0
      ? Math.abs(entryPrice - stopLoss)
      : 0;
  const worstCaseRiskCash = stopDist * validSize * contractSize * fxRate;
  const worstCaseRiskPct = equity > 0 ? (worstCaseRiskCash / equity) * 100 : 0;

  const step = Math.max(0.000001, inst.spec.sizeIncrement || inst.spec.minDealSize || 0.01);
  const maxDeal = inst.spec.maxDealSize || 1_000_000;

  return {
    entryPrice,
    fxRate,
    leverage,
    notional,
    requiredMargin,
    marginPerUnit,
    notionalPerUnit,
    stopDist,
    worstCaseRiskCash,
    worstCaseRiskPct,
    unitsFromMargin: (marginCash: number) =>
      marginPerUnit > 0 ? floorToDealStep(marginCash / marginPerUnit, step, maxDeal) : 0,
    unitsFromNotional: (notionalCash: number) =>
      notionalPerUnit > 0 ? floorToDealStep(notionalCash / notionalPerUnit, step, maxDeal) : 0,
    unitsFromRiskCash: (riskCash: number) =>
      stopDist > 0 && contractSize * fxRate > 0
        ? floorToDealStep(riskCash / (stopDist * contractSize * fxRate), step, maxDeal)
        : 0,
  };
}
