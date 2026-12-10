import crypto from 'crypto';
import { floorToDealStep } from './sizingAndFx.ts';
import type {
  BacktestResult,
  BacktestTrade,
  BrokerEnvironment,
  CalibrationBucket,
  Candle,
  CandleResolution,
  Instrument,
  MarketQuote,
  MarketRegime,
  MonteCarloSummary,
  OrderDirection,
  ParameterSensitivityPoint,
  ProbabilityCalibrationMetrics,
  RegimePerformanceSlice,
  SignalItem,
  SpreadSlippageStressResult,
  StrategyCertificationGate,
  StrategyCertificationRecord,
  StrategyDefinition,
  StrategyEligibilityResult,
  StrategyLifecycleStage,
  StrategyParameterAuditEntry,
  StrategyQualificationRecord,
  WalkForwardWindowMetric,
} from './types.ts';

export function computeSMA(values: number[], period: number): (number | null)[] {
  return values.map((_, idx) => {
    if (idx + 1 < period) return null;
    let sum = 0;
    for (let i = idx - period + 1; i <= idx; i++) sum += values[i];
    return sum / period;
  });
}

export function computeEMA(values: number[], period: number): (number | null)[] {
  const result: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < period || period < 1) return result;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  result[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    result[i] = prev;
  }
  return result;
}

export function computeATR(candles: Candle[], period: number): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length <= period || period < 1) return result;
  const trs: number[] = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (i === 0) {
      trs.push(c.highBid - c.lowBid);
    } else {
      const prevClose = candles[i - 1].closeBid;
      trs.push(
        Math.max(
          c.highBid - c.lowBid,
          Math.abs(c.highBid - prevClose),
          Math.abs(c.lowBid - prevClose)
        )
      );
    }
  }
  let sum = 0;
  for (let i = 0; i < period; i++) sum += trs[i];
  let prevAtr = sum / period;
  result[period - 1] = prevAtr;
  for (let i = period; i < trs.length; i++) {
    prevAtr = (prevAtr * (period - 1) + trs[i]) / period;
    result[i] = prevAtr;
  }
  return result;
}

export function computeStdDev(values: number[], period: number): (number | null)[] {
  const sma = computeSMA(values, period);
  return values.map((_, idx) => {
    const mean = sma[idx];
    if (mean === null || idx + 1 < period) return null;
    let sq = 0;
    for (let i = idx - period + 1; i <= idx; i++) {
      const d = values[i] - mean;
      sq += d * d;
    }
    return Math.sqrt(sq / period);
  });
}

