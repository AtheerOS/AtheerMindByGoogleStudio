import type {
  Candle,
  Instrument,
  MarketQuote,
  SmcAnalysisSummary,
  SmcFairValueGap,
  SmcOrderBlock,
  SmcPivots,
} from './types.ts';

export interface BaseMarketDetector {
  analyze(params: {
    epic: string;
    candles: Candle[];
    quote?: MarketQuote;
    instrument?: Instrument;
  }): SmcAnalysisSummary;
}

export function inferDecimalPlacesFromInstrument(
  instrument?: Instrument,
  quote?: MarketQuote,
  candles?: Candle[]
): number {
  const factor = instrument?.spec.decimalPlacesFactor;
  if (typeof factor === 'number' && factor > 0) {
    if (factor >= 10) {
      const logVal = Math.round(Math.log10(factor));
      if (logVal >= 0 && logVal <= 6) return logVal;
    }
    if (factor >= 0 && factor <= 6 && Number.isInteger(factor)) {
      return factor;
    }
  }
  const tick = instrument?.spec.tickSize;
  if (tick && tick > 0) {
    const s = tick.toString();
    if (s.includes('.')) return Math.min(6, s.split('.')[1].length);
  }
  const refPrice = quote?.bid ?? candles?.[candles.length - 1]?.closeBid ?? 100;
  if (refPrice < 5) return 5;
  if (refPrice < 250) return 3;
  return 2;
}

export function calculatePipsBetweenPrices(
  epic: string,
  entryPrice: number,
  currentPrice: number,
  direction: 'BUY' | 'SELL'
): number {
  const diff = direction === 'BUY' ? currentPrice - entryPrice : entryPrice - currentPrice;
  const upper = epic.toUpperCase();
  if (upper.includes('OIL') || upper.includes('USOIL') || upper.includes('WTI') || upper.includes('BRENT')) {
    return Number((diff * 100).toFixed(1));
  }
  if (upper.includes('JPY')) {
    return Number((diff * 100).toFixed(1));
  }
  if (upper.includes('GOLD') || upper.includes('XAU') || upper.includes('SILVER') || upper.includes('US100') || upper.includes('US500')) {
    return Number((diff * 10).toFixed(1));
  }
  return Number((diff * 10000).toFixed(1));
}

export function calculateSpreadPips(epic: string, spreadRaw: number): number {
  if (!Number.isFinite(spreadRaw) || spreadRaw <= 0) return 0;
  return Math.abs(calculatePipsBetweenPrices(epic, 0, spreadRaw, 'BUY'));
}

/**
 * Quantitative Smart Money Concepts (SMC) & Ping-Pong Pivot Detector.
 * Extracts Fair Value Gaps (FVG), engulfing Order Blocks (OB),
 * local Swing High/Low pivots, and Trend Explosion impulse guards.
 */
export class SMCMarketDetector implements BaseMarketDetector {
  constructor(
    private readonly fvgMinSizeOverride?: number,
    private readonly swingLookback = 3
  ) {}

  private roundDec(val: number, decimals: number): number {
    return Number(val.toFixed(Math.min(6, Math.max(0, decimals))));
  }

  private detectFvgs(
    candles: Candle[],
    decimals: number,
    minGap: number,
    currentPrice: number
  ): SmcFairValueGap[] {
    const fvgs: SmcFairValueGap[] = [];
    if (candles.length < 3) return fvgs;

    for (let i = 2; i < candles.length; i++) {
      const c1 = candles[i - 2];
      const c3 = candles[i];

      if (c3.lowBid > c1.highBid) {
        const gapSize = this.roundDec(c3.lowBid - c1.highBid, decimals);
        if (gapSize >= minGap) {
          const top = this.roundDec(c3.lowBid, decimals);
          const bottom = this.roundDec(c1.highBid, decimals);
          const subsequent = candles.slice(i + 1);
          const isMitigated = subsequent.some((b) => b.lowBid <= bottom) || currentPrice <= bottom;
          fvgs.push({
            direction: 'BULLISH',
            top,
            bottom,
            gapSize,
            isMitigated,
          });
        }
      } else if (c3.highBid < c1.lowBid) {
        const gapSize = this.roundDec(c1.lowBid - c3.highBid, decimals);
        if (gapSize >= minGap) {
          const top = this.roundDec(c1.lowBid, decimals);
          const bottom = this.roundDec(c3.highBid, decimals);
          const subsequent = candles.slice(i + 1);
          const isMitigated = subsequent.some((b) => b.highBid >= top) || currentPrice >= top;
          fvgs.push({
            direction: 'BEARISH',
            top,
            bottom,
            gapSize,
            isMitigated,
          });
        }
      }
    }
    return fvgs.slice(-5);
  }

