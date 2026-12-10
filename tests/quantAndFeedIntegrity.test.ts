import { describe, expect, it, vi } from 'vitest';
import { extractCandlestickMicrostructure } from '../server/atieEngine.ts';
import type { CapitalComAdapter } from '../server/capitalAdapter.ts';
import { MarketFeedStore } from '../server/marketFeed.ts';
import { PaperExecutionAdapter } from '../server/paperAdapter.ts';
import { RiskAndOmsEngine } from '../server/riskAndOms.ts';
import { StateStore } from '../server/store.ts';
import { computeProbabilityCalibration } from '../server/strategies.ts';
import type { BacktestTrade, Candle, Instrument, MarketQuote } from '../server/types.ts';

function buildInstrument(epic: string, assetClass: Instrument['assetClass']): Instrument {
  return {
    instrumentId: `CAP-${epic}`,
    provider: 'CAPITAL_COM',
    brokerEpic: epic,
    displayName: epic,
    normalizedSymbol: epic,
    assetClass,
    underlyingKind: 'CFD_INDEX',
    contractType: 'CFD',
    marketRegion: 'Global',
    baseCurrency: epic,
    quoteCurrency: 'USD',
    marketStatus: 'TRADEABLE',
    accountEligibility: 'ELIGIBLE',
    eligibilityReason: 'Verified',
    inWatchlist: true,
    spec: {
      specVersion: 'v1',
      tickSize: 0.01,
      lotSize: 1,
      contractSize: 1,
      minDealSize: 0.1,
      maxDealSize: 500,
      sizeIncrement: 0.1,
      minStopDistancePct: 0.05,
      leverageMax: 100,
      marginFactorPct: 1,
      supportsMarket: true,
      supportsLimit: true,
      supportsStop: true,
      supportsStopLoss: true,
      supportsTakeProfit: true,
      supportsPartialClose: true,
      supportsGuaranteedStop: true,
      sessionHours: '24/5',
      timezone: 'UTC',
      overnightFeeLongPct: 0,
      overnightFeeShortPct: 0,
      commissionPerLot: 0,
      verifiedAt: new Date().toISOString(),
    },
  };
}

function makeHourlyCandles(startMs: number, count: number, prices: number[]): Candle[] {
  return Array.from({ length: count }, (_, i) => {
    const p = prices[i];
    return {
      timestamp: new Date(startMs + i * 3_600_000).toISOString(),
      openBid: p,
      highBid: p + 1,
      lowBid: p - 1,
      closeBid: p,
      openAsk: p + 0.1,
      highAsk: p + 1.1,
      lowAsk: p - 0.9,
      closeAsk: p + 0.1,
      lastTradedVolume: 100,
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      source: 'CAPITAL_DEMO',
    };
  });
}