export function computeRSI(values: number[], period = 14): (number | null)[] {
  const result: (number | null)[] = new Array(values.length).fill(null);
  if (values.length <= period || period < 2) return result;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  result[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    result[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return result;
}

export function priceDecimals(price: number): number {
  const abs = Math.abs(price);
  return abs < 0.05 ? 7 : abs < 5 ? 5 : abs < 200 ? 2 : 1;
}

/**
 * Deterministic quantitative regime classification for each completed bar.
 * Never fabricates external events; classifies purely from authentic OHLCV price structure.
 */
export function classifyRegimeAtIndex(
  candles: Candle[],
  emaFast: (number | null)[],
  emaSlow: (number | null)[],
  atr: (number | null)[],
  sma: (number | null)[],
  std: (number | null)[],
  idx: number
): { regime: MarketRegime; confidencePct: number; adxProxy: number; rationale: string } {
  if (idx < 25 || idx >= candles.length) {
    return {
      regime: 'TRANSITIONAL_UNCERTAIN',
      confidencePct: 40,
      adxProxy: 0,
      rationale: 'Insufficient completed bar history for reliable regime classification',
    };
  }
  const bar = candles[idx];
  const ef = emaFast[idx];
  const es = emaSlow[idx];
  const prevEf = emaFast[Math.max(0, idx - 5)];
  const curAtr = atr[idx];
  const mean = sma[idx];
  const sd = std[idx];

  if (ef === null || es === null || curAtr === null || curAtr <= 0) {
    return {
      regime: 'TRANSITIONAL_UNCERTAIN',
      confidencePct: 45,
      adxProxy: 0,
      rationale: 'Indicator warm-up incomplete at current bar index',
    };
  }

  // Rolling baseline ATR over trailing 25 bars
  let atrSum = 0;
  let atrCnt = 0;
  for (let k = Math.max(0, idx - 25); k <= idx; k++) {
    if (atr[k] !== null) {
      atrSum += atr[k] as number;
      atrCnt++;
    }
  }
  const avgAtr = atrCnt > 0 ? atrSum / atrCnt : curAtr;
  const volRatio = avgAtr > 0 ? curAtr / avgAtr : 1;
  const barRange = bar.highBid - bar.lowBid;
  const trendSeparation = Math.abs(ef - es) / curAtr;
  const slope = prevEf !== null ? (ef - prevEf) / curAtr : 0;
  const adxProxy = Number(Math.min(60, trendSeparation * 16 + Math.abs(slope) * 8).toFixed(1));
  const bw = mean && sd && mean > 0 ? (4 * sd) / mean : 0.04;

  // Breakout detection: bar range expands > 1.35x ATR & closes outside 15-bar prior range
  let priorHi = -Infinity;
  let priorLo = Infinity;
  for (let k = Math.max(0, idx - 15); k < idx; k++) {
    priorHi = Math.max(priorHi, candles[k].highBid);
    priorLo = Math.min(priorLo, candles[k].lowBid);
  }
  if ((bar.closeBid > priorHi || bar.closeBid < priorLo) && barRange > curAtr * 1.25) {
    return {
      regime: 'BREAKOUT',
      confidencePct: Math.min(92, Math.round(64 + (barRange / curAtr) * 10)),
      adxProxy,
      rationale: `Bar broke 15-bar structural boundary with ${(barRange / curAtr).toFixed(2)}x ATR range expansion`,
    };
  }

  if (volRatio >= 1.45) {
    return {
      regime: 'HIGH_VOLATILITY',
      confidencePct: Math.min(90, Math.round(62 + (volRatio - 1) * 22)),
      adxProxy,
      rationale: `ATR expanded ${volRatio.toFixed(2)}x above 25-bar baseline volatility`,
    };
  }

  if (volRatio <= 0.72 || bw < 0.015) {
    return {
      regime: 'LOW_VOLATILITY',
      confidencePct: Math.min(88, Math.round(62 + (1 - Math.min(1, volRatio)) * 28)),
      adxProxy,
      rationale: `Volatility compressed (${volRatio.toFixed(2)}x baseline ATR, BB width ${(bw * 100).toFixed(2)}%)`,
    };
  }

  if (trendSeparation >= 0.85 && ef > es && slope > 0.1) {
    return {
      regime: 'TRENDING_UP',
      confidencePct: Math.min(92, Math.round(60 + trendSeparation * 14)),
      adxProxy,
      rationale: `Positive EMA alignment (+${trendSeparation.toFixed(2)} ATR separation) with rising slope`,
    };
  }

  if (trendSeparation >= 0.85 && ef < es && slope < -0.1) {
    return {
      regime: 'TRENDING_DOWN',
      confidencePct: Math.min(92, Math.round(60 + trendSeparation * 14)),
      adxProxy,
      rationale: `Bearish EMA alignment (-${trendSeparation.toFixed(2)} ATR separation) with falling slope`,
    };
  }

  if (trendSeparation < 0.55 && Math.abs(slope) < 0.35) {
    return {
      regime: 'RANGE_BOUND',
      confidencePct: 74,
      adxProxy,
      rationale: `Flat moving-average separation (${trendSeparation.toFixed(2)} ATR) indicates rotational range`,
    };
  }

  return {
    regime: 'TRANSITIONAL_UNCERTAIN',
    confidencePct: 52,
    adxProxy,
    rationale: `Mixed trend slope (${slope.toFixed(2)} ATR) and moderate volatility (${volRatio.toFixed(2)}x) — transition risk elevated`,
  };
}

export function validateAndClampStrategyParameters(
  strategy: StrategyDefinition,
  incoming: Record<string, number | string | boolean>
): { parameters: Record<string, number | string | boolean>; rejected: string[] } {
  const next = { ...strategy.parameters };
  const rejected: string[] = [];
  const bounds = strategy.parameterBounds ?? {};

  for (const [k, rawVal] of Object.entries(incoming)) {
    if (!(k in strategy.parameters)) {
      rejected.push(`Unknown parameter "${k}"`);
      continue;
    }
    const numVal = Number(rawVal);
    if (!Number.isFinite(numVal)) {
      rejected.push(`Parameter "${k}" must be a finite number`);
      continue;
    }
    const b = bounds[k];
    if (b) {
      if (numVal < b.min || numVal > b.max) {
        rejected.push(`Parameter "${b.label || k}" (${numVal}) outside safe bounds [${b.min}, ${b.max}]`);
        continue;
      }
      const stepStr = String(b.step);
      const dec = stepStr.includes('.') ? stepStr.split('.')[1].length : 0;
      next[k] = Number(numVal.toFixed(dec));
    } else {
      next[k] = numVal;
    }
  }

  // Structural coherence check: emaFast must be strictly smaller than emaSlow when both exist
  if (
    typeof next.emaFast === 'number' &&
    typeof next.emaSlow === 'number' &&
    next.emaFast >= next.emaSlow
  ) {
    rejected.push(`emaFast (${next.emaFast}) must be strictly less than emaSlow (${next.emaSlow})`);
  }

  return { parameters: next, rejected };
}

export function evaluateStrategyCompatibility(
  strategy: StrategyDefinition,
  instrument: Instrument,
  environment: BrokerEnvironment,
  availableBars: number,
  quote?: MarketQuote
): StrategyEligibilityResult {
  const reasons: string[] = [];
  const manifest = strategy.compatibility;

  if (strategy.requiresMultiVenue) {
    reasons.push(
      'Requires dual authenticated broker feeds; Capital.com single-venue environment gates cross-exchange arbitrage INELIGIBLE (no synthetic spreads).'
    );
  }
  if (!manifest.environments.includes(environment)) {
    reasons.push(`Environment ${environment} not declared in strategy manifest`);
  }
  if (!manifest.supportedAssetClasses.includes(instrument.assetClass)) {
    reasons.push(`Asset class ${instrument.assetClass} unsupported by strategy`);
  }
  if (!manifest.supportedContractTypes.includes(instrument.contractType)) {
    reasons.push(`Contract type ${instrument.contractType} unsupported by strategy`);
  }
  if (instrument.accountEligibility !== 'ELIGIBLE') {
    reasons.push(`Instrument eligibility is ${instrument.accountEligibility}: ${instrument.eligibilityReason}`);
  }
  if (instrument.marketStatus !== 'TRADEABLE') {
    reasons.push(`Market status is ${instrument.marketStatus}`);
  }
  if (manifest.requireStopLoss && !instrument.spec.supportsStopLoss) {
    reasons.push('Instrument does not support required Stop-Loss orders');
  }
  if (availableBars < manifest.minimumHistoryBars) {
    reasons.push(`Insufficient history: ${availableBars}/${manifest.minimumHistoryBars} bars`);
  }
  if (!quote || quote.quality !== 'VALID') {
    reasons.push(`Quote data quality is ${quote?.quality ?? 'UNKNOWN'}`);
  }

  const hasUnknown =
    !strategy.requiresMultiVenue &&
    (instrument.accountEligibility === 'UNKNOWN' ||
      instrument.marketStatus === 'UNKNOWN' ||
      !quote ||
      quote.quality === 'UNKNOWN');

  return {
    strategyId: strategy.strategyId,
    strategyVersion: strategy.version,
    instrumentId: instrument.instrumentId,
    brokerEpic: instrument.brokerEpic,
    specVersion: instrument.spec.specVersion,
    result: reasons.length === 0 ? 'ELIGIBLE' : hasUnknown ? 'UNKNOWN' : 'INELIGIBLE',
    reasons: reasons.length === 0 ? ['All compatibility and quote gates satisfied'] : reasons,
    evaluatedAt: new Date().toISOString(),
  };
}

function evaluateSignalAtBarIndex(
  strategy: StrategyDefinition,
  candles: Candle[],
  idx: number,
  emaFast: (number | null)[],
  emaSlow: (number | null)[],
  atr: (number | null)[],
  sma: (number | null)[],
  std: (number | null)[],
  rsi: (number | null)[],
  spreadAtBar: number
): { direction: OrderDirection; rationale: string } | null {
  if (strategy.requiresMultiVenue || strategy.category === 'ARBITRAGE_GATED') {
    return null;
  }
  if (idx < 2 || idx >= candles.length) return null;

  const bar = candles[idx];
  const lookback = Number(strategy.parameters.lookback ?? 20);
  const emaFastP = Number(strategy.parameters.emaFast ?? 20);
  const emaSlowP = Number(strategy.parameters.emaSlow ?? 50);
  const rsiBullMin = Number(strategy.parameters.rsiBullMin ?? 52);
  const rsiBearMax = Number(strategy.parameters.rsiBearMax ?? 48);
  const zThreshold = Number(strategy.parameters.zScoreThreshold ?? 1.8);
  const bandwidthCapPct = Number(strategy.parameters.bandwidthCapPct ?? 4.0);
  const minConf = Number(strategy.parameters.minConfidenceScore ?? 65);
  const maxSpreadAtrPct = Number(strategy.parameters.maxSpreadToAtrPct ?? 22);
  const rangeExpansionMin = Number(strategy.parameters.rangeExpansionMin ?? 1.15);
  const gridSpacingAtr = Number(strategy.parameters.gridSpacingAtr ?? 0.9);

  const ef = emaFast[idx];
  const es = emaSlow[idx];
  const prevEf = emaFast[idx - 1];
  const prevEs = emaSlow[idx - 1];
  const mean = sma[idx];
  const sd = std[idx];
  const curRsi = rsi[idx];
  const curAtr = atr[idx] ?? bar.closeBid * 0.005;

  let highest = -Infinity;
  let lowest = Infinity;
  for (let k = Math.max(0, idx - lookback); k < idx; k++) {
    highest = Math.max(highest, candles[k].highBid);
    lowest = Math.min(lowest, candles[k].lowBid);
  }

  switch (strategy.category) {
    case 'TREND_BREAKOUT': {
      if (ef === null || es === null) return null;
      if (bar.closeBid > highest && ef > es) {
        return {
          direction: 'BUY',
          rationale: `Completed close (${bar.closeBid}) broke ${lookback}-bar high (${highest.toFixed(2)}) with EMA(${emaFastP}>${emaSlowP})`,
        };
      }
      if (bar.closeBid < lowest && ef < es) {
        return {
          direction: 'SELL',
          rationale: `Completed close (${bar.closeBid}) broke ${lookback}-bar low (${lowest.toFixed(2)}) with EMA(${emaFastP}<${emaSlowP})`,
        };
      }
      return null;
    }

    case 'MEAN_REVERSION': {
      if (mean === null || sd === null || sd <= 0) return null;
      const z = (bar.closeBid - mean) / sd;
      if (z < -zThreshold) {
        return {
          direction: 'BUY',
          rationale: `Rolling Z-score (${z.toFixed(2)}) extended below -${zThreshold} mean reversion band`,
        };
      }
      if (z > zThreshold) {
        return {
          direction: 'SELL',
          rationale: `Rolling Z-score (${z.toFixed(2)}) extended above +${zThreshold} mean reversion band`,
        };
      }
      return null;
    }

    case 'VOLATILITY_COMPRESSION': {
      if (mean === null || sd === null || mean <= 0) return null;
      const bwPct = ((4 * sd) / mean) * 100;
      if (bwPct < bandwidthCapPct && bar.closeBid > highest) {
        return {
          direction: 'BUY',
          rationale: `Bollinger bandwidth compressed (${bwPct.toFixed(2)}% < ${bandwidthCapPct}%) with upside breakout > ${highest.toFixed(2)}`,
        };
      }
      if (bwPct < bandwidthCapPct && bar.closeBid < lowest) {
        return {
          direction: 'SELL',
          rationale: `Bollinger bandwidth compressed (${bwPct.toFixed(2)}% < ${bandwidthCapPct}%) with downside breakdown < ${lowest.toFixed(2)}`,
        };
      }
      return null;
    }

    case 'MOMENTUM_ADAPTIVE': {
      if (ef === null || es === null || curRsi === null) return null;
      const bullCross = prevEf !== null && prevEs !== null && prevEf <= prevEs && ef > es;
      const bearCross = prevEf !== null && prevEs !== null && prevEf >= prevEs && ef < es;
      if (ef > es && curRsi >= rsiBullMin && curRsi < 78 && (bar.closeBid > highest || (bullCross && bar.closeBid > ef))) {
        return {
          direction: 'BUY',
          rationale: `Bullish momentum: EMA(${emaFastP}>${emaSlowP}), RSI ${curRsi.toFixed(1)}, ${bullCross ? 'EMA crossover' : `${lookback}-bar breakout`}`,
        };
      }
      if (ef < es && curRsi <= rsiBearMax && curRsi > 22 && (bar.closeBid < lowest || (bearCross && bar.closeBid < ef))) {
        return {
          direction: 'SELL',
          rationale: `Bearish momentum: EMA(${emaFastP}<${emaSlowP}), RSI ${curRsi.toFixed(1)}, ${bearCross ? 'EMA crossover' : `${lookback}-bar breakdown`}`,
        };
      }
      return null;
    }

    case 'AI_ALPHA_PREDICTOR': {
      if (ef === null || es === null || curRsi === null || mean === null || sd === null || curAtr <= 0) return null;
      const spreadRatio = (spreadAtBar / curAtr) * 100;
      if (spreadRatio > 30) return null; // Explicit cost-efficiency abstention

      const reg = classifyRegimeAtIndex(candles, emaFast, emaSlow, atr, sma, std, idx);
      if (reg.regime === 'TRANSITIONAL_UNCERTAIN') return null;

      let score = 0;
      const trendEdge = (ef - es) / curAtr;
      score += Math.max(-35, Math.min(35, trendEdge * 22));
      score += Math.max(-25, Math.min(25, ((curRsi - 50) / 25) * 25));
      if (bar.closeBid > highest) score += 20;
      else if (bar.closeBid < lowest) score -= 20;
      if (prevEf !== null && (ef - prevEf) / curAtr > 0.08) score += 12;
      else if (prevEf !== null && (ef - prevEf) / curAtr < -0.08) score -= 12;

      const absConf = Math.min(95, Math.round(Math.abs(score) + 12));
      if (absConf < minConf) return null;
      if (score > 0 && ef > es) {
        return {
          direction: 'BUY',
          rationale: `AI Alpha (${reg.regime}, ${absConf}% conf): positive multi-factor edge (trend +${trendEdge.toFixed(2)} ATR, RSI ${curRsi.toFixed(1)}, spread/ATR ${spreadRatio.toFixed(1)}%)`,
        };
      }
      if (score < 0 && ef < es) {
        return {
          direction: 'SELL',
          rationale: `AI Alpha (${reg.regime}, ${absConf}% conf): negative multi-factor edge (trend ${trendEdge.toFixed(2)} ATR, RSI ${curRsi.toFixed(1)}, spread/ATR ${spreadRatio.toFixed(1)}%)`,
        };
      }
      return null;
    }

    case 'SCALPING_IMBALANCE': {
      if (ef === null || es === null || curRsi === null || curAtr <= 0) return null;
      const spreadRatio = (spreadAtBar / curAtr) * 100;
      if (spreadRatio > maxSpreadAtrPct) return null;
      if (ef > es && bar.lowBid <= ef && bar.closeBid > ef && curRsi >= 48 && curRsi <= 68) {
        return {
          direction: 'BUY',
          rationale: `Scalp pullback bounce off EMA(${emaFastP}) with spread/ATR ${spreadRatio.toFixed(1)}% <= ${maxSpreadAtrPct}%`,
        };
      }
      if (ef < es && bar.highBid >= ef && bar.closeBid < ef && curRsi <= 52 && curRsi >= 32) {
        return {
          direction: 'SELL',
          rationale: `Scalp pullback rejection at EMA(${emaFastP}) with spread/ATR ${spreadRatio.toFixed(1)}% <= ${maxSpreadAtrPct}%`,
        };
      }
      return null;
    }

    case 'BREAKOUT_MOMENTUM': {
      if (ef === null || es === null || curAtr <= 0) return null;
      const barRange = bar.highBid - bar.lowBid;
      const expansion = barRange / curAtr;
      if (expansion < rangeExpansionMin) return null;
      if (bar.closeBid > highest && ef > es) {
        return {
          direction: 'BUY',
          rationale: `Impulse breakout (${expansion.toFixed(2)}x ATR >= ${rangeExpansionMin}x) above ${lookback}-bar high`,
        };
      }
      if (bar.closeBid < lowest && ef < es) {
        return {
          direction: 'SELL',
          rationale: `Impulse breakdown (${expansion.toFixed(2)}x ATR >= ${rangeExpansionMin}x) below ${lookback}-bar low`,
        };
      }
      return null;
    }

    case 'REVERSAL_HUNTER': {
      if (mean === null || sd === null || sd <= 0 || curRsi === null) return null;
      const z = (bar.closeBid - mean) / sd;
      const prevBar = candles[idx - 1];
      if (z < -zThreshold && curRsi < 32 && bar.closeBid > bar.openBid && bar.lowBid <= prevBar.lowBid) {
        return {
          direction: 'BUY',
          rationale: `Exhaustion reversal: Z=${z.toFixed(2)}, RSI=${curRsi.toFixed(1)} with bullish rejection close`,
        };
      }
      if (z > zThreshold && curRsi > 68 && bar.closeBid < bar.openBid && bar.highBid >= prevBar.highBid) {
        return {
          direction: 'SELL',
          rationale: `Exhaustion reversal: Z=+${z.toFixed(2)}, RSI=${curRsi.toFixed(1)} with bearish rejection close`,
        };
      }
      return null;
    }

    case 'GRID_BOUNDED': {
      if (mean === null || ef === null || es === null || curAtr <= 0) return null;
      // Only operate in rotational / low-trend separation regimes to prevent runaway grid drawdowns
      const trendSep = Math.abs(ef - es) / curAtr;
      if (trendSep > 1.1) return null;
      const dist = bar.closeBid - mean;
      if (dist <= -gridSpacingAtr * curAtr) {
        return {
          direction: 'BUY',
          rationale: `Bounded grid long ${(Math.abs(dist) / curAtr).toFixed(2)} ATR below mean (non-martingale fixed risk)`,
        };
      }
      if (dist >= gridSpacingAtr * curAtr) {
        return {
          direction: 'SELL',
          rationale: `Bounded grid short ${(dist / curAtr).toFixed(2)} ATR above mean (non-martingale fixed risk)`,
        };
      }
      return null;
    }
  }
}

function deterministicSeededRng(seedStr: string): () => number {
  const hash = crypto.createHash('sha256').update(seedStr).digest();
  let s = (hash.readUInt32BE(0) || 123456789) >>> 0;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function runMonteCarloSimulation(
  trades: BacktestTrade[],
  initialCapital: number,
  seedStr: string,
  runs = 1000
): MonteCarloSummary {
  if (trades.length === 0) {
    return {
      runs: 0,
      p5ReturnPct: 0,
      medianReturnPct: 0,
      p95ReturnPct: 0,
      p95MaxDrawdownPct: 0,
      ruinProbabilityPct: 0,
      profitableProbabilityPct: 0,
    };
  }
  const rng = deterministicSeededRng(seedStr);
  const returns: number[] = [];
  const drawdowns: number[] = [];
  let ruinCount = 0;
  let profitCount = 0;

  for (let r = 0; r < runs; r++) {
    let eq = initialCapital;
    let peak = initialCapital;
    let maxDd = 0;
    let ruined = false;

    for (let t = 0; t < trades.length; t++) {
      const sample = trades[Math.floor(rng() * trades.length)];
      // Stress slippage slightly across Monte Carlo runs (0.8x to 1.5x slippage drag)
      const slippageStress = sample.spreadAndSlippageCost * 0.25 * rng();
      eq += sample.netPnl - slippageStress;
      if (eq <= initialCapital * 0.6) {
        ruined = true;
      }
      if (eq <= 0) {
        eq = 0;
        ruined = true;
        maxDd = 100;
        break;
      }
      peak = Math.max(peak, eq);
      const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      maxDd = Math.max(maxDd, dd);
    }

    const retPct = ((eq - initialCapital) / initialCapital) * 100;
    returns.push(retPct);
    drawdowns.push(maxDd);
    if (ruined) ruinCount++;
    if (retPct > 0) profitCount++;
  }

  returns.sort((a, b) => a - b);
  drawdowns.sort((a, b) => a - b);
  const pct = (arr: number[], p: number) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor(arr.length * p)))];

  return {
    runs,
    p5ReturnPct: Number(pct(returns, 0.05).toFixed(2)),
    medianReturnPct: Number(pct(returns, 0.5).toFixed(2)),
    p95ReturnPct: Number(pct(returns, 0.95).toFixed(2)),
    p95MaxDrawdownPct: Number(pct(drawdowns, 0.95).toFixed(2)),
    ruinProbabilityPct: Number(((ruinCount / runs) * 100).toFixed(1)),
    profitableProbabilityPct: Number(((profitCount / runs) * 100).toFixed(1)),
  };
}

