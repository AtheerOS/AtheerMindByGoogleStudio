import type {
  BrokerEnvironment,
  Candle,
  CandleResolution,
  MarketQuote,
} from './types.ts';

interface CachedCandles {
  candles: Candle[];
  fetchedAtMs: number;
}

export interface SyntheticFlowMetrics {
  tickArrivalIntensity: number;
  synthCvd: number;
  spreadAdjustedStress: number;
  lastTickImpulse: number;
  updatedAt: string;
}

/**
 * Stores ONLY authentic market quotes and OHLCV bars ingested from Capital.com
 * REST and WebSocket endpoints (plus mirrored PAPER quotes). Never fabricates prices.
 * Synthesizes non-price OTC order-flow proxies (Hawkes tick arrival, synthetic CVD,
 * spread stress) while preserving raw quote volumeSemantics = VOLUME_UNCLASSIFIED.
 */
export class MarketFeedStore {
  private quotesByEnv: Record<BrokerEnvironment, Record<string, MarketQuote>> = {
    PAPER: {},
    DEMO: {},
    LIVE: {},
  };

  private synthFlowByEnv: Record<BrokerEnvironment, Record<string, SyntheticFlowMetrics>> = {
    PAPER: {},
    DEMO: {},
    LIVE: {},
  };

  private lastTickAtByKey: Map<string, number> = new Map();
  private candlesByKey: Map<string, CachedCandles> = new Map();