  private detectOrderBlocks(candles: Candle[], decimals: number): SmcOrderBlock[] {
    const obs: SmcOrderBlock[] = [];
    if (candles.length < 4) return obs;

    for (let i = 1; i < candles.length - 1; i++) {
      const prevC = candles[i];
      const currC = candles[i + 1];
      const bodyPrev = Math.abs(prevC.closeBid - prevC.openBid);
      const bodyCurr = Math.abs(currC.closeBid - currC.openBid);
      const safePrev = Math.max(bodyPrev, prevC.closeBid * 0.00005, 0.0001);

      // Bullish OB: down candle followed by strong bullish engulfing displacement
      if (
        prevC.closeBid < prevC.openBid &&
        currC.closeBid > currC.openBid &&
        bodyCurr > bodyPrev * 1.4 &&
        currC.closeBid > prevC.highBid
      ) {
        obs.push({
          direction: 'BULLISH',
          high: this.roundDec(prevC.highBid, decimals),
          low: this.roundDec(prevC.lowBid, decimals),
          strength: Number((bodyCurr / safePrev).toFixed(2)),
        });
      } else if (
        prevC.closeBid > prevC.openBid &&
        currC.closeBid < currC.openBid &&
        bodyCurr > bodyPrev * 1.4 &&
        currC.closeBid < prevC.lowBid
      ) {
        // Bearish OB: up candle followed by strong bearish engulfing displacement
        obs.push({
          direction: 'BEARISH',
          high: this.roundDec(prevC.highBid, decimals),
          low: this.roundDec(prevC.lowBid, decimals),
          strength: Number((bodyCurr / safePrev).toFixed(2)),
        });
      }
    }

    return obs.slice(-4);
  }

  private detectPingPongPivots(candles: Candle[], decimals: number, epic: string): SmcPivots {
    if (candles.length < this.swingLookback * 2 + 1) {
      return {
        lastSwingHigh: null,
        lastSwingLow: null,
        isTrendExplosion: false,
        consecutiveDirection: 'MIXED',
        recentMoveMagnitude: 0,
      };
    }

    const recent = candles.slice(-15);
    let swingHigh = -Infinity;
    let swingLow = Infinity;
    for (const bar of recent) {
      if (bar.highBid > swingHigh) swingHigh = bar.highBid;
      if (bar.lowBid < swingLow) swingLow = bar.lowBid;
    }

    const last3 = candles.slice(-3);
    const consecutiveBull = last3.every((c) => c.closeBid > c.openBid);
    const consecutiveBear = last3.every((c) => c.closeBid < c.openBid);
    const totalMove = Math.abs(last3[last3.length - 1].closeBid - last3[0].openBid);

    // Average bar range over last 12 bars so Trend Explosion adapts across OIL, GOLD, FX
    const lookWindow = candles.slice(-12);
    const avgRange =
      lookWindow.reduce((sum, c) => sum + Math.max(0, c.highBid - c.lowBid), 0) /
      Math.max(1, lookWindow.length);
    const oilFloor = epic.toUpperCase().includes('OIL') ? 0.25 : avgRange * 2.6;
    const explosionThreshold = Math.max(oilFloor, avgRange * 2.4);

    const isTrendExplosion = (consecutiveBull || consecutiveBear) && totalMove > explosionThreshold;

    return {
      lastSwingHigh: Number.isFinite(swingHigh) ? this.roundDec(swingHigh, decimals) : null,
      lastSwingLow: Number.isFinite(swingLow) ? this.roundDec(swingLow, decimals) : null,
      isTrendExplosion,
      consecutiveDirection: consecutiveBull ? 'BULL' : consecutiveBear ? 'BEAR' : 'MIXED',
      recentMoveMagnitude: this.roundDec(totalMove, decimals),
    };
  }

  public analyze(params: {
    epic: string;
    candles: Candle[];
    quote?: MarketQuote;
    instrument?: Instrument;
  }): SmcAnalysisSummary {
    const sorted = [...params.candles].sort(
      (a, b) => (Date.parse(a.timestamp) || 0) - (Date.parse(b.timestamp) || 0)
    );
    const decimals = inferDecimalPlacesFromInstrument(params.instrument, params.quote, sorted);
    const currentPrice = this.roundDec(
      params.quote?.bid ?? sorted[sorted.length - 1]?.closeBid ?? 0,
      decimals
    );
    const minGap =
      this.fvgMinSizeOverride ??
      (params.epic.toUpperCase().includes('OIL')
        ? 0.015
        : Math.max(0.0001, Number((currentPrice * 0.0002).toFixed(decimals))));

    const rawSpread =
      params.quote && params.quote.ask >= params.quote.bid
        ? params.quote.ask - params.quote.bid
        : 0;

    return {
      epic: params.epic,
      currentPrice,
      decimalPlaces: decimals,
      spreadPips: calculateSpreadPips(params.epic, rawSpread),
      fvgs: this.detectFvgs(sorted, decimals, minGap, currentPrice),
      orderBlocks: this.detectOrderBlocks(sorted, decimals),
      pivots: this.detectPingPongPivots(sorted, decimals, params.epic),
      computedAt: new Date().toISOString(),
    };
  }
}