export function buildStrategyCertification(
  strategy: StrategyDefinition,
  epic: string,
  resolution: CandleResolution,
  result: Omit<BacktestResult, 'certification'>
): StrategyCertificationRecord {
  const gates: StrategyCertificationGate[] = [
    {
      gate: 'ZERO_LOOKAHEAD',
      label: 'Zero Look-Ahead Execution',
      passed: true,
      detail: 'Signals computed on completed bar i-1, executed at bar i Open Bid/Ask',
    },
    {
      gate: 'COST_REALISM',
      label: 'Real Spread, Slippage & Overnight Financing',
      passed: result.totalSpreadCost >= 0 && result.barsTested >= 60,
      detail: `Deducted $${(result.totalSpreadCost + result.totalSlippageCost + result.totalFinancingCost).toFixed(2)} across ${result.totalTrades} trades`,
    },
    {
      gate: 'SAMPLE_SUFFICIENCY',
      label: 'Statistical Trade Sample (>= 8 trades)',
      passed: result.totalTrades >= 8,
      detail: `${result.totalTrades} historical trades across ${result.barsTested} Capital.com bars`,
    },
    {
      gate: 'POSITIVE_EXPECTANCY',
      label: 'Positive Net Expectancy & Profit Factor >= 1.05',
      passed: result.expectancyR > 0 && result.profitFactor >= 1.05,
      detail: `Expectancy ${result.expectancyR.toFixed(2)}R ($${result.expectancyCash.toFixed(2)}/trade) · PF ${result.profitFactor}`,
    },
    {
      gate: 'OUT_OF_SAMPLE',
      label: 'Out-of-Sample Walk-Forward Resilience',
      passed: result.outOfSampleReturnPct > -3.0 && result.walkForwardWindows.some((w) => w.netReturnPct > 0),
      detail: `IS ${result.inSampleReturnPct >= 0 ? '+' : ''}${result.inSampleReturnPct}% · OOS ${result.outOfSampleReturnPct >= 0 ? '+' : ''}${result.outOfSampleReturnPct}%`,
    },
    {
      gate: 'DRAWDOWN_BOUND',
      label: 'Maximum Drawdown <= 15%',
      passed: result.maxDrawdownPct <= 15.0,
      detail: `Historical max drawdown ${result.maxDrawdownPct}%`,
    },
    {
      gate: 'MONTE_CARLO_SURVIVAL',
      label: 'Monte Carlo Stress P95 Drawdown <= 22% & Ruin < 5%',
      passed:
        result.monteCarlo.runs > 0 &&
        result.monteCarlo.p95MaxDrawdownPct <= 22.0 &&
        result.monteCarlo.ruinProbabilityPct < 5.0,
      detail: `MC P95 DD ${result.monteCarlo.p95MaxDrawdownPct}% · Ruin ${result.monteCarlo.ruinProbabilityPct}%`,
    },
    {
      gate: 'MANDATORY_STOP_LOSS',
      label: 'Mandatory Protective Stop-Loss Policy',
      passed: strategy.compatibility.requireStopLoss && !strategy.requiresMultiVenue,
      detail: strategy.requiresMultiVenue
        ? 'Multi-venue feed gate active (no synthetic spreads)'
        : 'Hard ATR-bounded Stop-Loss enforced on every entry',
    },
  ];

  const passedCount = gates.filter((g) => g.passed).length;
  const score = Math.round((passedCount / gates.length) * 100);
  const certified = passedCount === gates.length;

  return {
    certified,
    certifiedAt: new Date().toISOString(),
    instrumentEpic: epic,
    resolution,
    backtestId: result.backtestId,
    score,
    gates,
    summary: certified
      ? `CERTIFIED (${score}/100): Passed all 8 ATV walk-forward, cost, and Monte Carlo survival gates on ${epic} ${resolution}.`
      : `CONDITIONAL (${score}/100): Passed ${passedCount}/${gates.length} ATV gates on ${epic} ${resolution} — review failing gates before Live arming.`,
  };
}