describe('Phase 4: Quantitative & Market Data Integrity', () => {
  it('never leaks IN_SAMPLE trades into out-of-sample probability calibration when OOS < 4', () => {
    const trades: BacktestTrade[] = [];
    for (let i = 0; i < 16; i++) {
      trades.push({
        entryTime: new Date(Date.now() - (20 - i) * 3_600_000).toISOString(),
        exitTime: new Date(Date.now() - (19 - i) * 3_600_000).toISOString(),
        direction: 'BUY',
        entryPrice: 100,
        exitPrice: 102,
        size: 1,
        grossPnl: 20,
        spreadAndSlippageCost: 1,
        financingCost: 0,
        netPnl: 19,
        rMultiple: 1.5,
        barsHeld: 4,
        regime: 'TRENDING_UP',
        split: 'IN_SAMPLE',
      });
    }
    // Only 2 OOS trades -> must report INSUFFICIENT_SAMPLE & sampleSize 2, never fall back to IN_SAMPLE
    trades.push(
      { ...trades[0], split: 'OUT_OF_SAMPLE', netPnl: -10 },
      { ...trades[0], split: 'OUT_OF_SAMPLE', netPnl: 12 }
    );

    const cal = computeProbabilityCalibration(trades);
    expect(cal.calibrationQuality).toBe('INSUFFICIENT_SAMPLE');
    expect(cal.sampleSize).toBe(2);
    expect(cal.buckets).toEqual([]);
    expect(cal.outOfSampleWinRatePct).toBe(50);
  });

  it('aligns multi-asset VaR & correlation strictly by candle timestamp rather than bar index', () => {
    const store = new StateStore({ memoryOnly: true });
    const feed = new MarketFeedStore();
    const assetA = buildInstrument('GOLD', 'COMMODITY');
    const assetB = buildInstrument('BTCUSD', 'CRYPTO');
    store.state.instruments = [assetA, assetB];

    const paperAcc = store.state.accounts.find((a) => a.environment === 'PAPER')!;
    paperAcc.connected = true;
    paperAcc.balance = 50_000;
    paperAcc.equity = 50_000;
    paperAcc.availableMargin = 45_000;
    paperAcc.usedMargin = 5_000;

    const now = Date.now();
    const qGold: MarketQuote = {
      quoteId: 'qg',
      instrumentId: assetA.instrumentId,
      brokerEpic: 'GOLD',
      bid: 2500,
      ask: 2500.5,
      spread: 0.5,
      changePct24h: 0.2,
      high24h: 2510,
      low24h: 2490,
      source: 'PAPER_SIM',
      quality: 'VALID',
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      lastTradedVolume: 100,
      timestamp: new Date(now).toISOString(),
      ingestedAt: new Date(now).toISOString(),
    };
    const qBtc: MarketQuote = {
      ...qGold,
      quoteId: 'qb',
      instrumentId: assetB.instrumentId,
      brokerEpic: 'BTCUSD',
      bid: 50000,
      ask: 50020,
      spread: 20,
    };
    feed.upsertQuote('PAPER', qGold);
    feed.upsertQuote('PAPER', qBtc);

    // 25 aligned hourly bars starting at identical anchor, vs completely disjoint timestamps
    const anchor = Math.floor(now / 3_600_000) * 3_600_000 - 30 * 3_600_000;
    const pricesA = Array.from({ length: 26 }, (_, i) => 2400 * Math.pow(1 + (i % 2 === 0 ? 0.01 : -0.005), 1));
    // Give asset B identical bar timestamps for test 1 vs 30-min shifted timestamps for disjoint test
    const candlesA = makeHourlyCandles(anchor, 26, pricesA);
    const candlesBDisjoint = makeHourlyCandles(anchor + 1_800_000, 26, pricesA.map((p) => p * 20));

    feed.setCandles('PAPER', 'GOLD', 'HOUR', candlesA);
    feed.setCandles('PAPER', 'BTCUSD', 'HOUR', candlesBDisjoint);

    store.state.positions = [
      {
        positionId: 'pos-a',
        dealId: 'd-a',
        environment: 'PAPER',
        accountId: paperAcc.accountId,
        instrumentId: assetA.instrumentId,
        brokerEpic: 'GOLD',
        direction: 'BUY',
        size: 1,
        entryPrice: 2500,
        currentBid: 2500,
        currentAsk: 2500.5,
        stopLoss: 2450,
        takeProfit: 2600,
        unrealizedPnl: 0,
        financingCost: 0,
        marginUsed: 125,
        origin: 'MANUAL',
        strategyId: null,
        openedAt: new Date(now).toISOString(),
        lastReconciledAt: new Date(now).toISOString(),
        status: 'OPEN',
        reconciliationStatus: 'CONFIRMED',
      },
      {
        positionId: 'pos-b',
        dealId: 'd-b',
        environment: 'PAPER',
        accountId: paperAcc.accountId,
        instrumentId: assetB.instrumentId,
        brokerEpic: 'BTCUSD',
        direction: 'BUY',
        size: 0.1,
        entryPrice: 50000,
        currentBid: 50000,
        currentAsk: 50020,
        stopLoss: 48000,
        takeProfit: 54000,
        unrealizedPnl: 0,
        financingCost: 0,
        marginUsed: 250,
        origin: 'MANUAL',
        strategyId: null,
        openedAt: new Date(now).toISOString(),
        lastReconciledAt: new Date(now).toISOString(),
        status: 'OPEN',
        reconciliationStatus: 'CONFIRMED',
      },
    ];

    const paperAdapter = new PaperExecutionAdapter(store, feed);
    const noopCap = { hasActiveSession: () => false } as unknown as CapitalComAdapter;
    const riskOms = new RiskAndOmsEngine(store, feed, noopCap, paperAdapter);

    const metricsDisjoint = riskOms.computePortfolioRiskMetrics('PAPER');
    expect(metricsDisjoint.dataCoverageNote).toContain('1 unaligned pair(s) used 0.35 prior');

    // Now provide aligned timestamps and inverse returns -> diversification benefit rises significantly
    const pricesBInverse = Array.from({ length: 26 }, (_, i) =>
      48000 * (i % 2 === 0 ? 0.99 : 1.005)
    );
    const candlesBAligned = makeHourlyCandles(anchor, 26, pricesBInverse);
    feed.setCandles('PAPER', 'BTCUSD', 'HOUR', candlesBAligned);

    const metricsAligned = riskOms.computePortfolioRiskMetrics('PAPER');
    expect(metricsAligned.dataCoverageNote).toContain('timestamp-aligned candle returns');
    expect(metricsAligned.diversificationBenefitPct).toBeGreaterThan(metricsDisjoint.diversificationBenefitPct);
  });

  it('detects stale broker-source timestamps even when ingestedAt is fresh and rejects out-of-order ticks', async () => {
    const store = new StateStore({ memoryOnly: true });
    const feed = new MarketFeedStore();
    const gold = buildInstrument('GOLD', 'COMMODITY');
    store.state.instruments = [gold];

    const demoAcc = store.state.accounts.find((a) => a.environment === 'DEMO')!;
    demoAcc.connected = true;
    demoAcc.balance = 10_000;
    demoAcc.equity = 10_000;
    demoAcc.availableMargin = 10_000;

    const now = Date.now();
    const staleBrokerTs = new Date(now - 60_000).toISOString();
    const freshIngestedTs = new Date(now).toISOString();

    feed.upsertQuote('DEMO', {
      quoteId: 'q-stale-src',
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      bid: 2500,
      ask: 2500.5,
      spread: 0.5,
      changePct24h: 0,
      high24h: 2510,
      low24h: 2490,
      source: 'CAPITAL_DEMO',
      quality: 'VALID',
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      lastTradedVolume: 100,
      timestamp: staleBrokerTs,
      ingestedAt: freshIngestedTs,
    });

    feed.refreshFreshness('DEMO', 15_000);
    expect(feed.getQuote('DEMO', 'GOLD')?.quality).toBe('STALE');

    // Out-of-order tick older than newer tick must be rejected
    const newerTs = new Date(now - 1000).toISOString();
    const olderTs = new Date(now - 5000).toISOString();
    const acceptedNew = feed.applyStreamingTick('DEMO', gold.instrumentId, {
      brokerEpic: 'GOLD',
      bid: 2505,
      ask: 2505.5,
      timestamp: newerTs,
    });
    expect(acceptedNew).not.toBeNull();
    const rejectedOld = feed.applyStreamingTick('DEMO', gold.instrumentId, {
      brokerEpic: 'GOLD',
      bid: 2501,
      ask: 2501.5,
      timestamp: olderTs,
    });
    expect(rejectedOld).toBeNull();
    expect(feed.getQuote('DEMO', 'GOLD')?.bid).toBe(2505);

    // Preflight also rejects stale broker timestamp even before refreshFreshness runs
    const preflightFeed = new MarketFeedStore();
    const capMock = {
      hasActiveSession: () => true,
      fetchMarketDetail: vi.fn().mockRejectedValue(new Error('offline')),
    } as unknown as CapitalComAdapter;
    const riskOms = new RiskAndOmsEngine(store, preflightFeed, capMock);
    const upsertedStaleSrc = preflightFeed.upsertQuote('DEMO', {
      quoteId: 'q-stale-preflight',
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      bid: 2510,
      ask: 2510.5,
      spread: 0.5,
      changePct24h: 0,
      high24h: 2520,
      low24h: 2490,
      source: 'CAPITAL_DEMO',
      quality: 'VALID',
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      lastTradedVolume: 100,
      timestamp: new Date(now - 120_000).toISOString(),
      ingestedAt: new Date(now).toISOString(),
    });
    expect(upsertedStaleSrc).toBe(true);
    const preflight = await riskOms.evaluatePreflight({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'MANUAL',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.1,
      stopLoss: 2490,
      takeProfit: 2540,
    });
    expect(preflight.decision).toBe('REJECT');
    expect(preflight.checks.some((c) => c.code === 'QUOTE_STALE_OR_UNKNOWN')).toBe(true);
  });

  it('explicitly labels candlestick microstructure telemetry as Level-1/OHLC proxy', () => {
    const candles = makeHourlyCandles(Date.now() - 10 * 3_600_000, 10, [
      100, 101, 102, 103, 104, 105, 106, 107, 108, 109,
    ]);
    const micro = extractCandlestickMicrostructure(candles);
    expect(micro.summary).toContain('Level-1/OHLC proxy');
  });
});
