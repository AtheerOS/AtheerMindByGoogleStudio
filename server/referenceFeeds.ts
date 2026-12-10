import type { MarketFeedStore } from './marketFeed.ts';
import type { BrokerEnvironment, ReferenceFeedQuote } from './types.ts';

/**
 * Optional read-only external reference venue feeds (REF_FUTURES / REF_CRYPTO).
 * Fetches non-blocking benchmark quotes (CME WTI/Gold ETF/Futures proxies & Binance Spot Crypto)
 * purely for Cognitive Swarm cross-market basis & confirmation — NEVER for execution.
 * Gracefully degrades to DEGRADED/OFFLINE when disabled or network restricted, allowing
 * native Capital.com OTC synthetic CVD proxies to carry full signal duty.
 */
export class ReferenceFeedService {
  private enabled = false;
  private quotes: ReferenceFeedQuote[] = [];
  private timer: NodeJS.Timeout | null = null;
  private lastRefreshMs = 0;

  constructor(private readonly marketFeed: MarketFeedStore) {}

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(next: boolean): void {
    this.enabled = Boolean(next);
    if (!this.enabled) {
      this.quotes = this.quotes.map((q) => ({ ...q, status: 'OFFLINE' }));
    }
  }

  public start(intervalMs = 30_000): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (this.enabled) {
        void this.refreshFeeds('DEMO');
      }
    }, intervalMs);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public getQuotes(): ReferenceFeedQuote[] {
    return [...this.quotes];
  }

  public async refreshFeeds(environment: BrokerEnvironment = 'DEMO'): Promise<ReferenceFeedQuote[]> {
    const nowIso = new Date().toISOString();
    this.lastRefreshMs = Date.now();

    if (!this.enabled) {
      this.quotes = [
        {
          source: 'REF_CRYPTO',
          symbol: 'BTCUSDT',
          mappedEpic: 'BTCUSD',
          lastPrice: this.marketFeed.getQuote(environment, 'BTCUSD')?.bid ?? 0,
          changePct24h: 0,
          volume24h: 0,
          orderFlowImbalance: 0,
          basisBps: 0,
          status: 'OFFLINE',
          updatedAt: nowIso,
        },
        {
          source: 'REF_FUTURES',
          symbol: 'CL=F',
          mappedEpic: 'OIL_CRUDE',
          lastPrice: this.marketFeed.getQuote(environment, 'OIL_CRUDE')?.bid ?? 0,
          changePct24h: 0,
          volume24h: 0,
          orderFlowImbalance: 0,
          basisBps: 0,
          status: 'OFFLINE',
          updatedAt: nowIso,
        },
      ];
      return this.getQuotes();
    }

    const nextQuotes: ReferenceFeedQuote[] = [];

    // 1. Read-only Crypto reference feed (Binance public 24hr ticker)
    const btcLocal = this.marketFeed.getQuote(environment, 'BTCUSD');
    try {
      const res = await fetch(
        'https://api.binance.com/api/v3/ticker/24hr?symbol=BTCUSDT',
        { signal: AbortSignal.timeout(2500) }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          lastPrice?: string;
          priceChangePercent?: string;
          quoteVolume?: string;
        };
        const lastPrice = Number(data.lastPrice ?? 0);
        const changePct24h = Number(data.priceChangePercent ?? 0);
        const volume24h = Number(data.quoteVolume ?? 0);
        const localMid = btcLocal ? (btcLocal.bid + btcLocal.ask) / 2 : lastPrice;
        const basisBps =
          localMid > 0 && lastPrice > 0
            ? Number((((lastPrice - localMid) / localMid) * 10_000).toFixed(2))
            : 0;
        const imbalance = Math.max(-1, Math.min(1, changePct24h / 5));
        nextQuotes.push({
          source: 'REF_CRYPTO',
          symbol: 'BTCUSDT',
          mappedEpic: 'BTCUSD',
          lastPrice: Number(lastPrice.toFixed(2)),
          changePct24h: Number(changePct24h.toFixed(2)),
          volume24h: Math.round(volume24h),
          orderFlowImbalance: Number(imbalance.toFixed(3)),
          basisBps,
          status: lastPrice > 0 ? 'LIVE' : 'DEGRADED',
          updatedAt: nowIso,
        });
      } else {
        throw new Error(`HTTP ${res.status}`);
      }
    } catch {
      const synth = this.marketFeed.getSyntheticFlow(environment, 'BTCUSD');
      nextQuotes.push({
        source: 'REF_CRYPTO',
        symbol: 'BTCUSDT',
        mappedEpic: 'BTCUSD',
        lastPrice: btcLocal ? Number(((btcLocal.bid + btcLocal.ask) / 2).toFixed(2)) : 0,
        changePct24h: btcLocal?.changePct24h ?? 0,
        volume24h: 0,
        orderFlowImbalance: synth ? Math.max(-1, Math.min(1, synth.synthCvd / 10)) : 0,
        basisBps: 0,
        status: 'DEGRADED',
        updatedAt: nowIso,
      });
    }

    // 2. Read-only Futures proxy (CL=F / WTI Crude benchmark via Yahoo Finance chart endpoint)
    const oilLocal = this.marketFeed.getQuote(environment, 'OIL_CRUDE');
    try {
      const res = await fetch(
        'https://query1.finance.yahoo.com/v8/finance/chart/CL=F?interval=5m&range=1d',
        { signal: AbortSignal.timeout(2500) }
      );
      if (res.ok) {
        const json = (await res.json()) as {
          chart?: {
            result?: Array<{
              meta?: { regularMarketPrice?: number; chartPreviousClose?: number; regularMarketVolume?: number };
            }>;
          };
        };
        const meta = json.chart?.result?.[0]?.meta;
        const lastPrice = Number(meta?.regularMarketPrice ?? 0);
        const prevClose = Number(meta?.chartPreviousClose ?? lastPrice);
        const changePct = prevClose > 0 ? ((lastPrice - prevClose) / prevClose) * 100 : 0;
        const localMid = oilLocal ? (oilLocal.bid + oilLocal.ask) / 2 : lastPrice;
        const basisBps =
          localMid > 0 && lastPrice > 0
            ? Number((((lastPrice - localMid) / localMid) * 10_000).toFixed(2))
            : 0;
        nextQuotes.push({
          source: 'REF_FUTURES',
          symbol: 'CL=F',
          mappedEpic: 'OIL_CRUDE',
          lastPrice: Number(lastPrice.toFixed(3)),
          changePct24h: Number(changePct.toFixed(2)),
          volume24h: Math.round(Number(meta?.regularMarketVolume ?? 0)),
          orderFlowImbalance: Number(Math.max(-1, Math.min(1, changePct / 3)).toFixed(3)),
          basisBps,
          status: lastPrice > 0 ? 'LIVE' : 'DEGRADED',
          updatedAt: nowIso,
        });
      } else {
        throw new Error(`HTTP ${res.status}`);
      }
    } catch {
      const synth = this.marketFeed.getSyntheticFlow(environment, 'OIL_CRUDE');
      nextQuotes.push({
        source: 'REF_FUTURES',
        symbol: 'CL=F',
        mappedEpic: 'OIL_CRUDE',
        lastPrice: oilLocal ? Number(((oilLocal.bid + oilLocal.ask) / 2).toFixed(3)) : 0,
        changePct24h: oilLocal?.changePct24h ?? 0,
        volume24h: 0,
        orderFlowImbalance: synth ? Math.max(-1, Math.min(1, synth.synthCvd / 10)) : 0,
        basisBps: 0,
        status: 'DEGRADED',
        updatedAt: nowIso,
      });
    }

    this.quotes = nextQuotes;
    return this.getQuotes();
  }

  public getLastRefreshMs(): number {
    return this.lastRefreshMs;
  }
}