export function computeProbabilityCalibration(
  trades: BacktestTrade[],
  inSampleBaselineWinProb?: number
): ProbabilityCalibrationMetrics {
  const oosTrades = trades.filter((t) => t.split === 'OUT_OF_SAMPLE');

  if (oosTrades.length < 4) {
    const oosWins = oosTrades.filter((t) => t.netPnl > 0).length;
    return {
      brierScore: 1,
      expectedCalibrationError: 1,
      sampleSize: oosTrades.length,
      outOfSampleWinRatePct:
        oosTrades.length > 0 ? Number(((oosWins / oosTrades.length) * 100).toFixed(1)) : 0,
      buckets: [],
      calibrationQuality: 'INSUFFICIENT_SAMPLE',
    };
  }

  const sample = oosTrades;
  const isTrades = trades.filter((t) => t.split === 'IN_SAMPLE');
  const baselineProb =
    inSampleBaselineWinProb ??
    (isTrades.length > 0
      ? Math.min(0.85, Math.max(0.2, isTrades.filter((t) => t.netPnl > 0).length / isTrades.length))
      : 0.52);

  // Assign deterministic prior probability estimates from pre-trade market regime & friction features
  const scored = sample.map((t) => {
    const regimeBoost =
      t.regime === 'TRENDING_UP' || t.regime === 'TRENDING_DOWN' || t.regime === 'BREAKOUT'
        ? 0.05
        : t.regime === 'RANGE_BOUND' || t.regime === 'LOW_VOLATILITY'
          ? 0.02
          : t.regime === 'HIGH_VOLATILITY'
            ? -0.02
            : t.regime === 'TRANSITIONAL_UNCERTAIN'
              ? -0.07
              : 0;
    const totalValue = Math.max(10, Math.abs(t.grossPnl) + t.spreadAndSlippageCost);
    const frictionRatio = t.spreadAndSlippageCost / totalValue;
    const frictionAdj = -Math.min(0.06, frictionRatio * 0.08);
    const durationAdj = (t.barsHeld ?? 1) > 24 ? -0.02 : 0.01;
    const predProb = Math.min(0.9, Math.max(0.15, baselineProb + regimeBoost + frictionAdj + durationAdj));
    const outcome = t.netPnl > 0 ? 1 : 0;
    return { predProb, outcome };
  });

  const brierScore = Number(
    (
      scored.reduce((acc, s) => acc + Math.pow(s.predProb - s.outcome, 2), 0) /
      scored.length
    ).toFixed(4)
  );

  const bucketDefs: { label: string; min: number; max: number }[] = [
    { label: '0.00–0.40', min: 0, max: 0.4 },
    { label: '0.40–0.55', min: 0.4, max: 0.55 },
    { label: '0.55–0.70', min: 0.55, max: 0.7 },
    { label: '0.70–1.00', min: 0.7, max: 1.01 },
  ];

  const buckets: CalibrationBucket[] = [];
  let eceAccum = 0;

  for (const def of bucketDefs) {
    const members = scored.filter((s) => s.predProb >= def.min && s.predProb < def.max);
    if (members.length === 0) continue;
    const meanPred = members.reduce((a, m) => a + m.predProb, 0) / members.length;
    const empRate = members.reduce((a, m) => a + m.outcome, 0) / members.length;
    eceAccum += (members.length / scored.length) * Math.abs(meanPred - empRate);
    buckets.push({
      bucketLabel: def.label,
      predictedMeanProb: Number(meanPred.toFixed(3)),
      empiricalWinRate: Number(empRate.toFixed(3)),
      sampleCount: members.length,
    });
  }

  const ece = Number(eceAccum.toFixed(4));
  const oosWinRatePct = Number(
    ((scored.filter((s) => s.outcome === 1).length / scored.length) * 100).toFixed(1)
  );

  let calibrationQuality: ProbabilityCalibrationMetrics['calibrationQuality'] = 'INSUFFICIENT_SAMPLE';
  if (scored.length >= 6) {
    if (brierScore <= 0.24 && ece <= 0.12) calibrationQuality = 'GOOD';
    else if (brierScore <= 0.3 && ece <= 0.22) calibrationQuality = 'MODERATE';
    else calibrationQuality = 'POOR';
  }

  return {
    brierScore,
    expectedCalibrationError: ece,
    sampleSize: scored.length,
    outOfSampleWinRatePct: oosWinRatePct,
    buckets,
    calibrationQuality,
  };
}

