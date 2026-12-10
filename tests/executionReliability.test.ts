import { describe, expect, it, vi } from 'vitest';
import type { CapitalComAdapter } from '../server/capitalAdapter.ts';
import { MarketFeedStore } from '../server/marketFeed.ts';
import { RiskAndOmsEngine } from '../server/riskAndOms.ts';
import { StateStore } from '../server/store.ts';
import type { Instrument } from '../server/types.ts';

function buildGoldInstrument(): Instrument {
  return {
    instrumentId: 'CAP-GOLD',
    provider: 'CAPITAL_COM',
    brokerEpic: 'GOLD',
    displayName: 'Gold',
    normalizedSymbol: 'XAUUSD',
    assetClass: 'COMMODITY',
    underlyingKind: 'SPOT_METAL',
    contractType: 'CFD',
    marketRegion: 'Global',
    baseCurrency: 'XAU',
    quoteCurrency: 'USD',
    marketStatus: 'TRADEABLE',
    accountEligibility: 'ELIGIBLE',
    eligibilityReason: 'Verified dealing rules',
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
      leverageMax: 200,
      marginFactorPct: 0.5,
      supportsMarket: true,
      supportsLimit: true,
      supportsStop: true,
      supportsStopLoss: true,
      supportsTakeProfit: true,
      supportsPartialClose: true,
      supportsGuaranteedStop: true,
      sessionHours: '24/5',
      timezone: 'UTC',
      overnightFeeLongPct: -0.02,
      overnightFeeShortPct: 0.005,
      commissionPerLot: 0,
      verifiedAt: new Date().toISOString(),
    },
  };
}

function createOrderHarness(adapterOverrides?: Partial<CapitalComAdapter>) {
  const store = new StateStore({ memoryOnly: true });
  const marketFeed = new MarketFeedStore();
  const gold = buildGoldInstrument();
  store.state.instruments = [gold];

  const demoAcc = store.state.accounts.find((a) => a.environment === 'DEMO')!;
  demoAcc.connected = true;
  demoAcc.balance = 10_000;
  demoAcc.equity = 10_000;
  demoAcc.availableMargin = 10_000;
  demoAcc.usedMargin = 0;
  demoAcc.peakEquity = 10_000;

  const nowIso = new Date().toISOString();
  marketFeed.upsertQuote('DEMO', {
    quoteId: 'q-gold',
    instrumentId: gold.instrumentId,
    brokerEpic: 'GOLD',
    bid: 2500.0,
    ask: 2500.5,
    spread: 0.5,
    changePct24h: 0.3,
    high24h: 2515,
    low24h: 2480,
    source: 'CAPITAL_DEMO',
    quality: 'VALID',
    volumeSemantics: 'VOLUME_UNCLASSIFIED',
    lastTradedVolume: 500,
    timestamp: nowIso,
    ingestedAt: nowIso,
  });

  const submitOrderSpy = vi.fn().mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
    return { dealReference: 'REF-CONC-1' };
  });

  const capitalAdapter = {
    hasActiveSession: () => true,
    fetchMarketDetail: vi.fn().mockResolvedValue({
      instrument: gold,
      quote: marketFeed.getQuote('DEMO', 'GOLD'),
    }),
    submitOrder: submitOrderSpy,
    getConfirmation: vi.fn().mockResolvedValue({
      dealStatus: 'ACCEPTED',
      dealId: 'DEAL-CONC-1',
      level: 2500.5,
      size: 0.5,
      affectedDeals: [{ dealId: 'DEAL-CONC-1', status: 'OPEN' }],
    }),
    fetchPositions: vi.fn().mockResolvedValue([]),
    fetchWorkingOrders: vi.fn().mockResolvedValue([]),
    fetchAccounts: vi.fn().mockResolvedValue([]),
    fetchAccountPreferences: vi.fn().mockResolvedValue({ hedgingMode: true, leverages: {} }),
    ...adapterOverrides,
  } as unknown as CapitalComAdapter;

  const riskOms = new RiskAndOmsEngine(store, marketFeed, capitalAdapter);
  return { store, gold, demoAcc, riskOms, submitOrderSpy };
}

describe('Phase 5: Execution Concurrency & Reliability', () => {
  it('coalesces simultaneous concurrent submitDirectOrder calls sharing the same idempotencyKey', async () => {
    const { demoAcc, gold, riskOms, submitOrderSpy, store } = createOrderHarness();

    const req = {
      environment: 'DEMO' as const,
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'MANUAL' as const,
      direction: 'BUY' as const,
      orderType: 'MARKET' as const,
      requestedSize: 0.5,
      stopLoss: 2490,
      takeProfit: 2530,
      idempotencyKey: 'concurrent-idem-key-001',
    };

    const [cmd1, cmd2, cmd3] = await Promise.all([
      riskOms.submitDirectOrder(req, 'Owner'),
      riskOms.submitDirectOrder(req, 'Owner'),
      riskOms.submitDirectOrder(req, 'Owner'),
    ]);

    expect(submitOrderSpy).toHaveBeenCalledTimes(1);
    expect(cmd1.commandId).toBe(cmd2.commandId);
    expect(cmd2.commandId).toBe(cmd3.commandId);
    expect(store.state.orders).toHaveLength(1);
    expect(cmd1.state).toBe('RECONCILED');
  });

  it('tracks PARTIALLY_FILLED when confirmed size is smaller than requestedSize', async () => {
    const { demoAcc, gold, riskOms } = createOrderHarness({
      getConfirmation: vi.fn().mockResolvedValue({
        dealStatus: 'ACCEPTED',
        dealId: 'DEAL-PARTIAL-1',
        level: 2500.5,
        size: 0.4,
        affectedDeals: [{ dealId: 'DEAL-PARTIAL-1', status: 'OPEN' }],
      }),
    });

    const cmd = await riskOms.submitDirectOrder(
      {
        environment: 'DEMO',
        accountId: demoAcc.accountId,
        instrumentId: gold.instrumentId,
        origin: 'MANUAL',
        direction: 'BUY',
        orderType: 'MARKET',
        requestedSize: 1.0,
        stopLoss: 2490,
        takeProfit: 2530,
        idempotencyKey: 'partial-fill-key-1',
      },
      'Owner'
    );

    expect(cmd.state).toBe('PARTIALLY_FILLED');
    expect(cmd.filledSize).toBe(0.4);
    expect(cmd.remainingSize).toBe(0.6);
  });

  it('transitions ambiguous broker responses to UNKNOWN + RECONCILIATION_REQUIRED outbox without blind retry', async () => {
    const { demoAcc, gold, riskOms, store } = createOrderHarness({
      submitOrder: vi.fn().mockRejectedValue(new Error('ETIMEDOUT broker gateway')),
    });

    const cmd = await riskOms.submitDirectOrder(
      {
        environment: 'DEMO',
        accountId: demoAcc.accountId,
        instrumentId: gold.instrumentId,
        origin: 'MANUAL',
        direction: 'BUY',
        orderType: 'MARKET',
        requestedSize: 0.5,
        stopLoss: 2490,
        takeProfit: 2530,
        idempotencyKey: 'timeout-key-1',
      },
      'Owner'
    );

    expect(cmd.state).toBe('UNKNOWN');
    const outbox = store.state.outboxCommands?.find((o) => o.commandId === cmd.commandId);
    expect(outbox?.status).toBe('RECONCILIATION_REQUIRED');
    expect(store.state.incidents.some((inc) => inc.title.includes(cmd.commandId))).toBe(true);
  });
});
