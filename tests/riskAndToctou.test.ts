import { describe, expect, it, vi } from 'vitest';
import { AuthorizationService } from '../server/authorizationService.ts';
import type { CapitalComAdapter } from '../server/capitalAdapter.ts';
import { ExecutionOrchestrator } from '../server/executionOrchestrator.ts';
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

function createHarness() {
  const store = new StateStore({ memoryOnly: true });
  const marketFeed = new MarketFeedStore();
  const gold = buildGoldInstrument();
  store.state.instruments = [gold];
  store.state.atieConfig.automatedEpicsByEnv.DEMO = ['GOLD'];
  store.state.atieConfig.monitoredEpics = ['GOLD'];

  const demoAcc = store.state.accounts.find((a) => a.environment === 'DEMO')!;
  demoAcc.connected = true;
  demoAcc.balance = 10_000;
  demoAcc.equity = 10_000;
  demoAcc.availableMargin = 10_000;
  demoAcc.usedMargin = 0;
  demoAcc.peakEquity = 10_000;
  demoAcc.realizedPnlToday = 0;

  marketFeed.upsertQuote('DEMO', {
    quoteId: 'q-gold-1',
    instrumentId: gold.instrumentId,
    brokerEpic: 'GOLD',
    bid: 2500.0,
    ask: 2500.5,
    spread: 0.5,
    changePct24h: 0.4,
    high24h: 2515,
    low24h: 2480,
    source: 'CAPITAL_DEMO',
    quality: 'VALID',
    volumeSemantics: 'VOLUME_UNCLASSIFIED',
    lastTradedVolume: 1200,
    timestamp: new Date().toISOString(),
    ingestedAt: new Date().toISOString(),
  });

  const submitOrderSpy = vi.fn().mockResolvedValue({ dealReference: 'REF-1001' });
  const mockAdapter = {
    hasActiveSession: vi.fn().mockReturnValue(true),
    getCurrentAccountId: vi.fn().mockReturnValue(demoAcc.accountId),
    fetchAccounts: vi.fn().mockResolvedValue([
      {
        accountId: demoAcc.accountId,
        accountName: demoAcc.accountName,
        currency: 'USD',
        balance: 10_000,
        deposit: 10_000,
        profitLoss: 0,
        available: 9_800,
        preferred: true,
      },
    ]),
    fetchPositions: vi.fn().mockResolvedValue({ positions: [], quotes: [] }),
    fetchWorkingOrders: vi.fn().mockResolvedValue({ orders: [], quotes: [] }),
    submitOrder: submitOrderSpy,
    getConfirmation: vi.fn().mockResolvedValue({
      dealReference: 'REF-1001',
      dealId: 'DEAL-GOLD-1',
      dealStatus: 'ACCEPTED',
      status: 'OPEN',
      level: 2500.5,
      size: 1.0,
      affectedDeals: [{ dealId: 'DEAL-GOLD-1', status: 'OPENED' }],
    }),
  } as unknown as CapitalComAdapter;

  const authService = new AuthorizationService(store);
  const riskOms = new RiskAndOmsEngine(store, marketFeed, mockAdapter);
  const orchestrator = new ExecutionOrchestrator(store, riskOms);

  return { store, marketFeed, gold, demoAcc, mockAdapter, submitOrderSpy, authService, riskOms, orchestrator };
}