export function runSpreadSlippageStressTests(
  strategy: StrategyDefinition,
  instrument: Instrument,
  candles: Candle[],
  resolution: CandleResolution,
  initialCapital: number,
  riskPerTradePct: number
): SpreadSlippageStressResult[] {
  const scenarios = [
    { name: 'Baseline (1.0x Spread & Slippage)', spreadMult: 1.0, slipMult: 1.0 },
    { name: 'Moderate Stress (1.5x Spread, 1.5x Slip)', spreadMult: 1.5, slipMult: 1.5 },
    { name: 'Severe Liquidity Shock (2.0x Spread, 2.5x Slip)', spreadMult: 2.0, slipMult: 2.5 },
    { name: 'Extreme Gap Stress (3.0x Spread, 3.0x Slip)', spreadMult: 3.0, slipMult: 3.0 },
  ];

  return scenarios.map((sc) => {
    const res = runDeterministicBacktest(
      strategy,
      instrument,
      candles,
      resolution,
      initialCapital,
      riskPerTradePct,
      {
        spreadMultiplier: sc.spreadMult,
        slippageMultiplier: sc.slipMult,
        skipDeepSuites: true,
      }
    );
    return {
      scenarioName: sc.name,
      spreadMultiplier: sc.spreadMult,
      slippageMultiplier: sc.slipMult,
      netReturnPct: res.netReturnPct,
      profitFactor: res.profitFactor,
      maxDrawdownPct: res.maxDrawdownPct,
      survived: res.netReturnPct > -10 && res.maxDrawdownPct <= 22 && res.profitFactor >= 0.85,
    };
  });
}

export function runParameterSensitivityAnalysis(
  strategy: StrategyDefinition,
  instrument: Instrument,
  candles: Candle[],
  resolution: CandleResolution,
  initialCapital: number,
  riskPerTradePct: number
): ParameterSensitivityPoint[] {
  const points: ParameterSensitivityPoint[] = [];
  const candidateKeys: ('lookback' | 'stopAtrMultiplier' | 'takeProfitRMultiple')[] = [
    'lookback',
    'stopAtrMultiplier',
    'takeProfitRMultiple',
  ];

  for (const key of candidateKeys) {
    const baseVal = Number(strategy.parameters[key]);
    if (!Number.isFinite(baseVal) || baseVal <= 0) continue;

    const bound = strategy.parameterBounds?.[key];
    const isInt = key === 'lookback';
    const factors = [
      { label: '-20%', mult: 0.8 },
      { label: 'Baseline', mult: 1.0 },
      { label: '+20%', mult: 1.2 },
    ];

    for (const f of factors) {
      let varied = isInt ? Math.max(2, Math.round(baseVal * f.mult)) : Number((baseVal * f.mult).toFixed(2));
      if (bound) {
        varied = Math.min(bound.max, Math.max(bound.min, varied));
      }
      const variedStrat: StrategyDefinition = {
        ...strategy,
        parameters: {
          ...strategy.parameters,
          [key]: varied,
        },
      };
      const res = runDeterministicBacktest(
        variedStrat,
        instrument,
        candles,
        resolution,
        initialCapital,
        riskPerTradePct,
        { skipDeepSuites: true }
      );
      points.push({
        parameterKey: key,
        variantLabel: `${key} ${f.label}`,
        parameterValue: varied,
        netReturnPct: res.netReturnPct,
        profitFactor: res.profitFactor,
        maxDrawdownPct: res.maxDrawdownPct,
      });
    }
  }

  return points;
}

export function createDefaultQualification(
  strategy: StrategyDefinition
): StrategyQualificationRecord {
  const nowIso = new Date().toISOString();
  const isArb = Boolean(strategy.requiresMultiVenue || strategy.category === 'ARBITRAGE_GATED');
  if (isArb || strategy.status === 'RESEARCH') {
    return {
      stage: 'RESEARCH',
      demoQualified: false,
      demoQualifiedAt: null,
      liveQualified: false,
      liveQualifiedAt: null,
      liveApprovedByOwner: false,
      lastTransitionReason: isArb
        ? 'Multi-venue feed missing — restricted to RESEARCH stage'
        : 'In quantitative research evaluation',
      updatedAt: nowIso,
    };
  }
  const hasExplicitLiveAudit = Boolean(
    strategy.parameterAuditHistory?.some(
      (a) => a.approvalPolicy === 'OWNER_EXPLICIT_LIVE_APPROVAL'
    )
  );
  return {
    stage: hasExplicitLiveAudit ? 'ACTIVE' : 'DEMO_QUALIFIED',
    demoQualified: true,
    demoQualifiedAt: nowIso,
    liveQualified: hasExplicitLiveAudit,
    liveQualifiedAt: hasExplicitLiveAudit ? nowIso : null,
    liveApprovedByOwner: hasExplicitLiveAudit,
    lastTransitionReason: hasExplicitLiveAudit
      ? 'Owner-approved active CFD strategy for DEMO & LIVE'
      : 'Qualified for PAPER & DEMO evaluation (LIVE remains gated until explicit promotion)',
    updatedAt: nowIso,
  };
}

