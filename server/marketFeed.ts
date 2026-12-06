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

/**
 * Stores ONLY authentic market quotes and OHLCV bars ingested from Capital.com
 * REST and WebSocket endpoints (plus mirrored PAPER quotes). Never fabricates prices.
 */
export class MarketFeedStore {
  private quotesByEnv: Record<BrokerEnvironment, Record<string, MarketQuote>> = {
    PAPER: {},
    DEMO: {},
    LIVE: {},
  };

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
    this.quotesByEnv[environment][quote.brokerEpic] = {
      ...prev,
      ...quote,
    };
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
    return updated;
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
      const age = now - new Date(q.ingestedAt).getTime();
      if (q.quality === 'VALID' && age > maxAgeMs) {
        map[epic] = { ...q, quality: 'STALE' };
      }
    }
  }

  public clearEnvironment(environment: BrokerEnvironment): void {
    this.quotesByEnv[environment] = {};
    for (const k of this.candlesByKey.keys()) {
      if (k.startsWith(`${environment}:`)) {
        this.candlesByKey.delete(k);
      }
    }
  }
}