  private isValidTickValues(
    bid: number,
    ask: number,
    timestamp: string,
    prev?: MarketQuote
  ): boolean {
    if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0 || bid > ask) {
      return false;
    }
    const newTsMs = Date.parse(timestamp);
    if (!Number.isFinite(newTsMs)) {
      return false;
    }
    if (prev && prev.quality === 'VALID') {
      const prevTsMs = Date.parse(prev.timestamp);
      if (Number.isFinite(prevTsMs) && newTsMs < prevTsMs) {
        return false;
      }
    }
    return true;
  }

  private updateSyntheticFlow(
    environment: BrokerEnvironment,
    quote: MarketQuote,
    prev?: MarketQuote
  ): void {
    const epic = quote.brokerEpic;
    const key = `${environment}:${epic}`;
    const nowMs = Date.now();
    const prevTickMs = this.lastTickAtByKey.get(key) ?? nowMs - 1000;
    const dtSec = Math.max(0.05, (nowMs - prevTickMs) / 1000);
    this.lastTickAtByKey.set(key, nowMs);

    const instantRate = Math.min(20, 1 / dtSec);
    const existing = this.synthFlowByEnv[environment][epic];
    const alpha = 0.22;
    const tickArrivalIntensity = existing
      ? Number(((1 - alpha) * existing.tickArrivalIntensity + alpha * instantRate).toFixed(3))
      : Number(instantRate.toFixed(3));

    const curMid = (quote.bid + quote.ask) / 2;
    const prevMid = prev ? (prev.bid + prev.ask) / 2 : curMid;
    const midDelta = curMid - prevMid;
    const halfSpread = Math.max(quote.spread * 0.5, curMid * 0.00005);
    const normalizedImpulse = Math.max(-2, Math.min(2, midDelta / halfSpread));
    const weightedImpulse = Number((normalizedImpulse * Math.max(0.5, tickArrivalIntensity * 0.4)).toFixed(4));
    const decayedCvd = (existing?.synthCvd ?? 0) * 0.992;
    const synthCvd = Number((decayedCvd + weightedImpulse).toFixed(4));
    const spreadBps = curMid > 0 ? (quote.spread / curMid) * 10_000 : 0;
    const spreadAdjustedStress = Number(
      (spreadBps * (1 + tickArrivalIntensity * 0.12)).toFixed(3)
    );

    this.synthFlowByEnv[environment][epic] = {
      tickArrivalIntensity,
      synthCvd,
      spreadAdjustedStress,
      lastTickImpulse: weightedImpulse,
      updatedAt: new Date(nowMs).toISOString(),
    };
  }

  public getSyntheticFlow(
    environment: BrokerEnvironment,
    epic: string
  ): SyntheticFlowMetrics | undefined {
    return this.synthFlowByEnv[environment][epic];
  }

  public getAllSyntheticFlow(
    environment: BrokerEnvironment
  ): Record<string, SyntheticFlowMetrics> {
    return { ...this.synthFlowByEnv[environment] };
  }

  public getQuote(environment: BrokerEnvironment, epic: string): MarketQuote | undefined {
    return this.quotesByEnv[environment][epic];
  }

  public getAllQuotes(environment: BrokerEnvironment): Record<string, MarketQuote> {
    return { ...this.quotesByEnv[environment] };
  }

  public upsertQuote(environment: BrokerEnvironment, quote: MarketQuote): boolean {
    const prev = this.quotesByEnv[environment][quote.brokerEpic];
    if (
      quote.quality === 'VALID' &&
      !this.isValidTickValues(quote.bid, quote.ask, quote.timestamp, prev)
    ) {
      return false;
    }
    const nextQuote: MarketQuote = {
      ...prev,
      ...quote,
    };
    this.quotesByEnv[environment][quote.brokerEpic] = nextQuote;
    if (nextQuote.quality === 'VALID') {
      this.updateSyntheticFlow(environment, nextQuote, prev);
    }
    return true;
  }

  public applyStreamingTick(
    environment: BrokerEnvironment,
    instrumentId: string,
    tick: {
      brokerEpic: string;
      bid: number;
      ask: number;
      bidQty?: number | null;
      askQty?: number | null;
      timestamp: string;
    }
  ): MarketQuote | null {
    const prev = this.quotesByEnv[environment][tick.brokerEpic];
    if (!this.isValidTickValues(tick.bid, tick.ask, tick.timestamp, prev)) {
      return null;
    }
    const nowIso = new Date().toISOString();
    const updated: MarketQuote = {
      quoteId: `cap-ws-${tick.brokerEpic}-${Date.now()}`,
      instrumentId: prev?.instrumentId ?? instrumentId,
      brokerEpic: tick.brokerEpic,
      bid: tick.bid,
      ask: tick.ask,
      bidQty: tick.bidQty ?? prev?.bidQty ?? null,
      askQty: tick.askQty ?? prev?.askQty ?? null,
      spread: Number((tick.ask - tick.bid).toFixed(6)),
      changePct24h: prev?.changePct24h ?? 0,
      high24h: prev?.high24h ? Math.max(prev.high24h, tick.ask) : tick.ask,
      low24h: prev?.low24h ? Math.min(prev.low24h, tick.bid) : tick.bid,
      source:
        environment === 'LIVE'
          ? 'CAPITAL_LIVE'
          : environment === 'PAPER'
          ? 'PAPER_SIM'
          : 'CAPITAL_DEMO',
      quality: 'VALID',
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      lastTradedVolume: prev?.lastTradedVolume ?? null,
      timestamp: tick.timestamp,
      ingestedAt: nowIso,
    };
    this.quotesByEnv[environment][tick.brokerEpic] = updated;
    this.updateSyntheticFlow(environment, updated, prev);
    return updated;
  }

  public healCandleGaps(candles: Candle[], resolutionMs: number, maxBridgeBars = 4): Candle[] {
    if (candles.length < 2 || resolutionMs <= 0) return candles;
    const sorted = [...candles].sort(
      (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
    );
    const healed: Candle[] = [];
    for (let i = 0; i < sorted.length; i++) {
      const cur = sorted[i];
      healed.push(cur);
      if (i < sorted.length - 1) {
        const curMs = Date.parse(cur.timestamp);
        const nextMs = Date.parse(sorted[i + 1].timestamp);
        if (Number.isFinite(curMs) && Number.isFinite(nextMs)) {
          const gapSteps = Math.floor((nextMs - curMs) / resolutionMs) - 1;
          if (gapSteps >= 1 && gapSteps <= maxBridgeBars) {
            for (let step = 1; step <= gapSteps; step++) {
              healed.push({
                timestamp: new Date(curMs + step * resolutionMs).toISOString(),
                openBid: cur.closeBid,
                highBid: cur.closeBid,
                lowBid: cur.closeBid,
                closeBid: cur.closeBid,
                openAsk: cur.closeAsk,
                highAsk: cur.closeAsk,
                lowAsk: cur.closeAsk,
                closeAsk: cur.closeAsk,
                lastTradedVolume: 0,
                volumeSemantics: cur.volumeSemantics,
                source: cur.source,
                gapFlag: true,
              });
            }
          }
        }
      }
    }
    return healed;
  }

  public setCandles(
    environment: BrokerEnvironment,
    epic: string,
    resolution: CandleResolution,
    candles: Candle[]
  ): void {
    const key = `${environment}:${epic}:${resolution}`;
    this.candlesByKey.set(key, {
      candles,
      fetchedAtMs: Date.now(),
    });
  }

  public getCandles(
    environment: BrokerEnvironment,
    epic: string,
    resolution: CandleResolution,
    maxAgeMs = 4500
  ): Candle[] | null {
    const key = `${environment}:${epic}:${resolution}`;
    const entry = this.candlesByKey.get(key);
    if (!entry) return null;
    if (Date.now() - entry.fetchedAtMs > maxAgeMs) return null;
    return entry.candles;
  }

  public refreshFreshness(environment: BrokerEnvironment, maxAgeMs: number): void {
    const now = Date.now();
    const map = this.quotesByEnv[environment];
    for (const epic of Object.keys(map)) {
      const q = map[epic];
      if (!q) continue;
      const ingestedMs = Date.parse(q.ingestedAt);
      const brokerMs = Date.parse(q.timestamp);
      const ingestedAge = Number.isFinite(ingestedMs) ? now - ingestedMs : Infinity;
      const brokerAge = Number.isFinite(brokerMs) ? now - brokerMs : Infinity;
      const age = Math.max(ingestedAge, brokerAge);
      if (q.quality === 'VALID' && age > maxAgeMs) {
        map[epic] = { ...q, quality: 'STALE' };
      }
    }
  }

  public clearEnvironment(environment: BrokerEnvironment): void {
    this.quotesByEnv[environment] = {};
    this.synthFlowByEnv[environment] = {};
    for (const k of this.candlesByKey.keys()) {
      if (k.startsWith(`${environment}:`)) {
        this.candlesByKey.delete(k);
      }
    }
  }
}