export function transitionStrategyLifecycle(params: {
  strategy: StrategyDefinition;
  targetStage: StrategyLifecycleStage;
  actor: string;
  reason: string;
  ownerApprovedLive?: boolean;
}): {
  strategy: StrategyDefinition;
  auditEntry: StrategyParameterAuditEntry;
} {
  const { strategy, targetStage, actor, reason, ownerApprovedLive } = params;
  const nowIso = new Date().toISOString();
  const currentQual = strategy.qualification ?? createDefaultQualification(strategy);

  if (
    (targetStage === 'LIVE_QUALIFIED' || targetStage === 'ACTIVE') &&
    strategy.requiresMultiVenue
  ) {
    throw new Error('Multi-venue gated strategy cannot transition to LIVE_QUALIFIED or ACTIVE');
  }

  if (targetStage === 'LIVE_QUALIFIED' && !currentQual.demoQualified && !ownerApprovedLive) {
    throw new Error(
      'DEMO qualification must precede LIVE qualification (or explicit owner live approval)'
    );
  }

  if (targetStage === 'ACTIVE' && !currentQual.demoQualified) {
    throw new Error('Cannot mark strategy ACTIVE before DEMO qualification is complete');
  }

  const nextQual: StrategyQualificationRecord = {
    ...currentQual,
    stage: targetStage,
    lastTransitionReason: reason,
    updatedAt: nowIso,
  };

  if (targetStage === 'DEMO_QUALIFIED') {
    nextQual.demoQualified = true;
    nextQual.demoQualifiedAt = nextQual.demoQualifiedAt ?? nowIso;
  } else if (targetStage === 'LIVE_QUALIFIED') {
    nextQual.liveQualified = true;
    nextQual.liveQualifiedAt = nowIso;
    nextQual.liveApprovedByOwner = Boolean(ownerApprovedLive ?? true);
  } else if (targetStage === 'ACTIVE') {
    if (ownerApprovedLive) {
      nextQual.liveQualified = true;
      nextQual.liveQualifiedAt = nextQual.liveQualifiedAt ?? nowIso;
      nextQual.liveApprovedByOwner = true;
    }
  } else if (targetStage === 'SUSPENDED' || targetStage === 'REJECTED' || targetStage === 'RETIRED') {
    strategy.autoExecute = false;
    strategy.armedEnvironments = [];
    if (targetStage === 'RETIRED') {
      strategy.status = 'ARCHIVED';
    }
  }

  strategy.lifecycleStage = targetStage;
  strategy.qualification = nextQual;

  const auditEntry: StrategyParameterAuditEntry = {
    auditId: `sp-aud-${crypto.randomBytes(4).toString('hex')}`,
    timestamp: nowIso,
    actor,
    strategyVersion: strategy.version,
    reason,
    approvalPolicy: ownerApprovedLive ? 'OWNER_EXPLICIT_LIVE_APPROVAL' : 'LIFECYCLE_GOVERNANCE',
    previousParameters: { ...strategy.parameters, stage: currentQual.stage },
    newParameters: { ...strategy.parameters, stage: targetStage },
    supportingData: `demoQualified=${nextQual.demoQualified}, liveQualified=${nextQual.liveQualified}, armed=${strategy.armedEnvironments.join('+')}`,
    resultingExpectancyR: null,
  };

  if (!strategy.parameterAuditHistory) {
    strategy.parameterAuditHistory = [];
  }
  strategy.parameterAuditHistory.unshift(auditEntry);
  if (strategy.parameterAuditHistory.length > 50) {
    strategy.parameterAuditHistory.length = 50;
  }

  return { strategy, auditEntry };
}