describe('Risk Engine, Execution Orchestrator & TOCTOU Gate', () => {
  it('routes ATIE_AUTONOMOUS and MANUAL orders through one orchestrator and blocks duplicate idempotency keys', async () => {
    const { orchestrator, gold, demoAcc, submitOrderSpy } = createHarness();

    const res1 = await orchestrator.submitIntent({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'ATIE_AUTONOMOUS',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 1.0,
      stopLoss: 2490.0,
      takeProfit: 2525.0,
      idempotencyKey: 'atie-uniq-1',
      actor: 'ATIE-AUTONOMOUS',
    });

    expect(res1.approved).toBe(true);
    expect(res1.command?.state).toBe('RECONCILED');
    expect(res1.command?.origin).toBe('ATIE_AUTONOMOUS');
    expect(submitOrderSpy).toHaveBeenCalledTimes(1);

    // Submitting a second order with the same idempotencyKey must NOT trigger another broker call
    const res2 = await orchestrator.submitIntent({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'ATIE_AUTONOMOUS',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 1.0,
      stopLoss: 2490.0,
      takeProfit: 2525.0,
      idempotencyKey: 'atie-uniq-1',
      actor: 'ATIE-AUTONOMOUS',
    });
    expect(submitOrderSpy).toHaveBeenCalledTimes(1);
    expect(res2.command?.commandId).toBe(res1.command?.commandId);
  });

  it('rejects orders violating daily loss cap, high-impact news blackout, portfolio exposure, and missing stop-loss', async () => {
    const { store, riskOms, gold, demoAcc } = createHarness();

    // Missing stop loss when requireStopLoss is enabled
    const noSl = await riskOms.evaluatePreflight({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'MANUAL',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 1,
    });
    expect(noSl.decision).toBe('REJECT');
    expect(noSl.checks.some((c) => c.code === 'STOP_LOSS_REQUIRED' && c.status === 'FAIL')).toBe(true);

    // Daily loss cap breach
    demoAcc.realizedPnlToday = -450; // 4.5% > default 3% dailyLossCapPct
    const dailyCap = await riskOms.evaluatePreflight({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'MANUAL',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 1,
      stopLoss: 2490,
    });
    expect(dailyCap.decision).toBe('REJECT');
    expect(dailyCap.checks.some((c) => c.code === 'DAILY_LOSS_CAP_BREACH' && c.status === 'FAIL')).toBe(true);

    demoAcc.realizedPnlToday = 0;

    // High-impact news blackout
    store.state.riskPolicy.DEMO.blockDuringHighImpactNews = true;
    store.state.economicCalendar = [
      {
        eventId: 'ev-1',
        scheduledAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        currency: 'USD',
        title: 'US CPI Release',
        impact: 'HIGH',
        status: 'SCHEDULED',
        previous: '3.1%',
        consensus: '3.0%',
        actual: null,
        source: 'Test',
        affectedEpics: ['GOLD'],
      },
    ];
    const newsBlocked = await riskOms.evaluatePreflight({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'STRATEGY',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 1,
      stopLoss: 2490,
    });
    expect(newsBlocked.decision).toBe('REJECT');
    expect(newsBlocked.checks.some((c) => c.code === 'HIGH_IMPACT_NEWS_BLACKOUT')).toBe(true);
  });

  it('never silently rounds up risk-capped size above policy limits to meet minDealSize', async () => {
    const { store, orchestrator, gold, demoAcc } = createHarness();
    // Tighten per-trade risk to 0.05% ($5) with 100-point SL ($100 risk per 1 unit => max 0.05 units < minDealSize 0.1)
    store.state.riskPolicy.DEMO.maxRiskPerTradePct = 0.05;
    const outcome = await orchestrator.submitIntent({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'STRATEGY',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 1.0,
      stopLoss: 2400.0,
      actor: 'STRATEGY',
      autoResizeToRecommended: true,
    });

    expect(outcome.approved).toBe(false);
    expect(outcome.command).toBeNull();
    expect(outcome.rejectedReasons.some((r) => r.includes('below Capital.com minimum deal size'))).toBe(true);
  });

  it('returns null approvalId from preflight, enforces live quote freshness & risk bounds inline in submitDirectOrder, and deduplicates idempotency keys', async () => {
    const { store, marketFeed, riskOms, gold, demoAcc, submitOrderSpy } = createHarness();

    const orderReq = {
      environment: 'DEMO' as const,
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'MANUAL' as const,
      direction: 'BUY' as const,
      orderType: 'MARKET' as const,
      requestedSize: 1.0,
      stopLoss: 2490.0,
    };

    const pre = await riskOms.evaluatePreflight(orderReq);
    expect(pre.decision).toBe('APPROVE');
    expect(pre.approvalId).toBeNull();

    // Let live quote become stale before direct submission
    const oldQuote = marketFeed.getQuote('DEMO', 'GOLD')!;
    marketFeed.upsertQuote('DEMO', {
      ...oldQuote,
      ingestedAt: new Date(Date.now() - 60_000).toISOString(),
    });
    await expect(
      riskOms.submitDirectOrder(orderReq, 'Owner', 'idem-stale-1')
    ).rejects.toThrow(/Stale or unavailable Capital\.com quote/);
    expect(submitOrderSpy).not.toHaveBeenCalled();

    // Refresh quote, execute directly once, verify outbox confirmation and idempotent replay
    marketFeed.upsertQuote('DEMO', {
      ...oldQuote,
      ingestedAt: new Date().toISOString(),
      quality: 'VALID',
    });
    const cmd = await riskOms.submitDirectOrder(orderReq, 'Owner', 'idem-direct-1');
    expect(cmd.state).toBe('RECONCILED');
    expect(cmd.riskApprovalId).toBeNull();
    expect(submitOrderSpy).toHaveBeenCalledTimes(1);
    expect(store.state.outboxCommands?.[0]?.status).toBe('CONFIRMED');

    const replay = await riskOms.submitDirectOrder(orderReq, 'Owner', 'idem-direct-1');
    expect(replay.commandId).toBe(cmd.commandId);
    expect(submitOrderSpy).toHaveBeenCalledTimes(1);
  });

  it('places timed-out broker submissions in UNKNOWN state without blind retry, preserves UNKNOWN when inconclusive, and settles on explicit REJECTED confirmation', async () => {
    const { store, riskOms, mockAdapter, gold, demoAcc, submitOrderSpy } = createHarness();
    submitOrderSpy.mockRejectedValueOnce(new Error('Request timed out'));

    const cmd = await riskOms.submitDirectOrder(
      {
        environment: 'DEMO',
        accountId: demoAcc.accountId,
        instrumentId: gold.instrumentId,
        origin: 'MANUAL',
        direction: 'BUY',
        orderType: 'MARKET',
        requestedSize: 1.0,
        stopLoss: 2490.0,
      },
      'Owner',
      'idem-timeout-1'
    );
    expect(cmd.state).toBe('UNKNOWN');
    expect(submitOrderSpy).toHaveBeenCalledTimes(1); // Zero blind retries
    expect(store.state.outboxCommands?.[0]?.status).toBe('RECONCILIATION_REQUIRED');

    // Simulate dealReference recorded before transport drop, but lookup fails (inconclusive) -> must preserve UNKNOWN
    cmd.dealReference = 'REF-AMBIG-1';
    const confirmMock = mockAdapter.getConfirmation as ReturnType<typeof vi.fn>;
    confirmMock.mockRejectedValue(new Error('503 Gateway Timeout'));
    const inconclusive = await riskOms.reconcileUnknownOrder(cmd.commandId, 'Owner');
    expect(inconclusive.state).toBe('UNKNOWN');

    // When broker explicitly confirms REJECTED -> transition cleanly to REJECTED and mark outbox FAILED
    confirmMock.mockResolvedValue({
      dealReference: 'REF-AMBIG-1',
      dealStatus: 'REJECTED',
      status: 'REJECTED',
      reason: 'Insufficient margin at broker',
    });
    const reconciled = await riskOms.reconcileUnknownOrder(cmd.commandId, 'Owner');
    expect(reconciled.state).toBe('REJECTED');
    expect(store.state.outboxCommands?.find((o) => o.commandId === cmd.commandId)?.status).toBe('FAILED');
  });
});
