import crypto from 'crypto';
import { defaultAiRegistry } from './aiProvider.ts';
import {
  computeMaxCompliantOrderSize,
  getAssetClassAllocationBucket,
  getQuoteToAccountRate,
  resolveEffectiveAllocationLimit,
  resolveInstrumentLeverage,
} from './sizingAndFx.ts';
import { floorToDealStep } from './sizingAndFx.ts';
import type { PersistedState } from './store.ts';
import {
  classifyRegimeAtIndex,
  computeATR,
  computeEMA,
  computeRSI,
  computeSMA,
  computeStdDev,
  priceDecimals,
} from './strategies.ts';
import type {
  ActiveTradeAction,
  ActiveTradeDecision,
  AssetClass,
  AssetClassActiveSpec,
  AtieAgentReport,
  AtieAnalysisSnapshot,
  AtieOpportunityCheck,
  BrokerAccount,
  BrokerEnvironment,
  Candle,
  CandleResolution,
  CandlestickMicrostructure,
  ChiefIntelligenceCycle,
  GeminiExecutiveBrief,
  Instrument,
  IntelligenceSkillId,
  MarketQuote,
  MarketRegime,
  OrderDirection,
  Position,
  SkillRunRecord,
  StrategyHealthRecord,
} from './types.ts';

export type { GeminiExecutiveBrief };

export const ASSET_CLASS_ACTIVE_SPECS: Record<AssetClass, AssetClassActiveSpec> = {
  CURRENCY: {
    assetClass: 'CURRENCY',
    atrTrailMultiplier: 1.5,
    defaultCloseFraction: 0.5,
    maxSpreadToAtr: 0.35,
    minStopImprovementAtr: 0.1,
    minProfitForTrailingR: 0.9,
    oppCostSwitchThresholdR: 0.25,
  },
  COMMODITY: {
    assetClass: 'COMMODITY',
    atrTrailMultiplier: 1.8,
    defaultCloseFraction: 0.5,
    maxSpreadToAtr: 0.3,
    minStopImprovementAtr: 0.1,
    minProfitForTrailingR: 0.9,
    oppCostSwitchThresholdR: 0.25,
  },
  CRYPTO: {
    assetClass: 'CRYPTO',
    atrTrailMultiplier: 2.2,
    defaultCloseFraction: 0.4,
    maxSpreadToAtr: 0.25,
    minStopImprovementAtr: 0.12,
    minProfitForTrailingR: 1.0,
    oppCostSwitchThresholdR: 0.3,
  },
  INDEX: {
    assetClass: 'INDEX',
    atrTrailMultiplier: 1.6,
    defaultCloseFraction: 0.5,
    maxSpreadToAtr: 0.3,
    minStopImprovementAtr: 0.1,
    minProfitForTrailingR: 0.9,
    oppCostSwitchThresholdR: 0.25,
  },
  INTEREST_RATE: {
    assetClass: 'INTEREST_RATE',
    atrTrailMultiplier: 1.4,
    defaultCloseFraction: 0.5,
    maxSpreadToAtr: 0.3,
    minStopImprovementAtr: 0.08,
    minProfitForTrailingR: 0.85,
    oppCostSwitchThresholdR: 0.22,
  },
  EQUITY: {
    assetClass: 'EQUITY',
    atrTrailMultiplier: 1.7,
    defaultCloseFraction: 0.5,
    maxSpreadToAtr: 0.25,
    minStopImprovementAtr: 0.1,
    minProfitForTrailingR: 0.9,
    oppCostSwitchThresholdR: 0.25,
  },
  ETF: {
    assetClass: 'ETF',
    atrTrailMultiplier: 1.6,
    defaultCloseFraction: 0.5,
    maxSpreadToAtr: 0.28,
    minStopImprovementAtr: 0.1,
    minProfitForTrailingR: 0.9,
    oppCostSwitchThresholdR: 0.25,
  },
  BOND: {
    assetClass: 'BOND',
    atrTrailMultiplier: 1.3,
    defaultCloseFraction: 0.5,
    maxSpreadToAtr: 0.3,
    minStopImprovementAtr: 0.08,
    minProfitForTrailingR: 0.85,
    oppCostSwitchThresholdR: 0.22,
  },
};

export function getAssetClassActiveSpec(assetClass: AssetClass): AssetClassActiveSpec {
  return ASSET_CLASS_ACTIVE_SPECS[assetClass] ?? ASSET_CLASS_ACTIVE_SPECS.COMMODITY;
}

/**
 * Strictly causal (point-in-time) Candlestick Microstructure & Buyer-Seller Battle analyzer.
 * Computes anatomy ratios, liquidity sweeps, and absorption without touching future bars (> idx).
 */