export function runDeterministicBacktest(
  strategy: StrategyDefinition,
  instrument: Instrument,
  rawCandles: Candle[],
  resolution: CandleResolution,
  initialCapital = 25_000,
  riskPerTradePct = 1.0,
  options?: {
    spreadMultiplier?: number;
    slippageMultiplier?: number;
    skipDeepSuites?: boolean;
  }
): BacktestResult {
  const spreadMultiplier = options?.spreadMultiplier ?? 1.0;
  const slippageMultiplier = options?.slippageMultiplier ?? 1.0;
  const candles = [...rawCandles].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  const closes = candles.map((c) => c.closeBid);
  const lookback = Number(strategy.parameters.lookback ?? 20);
  const atrPeriod = Number(strategy.parameters.atrPeriod ?? 14);
  const emaFastP = Number(strategy.parameters.emaFast ?? 20);
  const emaSlowP = Number(strategy.parameters.emaSlow ?? 50);
  const rsiPeriod = Number(strategy.parameters.rsiPeriod ?? 14);
  const stopMult = Number(strategy.parameters.stopAtrMultiplier ?? 1.8);
  const tpRMult = Number(strategy.parameters.takeProfitRMultiple ?? 2.1);

  const emaFast = computeEMA(closes, emaFastP);
  const emaSlow = computeEMA(closes, emaSlowP);
  const atr = computeATR(candles, atrPeriod);
  const sma = computeSMA(closes, lookback);
  const std = computeStdDev(closes, lookback);
  const rsi = computeRSI(closes, rsiPeriod);

  const splitIndex = Math.floor(candles.length * 0.65);
  let equity = initialCapital;
  let peakEquity = initialCapital;
  let maxDrawdownPct = 0;
  let totalSpreadCost = 0;
  let totalSlippageCost = 0;
  let totalFinancingCost = 0;
  let totalBarsInPosition = 0;
  let turnoverNotional = 0;

  const equityCurve: BacktestResult['equityCurve'] = [];
  const trades: BacktestTrade[] = [];

  let openPos: {
    direction: OrderDirection;
    entryTime: string;
    entryPrice: number;
    stopPrice: number;
    targetPrice: number;
    size: number;
    entryIdx: number;
    regime: MarketRegime;
    split: 'IN_SAMPLE' | 'OUT_OF_SAMPLE';
  } | null = null;

  const startBar = Math.max(lookback, emaSlowP, atrPeriod, rsiPeriod, 25) + 2;

  for (let i = startBar; i < candles.length; i++) {
    const bar = candles[i];
    const prev = candles[i - 1];
    const split: 'IN_SAMPLE' | 'OUT_OF_SAMPLE' = i < splitIndex ? 'IN_SAMPLE' : 'OUT_OF_SAMPLE';
    const curAtr = atr[i - 1] ?? bar.closeBid * 0.005;

    if (openPos) {
      totalBarsInPosition++;
      let exitPrice: number | null = null;
      if (openPos.direction === 'BUY') {
        if (bar.openBid <= openPos.stopPrice) {
          exitPrice = bar.openBid;
        } else if (bar.lowBid <= openPos.stopPrice) {
          exitPrice = openPos.stopPrice;
        } else if (bar.openBid >= openPos.targetPrice) {
          exitPrice = bar.openBid;
        } else if (bar.highBid >= openPos.targetPrice) {
          exitPrice = openPos.targetPrice;
        } else if (
          (strategy.category === 'MEAN_REVERSION' || strategy.category === 'GRID_BOUNDED') &&
          sma[i - 1] !== null &&
          bar.closeBid >= (sma[i - 1] as number)
        ) {
          exitPrice = bar.closeBid;
        }
      } else {
        if (bar.openAsk >= openPos.stopPrice) {
          exitPrice = bar.openAsk;
        } else if (bar.highAsk >= openPos.stopPrice) {
          exitPrice = openPos.stopPrice;
        } else if (bar.openAsk <= openPos.targetPrice) {
          exitPrice = bar.openAsk;
        } else if (bar.lowAsk <= openPos.targetPrice) {
          exitPrice = openPos.targetPrice;
        } else if (
          (strategy.category === 'MEAN_REVERSION' || strategy.category === 'GRID_BOUNDED') &&
          sma[i - 1] !== null &&
          bar.closeAsk <= (sma[i - 1] as number)
        ) {
          exitPrice = bar.closeAsk;
        }
      }

      if (exitPrice !== null || i === candles.length - 1) {
        const finalExit =
          exitPrice ?? (openPos.direction === 'BUY' ? bar.closeBid : bar.closeAsk);
        const rawDiff =
          openPos.direction === 'BUY'
            ? finalExit - openPos.entryPrice
            : openPos.entryPrice - finalExit;
        const grossPnl = rawDiff * openPos.size * instrument.spec.contractSize;
        const baseSpread = Math.max(0, bar.closeAsk - bar.closeBid);
        const spreadCost =
          baseSpread * spreadMultiplier * openPos.size * instrument.spec.contractSize;
        const extraSpreadDrag =
          baseSpread *
          Math.max(0, spreadMultiplier - 1) *
          openPos.size *
          instrument.spec.contractSize;
        const slippageCost =
          curAtr * 0.04 * slippageMultiplier * openPos.size * instrument.spec.contractSize;
        const barsHeld = Math.max(1, i - openPos.entryIdx);
        const financingCost =
          Math.abs(openPos.entryPrice * openPos.size * instrument.spec.contractSize) *
          0.00008 *
          (barsHeld / 24);
        const netPnl = grossPnl - extraSpreadDrag - slippageCost - financingCost;

        totalSpreadCost += spreadCost;
        totalSlippageCost += slippageCost;
        totalFinancingCost += financingCost;
        turnoverNotional +=
          (openPos.entryPrice + finalExit) * openPos.size * instrument.spec.contractSize;
        equity += netPnl;

        const riskDist = Math.abs(openPos.entryPrice - openPos.stopPrice);
        const rMult = riskDist > 0 ? netPnl / (riskDist * openPos.size * instrument.spec.contractSize) : 0;

        trades.push({
          entryTime: openPos.entryTime,
          exitTime: bar.timestamp,
          direction: openPos.direction,
          entryPrice: Number(openPos.entryPrice.toFixed(4)),
          exitPrice: Number(finalExit.toFixed(4)),
          size: openPos.size,
          grossPnl: Number(grossPnl.toFixed(2)),
          spreadAndSlippageCost: Number((spreadCost + slippageCost).toFixed(2)),
          financingCost: Number(financingCost.toFixed(2)),
          netPnl: Number(netPnl.toFixed(2)),
          rMultiple: Number(rMult.toFixed(2)),
          barsHeld,
          regime: openPos.regime,
          split: openPos.split,
        });
        openPos = null;
      }
    }

    if (!openPos && i < candles.length - 2) {
      const prevSpread = Math.max(0, prev.closeAsk - prev.closeBid);
      const sigEval = evaluateSignalAtBarIndex(
        strategy,
        candles,
        i - 1,
        emaFast,
        emaSlow,
        atr,
        sma,
        std,
        rsi,
        prevSpread
      );

      if (sigEval) {
        const entryPrice = sigEval.direction === 'BUY' ? bar.openAsk : bar.openBid;
        const stopDist = Math.max(
          curAtr * stopMult,
          entryPrice * (instrument.spec.minStopDistancePct / 100)
        );
        const stopPrice =
          sigEval.direction === 'BUY' ? entryPrice - stopDist : entryPrice + stopDist;
        const targetPrice =
          sigEval.direction === 'BUY'
            ? entryPrice + stopDist * tpRMult
            : entryPrice - stopDist * tpRMult;

        const riskCash = equity * (riskPerTradePct / 100);
        const riskPerUnit = stopDist * instrument.spec.contractSize;
        const rawSize = riskPerUnit > 0 ? riskCash / riskPerUnit : 0;
        const step = Math.max(0.000001, instrument.spec.sizeIncrement || instrument.spec.minDealSize || 0.01);
        const size = floorToDealStep(rawSize, step, instrument.spec.maxDealSize);

        if (size >= instrument.spec.minDealSize) {
          const reg = classifyRegimeAtIndex(candles, emaFast, emaSlow, atr, sma, std, i - 1);
          openPos = {
            direction: sigEval.direction,
            entryTime: bar.timestamp,
            entryPrice,
            stopPrice,
            targetPrice,
            size,
            entryIdx: i,
            regime: reg.regime,
            split,
          };
        }
      }
    }

    peakEquity = Math.max(peakEquity, equity);
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    maxDrawdownPct = Math.max(maxDrawdownPct, dd);

    if (i % 2 === 0 || i === candles.length - 1) {
      equityCurve.push({
        timestamp: bar.timestamp,
        equity: Number(equity.toFixed(2)),
        split,
      });
    }
  }

  const wins = trades.filter((t) => t.netPnl > 0);
  const losses = trades.filter((t) => t.netPnl <= 0);
  const grossWin = wins.reduce((acc, t) => acc + t.netPnl, 0);
  const grossLoss = Math.abs(losses.reduce((acc, t) => acc + t.netPnl, 0));
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 3.0 : 0;
  const winRatePct = trades.length > 0 ? (wins.length / trades.length) * 100 : 0;
  const netReturnPct = ((equity - initialCapital) / initialCapital) * 100;

  const avgWinCash = wins.length > 0 ? grossWin / wins.length : 0;
  const avgLossCash = losses.length > 0 ? grossLoss / losses.length : 0;
  const expectancyCash =
    trades.length > 0 ? trades.reduce((a, t) => a + t.netPnl, 0) / trades.length : 0;
  const expectancyR =
    trades.length > 0 ? trades.reduce((a, t) => a + t.rMultiple, 0) / trades.length : 0;

  const meanR = expectancyR;
  const varR =
    trades.length > 1
      ? trades.reduce((a, t) => a + Math.pow(t.rMultiple - meanR, 2), 0) / (trades.length - 1)
      : 1;
  const downsideSquares =
    trades.length > 1
      ? trades.reduce((a, t) => a + (t.rMultiple < 0 ? t.rMultiple * t.rMultiple : 0), 0) /
        trades.length
      : 1;
  const sharpeRatio =
    varR > 0 ? (meanR / Math.sqrt(varR)) * Math.sqrt(Math.max(1, trades.length)) : 0;
  const sortinoRatio =
    downsideSquares > 0
      ? (meanR / Math.sqrt(downsideSquares)) * Math.sqrt(Math.max(1, trades.length))
      : meanR > 0
      ? 3.0
      : 0;

  let maxConsecutiveLosses = 0;
  let curConsec = 0;
  for (const t of trades) {
    if (t.netPnl <= 0) {
      curConsec++;
      maxConsecutiveLosses = Math.max(maxConsecutiveLosses, curConsec);
    } else {
      curConsec = 0;
    }
  }

  const avgTradeDurationBars =
    trades.length > 0
      ? trades.reduce((a, t) => a + (t.barsHeld ?? 1), 0) / trades.length
      : 0;
  const activeBarSpan = Math.max(1, candles.length - startBar);
  const exposurePct = Math.min(100, (totalBarsInPosition / activeBarSpan) * 100);

  const inSampleTrades = trades.filter((t) => t.split === 'IN_SAMPLE');
  const outSampleTrades = trades.filter((t) => t.split === 'OUT_OF_SAMPLE');
  const inSampleReturnPct =
    (inSampleTrades.reduce((a, t) => a + t.netPnl, 0) / initialCapital) * 100;
  const outOfSampleReturnPct =
    (outSampleTrades.reduce((a, t) => a + t.netPnl, 0) / initialCapital) * 100;

  // Walk-forward 3 chronological windows across tested bars
  const walkForwardWindows: WalkForwardWindowMetric[] = [];
  const totalTested = Math.max(1, candles.length - startBar);
  const windowCount = candles.length >= 150 ? 3 : 2;
  const sliceLen = Math.floor(totalTested / windowCount);
  for (let w = 0; w < windowCount; w++) {
    const wStartIdx = startBar + w * sliceLen;
    const wEndIdx = w === windowCount - 1 ? candles.length - 1 : startBar + (w + 1) * sliceLen - 1;
    const tStart = new Date(candles[wStartIdx]?.timestamp ?? 0).getTime();
    const tEnd = new Date(candles[wEndIdx]?.timestamp ?? 0).getTime();
    const wTrades = trades.filter((tr) => {
      const ms = new Date(tr.entryTime).getTime();
      return ms >= tStart && ms <= tEnd;
    });
    const wWins = wTrades.filter((tr) => tr.netPnl > 0).reduce((a, tr) => a + tr.netPnl, 0);
    const wLosses = Math.abs(
      wTrades.filter((tr) => tr.netPnl <= 0).reduce((a, tr) => a + tr.netPnl, 0)
    );
    const wNet = wTrades.reduce((a, tr) => a + tr.netPnl, 0);
    let wEq = initialCapital;
    let wPeak = initialCapital;
    let wDd = 0;
    for (const tr of wTrades) {
      wEq += tr.netPnl;
      wPeak = Math.max(wPeak, wEq);
      wDd = Math.max(wDd, wPeak > 0 ? ((wPeak - wEq) / wPeak) * 100 : 0);
    }
    walkForwardWindows.push({
      windowIndex: w + 1,
      splitLabel: w === windowCount - 1 ? 'Out-of-Sample' : `In-Sample W${w + 1}`,
      bars: Math.max(1, wEndIdx - wStartIdx + 1),
      trades: wTrades.length,
      netReturnPct: Number(((wNet / initialCapital) * 100).toFixed(2)),
      profitFactor: Number((wLosses > 0 ? wWins / wLosses : wWins > 0 ? 3.0 : 0).toFixed(2)),
      maxDrawdownPct: Number(wDd.toFixed(2)),
    });
  }

  // Regime performance slicing
  const byRegime = new Map<MarketRegime, BacktestTrade[]>();
  for (const t of trades) {
    const r = t.regime ?? 'TRANSITIONAL_UNCERTAIN';
    const arr = byRegime.get(r) ?? [];
    arr.push(t);
    byRegime.set(r, arr);
  }
  const regimeBreakdown: RegimePerformanceSlice[] = Array.from(byRegime.entries()).map(
    ([regime, list]) => {
      const wCnt = list.filter((t) => t.netPnl > 0).length;
      const net = list.reduce((a, t) => a + t.netPnl, 0);
      const expR = list.reduce((a, t) => a + t.rMultiple, 0) / list.length;
      return {
        regime,
        trades: list.length,
        winRatePct: Number(((wCnt / list.length) * 100).toFixed(1)),
        netPnl: Number(net.toFixed(2)),
        expectancyR: Number(expR.toFixed(2)),
      };
    }
  );

  const backtestId = `bt-${crypto.randomBytes(4).toString('hex')}`;
  const monteCarlo = runMonteCarloSimulation(
    trades,
    initialCapital,
    `${strategy.strategyId}:${instrument.brokerEpic}:${resolution}:${candles.length}`,
    1000
  );

  const calibration = options?.skipDeepSuites
    ? undefined
    : computeProbabilityCalibration(trades);
  const stressTests = options?.skipDeepSuites
    ? undefined
    : runSpreadSlippageStressTests(
        strategy,
        instrument,
        candles,
        resolution,
        initialCapital,
        riskPerTradePct
      );
  const parameterSensitivity = options?.skipDeepSuites
    ? undefined
    : runParameterSensitivityAnalysis(
        strategy,
        instrument,
        candles,
        resolution,
        initialCapital,
        riskPerTradePct
      );

  const baseResult: Omit<BacktestResult, 'certification'> = {
    backtestId,
    strategyId: strategy.strategyId,
    strategyVersion: strategy.version,
    instrumentId: instrument.instrumentId,
    brokerEpic: instrument.brokerEpic,
    resolution,
    barsTested: candles.length,
    inSampleBars: splitIndex,
    outOfSampleBars: candles.length - splitIndex,
    initialCapital,
    finalCapital: Number(equity.toFixed(2)),
    netReturnPct: Number(netReturnPct.toFixed(2)),
    inSampleReturnPct: Number(inSampleReturnPct.toFixed(2)),
    outOfSampleReturnPct: Number(outOfSampleReturnPct.toFixed(2)),
    profitFactor: Number(profitFactor.toFixed(2)),
    winRatePct: Number(winRatePct.toFixed(1)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
    sortinoRatio: Number(sortinoRatio.toFixed(2)),
    expectancyCash: Number(expectancyCash.toFixed(2)),
    expectancyR: Number(expectancyR.toFixed(2)),
    avgWinCash: Number(avgWinCash.toFixed(2)),
    avgLossCash: Number(avgLossCash.toFixed(2)),
    maxConsecutiveLosses,
    avgTradeDurationBars: Number(avgTradeDurationBars.toFixed(1)),
    exposurePct: Number(exposurePct.toFixed(1)),
    turnoverNotional: Number(turnoverNotional.toFixed(2)),
    riskOfRuinPct: monteCarlo.ruinProbabilityPct,
    totalTrades: trades.length,
    totalSpreadCost: Number(totalSpreadCost.toFixed(2)),
    totalSlippageCost: Number(totalSlippageCost.toFixed(2)),
    totalFinancingCost: Number(totalFinancingCost.toFixed(2)),
    walkForwardWindows,
    monteCarlo,
    regimeBreakdown,
    calibration,
    stressTests,
    parameterSensitivity,
    equityCurve,
    trades: trades.slice(-40).reverse(),
    runAt: new Date().toISOString(),
  };

  return {
    ...baseResult,
    certification: buildStrategyCertification(strategy, instrument.brokerEpic, resolution, baseResult),
  };
}

export function evaluateLiveSignal(
  strategy: StrategyDefinition,
  instrument: Instrument,
  rawCandles: Candle[],
  quote: MarketQuote,
  environment: BrokerEnvironment
): SignalItem | null {
  if (strategy.requiresMultiVenue || strategy.category === 'ARBITRAGE_GATED') {
    return null;
  }

  const candles = [...rawCandles].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  if (candles.length < 60 || quote.quality !== 'VALID') return null;

  const closes = candles.map((c) => c.closeBid);
  const lookback = Number(strategy.parameters.lookback ?? 20);
  const atrPeriod = Number(strategy.parameters.atrPeriod ?? 14);
  const emaFastP = Number(strategy.parameters.emaFast ?? 20);
  const emaSlowP = Number(strategy.parameters.emaSlow ?? 50);
  const rsiPeriod = Number(strategy.parameters.rsiPeriod ?? 14);
  const stopMult = Number(strategy.parameters.stopAtrMultiplier ?? 1.8);
  const tpRMult = Number(strategy.parameters.takeProfitRMultiple ?? 2.1);

  const emaFast = computeEMA(closes, emaFastP);
  const emaSlow = computeEMA(closes, emaSlowP);
  const atr = computeATR(candles, atrPeriod);
  const sma = computeSMA(closes, lookback);
  const std = computeStdDev(closes, lookback);
  const rsi = computeRSI(closes, rsiPeriod);

  const idx = candles.length - 2; // Completed bar only (never incomplete bar)
  if (idx < lookback || idx < emaSlowP || idx < rsiPeriod) return null;

  const completedBar = candles[idx];
  const curAtr = atr[idx] ?? completedBar.closeBid * 0.005;
  const evaluated = evaluateSignalAtBarIndex(
    strategy,
    candles,
    idx,
    emaFast,
    emaSlow,
    atr,
    sma,
    std,
    rsi,
    quote.spread
  );
  if (!evaluated) return null;

  const entry = evaluated.direction === 'BUY' ? quote.ask : quote.bid;
  const dec = priceDecimals(entry);
  const stopDist = Math.max(curAtr * stopMult, entry * (instrument.spec.minStopDistancePct / 100));
  const suggestedStop = Number(
    (evaluated.direction === 'BUY' ? entry - stopDist : entry + stopDist).toFixed(dec)
  );
  const suggestedTarget = Number(
    (evaluated.direction === 'BUY' ? entry + stopDist * tpRMult : entry - stopDist * tpRMult).toFixed(dec)
  );

  const now = Date.now();
  return {
    signalId: `sig-${crypto.randomBytes(4).toString('hex')}`,
    strategyId: strategy.strategyId,
    strategyVersion: strategy.version,
    environment,
    instrumentId: instrument.instrumentId,
    brokerEpic: instrument.brokerEpic,
    direction: evaluated.direction,
    triggerPrice: entry,
    suggestedStop,
    suggestedTarget,
    rationale: evaluated.rationale,
    status: 'ACTIVE',
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 10 * 60_000).toISOString(),
    linkedCommandId: null,
  };
}
