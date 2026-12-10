import type { Candle } from '../types/trading.ts';

export interface ChartComputeRequest {
  requestId: number;
  candles: Candle[];
  priceSide: 'BID' | 'ASK';
  smaPeriod: number;
  emaFast: number;
  emaSlow: number;
  bbPeriod: number;
  bbStdDev: number;
}

export interface ChartOrderBlockOverlay {
  direction: 'BULLISH' | 'BEARISH';
  high: number;
  low: number;
  startIndex: number;
}

export interface ChartFvgOverlay {
  direction: 'BULLISH' | 'BEARISH';
  top: number;
  bottom: number;
  startIndex: number;
}

export interface ChartComputeResult {
  requestId: number;
  sma: (number | null)[];
  emaFast: (number | null)[];
  emaSlow: (number | null)[];
  bb: ({ mid: number; upper: number; lower: number } | null)[];
  orderBlocks: ChartOrderBlockOverlay[];
  fvgs: ChartFvgOverlay[];
  swingHigh: number | null;
  swingLow: number | null;
}

function calcSMA(values: number[], period: number): (number | null)[] {
  return values.map((_, i) => {
    if (i + 1 < period) return null;
    let sum = 0;
    for (let k = i - period + 1; k <= i; k++) sum += values[k];
    return sum / period;
  });
}

function calcEMA(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function calcBB(values: number[], period: number, mult: number) {
  const sma = calcSMA(values, period);
  return values.map((_, i) => {
    const m = sma[i];
    if (m === null || i + 1 < period) return null;
    let sq = 0;
    for (let k = i - period + 1; k <= i; k++) sq += Math.pow(values[k] - m, 2);
    const sd = Math.sqrt(sq / period);
    return { mid: m, upper: m + mult * sd, lower: m - mult * sd };
  });
}

export function computeChartOverlaysSync(req: ChartComputeRequest): ChartComputeResult {
  const closes = req.candles.map((c) => (req.priceSide === 'BID' ? c.closeBid : c.closeAsk));
  const highs = req.candles.map((c) => (req.priceSide === 'BID' ? c.highBid : c.highAsk));
  const lows = req.candles.map((c) => (req.priceSide === 'BID' ? c.lowBid : c.lowAsk));
  const opens = req.candles.map((c) => (req.priceSide === 'BID' ? c.openBid : c.openAsk));

  const sma = calcSMA(closes, req.smaPeriod);
  const emaFast = calcEMA(closes, req.emaFast);
  const emaSlow = calcEMA(closes, req.emaSlow);
  const bb = calcBB(closes, req.bbPeriod, req.bbStdDev);

  const fvgs: ChartFvgOverlay[] = [];
  const orderBlocks: ChartOrderBlockOverlay[] = [];
  let swingHigh: number | null = null;
  let swingLow: number | null = null;

  for (let i = 2; i < req.candles.length; i++) {
    if (lows[i] > highs[i - 2]) {
      fvgs.push({
        direction: 'BULLISH',
        bottom: highs[i - 2],
        top: lows[i],
        startIndex: i - 2,
      });
    } else if (highs[i] < lows[i - 2]) {
      fvgs.push({
        direction: 'BEARISH',
        bottom: highs[i],
        top: lows[i - 2],
        startIndex: i - 2,
      });
    }
  }

  for (let i = 1; i < req.candles.length - 1; i++) {
    const prevBear = closes[i - 1] < opens[i - 1];
    const curBull = closes[i] > opens[i];
    if (prevBear && curBull && closes[i] > highs[i - 1]) {
      orderBlocks.push({
        direction: 'BULLISH',
        high: highs[i - 1],
        low: lows[i - 1],
        startIndex: i - 1,
      });
    }
    const prevBull = closes[i - 1] > opens[i - 1];
    const curBear = closes[i] < opens[i];
    if (prevBull && curBear && closes[i] < lows[i - 1]) {
      orderBlocks.push({
        direction: 'BEARISH',
        high: highs[i - 1],
        low: lows[i - 1],
        startIndex: i - 1,
      });
    }

    if (
      i >= 2 &&
      i <= req.candles.length - 3 &&
      highs[i] >= highs[i - 1] &&
      highs[i] >= highs[i - 2] &&
      highs[i] >= highs[i + 1] &&
      highs[i] >= highs[i + 2]
    ) {
      swingHigh = highs[i];
    }
    if (
      i >= 2 &&
      i <= req.candles.length - 3 &&
      lows[i] <= lows[i - 1] &&
      lows[i] <= lows[i - 2] &&
      lows[i] <= lows[i + 1] &&
      lows[i] <= lows[i + 2]
    ) {
      swingLow = lows[i];
    }
  }

  return {
    requestId: req.requestId,
    sma,
    emaFast,
    emaSlow,
    bb,
    orderBlocks: orderBlocks.slice(-4),
    fvgs: fvgs.slice(-4),
    swingHigh,
    swingLow,
  };
}

if (typeof self !== 'undefined' && typeof (self as unknown as { Window?: unknown }).Window === 'undefined') {
  self.onmessage = (event: MessageEvent<ChartComputeRequest>) => {
    const result = computeChartOverlaysSync(event.data);
    (self as unknown as { postMessage: (msg: ChartComputeResult) => void }).postMessage(result);
  };
}