export function extractCandlestickMicrostructure(
  candles: Candle[],
  quote?: MarketQuote,
  atr14?: number,
  barIdx?: number
): CandlestickMicrostructure {
  const sorted = [...candles].sort(
    (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
  );
  if (sorted.length === 0) {
    return {
      timestamp: quote?.timestamp ?? new Date().toISOString(),
      bodyRatio: 0,
      upperWickRatio: 0,
      lowerWickRatio: 0,
      closePosInRange: 0.5,
      signedBodyAtr: 0,
      spreadToAtr: 0,
      ret1Atr: 0,
      ret5Atr: 0,
      atrNorm: 0,
      battleVerdict: 'DOJI_INDECISION',
      liquiditySweep: 'NONE',
      absorptionDetected: false,
      momentumScore: 0,
      summary: 'No completed candles available for microstructure extraction',
    };
  }

  const targetIdx =
    typeof barIdx === 'number'
      ? Math.max(0, Math.min(sorted.length - 1, barIdx))
      : Math.max(0, sorted.length - 2);
  const bar = sorted[targetIdx];
  const prev1 = sorted[Math.max(0, targetIdx - 1)];
  const prev5 = sorted[Math.max(0, targetIdx - 5)];

  const safeAtr =
    atr14 && Number.isFinite(atr14) && atr14 > 0
      ? atr14
      : Math.max(bar.highBid - bar.lowBid, bar.closeBid * 0.003, 1e-6);
  const range = Math.max(bar.highBid - bar.lowBid, 1e-8);
  const body = Math.abs(bar.closeBid - bar.openBid);
  const upperWick = Math.max(0, bar.highBid - Math.max(bar.openBid, bar.closeBid));
  const lowerWick = Math.max(0, Math.min(bar.openBid, bar.closeBid) - bar.lowBid);

  const bodyRatio = Number((body / range).toFixed(3));
  const upperWickRatio = Number((upperWick / range).toFixed(3));
  const lowerWickRatio = Number((lowerWick / range).toFixed(3));
  const closePosInRange = Number(((bar.closeBid - bar.lowBid) / range).toFixed(3));
  const signedBodyAtr = Number(((bar.closeBid - bar.openBid) / safeAtr).toFixed(3));
  const spread = quote?.spread ?? Math.max(0, bar.closeAsk - bar.closeBid);
  const spreadToAtr = Number((spread / safeAtr).toFixed(3));
  const ret1Atr = Number(((bar.closeBid - prev1.closeBid) / safeAtr).toFixed(3));
  const ret5Atr = Number(((bar.closeBid - prev5.closeBid) / safeAtr).toFixed(3));
  const atrNorm = Number((safeAtr / Math.max(bar.closeBid, 1e-8)).toFixed(5));

  // Liquidity sweep detection strictly against prior completed swing window [targetIdx-12, targetIdx)
  let priorHigh = -Infinity;
  let priorLow = Infinity;
  const lookbackStart = Math.max(0, targetIdx - 12);
  for (let k = lookbackStart; k < targetIdx; k++) {
    priorHigh = Math.max(priorHigh, sorted[k].highBid);
    priorLow = Math.min(priorLow, sorted[k].lowBid);
  }

  let liquiditySweep: CandlestickMicrostructure['liquiditySweep'] = 'NONE';
  if (targetIdx >= 3) {
    if (bar.lowBid < priorLow && closePosInRange >= 0.55 && bar.closeBid >= priorLow) {
      liquiditySweep = 'BULL_SWEEP_REJECT';
    } else if (bar.highBid > priorHigh && closePosInRange <= 0.45 && bar.closeBid <= priorHigh) {
      liquiditySweep = 'BEAR_SWEEP_REJECT';
    }
  }

  const bullAbsorption =
    liquiditySweep === 'BULL_SWEEP_REJECT' || (lowerWickRatio >= 0.42 && closePosInRange >= 0.58);
  const bearAbsorption =
    liquiditySweep === 'BEAR_SWEEP_REJECT' || (upperWickRatio >= 0.42 && closePosInRange <= 0.42);
  const absorptionDetected = bullAbsorption || bearAbsorption;

  let battleVerdict: CandlestickMicrostructure['battleVerdict'] = 'BALANCED_CONTEST';
  if (bullAbsorption && !bearAbsorption) {
    battleVerdict = 'BUYER_ABSORPTION';
  } else if (bearAbsorption && !bullAbsorption) {
    battleVerdict = 'SELLER_ABSORPTION';
  } else if (signedBodyAtr >= 0.32 && closePosInRange >= 0.64) {
    battleVerdict = 'BUYER_DOMINANCE';
  } else if (signedBodyAtr <= -0.32 && closePosInRange <= 0.36) {
    battleVerdict = 'SELLER_DOMINANCE';
  } else if (bodyRatio < 0.18) {
    battleVerdict = 'DOJI_INDECISION';
  }

  const rawMomentum =
    signedBodyAtr * 34 +
    (closePosInRange - 0.5) * 42 +
    ret1Atr * 16 +
    ret5Atr * 7 +
    (bullAbsorption ? 18 : bearAbsorption ? -18 : 0);
  const momentumScore = Math.max(-100, Math.min(100, Math.round(rawMomentum)));

  const summary = `Level-1/OHLC proxy: ${battleVerdict} (body ${(bodyRatio * 100).toFixed(0)}%, lowerWick ${(lowerWickRatio * 100).toFixed(0)}%, upperWick ${(upperWickRatio * 100).toFixed(0)}%, closePos ${(closePosInRange * 100).toFixed(0)}%${liquiditySweep !== 'NONE' ? `, ${liquiditySweep}` : ''})`;

  return {
    timestamp: bar.timestamp,
    bodyRatio,
    upperWickRatio,
    lowerWickRatio,
    closePosInRange,
    signedBodyAtr,
    spreadToAtr,
    ret1Atr,
    ret5Atr,
    atrNorm,
    battleVerdict,
    liquiditySweep,
    absorptionDetected,
    momentumScore,
    summary,
  };
}

function roundToInstrumentTick(value: number, tickSize?: number): number {
  if (!tickSize || !Number.isFinite(tickSize) || tickSize <= 0) {
    return Number(value.toFixed(priceDecimals(value)));
  }
  const tickStr = tickSize.toString();
  const decimals = tickStr.includes('.') ? Math.min(6, tickStr.split('.')[1].length) : 0;
  return Number((Math.round(value / tickSize) * tickSize).toFixed(decimals));
}

/**
 * Continuously updates monotonic Maximum Favorable Excursion (MFE) and
 * Maximum Adverse Excursion (MAE) price & R telemetry on an open position.
 */
export function updatePositionExcursionTelemetry(
  pos: Position,
  markPrice: number,
  fallbackRiskPct = 0.006
): void {
  if (!Number.isFinite(markPrice) || markPrice <= 0 || !Number.isFinite(pos.entryPrice) || pos.entryPrice <= 0) {
    return;
  }
  if (pos.initialSize === undefined) {
    pos.initialSize = pos.size;
  }
  const prevFav = pos.maxFavorablePrice ?? pos.entryPrice;
  const prevAdv = pos.maxAdversePrice ?? pos.entryPrice;
  if (pos.direction === 'BUY') {
    pos.maxFavorablePrice = Math.max(prevFav, markPrice, pos.entryPrice);
    pos.maxAdversePrice = Math.min(prevAdv, markPrice, pos.entryPrice);
  } else {
    pos.maxFavorablePrice = Math.min(prevFav, markPrice, pos.entryPrice);
    pos.maxAdversePrice = Math.max(prevAdv, markPrice, pos.entryPrice);
  }

  const slOnRiskSide =
    pos.stopLoss !== null &&
    Number.isFinite(pos.stopLoss) &&
    (pos.direction === 'BUY' ? pos.stopLoss < pos.entryPrice : pos.stopLoss > pos.entryPrice);
  const baseRiskDist = slOnRiskSide
    ? Math.max(pos.entryPrice * 0.002, Math.abs(pos.entryPrice - (pos.stopLoss as number)))
    : Math.max(pos.entryPrice * fallbackRiskPct, 1e-8);

  const favDist =
    pos.direction === 'BUY'
      ? Math.max(0, pos.maxFavorablePrice - pos.entryPrice)
      : Math.max(0, pos.entryPrice - pos.maxFavorablePrice);
  const advDist =
    pos.direction === 'BUY'
      ? Math.max(0, pos.entryPrice - pos.maxAdversePrice)
      : Math.max(0, pos.maxAdversePrice - pos.entryPrice);

  const computedMfeR = Number((favDist / baseRiskDist).toFixed(2));
  const computedMaeR = Number((advDist / baseRiskDist).toFixed(2));
  pos.mfeR = Math.max(pos.mfeR ?? 0, computedMfeR);
  pos.maeR = Math.max(pos.maeR ?? 0, computedMaeR);
}

/**
 * Pure monotonic ATR-scaled trailing stop ratcheter obeying broker tick size and min stop distance.
 * Never loosens an existing stop loss.
 */
export function computeRatchetedTrailingStop(params: {
  direction: OrderDirection;
  markPrice: number;
  atr14: number;
  currentStopLoss: number | null;
  assetClass: AssetClass;
  tickSize?: number;
  minStopDistancePct?: number;
  trailMultiplierOverride?: number;
}): { suggestedStop: number | null; tightened: boolean } {
  const {
    direction,
    markPrice,
    atr14,
    currentStopLoss,
    assetClass,
    tickSize,
    minStopDistancePct = 0.05,
    trailMultiplierOverride,
  } = params;
  if (!Number.isFinite(markPrice) || markPrice <= 0 || !Number.isFinite(atr14) || atr14 <= 0) {
    return { suggestedStop: currentStopLoss, tightened: false };
  }
  const spec = getAssetClassActiveSpec(assetClass);
  const trailMult = trailMultiplierOverride ?? spec.atrTrailMultiplier;
  const minBrokerDist = markPrice * (minStopDistancePct / 100);
  const trailDist = Math.max(atr14 * trailMult, minBrokerDist * 1.05);

  const rawStop = direction === 'BUY' ? markPrice - trailDist : markPrice + trailDist;
  const candidate = roundToInstrumentTick(rawStop, tickSize);
  const validDist =
    direction === 'BUY'
      ? markPrice - candidate >= minBrokerDist
      : candidate - markPrice >= minBrokerDist;
  if (!validDist || candidate <= 0) {
    return { suggestedStop: currentStopLoss, tightened: false };
  }

  if (currentStopLoss === null || !Number.isFinite(currentStopLoss)) {
    return { suggestedStop: candidate, tightened: true };
  }

  const improvement =
    direction === 'BUY' ? candidate - currentStopLoss : currentStopLoss - candidate;
  const minImprovement = atr14 * spec.minStopImprovementAtr;
  if (improvement >= minImprovement && improvement > 0) {
    return { suggestedStop: candidate, tightened: true };
  }
  return { suggestedStop: currentStopLoss, tightened: false };
}

/**
 * Computes progressive profit-protection stop (breakeven + execution buffer or partial profit floor)
 * strictly honoring broker minimum stop distance and monotonic tightening.
 */
export function computeProfitProtectStop(params: {
  direction: OrderDirection;
  entryPrice: number;
  markPrice: number;
  spread: number;
  unrealizedR: number;
  riskUnit: number;
  currentStopLoss: number | null;
  tickSize?: number;
  minStopDistancePct?: number;
}): { suggestedStop: number | null; tightened: boolean } {
  const {
    direction,
    entryPrice,
    markPrice,
    spread,
    unrealizedR,
    riskUnit,
    currentStopLoss,
    tickSize,
    minStopDistancePct = 0.05,
  } = params;
  if (!Number.isFinite(markPrice) || markPrice <= 0 || !Number.isFinite(entryPrice) || entryPrice <= 0) {
    return { suggestedStop: currentStopLoss, tightened: false };
  }
  const minBrokerDist = markPrice * (minStopDistancePct / 100);
  // Lock breakeven+buffer once >= 0.65R, or lock +0.25R/+0.4R floor as gains extend
  const lockFractionR = unrealizedR >= 1.1 ? 0.35 : unrealizedR >= 0.85 ? 0.18 : 0.04;
  const lockOffset = Math.max(spread * 0.3, markPrice * 0.00012, riskUnit * lockFractionR);
  const rawProtect = direction === 'BUY' ? entryPrice + lockOffset : entryPrice - lockOffset;
  const candidate = roundToInstrumentTick(rawProtect, tickSize);

  const validBrokerDist =
    direction === 'BUY'
      ? markPrice - candidate >= minBrokerDist
      : candidate - markPrice >= minBrokerDist;
  const protectsEntry =
    direction === 'BUY' ? candidate > entryPrice : candidate < entryPrice;
  if (!validBrokerDist || !protectsEntry || candidate <= 0) {
    return { suggestedStop: currentStopLoss, tightened: false };
  }

  const strictlyTighter =
    currentStopLoss === null ||
    !Number.isFinite(currentStopLoss) ||
    (direction === 'BUY'
      ? candidate > currentStopLoss + (tickSize ?? 1e-6) * 0.5
      : candidate < currentStopLoss - (tickSize ?? 1e-6) * 0.5);
  if (!strictlyTighter) {
    return { suggestedStop: currentStopLoss, tightened: false };
  }
  return { suggestedStop: candidate, tightened: true };
}

/**
 * Quantizes partial-close order size to broker step size and rolls tiny remainders (< minDealSize)
 * cleanly into a full position close so dust units are never stranded.
 */
export function quantizePartialCloseSize(params: {
  openSize: number;
  closeFraction: number;
  minDealSize: number;
  sizeIncrement: number;
}): { closeSize: number; effectiveFraction: number; convertedToFullClose: boolean } {
  const { openSize, closeFraction, minDealSize, sizeIncrement } = params;
  const step = Math.max(1e-6, sizeIncrement || minDealSize || 0.01);
  const safeMin = Math.max(step, minDealSize || step);
  if (openSize <= safeMin) {
    return { closeSize: openSize, effectiveFraction: 1, convertedToFullClose: true };
  }

  const clampedFrac = Math.min(1, Math.max(0.1, closeFraction));
  const targetRaw = openSize * clampedFrac;
  const quantized = floorToDealStep(targetRaw, step, openSize);
  const remainder = Number((openSize - quantized).toFixed(6));

  if (quantized < safeMin || remainder < safeMin || clampedFrac >= 0.99) {
    return { closeSize: openSize, effectiveFraction: 1, convertedToFullClose: true };
  }

  return {
    closeSize: quantized,
    effectiveFraction: Number((quantized / openSize).toFixed(3)),
    convertedToFullClose: false,
  };
}

export interface CompetingAlternativeInput {
  epic: string;
  expectedValueR: number;
  netExpectedValueAfterSwitchR?: number;
  spreadCostR?: number;
  marginRequired?: number;
  feasibleAfterCosts?: boolean;
  correlationPenaltyR?: number;
}

/**
 * Evaluates an open position at time t across Price Action, Performance Telemetry (MFE/MAE),
 * Honest Heuristic EV_hold, and Cost-Adjusted Opportunity Cost to emit one of 8 adaptive actions:
 * HOLD | PROTECT_PROFIT | TRAIL_STOP | PARTIAL_CLOSE | EARLY_EXIT | STRUCTURAL_EXIT | OPPORTUNITY_ROTATION | EMERGENCY_EXIT.
 */
export function evaluateActivePositionDecision(params: {
  position: Position;
  instrument: Instrument;
  quote: MarketQuote | undefined;
  candles: Candle[];
  higherTfCandles?: Candle[];
  bestAlternative?: CompetingAlternativeInput | null;
  partialAlreadyTaken?: boolean;
  holdingBars?: number;
  marginLevelPct?: number | null;
  marginWarningThresholdPct?: number;
}): ActiveTradeDecision {
  const {
    position,
    instrument,
    quote,
    candles,
    higherTfCandles,
    bestAlternative,
    partialAlreadyTaken = false,
    holdingBars,
    marginLevelPct,
    marginWarningThresholdPct = 120,
  } = params;
  const nowIso = new Date().toISOString();
  const sorted = [...candles].sort(
    (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
  );
  const completedIdx = Math.max(0, sorted.length - 2);
  const closes = sorted.map((c) => c.closeBid);
  const emaFast = computeEMA(closes, 12);
  const emaSlow = computeEMA(closes, 36);
  const atrSeries = computeATR(sorted, 14);
  const smaSeries = computeSMA(closes, 20);
  const stdSeries = computeStdDev(closes, 20);
  const reg = classifyRegimeAtIndex(
    sorted,
    emaFast,
    emaSlow,
    atrSeries,
    smaSeries,
    stdSeries,
    completedIdx
  );

  const lastClose = sorted[completedIdx]?.closeBid ?? position.currentBid ?? position.entryPrice;
  const atr14 =
    atrSeries[completedIdx] ?? Math.max(lastClose * 0.005, instrument.spec.tickSize || 0.0001);
  const micro = extractCandlestickMicrostructure(sorted, quote, atr14, completedIdx);
  const prevMicro =
    completedIdx >= 2 ? extractCandlestickMicrostructure(sorted, quote, atr14, completedIdx - 1) : null;
  const spec = getAssetClassActiveSpec(instrument.assetClass);

  // Support / resistance reaction & failed breakout detection over prior 20 completed bars
  let rangeHigh = -Infinity;
  let rangeLow = Infinity;
  const srStart = Math.max(0, completedIdx - 20);
  for (let k = srStart; k < completedIdx; k++) {
    rangeHigh = Math.max(rangeHigh, sorted[k].highBid);
    rangeLow = Math.min(rangeLow, sorted[k].lowBid);
  }
  const nearResistance = Number.isFinite(rangeHigh) && lastClose >= rangeHigh - atr14 * 0.2;
  const nearSupport = Number.isFinite(rangeLow) && lastClose <= rangeLow + atr14 * 0.2;
  const momentumAcceleration = prevMicro ? micro.momentumScore - prevMicro.momentumScore : 0;

  let higherTfTrend: 'UP' | 'DOWN' | 'FLAT' | 'UNAVAILABLE' = 'UNAVAILABLE';
  if (higherTfCandles && higherTfCandles.length >= 25) {
    const hSorted = [...higherTfCandles].sort(
      (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
    );
    const hCloses = hSorted.map((c) => c.closeBid);
    const hFast = computeEMA(hCloses, 12);
    const hSlow = computeEMA(hCloses, 36);
    const hAtr = computeATR(hSorted, 14);
    const hIdx = hSorted.length - 2;
    const hf = hFast[hIdx];
    const hs = hSlow[hIdx];
    const ha = hAtr[hIdx] ?? 1;
    if (hf !== null && hs !== null && ha > 0) {
      const diff = (hf - hs) / ha;
      higherTfTrend = diff > 0.3 ? 'UP' : diff < -0.3 ? 'DOWN' : 'FLAT';
    }
  }

  const markPrice =
    position.direction === 'BUY'
      ? quote?.bid ?? position.currentBid ?? lastClose
      : quote?.ask ?? position.currentAsk ?? lastClose;

  updatePositionExcursionTelemetry(position, markPrice);

  const slOnRiskSide =
    position.stopLoss !== null &&
    Number.isFinite(position.stopLoss) &&
    (position.direction === 'BUY'
      ? position.stopLoss < position.entryPrice
      : position.stopLoss > position.entryPrice);
  const riskUnit = slOnRiskSide
    ? Math.max(atr14 * 0.6, Math.abs(position.entryPrice - (position.stopLoss as number)))
    : atr14 * spec.atrTrailMultiplier;

  const directionalPnlDist =
    position.direction === 'BUY'
      ? markPrice - position.entryPrice
      : position.entryPrice - markPrice;
  const unrealizedR = Number((directionalPnlDist / Math.max(riskUnit, 1e-8)).toFixed(2));
  const mfeR = Number((position.mfeR ?? Math.max(0, unrealizedR)).toFixed(2));
  const maeR = Number((position.maeR ?? Math.max(0, -unrealizedR)).toFixed(2));
  const profitGivebackR = Number(Math.max(0, mfeR - unrealizedR).toFixed(2));

  const targetDist =
    position.takeProfit !== null && Number.isFinite(position.takeProfit)
      ? Math.abs(position.takeProfit - position.entryPrice)
      : riskUnit * 2.1;
  const targetR = Math.max(0.8, targetDist / Math.max(riskUnit, 1e-8));

  const openedMs = Date.parse(position.openedAt);
  const timeInPositionMinutes = Number.isFinite(openedMs)
    ? Math.max(1, Math.round(Math.max(0, Date.now() - openedMs) / 60_000))
    : 15;
  const estimatedBarsHeld =
    typeof holdingBars === 'number'
      ? holdingBars
      : Math.max(1, Math.round(timeInPositionMinutes / 15));

  // Align directional candlestick, velocity, and higher-TF score with position side
  const dirSign = position.direction === 'BUY' ? 1 : -1;
  const candleBiasAligned = (micro.momentumScore / 100) * dirSign;
  const accelAligned = (momentumAcceleration / 100) * dirSign;
  const htfOpposing =
    (position.direction === 'BUY' && higherTfTrend === 'DOWN') ||
    (position.direction === 'SELL' && higherTfTrend === 'UP');
  const htfAligned =
    (position.direction === 'BUY' && higherTfTrend === 'UP') ||
    (position.direction === 'SELL' && higherTfTrend === 'DOWN');

  const regimeAligned =
    (position.direction === 'BUY' &&
      (reg.regime === 'TRENDING_UP' ||
        (reg.regime === 'BREAKOUT' && (emaFast[completedIdx] ?? 0) >= (emaSlow[completedIdx] ?? 0)))) ||
    (position.direction === 'SELL' &&
      (reg.regime === 'TRENDING_DOWN' ||
        (reg.regime === 'BREAKOUT' && (emaFast[completedIdx] ?? 0) <= (emaSlow[completedIdx] ?? 0))));
  const regimeOpposing =
    (position.direction === 'BUY' && reg.regime === 'TRENDING_DOWN') ||
    (position.direction === 'SELL' && reg.regime === 'TRENDING_UP');

  const opposingAbsorption =
    (position.direction === 'BUY' &&
      (micro.battleVerdict === 'SELLER_ABSORPTION' ||
        micro.liquiditySweep === 'BEAR_SWEEP_REJECT' ||
        (nearResistance && candleBiasAligned < -0.15))) ||
    (position.direction === 'SELL' &&
      (micro.battleVerdict === 'BUYER_ABSORPTION' ||
        micro.liquiditySweep === 'BULL_SWEEP_REJECT' ||
        (nearSupport && candleBiasAligned < -0.15)));

  const alignedAbsorption =
    (position.direction === 'BUY' &&
      (micro.battleVerdict === 'BUYER_ABSORPTION' ||
        micro.liquiditySweep === 'BULL_SWEEP_REJECT')) ||
    (position.direction === 'SELL' &&
      (micro.battleVerdict === 'SELLER_ABSORPTION' ||
        micro.liquiditySweep === 'BEAR_SWEEP_REJECT'));

  // Heuristic conditional estimates (explicitly tagged HEURISTIC_ESTIMATE, not calibrated probabilities)
  const progressRatio = Math.min(1, Math.max(-0.8, unrealizedR / Math.max(targetR, 1)));
  let probTargetHit =
    0.44 +
    progressRatio * 0.16 +
    candleBiasAligned * 0.14 +
    Math.max(-0.06, Math.min(0.06, accelAligned * 0.08)) +
    (regimeAligned ? 0.08 : regimeOpposing ? -0.16 : 0) +
    (htfAligned ? 0.05 : htfOpposing ? -0.1 : 0) +
    (alignedAbsorption ? 0.06 : opposingAbsorption ? -0.14 : 0);
  probTargetHit = Number(Math.min(0.9, Math.max(0.08, probTargetHit)).toFixed(3));

  let probStopHit =
    0.34 -
    progressRatio * 0.12 -
    candleBiasAligned * 0.12 -
    Math.max(-0.05, Math.min(0.05, accelAligned * 0.06)) +
    (regimeOpposing ? 0.18 : regimeAligned ? -0.06 : 0) +
    (htfOpposing ? 0.08 : 0) +
    (opposingAbsorption ? 0.14 : 0);
  probStopHit = Number(
    Math.min(0.95 - probTargetHit, Math.max(0.05, probStopHit)).toFixed(3)
  );

  const spread = quote?.spread ?? Math.max(0, position.currentAsk - position.currentBid);
  const spreadToAtrPct = atr14 > 0 ? Number(((spread / atr14) * 100).toFixed(1)) : 0;

  const trailCalc = computeRatchetedTrailingStop({
    direction: position.direction,
    markPrice,
    atr14,
    currentStopLoss: position.stopLoss,
    assetClass: instrument.assetClass,
    tickSize: instrument.spec.tickSize,
    minStopDistancePct: instrument.spec.minStopDistancePct,
  });

  const protectCalc = computeProfitProtectStop({
    direction: position.direction,
    entryPrice: position.entryPrice,
    markPrice,
    spread,
    unrealizedR,
    riskUnit,
    currentStopLoss: position.stopLoss,
    tickSize: instrument.spec.tickSize,
    minStopDistancePct: instrument.spec.minStopDistancePct,
  });

  const managedStopForEv =
    unrealizedR >= spec.minProfitForTrailingR && trailCalc.tightened && trailCalc.suggestedStop !== null
      ? trailCalc.suggestedStop
      : (unrealizedR >= 0.65 || (mfeR >= 0.9 && unrealizedR >= 0.35)) &&
        protectCalc.tightened &&
        protectCalc.suggestedStop !== null
      ? protectCalc.suggestedStop
      : position.stopLoss;

  const remainingTargetR = Number(Math.max(0.15, targetR - Math.max(0, unrealizedR)).toFixed(3));
  const downsideRiskR = Number(
    (managedStopForEv !== null
      ? Math.max(0.08, Math.abs(markPrice - managedStopForEv) / Math.max(riskUnit, 1e-8))
      : 1.0
    ).toFixed(3)
  );
  const spreadDragR =
    riskUnit > 0 ? (spread / riskUnit) * 0.55 : 0.05;
  const overnightFeePct = Math.abs(
    position.direction === 'BUY'
      ? instrument.spec.overnightFeeLongPct ?? 0
      : instrument.spec.overnightFeeShortPct ?? 0
  );
  const holdDays = timeInPositionMinutes / 1440;
  const financingDragR =
    riskUnit > 0 && markPrice > 0
      ? Math.min(0.15, ((overnightFeePct / 100) * markPrice * Math.max(0.25, holdDays)) / riskUnit)
      : 0;
  const slippageAndHoldDragR = Math.min(0.12, estimatedBarsHeld * 0.004) + financingDragR;
  const remainingCostR = Number((spreadDragR + slippageAndHoldDragR).toFixed(3));

  const expectedValueHoldR = Number(
    (
      probTargetHit * remainingTargetR -
      probStopHit * downsideRiskR -
      remainingCostR
    ).toFixed(3)
  );

  // Cost- & feasibility-adjusted competing alternative evaluation
  const exitSwitchPenaltyR = Number((spreadDragR + 0.06).toFixed(3));
  const altFeasible =
    bestAlternative &&
    bestAlternative.epic !== position.brokerEpic &&
    bestAlternative.feasibleAfterCosts !== false;
  const bestAlternativeEpic = altFeasible ? bestAlternative!.epic : null;
  const rawAltEv = bestAlternativeEpic
    ? bestAlternative!.netExpectedValueAfterSwitchR ??
      bestAlternative!.expectedValueR - exitSwitchPenaltyR - (bestAlternative!.correlationPenaltyR ?? 0)
    : 0;
  const bestAlternativeEvR = bestAlternativeEpic
    ? Number(Math.max(0, rawAltEv).toFixed(3))
    : 0;
  const opportunityCostR = Number(
    Math.max(0, bestAlternativeEvR - Math.max(0, expectedValueHoldR)).toFixed(3)
  );

  const partialQuant = quantizePartialCloseSize({
    openSize: position.size,
    closeFraction:
      spec.defaultCloseFraction + (opposingAbsorption ? 0.15 : 0),
    minDealSize: instrument.spec.minDealSize,
    sizeIncrement: instrument.spec.sizeIncrement,
  });

  let action: ActiveTradeAction = 'HOLD';
  let suggestedStopLevel: number | null = position.stopLoss;
  let suggestedCloseFraction = 0;
  let suggestedCloseSize: number | null = null;
  let rationale = `Structure aligned (${micro.battleVerdict}); holding at ${unrealizedR >= 0 ? '+' : ''}${unrealizedR}R (MFE +${mfeR}R, heuristic EV ${expectedValueHoldR >= 0 ? '+' : ''}${expectedValueHoldR}R).`;

  const criticalMarginBreach =
    typeof marginLevelPct === 'number' &&
    Number.isFinite(marginLevelPct) &&
    marginLevelPct < Math.max(85, marginWarningThresholdPct * 0.8);
  const extremeSpreadShock = spreadToAtrPct >= Math.max(55, spec.maxSpreadToAtr * 180);
  const emergencyTrigger = criticalMarginBreach || (extremeSpreadShock && unrealizedR < 0.25);

  const structuralInvalidation =
    regimeOpposing &&
    (opposingAbsorption || candleBiasAligned <= -0.35 || htfOpposing) &&
    expectedValueHoldR < -0.06 &&
    unrealizedR < 0.3;

  const opportunityRotationSignal =
    bestAlternativeEpic !== null &&
    (unrealizedR >= 0.55 || (mfeR >= 0.95 && profitGivebackR >= 0.35 && unrealizedR > 0.1)) &&
    opportunityCostR >= spec.oppCostSwitchThresholdR &&
    bestAlternativeEvR > expectedValueHoldR + spec.oppCostSwitchThresholdR * 0.9;

  const earlyExitSignal =
    ((unrealizedR >= 0.65 &&
      ((opposingAbsorption && expectedValueHoldR <= 0.06) ||
        expectedValueHoldR <= -0.02 ||
        (htfOpposing && candleBiasAligned <= -0.25 && expectedValueHoldR <= 0.08))) ||
      (mfeR >= 1.25 && profitGivebackR >= 0.75 && unrealizedR >= 0.2 && candleBiasAligned <= -0.2));

  const partialCloseSignal =
    !partialAlreadyTaken &&
    !partialQuant.convertedToFullClose &&
    unrealizedR >= 1.15 &&
    (opposingAbsorption || candleBiasAligned < 0.15 || unrealizedR >= targetR * 0.65);

  const trailStopSignal =
    unrealizedR >= spec.minProfitForTrailingR &&
    trailCalc.tightened &&
    trailCalc.suggestedStop !== null;

  const protectProfitSignal =
    (unrealizedR >= 0.65 || (mfeR >= 0.9 && unrealizedR >= 0.35)) &&
    protectCalc.tightened &&
    protectCalc.suggestedStop !== null;

  if (emergencyTrigger) {
    action = 'EMERGENCY_EXIT';
    suggestedCloseFraction = 1.0;
    suggestedCloseSize = position.size;
    rationale = criticalMarginBreach
      ? `Emergency exit: account margin level ${marginLevelPct?.toFixed(1)}% breached critical floor.`
      : `Emergency exit: spread-to-ATR spiked to ${spreadToAtrPct}% under adverse exposure.`;
  } else if (structuralInvalidation) {
    action = 'STRUCTURAL_EXIT';
    suggestedCloseFraction = 1.0;
    suggestedCloseSize = position.size;
    rationale = `Structural exit: regime flipped (${reg.regime}${htfOpposing ? `, HTF ${higherTfTrend}` : ''}) with ${micro.battleVerdict} and negative heuristic EV (${expectedValueHoldR}R).`;
  } else if (opportunityRotationSignal) {
    action = 'OPPORTUNITY_ROTATION';
    suggestedCloseFraction = 1.0;
    suggestedCloseSize = position.size;
    rationale = `Opportunity rotation at +${unrealizedR}R: ${bestAlternativeEpic} offers +${bestAlternativeEvR}R net of switching costs vs current hold EV ${expectedValueHoldR}R (opp. cost ${opportunityCostR}R).`;
  } else if (earlyExitSignal) {
    action = 'EARLY_EXIT';
    suggestedCloseFraction = 1.0;
    suggestedCloseSize = position.size;
    rationale = `Early exit at +${unrealizedR}R (MFE +${mfeR}R): locking gain as momentum decelerated (${micro.battleVerdict}, heuristic hold EV ${expectedValueHoldR}R).`;
  } else if (partialCloseSignal) {
    action = 'PARTIAL_CLOSE';
    suggestedCloseFraction = partialQuant.effectiveFraction;
    suggestedCloseSize = partialQuant.closeSize;
    if (trailCalc.tightened && trailCalc.suggestedStop !== null) {
      suggestedStopLevel = trailCalc.suggestedStop;
    } else if (protectCalc.tightened && protectCalc.suggestedStop !== null) {
      suggestedStopLevel = protectCalc.suggestedStop;
    }
    rationale = `Scaling out ${Math.round(partialQuant.effectiveFraction * 100)}% (${partialQuant.closeSize} units) at +${unrealizedR}R while locking protection on runner.`;
  } else if (trailStopSignal) {
    action = 'TRAIL_STOP';
    suggestedStopLevel = trailCalc.suggestedStop;
    rationale = `Ratcheting ${instrument.assetClass} ATR(${spec.atrTrailMultiplier}x) trailing stop to ${trailCalc.suggestedStop} at +${unrealizedR}R profit.`;
  } else if (protectProfitSignal) {
    action = 'PROTECT_PROFIT';
    suggestedStopLevel = protectCalc.suggestedStop;
    rationale = `Protecting profit (+${unrealizedR}R / MFE +${mfeR}R): moving SL to ${protectCalc.suggestedStop} above/beyond entry cost buffer.`;
  }

  return {
    decisionId: `atd-${crypto.randomBytes(4).toString('hex')}`,
    positionId: position.positionId,
    dealId: position.dealId,
    environment: position.environment,
    brokerEpic: position.brokerEpic,
    assetClass: instrument.assetClass,
    direction: position.direction,
    action,
    executed: false,
    probTargetHit,
    probStopHit,
    estimateBasis: 'HEURISTIC_ESTIMATE',
    calibrationNote:
      'P(TP)/P(SL) and EV_hold are uncalibrated heuristic microstructure estimates, not empirically calibrated probabilities.',
    unrealizedR,
    mfeR,
    maeR,
    remainingTargetR,
    downsideRiskR,
    remainingCostR,
    realizedPartialPnl: Number((position.realizedPartialPnl ?? 0).toFixed(2)),
    marginUsed: position.marginUsed,
    holdingBars: estimatedBarsHeld,
    timeInPositionMinutes,
    spreadToAtrPct,
    higherTfTrend,
    regime: reg.regime,
    expectedValueHoldR,
    bestAlternativeEpic,
    bestAlternativeEvR,
    opportunityCostR,
    suggestedStopLevel,
    suggestedCloseFraction,
    suggestedCloseSize,
    microstructureVerdict: micro.battleVerdict,
    rationale,
    evaluatedAt: nowIso,
  };
}

/**
 * Evaluates rolling strategy execution health and drift from real OMS/broker records.
 * Never fabricates trade history when no live trades have closed.
 */
export function computeStrategyHealth(state: PersistedState): StrategyHealthRecord[] {
  const nowIso = new Date().toISOString();
  const env = state.activeEnvironment;

  return state.strategies.map((strat) => {
    const stratClosed = state.positions.filter(
      (p) => p.environment === env && p.status === 'CLOSED' && p.strategyId === strat.strategyId
    );
    const stratOrders = state.orders.filter(
      (o) => o.environment === env && o.strategyId === strat.strategyId
    );

    if (stratClosed.length === 0) {
      const blockedSignals = state.signals.filter(
        (s) => s.strategyId === strat.strategyId && s.status === 'RISK_BLOCKED'
      ).length;
      return {
        strategyId: strat.strategyId,
        rollingWinRatePct: 0,
        rollingExpectancyR: 0,
        consecutiveLosses: 0,
        driftStatus: strat.requiresMultiVenue
          ? 'PAUSED'
          : blockedSignals >= 3
          ? 'WARNING'
          : 'NOMINAL',
        note: strat.requiresMultiVenue
          ? 'Gated on single-broker Capital.com feed (requires dual venue)'
          : stratOrders.length === 0
          ? 'No closed live trades yet in current environment; baseline nominal'
          : `${stratOrders.length} live order(s) tracked; awaiting closed trade sample`,
        updatedAt: nowIso,
      };
    }

    const recent = stratClosed.slice(0, 20);
    const wins = recent.filter((p) => (p.realizedPnl ?? 0) > 0);
    const winRate = (wins.length / recent.length) * 100;
    const totalPnl = recent.reduce((a, p) => a + (p.realizedPnl ?? 0), 0);
    const avgRiskUnit =
      recent.reduce((a, p) => {
        const stopDist = p.stopLoss ? Math.abs(p.entryPrice - p.stopLoss) : p.entryPrice * 0.006;
        return a + Math.max(1, stopDist * p.size);
      }, 0) / recent.length;
    const expectancyR = avgRiskUnit > 0 ? totalPnl / recent.length / avgRiskUnit : 0;

    let consecutiveLosses = 0;
    for (const p of recent) {
      if ((p.realizedPnl ?? 0) <= 0) consecutiveLosses++;
      else break;
    }

    let driftStatus: StrategyHealthRecord['driftStatus'] = 'NOMINAL';
    let note = `${recent.length} closed trades · Win rate ${winRate.toFixed(1)}% · Expectancy ${expectancyR.toFixed(2)}R`;
    if (consecutiveLosses >= 5 || expectancyR < -0.5) {
      driftStatus = 'PAUSED';
      note = `Drift alert: ${consecutiveLosses} consecutive losses / negative expectancy (${expectancyR.toFixed(2)}R) — pause & re-certify recommended`;
    } else if (consecutiveLosses >= 3 || (recent.length >= 6 && winRate < 35)) {
      driftStatus = 'THROTTLED';
      note = `Drawdown throttle: ${consecutiveLosses} consecutive losses — reduce risk sizing by 50%`;
    } else if (expectancyR < 0) {
      driftStatus = 'WARNING';
      note = `Mild negative rolling expectancy (${expectancyR.toFixed(2)}R) — monitor regime alignment`;
    }

    return {
      strategyId: strat.strategyId,
      rollingWinRatePct: Number(winRate.toFixed(1)),
      rollingExpectancyR: Number(expectancyR.toFixed(2)),
      consecutiveLosses,
      driftStatus,
      note,
      updatedAt: nowIso,
    };
  });
}

/**
 * Atheer AI Adaptive Trading Intelligence Engine (ATIE)
 * Distributed multi-agent analysis pipeline strictly grounded in authentic Capital.com data.
 * Never submits orders directly; outputs must route through RiskAndOmsEngine.evaluatePreflight.
 */
export function runAtieAnalysis(params: {
  state: PersistedState;
  environment: BrokerEnvironment;
  instrument: Instrument;
  quote: MarketQuote | undefined;
  allQuotes?: Record<string, MarketQuote>;
  candles: Candle[];
  higherTfCandles?: Candle[];
  resolution: CandleResolution;
  account: BrokerAccount | undefined;
}): AtieAnalysisSnapshot {
  const { state, environment, instrument, quote, allQuotes, candles, higherTfCandles, resolution, account } =
    params;
  const nowIso = new Date().toISOString();
  const sorted = [...candles].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  const completedIdx = Math.max(0, sorted.length - 2);
  const closes = sorted.map((c) => c.closeBid);

  const emaFast = computeEMA(closes, 12);
  const emaSlow = computeEMA(closes, 36);
  const atr = computeATR(sorted, 14);
  const sma = computeSMA(closes, 20);
  const std = computeStdDev(closes, 20);
  const rsi = computeRSI(closes, 14);

  const reg = classifyRegimeAtIndex(sorted, emaFast, emaSlow, atr, sma, std, completedIdx);
  const completedBar = sorted[completedIdx];
  const curAtr = atr[completedIdx] ?? (completedBar ? completedBar.closeBid * 0.005 : 1);
  const ef = emaFast[completedIdx];
  const es = emaSlow[completedIdx];
  const curRsi = rsi[completedIdx] ?? 50;
  const mean = sma[completedIdx] ?? (completedBar?.closeBid ?? 0);
  const sd = std[completedIdx] ?? curAtr;

  const entryBid = quote?.bid ?? completedBar?.closeBid ?? 0;
  const entryAsk = quote?.ask ?? completedBar?.closeAsk ?? entryBid;
  const spread = quote?.spread ?? Math.max(0, entryAsk - entryBid);
  const midPrice = (entryBid + entryAsk) / 2 || 1;
  const atrPct = Number(((curAtr / midPrice) * 100).toFixed(3));
  const spreadToAtrPct = curAtr > 0 ? Number(((spread / curAtr) * 100).toFixed(2)) : 100;

  let higherTfTrend: 'UP' | 'DOWN' | 'FLAT' | 'UNAVAILABLE' = 'UNAVAILABLE';
  if (higherTfCandles && higherTfCandles.length >= 30) {
    const hSorted = [...higherTfCandles].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    const hCloses = hSorted.map((c) => c.closeBid);
    const hFast = computeEMA(hCloses, 12);
    const hSlow = computeEMA(hCloses, 36);
    const hAtr = computeATR(hSorted, 14);
    const hIdx = hSorted.length - 2;
    const hf = hFast[hIdx];
    const hs = hSlow[hIdx];
    const ha = hAtr[hIdx] ?? 1;
    if (hf !== null && hs !== null && ha > 0) {
      const diff = (hf - hs) / ha;
      higherTfTrend = diff > 0.35 ? 'UP' : diff < -0.35 ? 'DOWN' : 'FLAT';
    }
  }

  let primaryBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';
  if (ef !== null && es !== null && curAtr > 0) {
    const sep = (ef - es) / curAtr;
    if (sep > 0.25 && curRsi >= 50) primaryBias = 'BULLISH';
    else if (sep < -0.25 && curRsi <= 50) primaryBias = 'BEARISH';
  }

  const uncertaintyNotes: string[] = [];
  if (sorted.length < 80) {
    uncertaintyNotes.push(`Sample history limited (${sorted.length} bars); regime estimates carry wider confidence intervals.`);
  }
  if (quote?.volumeSemantics === 'VOLUME_UNCLASSIFIED') {
    uncertaintyNotes.push('Capital.com CFD tick volume is VOLUME_UNCLASSIFIED (not centralized Level II order book depth).');
  }
  if (higherTfTrend === 'UNAVAILABLE') {
    uncertaintyNotes.push('Higher-timeframe confirmation candles were unavailable; relying on single-horizon structure.');
  } else if (
    (primaryBias === 'BULLISH' && higherTfTrend === 'DOWN') ||
    (primaryBias === 'BEARISH' && higherTfTrend === 'UP')
  ) {
    uncertaintyNotes.push(`Timeframe conflict: ${resolution} bias is ${primaryBias} while higher timeframe is ${higherTfTrend}.`);
  }
  if (reg.regime === 'TRANSITIONAL_UNCERTAIN') {
    uncertaintyNotes.push('Market sits in a transitional regime with elevated whipsaw risk.');
  }

  const micro = extractCandlestickMicrostructure(sorted, quote, curAtr, completedIdx);

  // Quantitative directional setup scoring across active market regimes + candle microstructure
  let direction: OrderDirection | null = null;
  let score = 0;
  const zScore = sd > 0 && completedBar ? (completedBar.closeBid - mean) / sd : 0;
  const slopeDelta = ef !== null && es !== null && curAtr > 0 ? (ef - es) / curAtr : 0;

  if (reg.regime === 'TRENDING_UP' || (reg.regime === 'BREAKOUT' && primaryBias === 'BULLISH')) {
    if (curRsi >= 42 && curRsi <= 75 && higherTfTrend !== 'DOWN') {
      direction = 'BUY';
      score = curRsi >= 48 ? 76 : 70;
    }
  } else if (reg.regime === 'TRENDING_DOWN' || (reg.regime === 'BREAKOUT' && primaryBias === 'BEARISH')) {
    if (curRsi <= 58 && curRsi >= 25 && higherTfTrend !== 'UP') {
      direction = 'SELL';
      score = curRsi <= 52 ? 76 : 70;
    }
  } else if (reg.regime === 'HIGH_VOLATILITY') {
    if (slopeDelta > 0.35 && curRsi >= 51 && curRsi <= 76 && higherTfTrend !== 'DOWN') {
      direction = 'BUY';
      score = 71;
    } else if (slopeDelta < -0.35 && curRsi <= 49 && curRsi >= 24 && higherTfTrend !== 'UP') {
      direction = 'SELL';
      score = 71;
    }
  } else if (reg.regime === 'RANGE_BOUND' || reg.regime === 'LOW_VOLATILITY') {
    if (zScore <= -1.35 && curRsi <= 45) {
      direction = 'BUY';
      score = 69;
    } else if (zScore >= 1.35 && curRsi >= 55) {
      direction = 'SELL';
      score = 69;
    } else if (reg.regime === 'LOW_VOLATILITY' && slopeDelta > 0.5 && curRsi >= 53 && higherTfTrend !== 'DOWN') {
      direction = 'BUY';
      score = 66;
    } else if (reg.regime === 'LOW_VOLATILITY' && slopeDelta < -0.5 && curRsi <= 47 && higherTfTrend !== 'UP') {
      direction = 'SELL';
      score = 66;
    }
  } else if (reg.regime === 'TRANSITIONAL_UNCERTAIN') {
    if (slopeDelta > 0.55 && curRsi >= 54 && curRsi <= 72 && higherTfTrend !== 'DOWN') {
      direction = 'BUY';
      score = 67;
    } else if (slopeDelta < -0.55 && curRsi <= 46 && curRsi >= 28 && higherTfTrend !== 'UP') {
      direction = 'SELL';
      score = 67;
    }
  }

  // Microstructure confirmation adjustment (reward aligned absorption/dominance, penalize liquidity traps)
  if (direction === 'BUY') {
    if (micro.battleVerdict === 'BUYER_ABSORPTION' || micro.battleVerdict === 'BUYER_DOMINANCE') {
      score = Math.min(94, score + 6);
    } else if (micro.liquiditySweep === 'BEAR_SWEEP_REJECT' || micro.battleVerdict === 'SELLER_ABSORPTION') {
      score = Math.max(40, score - 12);
    }
  } else if (direction === 'SELL') {
    if (micro.battleVerdict === 'SELLER_ABSORPTION' || micro.battleVerdict === 'SELLER_DOMINANCE') {
      score = Math.min(94, score + 6);
    } else if (micro.liquiditySweep === 'BULL_SWEEP_REJECT' || micro.battleVerdict === 'BUYER_ABSORPTION') {
      score = Math.max(40, score - 12);
    }
  }

  // Candidate Entry, SL, TP, R:R, and Cost-Adjusted Expected Value
  const dec = priceDecimals(midPrice);
  const stopMult = reg.regime === 'HIGH_VOLATILITY' ? 2.2 : 1.7;
  const tpRMult = reg.regime === 'RANGE_BOUND' ? 1.9 : 2.2;
  const stopDist = Math.max(curAtr * stopMult, midPrice * (instrument.spec.minStopDistancePct / 100));

  let candidateEntry = direction === 'SELL' ? entryBid : entryAsk;
  let candidateSl =
    direction === 'SELL' ? candidateEntry + stopDist : candidateEntry - stopDist;
  let candidateTp =
    direction === 'SELL'
      ? candidateEntry - stopDist * tpRMult
      : candidateEntry + stopDist * tpRMult;
  candidateEntry = Number(candidateEntry.toFixed(dec));
  candidateSl = Number(candidateSl.toFixed(dec));
  candidateTp = Number(candidateTp.toFixed(dec));

  const rrRatio = stopDist > 0 ? Number(((Math.abs(candidateTp - candidateEntry)) / stopDist).toFixed(2)) : 0;
  // Conservative estimated probability of reaching TP vs SL based on regime & trend alignment
  const estWinProb =
    direction && reg.regime !== 'TRANSITIONAL_UNCERTAIN'
      ? Math.min(0.56, 0.43 + (reg.confidencePct - 50) * 0.002)
      : direction
      ? 0.43
      : 0.35;
  const spreadDragR = stopDist > 0 ? spread / stopDist : 0.5;
  const slippageDragR = 0.08;
  const evNetCostR = Number(
    (estWinProb * rrRatio - (1 - estWinProb) * 1.0 - spreadDragR - slippageDragR).toFixed(2)
  );

  // Portfolio & Risk Analysis (aligned with Central Risk Authority ceilings)
  const policy = state.riskPolicy[environment];
  const equity = account?.equity ?? 0;
  const envAcc = state.accounts.find((a) => a.environment === environment);
  const hasMultiSubs = (envAcc?.subAccounts?.length ?? 0) > 1;
  const openOnEnv = state.positions.filter(
    (p) =>
      p.environment === environment &&
      p.status === 'OPEN' &&
      (!hasMultiSubs || !account || p.accountId === account.accountId)
  );
  const openSameEpic = openOnEnv.filter((p) => p.brokerEpic === instrument.brokerEpic);
  const marginReservePct =
    equity > 0 && account ? ((account.availableMargin / equity) * 100) : 0;
  const levInfo = resolveInstrumentLeverage(instrument, state.leverageMargin);
  const {
    brokerLeverageMax: brokerLevMax,
    policyLeverageCap: policyLevCap,
    effectiveLeverage: effectiveLev,
    effectiveMarginFactor,
  } = levInfo;

  const quoteMap = allQuotes ?? (quote ? { [instrument.brokerEpic]: quote } : {});
  const fxRate = getQuoteToAccountRate(instrument.quoteCurrency, account?.currency ?? 'USD', quoteMap);
  const effectiveMaxRiskPct =
    environment === 'LIVE'
      ? Number((policy.maxRiskPerTradePct * Math.min(1, Math.max(0.1, policy.liveSafetyCapMultiplier || 1))).toFixed(3))
      : policy.maxRiskPerTradePct;

  let existingOpenNotional = 0;
  for (const p of openOnEnv) {
    const pInst = state.instruments.find((i) => i.brokerEpic === p.brokerEpic);
    const pRate = getQuoteToAccountRate(pInst?.quoteCurrency ?? 'USD', account?.currency ?? 'USD', quoteMap);
    const pContract = pInst?.spec.contractSize ?? 1;
    existingOpenNotional += (p.currentBid || p.entryPrice) * p.size * pContract * pRate;
  }
  const totalOpenMargin = openOnEnv.reduce((acc, p) => acc + Math.max(0, p.marginUsed), 0);
  const existingClassMargin = openOnEnv
    .filter((p) => {
      const pInst = state.instruments.find((i) => i.brokerEpic === p.brokerEpic);
      return (
        pInst &&
        getAssetClassAllocationBucket(pInst.assetClass) ===
          getAssetClassAllocationBucket(instrument.assetClass)
      );
    })
    .reduce((acc, p) => acc + Math.max(0, p.marginUsed), 0);
  const allocLimit = resolveEffectiveAllocationLimit(
    instrument.assetClass,
    state.capitalAllocation
  );
  const existingAllocMargin =
    allocLimit.mode === 'FLEXIBLE_POOL' ? totalOpenMargin : existingClassMargin;
  const assetClassBudgetPct = allocLimit.limitPct;

  const sizingResult = computeMaxCompliantOrderSize({
    equity,
    availableMargin: account?.connected ? account.availableMargin : equity,
    usedMargin: account?.connected ? Math.max(0, account.usedMargin) : 0,
    executablePrice: candidateEntry,
    contractSize: instrument.spec.contractSize,
    quoteToAccountRate: fxRate,
    stopDistance: stopDist,
    spreadPerUnit: spread,
    includeSpreadInRisk: false,
    effectiveMaxRiskPerTradePct: effectiveMaxRiskPct,
    effectiveMarginFactor,
    maxPortfolioExposurePct: policy.maxPortfolioExposurePct,
    marginReserveMinPct: policy.marginReserveMinPct,
    existingOpenNotional,
    assetClassBudgetPct,
    existingClassMargin: existingAllocMargin,
    sizeIncrement: instrument.spec.sizeIncrement || instrument.spec.minDealSize || 0.01,
    maxDealSize: instrument.spec.maxDealSize,
  });
  const suggestedSize = sizingResult.recommendedSize;
  const meetsMinDealSize = suggestedSize >= instrument.spec.minDealSize;
  const estNotionalCash = candidateEntry * suggestedSize * instrument.spec.contractSize * fxRate;
  const estMarginCash = estNotionalCash * effectiveMarginFactor;
  const currentUsedMargin = Math.max(0, account?.usedMargin ?? 0);
  const postReservePct =
    equity > 0 ? (((equity - (currentUsedMargin + estMarginCash)) / equity) * 100) : 0;
  const postExposurePct =
    equity > 0 ? (((existingOpenNotional + estNotionalCash) / equity) * 100) : 0;
  const postClassMarginPct =
    equity > 0 ? (((existingAllocMargin + estMarginCash) / equity) * 100) : 0;
  const currentExposurePct = equity > 0 ? (existingOpenNotional / equity) * 100 : 0;

  // 12-Point Opportunity Evaluation Checklist
  const quoteAgeMs = quote ? Date.now() - Date.parse(quote.ingestedAt) : Infinity;
  const checklist: AtieOpportunityCheck[] = [
    {
      step: 1,
      name: 'Broker Data & Quote Integrity',
      status: quote && quote.quality === 'VALID' && quoteAgeMs <= policy.maxQuoteAgeMs && sorted.length >= 60 ? 'PASS' : 'FAIL',
      detail: quote ? `${quote.source} · ${sorted.length} bars · age ${Math.round(quoteAgeMs)}ms` : 'Live broker quote missing',
    },
    {
      step: 2,
      name: 'Market Dealing Status',
      status: instrument.marketStatus === 'TRADEABLE' ? 'PASS' : 'FAIL',
      detail: `${instrument.brokerEpic} status: ${instrument.marketStatus}`,
    },
    {
      step: 3,
      name: 'Market Regime Clarity',
      status:
        reg.regime === 'TRANSITIONAL_UNCERTAIN'
          ? direction
            ? 'WARN'
            : 'FAIL'
          : reg.confidencePct >= 60
          ? 'PASS'
          : 'WARN',
      detail: `${reg.regime} (${reg.confidencePct}% confidence)`,
    },
    {
      step: 4,
      name: 'Higher-Timeframe Alignment',
      status:
        higherTfTrend === 'UNAVAILABLE'
          ? 'WARN'
          : (direction === 'BUY' && higherTfTrend === 'DOWN') ||
            (direction === 'SELL' && higherTfTrend === 'UP')
          ? 'FAIL'
          : 'PASS',
      detail: `Primary ${primaryBias} vs Higher-TF ${higherTfTrend}`,
    },
    {
      step: 5,
      name: 'Spread-to-ATR Cost Efficiency',
      status: spreadToAtrPct <= 22 ? 'PASS' : spreadToAtrPct <= 35 ? 'WARN' : 'FAIL',
      detail: `Spread is ${spreadToAtrPct}% of 14-bar ATR (threshold <= 35%)`,
    },
    {
      step: 6,
      name: 'Directional Setup Signal',
      status: direction ? 'PASS' : 'FAIL',
      detail: direction ? `${direction} setup identified (Z=${zScore.toFixed(2)}, RSI=${curRsi.toFixed(1)})` : 'No asymmetric directional edge at current completed bar',
    },
    {
      step: 7,
      name: 'Asymmetric Reward-to-Risk (>= 1.5R)',
      status: direction && rrRatio >= 1.5 ? 'PASS' : 'FAIL',
      detail: direction ? `${rrRatio}R target (${candidateSl} SL / ${candidateTp} TP)` : 'No active proposal',
    },
    {
      step: 8,
      name: 'Net Expected Value After Friction',
      status: direction && evNetCostR > 0.02 ? 'PASS' : 'FAIL',
      detail: `Est. net EV ${evNetCostR >= 0 ? '+' : ''}${evNetCostR}R (spread drag ${spreadDragR.toFixed(2)}R)`,
    },
    {
      step: 9,
      name: 'Portfolio Exposure & Position Limits',
      status:
        openOnEnv.length >= policy.maxConcurrentPositions ||
        currentExposurePct >= policy.maxPortfolioExposurePct
          ? 'FAIL'
          : openSameEpic.length > 0
          ? 'WARN'
          : 'PASS',
      detail:
        openOnEnv.length >= policy.maxConcurrentPositions
          ? `Concurrent limit reached (${openOnEnv.length}/${policy.maxConcurrentPositions} open)`
          : currentExposurePct >= policy.maxPortfolioExposurePct
          ? `Portfolio exposure ${currentExposurePct.toFixed(1)}% already at ${policy.maxPortfolioExposurePct}% policy cap`
          : openSameEpic.length > 0
          ? `${openSameEpic.length} existing open position(s) on ${instrument.brokerEpic}`
          : `Exposure ${postExposurePct.toFixed(1)}%/${policy.maxPortfolioExposurePct}% · Positions ${openOnEnv.length}/${policy.maxConcurrentPositions}`,
    },
    {
      step: 10,
      name: 'Margin Reserve, Sizing & Leverage Cap',
      status:
        !account?.connected
          ? 'FAIL'
          : meetsMinDealSize &&
            estMarginCash <= account.availableMargin &&
            postReservePct >= policy.marginReserveMinPct &&
            postExposurePct <= policy.maxPortfolioExposurePct &&
            postClassMarginPct <= assetClassBudgetPct
          ? 'PASS'
          : 'FAIL',
      detail: !account?.connected
        ? `${environment} account disconnected`
        : !meetsMinDealSize
        ? `Max compliant size (${suggestedSize}) below broker min deal size (${instrument.spec.minDealSize}) — bound by ${sizingResult.bindingConstraint}`
        : `Size ${suggestedSize} (${sizingResult.bindingConstraint}) · Eff. ${effectiveLev}x · Reserve ${postReservePct.toFixed(1)}% vs ${policy.marginReserveMinPct}% · ${allocLimit.mode === 'FLEXIBLE_POOL' ? 'Pool' : 'Budget'} ${postClassMarginPct.toFixed(1)}%/${assetClassBudgetPct}%`,
    },
    {
      step: 11,
      name: 'Emergency Control & Live Arming Gate',
      status:
        state.emergency.globalNewEntriesBlocked || (environment === 'LIVE' && !account?.liveArmed)
          ? 'FAIL'
          : 'PASS',
      detail: state.emergency.globalNewEntriesBlocked
        ? 'Emergency entry halt active'
        : environment === 'LIVE' && !account?.liveArmed
        ? 'Live execution disarmed (owner arming required)'
        : `${environment} execution channel open`,
    },
    {
      step: 12,
      name: 'Critical Review Stress Check',
      status: uncertaintyNotes.length <= 2 ? 'PASS' : 'WARN',
      detail:
        uncertaintyNotes.length > 0
          ? uncertaintyNotes[0]
          : 'No unmitigated structural contradiction detected',
    },
  ];

  const anyFail = checklist.some((c) => c.status === 'FAIL');
  const verdict: AtieAnalysisSnapshot['verdict'] =
    !anyFail && direction ? 'ACTIONABLE_PROPOSAL' : 'NO_TRADE_WAIT';

  const failingReasons = checklist.filter((c) => c.status === 'FAIL').map((c) => c.detail);
  const verdictReason =
    verdict === 'ACTIONABLE_PROPOSAL'
      ? `All hard gates satisfied for ${direction} ${suggestedSize} ${instrument.brokerEpic} (${rrRatio}R, est. +${evNetCostR}R net EV, ${postExposurePct.toFixed(1)}%/${policy.maxPortfolioExposurePct}% exposure).`
      : `Capital preservation active — NO_TRADE / WAIT: ${
          failingReasons.join('; ') || 'Edge below threshold.'
        }`;

  const matchingStrategies = state.strategies.filter(
    (s) =>
      !s.requiresMultiVenue &&
      s.compatibility.supportedAssetClasses.includes(instrument.assetClass) &&
      (!s.supportedRegimes || s.supportedRegimes.includes(reg.regime))
  );
  const strategyHealth = computeStrategyHealth(state);
  const throttled = strategyHealth.filter((h) => h.driftStatus === 'THROTTLED' || h.driftStatus === 'PAUSED');

  const agentReports: AtieAgentReport[] = [
    {
      agent: 'MarketAnalysis',
      status: reg.regime === 'TRANSITIONAL_UNCERTAIN' ? 'CAUTION' : 'READY',
      confidencePct: reg.confidencePct,
      headline: `Regime: ${reg.regime} · Bias: ${primaryBias}`,
      findings: [
        reg.rationale,
        `14-bar ATR ${curAtr.toFixed(dec)} (${atrPct}% of price) · ADX proxy ${reg.adxProxy}`,
        `Higher timeframe (${higherTfTrend}) · RSI(14) ${curRsi.toFixed(1)}`,
        `Candle Battle: ${micro.summary}`,
      ],
      dataSources: [`Capital.com ${environment} /prices (${resolution})`],
    },
    {
      agent: 'QuantResearch',
      status: direction ? 'READY' : 'CAUTION',
      confidencePct: direction ? score : 45,
      headline: direction
        ? `Quantitative ${direction} edge detected (${evNetCostR >= 0 ? '+' : ''}${evNetCostR}R net EV)`
        : 'No statistically significant directional edge on completed bar',
      findings: [
        `Mean Z-score ${zScore.toFixed(2)} SD · Spread drag ${spreadDragR.toFixed(2)}R`,
        `Estimated reward/risk ratio: ${rrRatio}R · Micro momentum ${micro.momentumScore}/100`,
      ],
      dataSources: ['Completed-bar OHLC & Candle Anatomy Vectors'],
    },
    {
      agent: 'StrategyEvaluation',
      status: matchingStrategies.length > 0 ? 'READY' : 'CAUTION',
      confidencePct: matchingStrategies.length > 0 ? 78 : 50,
      headline: `${matchingStrategies.length} strategy profile(s) aligned with ${reg.regime} on ${instrument.assetClass}`,
      findings:
        matchingStrategies.length > 0
          ? matchingStrategies.slice(0, 3).map((s) => `${s.name} (${s.strategyId} v${s.version})`)
          : [`No active strategy specializes in ${reg.regime} for ${instrument.assetClass}`],
      dataSources: ['ATHEER Strategy Registry'],
    },
    {
      agent: 'TradingDecisionSupport',
      status: verdict === 'ACTIONABLE_PROPOSAL' ? 'READY' : 'VETO',
      confidencePct: verdict === 'ACTIONABLE_PROPOSAL' ? reg.confidencePct : 85,
      headline: verdict === 'ACTIONABLE_PROPOSAL' ? `Proposal: ${direction} @ ${candidateEntry}` : 'Verdict: NO_TRADE / WAIT',
      findings: [verdictReason],
      dataSources: ['12-Point ATIE Opportunity Checklist'],
    },
    {
      agent: 'PortfolioAnalysis',
      status: openSameEpic.length > 0 ? 'CAUTION' : 'READY',
      confidencePct: 90,
      headline: `${openOnEnv.length} open position(s) · Free margin ${marginReservePct.toFixed(1)}%`,
      findings: [
        openSameEpic.length > 0
          ? `Concentration notice: ${openSameEpic.length} position already open on ${instrument.brokerEpic}`
          : `Zero duplicate exposure on ${instrument.brokerEpic}`,
        `Reserve target floor: ${policy.marginReserveMinPct}%`,
      ],
      dataSources: ['Capital.com /accounts & /positions'],
    },
    {
      agent: 'RiskAnalysis',
      status:
        !account?.connected ||
        !meetsMinDealSize ||
        postReservePct < policy.marginReserveMinPct ||
        postExposurePct > policy.maxPortfolioExposurePct ||
        postClassMarginPct > assetClassBudgetPct ||
        state.emergency.globalNewEntriesBlocked
          ? 'VETO'
          : 'READY',
      confidencePct: 98,
      headline: `Independent Risk Authority · Max ${effectiveMaxRiskPct}%/trade · Eff. ${effectiveLev}x`,
      findings: [
        `Policy leverage cap ${policyLevCap}x vs Broker max ${brokerLevMax}x -> Effective ${effectiveLev}x`,
        `Risk- & exposure-compliant size: ${suggestedSize} units (bound by ${sizingResult.bindingConstraint} · Est. margin $${estMarginCash.toFixed(2)} · Exposure ${postExposurePct.toFixed(1)}%/${policy.maxPortfolioExposurePct}%)`,
      ],
      dataSources: ['Central Risk Policy', 'Capital.com Dealing Rules'],
    },
    {
      agent: 'ExecutionAnalysis',
      status:
        instrument.marketStatus !== 'TRADEABLE' || spreadToAtrPct > 35
          ? 'VETO'
          : spreadToAtrPct > 22
          ? 'CAUTION'
          : 'READY',
      confidencePct: 92,
      headline: `Spread ${spread} (${spreadToAtrPct}% of ATR) · Status ${instrument.marketStatus}`,
      findings: [
        `Contract type ${instrument.contractType} · Min stop distance ${instrument.spec.minStopDistancePct}%`,
        `Order routing strictly via RiskPreflight -> OMS Gateway (duplicate-submit protected)`,
      ],
      dataSources: [`Capital.com /markets/${instrument.brokerEpic}`],
    },
    {
      agent: 'ModelMonitoring',
      status: throttled.length > 0 ? 'CAUTION' : 'READY',
      confidencePct: 86,
      headline:
        throttled.length > 0
          ? `${throttled.length} strategy flagged for drift/throttle`
          : 'All monitored strategies operating within expected parameters',
      findings: strategyHealth.slice(0, 3).map((h) => `${h.strategyId}: ${h.driftStatus} — ${h.note}`),
      dataSources: ['OMS Realized Trade Ledger'],
    },
    {
      agent: 'CriticalReview',
      status: uncertaintyNotes.length > 1 ? 'CAUTION' : 'READY',
      confidencePct: 84,
      headline: `Adversarial Audit · ${uncertaintyNotes.length} uncertainty factor(s) surfaced`,
      findings:
        uncertaintyNotes.length > 0
          ? uncertaintyNotes
          : ['No hidden assumptions detected; stop-loss and cost friction explicitly accounted for.'],
      dataSources: ['Data Provenance & Assumption Audit'],
    },
  ];

  const invalidationConditions = direction
    ? [
        `Hard stop-loss breach at ${candidateSl} (${stopMult}x ATR)`,
        `Regime flip to TRANSITIONAL_UNCERTAIN or opposing EMA crossover`,
        `Bid/Ask spread widens beyond 35% of 14-bar ATR`,
      ]
    : [];

  return {
    analysisId: `atie-${crypto.randomBytes(4).toString('hex')}`,
    generatedAt: nowIso,
    environment,
    epic: instrument.brokerEpic,
    instrumentId: instrument.instrumentId,
    resolution,
    regime: reg.regime,
    regimeConfidencePct: reg.confidencePct,
    regimeRationale: reg.rationale,
    uncertaintyNotes,
    multiTimeframeSummary: {
      primaryBias,
      higherTfTrend,
      atrPct,
      rsi: Number(curRsi.toFixed(1)),
      spreadToAtrPct,
      adxProxy: reg.adxProxy,
    },
    microstructure: micro,
    verdict,
    verdictReason,
    proposal:
      direction && verdict === 'ACTIONABLE_PROPOSAL'
        ? {
            direction,
            orderType: 'MARKET',
            entryPrice: candidateEntry,
            stopLoss: candidateSl,
            takeProfit: candidateTp,
            rewardRiskRatio: rrRatio,
            expectedValueNetCostR: evNetCostR,
            suggestedSize,
            invalidationConditions,
          }
        : null,
    twelvePointChecklist: checklist,
    agentReports,
    strategyHealth,
    dataProvenance: [
      `Market Data: Capital.com ${environment} authentic Bid/Ask & historical bars (${sorted.length} candles)`,
      `Volume Classification: ${quote?.volumeSemantics ?? 'VOLUME_UNCLASSIFIED'}`,
      'Statistical Regime & EV Models: Deterministic quantitative computation (estimates carry uncertainty)',
    ],
  };
}

export interface IntelligenceSkillContext {
  state: PersistedState;
  environment: BrokerEnvironment;
  instrument: Instrument;
  quote: MarketQuote | undefined;
  analysis: AtieAnalysisSnapshot;
}

export interface IntelligenceSkillDefinition {
  skillId: IntelligenceSkillId;
  name: string;
  run(ctx: IntelligenceSkillContext): SkillRunRecord;
}

export const INTELLIGENCE_SKILL_REGISTRY: IntelligenceSkillDefinition[] = [
  {
    skillId: 'MARKET_REGIME_SKILL',
    name: 'Market Regime & Multi-Timeframe Alignment',
    run: ({ analysis }) => {
      const aligned =
        analysis.multiTimeframeSummary.higherTfTrend === 'UNAVAILABLE' ||
        analysis.multiTimeframeSummary.primaryBias === 'NEUTRAL' ||
        (analysis.multiTimeframeSummary.primaryBias === 'BULLISH' &&
          analysis.multiTimeframeSummary.higherTfTrend === 'UP') ||
        (analysis.multiTimeframeSummary.primaryBias === 'BEARISH' &&
          analysis.multiTimeframeSummary.higherTfTrend === 'DOWN');
      const status =
        analysis.regime === 'TRANSITIONAL_UNCERTAIN'
          ? 'WARN'
          : aligned && analysis.regimeConfidencePct >= 60
          ? 'PASS'
          : 'WARN';
      return {
        skillId: 'MARKET_REGIME_SKILL',
        name: 'Market Regime & Multi-Timeframe Alignment',
        status,
        score: analysis.regimeConfidencePct,
        summary: `${analysis.regime} (${analysis.regimeConfidencePct}% conf) · HTF ${analysis.multiTimeframeSummary.higherTfTrend}`,
        metrics: {
          regime: analysis.regime,
          confidencePct: analysis.regimeConfidencePct,
          primaryBias: analysis.multiTimeframeSummary.primaryBias,
          higherTfTrend: analysis.multiTimeframeSummary.higherTfTrend,
          adxProxy: analysis.multiTimeframeSummary.adxProxy,
        },
        ranAt: new Date().toISOString(),
      };
    },
  },
  {
    skillId: 'CORRELATION_EXPOSURE_SKILL',
    name: 'Portfolio Concentration & Correlation Audit',
    run: ({ state, environment, instrument }) => {
      const openPositions = state.positions.filter(
        (p) => p.environment === environment && p.status === 'OPEN'
      );
      const sameEpic = openPositions.filter((p) => p.brokerEpic === instrument.brokerEpic).length;
      const sameClass = openPositions.filter((p) => {
        const inst = state.instruments.find((i) => i.brokerEpic === p.brokerEpic);
        return inst?.assetClass === instrument.assetClass;
      }).length;
      const status = sameEpic > 0 ? 'WARN' : sameClass >= 3 ? 'WARN' : 'PASS';
      const score = Math.max(20, 100 - sameEpic * 25 - sameClass * 12);
      return {
        skillId: 'CORRELATION_EXPOSURE_SKILL',
        name: 'Portfolio Concentration & Correlation Audit',
        status,
        score,
        summary: `${openPositions.length} open positions (${sameEpic} on ${instrument.brokerEpic}, ${sameClass} in ${instrument.assetClass})`,
        metrics: {
          openCount: openPositions.length,
          sameEpicCount: sameEpic,
          sameAssetClassCount: sameClass,
        },
        ranAt: new Date().toISOString(),
      };
    },
  },
  {
    skillId: 'EXECUTION_COST_SKILL',
    name: 'Spread-to-ATR & Liquidity Friction Diagnostic',
    run: ({ analysis, instrument, quote }) => {
      const spreadPct = analysis.multiTimeframeSummary.spreadToAtrPct;
      const tradeable = instrument.marketStatus === 'TRADEABLE' && quote?.quality === 'VALID';
      const status = !tradeable || spreadPct > 35 ? 'BLOCK' : spreadPct > 22 ? 'WARN' : 'PASS';
      const score = !tradeable ? 0 : Math.max(10, Math.round(100 - spreadPct * 2));
      return {
        skillId: 'EXECUTION_COST_SKILL',
        name: 'Spread-to-ATR & Liquidity Friction Diagnostic',
        status,
        score,
        summary: `Spread/ATR ${spreadPct}% · Market ${instrument.marketStatus} · Quote ${quote?.quality ?? 'MISSING'}`,
        metrics: {
          spreadToAtrPct: spreadPct,
          marketStatus: instrument.marketStatus,
          quoteQuality: quote?.quality ?? 'MISSING',
        },
        ranAt: new Date().toISOString(),
      };
    },
  },
  {
    skillId: 'EVENT_RISK_SKILL',
    name: 'Macro Calendar & Volatility Shock Guard',
    run: ({ state, instrument, analysis }) => {
      const nowMs = Date.now();
      const upcomingHigh = state.economicCalendar.filter((ev) => {
        if (ev.impact !== 'HIGH' || ev.status !== 'SCHEDULED') return false;
        const evMs = Date.parse(ev.scheduledAt);
        const within90m = Number.isFinite(evMs) && Math.abs(evMs - nowMs) <= 90 * 60_000;
        const affects =
          ev.affectedEpics.includes(instrument.brokerEpic) ||
          ev.currency === instrument.baseCurrency ||
          ev.currency === instrument.quoteCurrency;
        return within90m && affects;
      });
      const isShock = analysis.regime === 'HIGH_VOLATILITY' || analysis.regime === 'EVENT_DRIVEN';
      const status = upcomingHigh.length > 0 ? 'BLOCK' : isShock ? 'WARN' : 'PASS';
      const score = upcomingHigh.length > 0 ? 25 : isShock ? 60 : 92;
      return {
        skillId: 'EVENT_RISK_SKILL',
        name: 'Macro Calendar & Volatility Shock Guard',
        status,
        score,
        summary:
          upcomingHigh.length > 0
            ? `${upcomingHigh.length} high-impact event(s) within 90m window`
            : isShock
              ? 'Elevated realized volatility regime detected'
              : 'No imminent high-impact macro conflicts tracked',
        metrics: {
          upcomingHighEvents: upcomingHigh.length,
          atrPct: analysis.multiTimeframeSummary.atrPct,
        },
        ranAt: new Date().toISOString(),
      };
    },
  },
  {
    skillId: 'SIGNAL_QUALITY_SKILL',
    name: 'Strategy Health & Signal Drift Monitor',
    run: ({ state, environment, analysis }) => {
      const activeCount = state.strategies.filter(
        (s) =>
          s.armedEnvironments.includes(environment) &&
          s.runtimeActivation !== 'PAUSED' &&
          !s.requiresMultiVenue
      ).length;
      const drifted = analysis.strategyHealth.filter(
        (h) => h.driftStatus === 'PAUSED' || h.driftStatus === 'THROTTLED'
      ).length;
      const status = drifted > 0 ? 'WARN' : activeCount === 0 ? 'WARN' : 'PASS';
      const score = Math.max(30, 95 - drifted * 20 - (activeCount === 0 ? 15 : 0));
      return {
        skillId: 'SIGNAL_QUALITY_SKILL',
        name: 'Strategy Health & Signal Drift Monitor',
        status,
        score,
        summary: `${activeCount} strategy/strategies armed in ${environment} · ${drifted} drift alert(s)`,
        metrics: {
          armedCount: activeCount,
          driftAlertCount: drifted,
        },
        ranAt: new Date().toISOString(),
      };
    },
  },
];

export async function runChiefIntelligenceCycle(params: {
  state: PersistedState;
  environment: BrokerEnvironment;
  instrument: Instrument;
  quote: MarketQuote | undefined;
  allQuotes?: Record<string, MarketQuote>;
  candles: Candle[];
  higherTfCandles?: Candle[];
  resolution: CandleResolution;
  account: BrokerAccount | undefined;
  includeExecutiveBrief?: boolean;
}): Promise<ChiefIntelligenceCycle> {
  const analysis = runAtieAnalysis(params);
  const skillRuns = INTELLIGENCE_SKILL_REGISTRY.map((skill) =>
    skill.run({
      state: params.state,
      environment: params.environment,
      instrument: params.instrument,
      quote: params.quote,
      analysis,
    })
  );

  const hasBlock = skillRuns.some((s) => s.status === 'BLOCK');
  const warnCount = skillRuns.filter((s) => s.status === 'WARN').length;
  const overallPosture: ChiefIntelligenceCycle['overallPosture'] =
    hasBlock || analysis.verdict === 'NO_TRADE_WAIT'
      ? hasBlock
        ? 'DEFENSIVE'
        : 'SELECTIVE'
      : warnCount > 1
        ? 'SELECTIVE'
        : 'FAVORABLE';

  const avgSkillScore = Math.round(
    skillRuns.reduce((sum, s) => sum + s.score, 0) / Math.max(1, skillRuns.length)
  );

  let executiveBrief: GeminiExecutiveBrief | null = null;
  if (params.includeExecutiveBrief !== false) {
    try {
      executiveBrief = await defaultAiRegistry.generateBrief(analysis);
    } catch {
      executiveBrief = await defaultAiRegistry.generateBrief(analysis, 'DETERMINISTIC_QUANT');
    }
  }

  return {
    cycleId: `cyc-${crypto.randomBytes(4).toString('hex')}`,
    generatedAt: new Date().toISOString(),
    environment: params.environment,
    epic: params.instrument.brokerEpic,
    resolution: params.resolution,
    overallPosture,
    confidencePct: Math.round((avgSkillScore + analysis.regimeConfidencePct) / 2),
    skillRuns,
    analysis,
    executiveBrief,
    activeStrategyCount: params.state.strategies.filter((s) =>
      s.armedEnvironments.includes(params.environment)
    ).length,
  };
}

export async function generateGeminiAiBrief(
  analysis: AtieAnalysisSnapshot
): Promise<GeminiExecutiveBrief> {
  return defaultAiRegistry.generateBrief(analysis, 'GEMINI_SDK');
}

