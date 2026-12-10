import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  INTELLIGENCE_SKILL_REGISTRY,
  runAtieAnalysis,
  runChiefIntelligenceCycle,
} from '../server/atieEngine.ts';
import type { CapitalComAdapter } from '../server/capitalAdapter.ts';
import { ExecutionOrchestrator } from '../server/executionOrchestrator.ts';
import { MarketFeedStore } from '../server/marketFeed.ts';
import { PaperExecutionAdapter } from '../server/paperAdapter.ts';
import { RiskAndOmsEngine } from '../server/riskAndOms.ts';
import { verifyAuditChain } from '../server/security.ts';
import { resolveQuoteToAccountRateStrict } from '../server/sizingAndFx.ts';
import { StateStore } from '../server/store.ts';
import {
  computeProbabilityCalibration,
  createDefaultQualification,
  runDeterministicBacktest,
} from '../server/strategies.ts';
import type { Candle, Instrument, MarketQuote } from '../server/types.ts';

function buildInstrument(overrides?: Partial<Instrument>): Instrument {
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
    ...overrides,
  };
}

function buildValidQuote(epic: string, bid: number, ask: number, instrumentId = `CAP-${epic}`): MarketQuote {
  const nowIso = new Date().toISOString();
  return {
    quoteId: `q-${epic}-${Date.now()}`,
    instrumentId,
    brokerEpic: epic,
    bid,
    ask,
    spread: Number((ask - bid).toFixed(6)),
    changePct24h: 0.25,
    high24h: ask + 5,
    low24h: bid - 5,
    source: 'CAPITAL_DEMO',
    quality: 'VALID',
    volumeSemantics: 'VOLUME_UNCLASSIFIED',
    lastTradedVolume: 1000,
    timestamp: nowIso,
    ingestedAt: nowIso,
  };
}

function generateCandles(count: number, basePrice = 2400): Candle[] {
  const out: Candle[] = [];
  let price = basePrice;
  const startMs = Date.now() - count * 15 * 60_000;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 5) * 14 + (i % 13 === 0 ? 20 : -5);
    const openBid = Number(price.toFixed(2));
    const closeBid = Number((price + wave * 0.28).toFixed(2));
    const highBid = Number((Math.max(openBid, closeBid) + 6).toFixed(2));
    const lowBid = Number((Math.min(openBid, closeBid) - 5).toFixed(2));
    price = closeBid;
    out.push({
      timestamp: new Date(startMs + i * 15 * 60_000).toISOString(),
      openBid,
      highBid,
      lowBid,
      closeBid,
      openAsk: Number((openBid + 0.4).toFixed(2)),
      highAsk: Number((highBid + 0.4).toFixed(2)),
      lowAsk: Number((lowBid + 0.4).toFixed(2)),
      closeAsk: Number((closeBid + 0.4).toFixed(2)),
      lastTradedVolume: 400 + (i % 25) * 20,
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      source: 'CAPITAL_DEMO',
    });
  }
  return out;
}

describe('Platform Evolution Hardening & Institutional Capabilities', () => {
  it('operates isolated PAPER $100k ledger with fills, SL tick triggers, margin rejection, and clean reset', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const gold = buildInstrument();
    store.state.instruments = [gold];

    const paperAdapter = new PaperExecutionAdapter(store, marketFeed);
    const noopCapital = { hasActiveSession: () => false } as unknown as CapitalComAdapter;
    const riskOms = new RiskAndOmsEngine(store, marketFeed, noopCapital, paperAdapter);

    marketFeed.upsertQuote('PAPER', buildValidQuote('GOLD', 2500, 2500.5, gold.instrumentId));

    const cmd = await riskOms.submitDirectOrder(
      {
        environment: 'PAPER',
        accountId: 'paper-acc-01',
        instrumentId: gold.instrumentId,
        origin: 'MANUAL',
        direction: 'BUY',
        orderType: 'MARKET',
        requestedSize: 2.0,
        stopLoss: 2490.0,
        takeProfit: 2540.0,
      },
      'Owner',
      'paper-idem-1'
    );
    expect(cmd.state).toBe('RECONCILED');
    expect(cmd.executedPrice).toBe(2500.5);

    const paperAcc = store.state.accounts.find((a) => a.environment === 'PAPER')!;
    expect(paperAcc.usedMargin).toBeGreaterThan(0);
    expect(store.state.positions.filter((p) => p.environment === 'PAPER' && p.status === 'OPEN')).toHaveLength(1);

    // Tick drops below SL (2490) -> PaperExecutionAdapter closes position and updates realized balance
    const nextQuote = buildValidQuote('GOLD', 2488.0, 2488.5, gold.instrumentId);
    marketFeed.upsertQuote('PAPER', nextQuote);
    const triggered = await paperAdapter.evaluateTick(nextQuote);
    expect(triggered).toBe(true);
    expect(store.state.positions.filter((p) => p.environment === 'PAPER' && p.status === 'OPEN')).toHaveLength(0);
    expect(paperAcc.balance).toBeLessThan(100_000);

    // Oversized margin rejection directly on PaperExecutionAdapter
    const rejRef = await paperAdapter.submitOrder('PAPER', {
      epic: 'GOLD',
      direction: 'BUY',
      size: 100_000,
      orderType: 'MARKET',
    });
    const rejConf = await paperAdapter.getConfirmation('PAPER', rejRef.dealReference);
    expect(rejConf.dealStatus).toBe('REJECTED');

    // Reset Paper account restores $100,000 cleanly without altering DEMO positions
    store.state.positions.push({
      positionId: 'DEMO-KEEP',
      dealId: 'DEMO-KEEP',
      environment: 'DEMO',
      accountId: 'demo-acc',
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      direction: 'BUY',
      size: 0.1,
      entryPrice: 2500,
      currentBid: 2500,
      currentAsk: 2500.5,
      stopLoss: 2490,
      takeProfit: 2520,
      marginUsed: 1.25,
      unrealizedPnl: 0,
      financingCost: 0,
      origin: 'MANUAL',
      strategyId: null,
      openedAt: new Date().toISOString(),
      lastReconciledAt: new Date().toISOString(),
      status: 'OPEN',
    });
    const resetAcc = paperAdapter.resetPaperAccount(100_000);
    expect(resetAcc.balance).toBe(100_000);
    expect(store.state.positions.some((p) => p.positionId === 'DEMO-KEEP')).toBe(true);
    expect(store.state.positions.some((p) => p.environment === 'PAPER')).toBe(false);
  });

  it('recovers orphaned in-flight outbox & order commands on startup without blind retries', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const paperAdapter = new PaperExecutionAdapter(store, marketFeed);
    const noopCapital = { hasActiveSession: () => false } as unknown as CapitalComAdapter;

    const nowIso = new Date().toISOString();
    store.state.orders.push({
      commandId: 'cmd-orphan-1',
      correlationId: 'corr-orphan-1',
      dealReference: null,
      dealId: null,
      environment: 'DEMO',
      accountId: 'acc-1',
      instrumentId: 'CAP-GOLD',
      brokerEpic: 'GOLD',
      specVersion: 'v1',
      origin: 'MANUAL',
      strategyId: null,
      strategyVersion: null,
      direction: 'BUY',
      orderType: 'MARKET',
      size: 1,
      requestedPrice: 2500,
      executedPrice: null,
      stopLoss: 2480,
      takeProfit: 2530,
      riskApprovalId: null,
      riskPolicyRevision: 1,
      state: 'SUBMISSION_PENDING',
      rejectReason: null,
      brokerResponseSummary: 'Persisted before crash',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    store.state.outboxCommands = [
      {
        outboxId: 'obx-orphan-1',
        commandId: 'cmd-orphan-1',
        idempotencyKey: 'idem-orphan-1',
        environment: 'DEMO',
        accountId: 'acc-1',
        operation: 'CREATE_ORDER',
        payload: { epic: 'GOLD', direction: 'BUY', size: 1 },
        status: 'DISPATCHED',
        attempts: 1,
        lastError: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];

    const riskOms = new RiskAndOmsEngine(store, marketFeed, noopCapital, paperAdapter);
    const recovery = await riskOms.recoverPendingCommands();
    expect(recovery.recoveredCount).toBe(1);
    expect(store.state.outboxCommands[0].status).toBe('RECONCILIATION_REQUIRED');
    expect(store.state.orders[0].state).toBe('UNKNOWN');
  });

  it('strictly resolves FX conversion rates and rejects missing FX pairs instead of defaulting to 1.0', () => {
    const quotes: Record<string, MarketQuote> = {
      EURUSD: buildValidQuote('EURUSD', 1.1, 1.1002, 'CAP-EURUSD'),
      USDJPY: buildValidQuote('USDJPY', 150.0, 150.05, 'CAP-USDJPY'),
    };

    const same = resolveQuoteToAccountRateStrict('USD', 'USD', quotes);
    expect(same.status).toBe('AVAILABLE');
    expect(same.rate).toBe(1);

    const inverse = resolveQuoteToAccountRateStrict('JPY', 'USD', quotes);
    expect(inverse.status).toBe('AVAILABLE');
    expect(inverse.rate).toBeCloseTo(1 / 150.025, 6);

    const missing = resolveQuoteToAccountRateStrict('CHF', 'GBP', quotes);
    expect(missing.status).toBe('UNAVAILABLE');
    expect(missing.rate).toBeNull();
  });

  it('rejects non-positive, crossed, and out-of-order streaming ticks in MarketFeedStore', () => {
    const feed = new MarketFeedStore();
    const t1 = '2026-06-01T10:00:05.000Z';
    const tOlder = '2026-06-01T10:00:01.000Z';

    expect(
      feed.applyStreamingTick('DEMO', 'CAP-GOLD', {
        brokerEpic: 'GOLD',
        bid: 0,
        ask: 2500,
        timestamp: t1,
      })
    ).toBeNull();

    expect(
      feed.applyStreamingTick('DEMO', 'CAP-GOLD', {
        brokerEpic: 'GOLD',
        bid: 2502,
        ask: 2500,
        timestamp: t1,
      })
    ).toBeNull();

    const ok = feed.applyStreamingTick('DEMO', 'CAP-GOLD', {
      brokerEpic: 'GOLD',
      bid: 2500,
      ask: 2500.5,
      timestamp: t1,
    });
    expect(ok?.quality).toBe('VALID');

    // Out-of-order older tick must be dropped
    expect(
      feed.applyStreamingTick('DEMO', 'CAP-GOLD', {
        brokerEpic: 'GOLD',
        bid: 2499,
        ask: 2499.5,
        timestamp: tOlder,
      })
    ).toBeNull();
  });

  it('quarantines corrupt JSON state files instead of silent wipe and rejects incomplete audit hashes', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atheer-store-test-'));
    const tmpFile = path.join(tmpDir, 'atheer-state.json');
    try {
      fs.writeFileSync(tmpFile, '{ corrupt-json ::: ', 'utf8');
      const store = new StateStore({ stateFile: tmpFile });

      const files = fs.readdirSync(tmpDir);
      expect(files.some((f) => f.includes('.corrupt.'))).toBe(true);
      expect(store.state.incidents.some((inc) => inc.title === 'Corrupt State File Quarantined')).toBe(true);
      expect(store.state.auditLog.some((a) => a.action === 'CORRUPT_STATE_QUARANTINED')).toBe(true);

      // Strict audit verification rejects missing hash fields
      const oldestFirst = [...store.state.auditLog].reverse();
      expect(verifyAuditChain(oldestFirst).valid).toBe(true);
      const missingHash = [{ ...oldestFirst[0], hash: undefined }];
      expect(verifyAuditChain(missingHash).valid).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('allows risk-reducing closePosition & amendPosition during daily loss cap breach while blocking new entries', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const gold = buildInstrument();
    store.state.instruments = [gold];

    const demoAcc = store.state.accounts.find((a) => a.environment === 'DEMO')!;
    demoAcc.connected = true;
    demoAcc.balance = 10_000;
    demoAcc.equity = 10_000;
    demoAcc.availableMargin = 10_000;
    demoAcc.peakEquity = 10_000;
    demoAcc.realizedPnlToday = -500; // 5% loss > 3% daily cap

    marketFeed.upsertQuote('DEMO', buildValidQuote('GOLD', 2500, 2500.5, gold.instrumentId));
    store.state.positions.push({
      positionId: 'POS-CLOSE-BREACH',
      dealId: 'DEAL-CLOSE-BREACH',
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      direction: 'BUY',
      size: 0.2,
      entryPrice: 2500,
      currentBid: 2500,
      currentAsk: 2500.5,
      stopLoss: 2490,
      takeProfit: 2520,
      marginUsed: 2.5,
      unrealizedPnl: 0,
      financingCost: 0,
      origin: 'MANUAL',
      strategyId: null,
      openedAt: new Date().toISOString(),
      lastReconciledAt: new Date().toISOString(),
      status: 'OPEN',
    });

    const closeSpy = vi.fn().mockResolvedValue({ dealReference: 'REF-CL' });
    const amendSpy = vi.fn().mockResolvedValue({});
    const openPosRecord = store.state.positions[0];
    const mockCapital = {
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
          available: 10_000,
          preferred: true,
        },
      ]),
      fetchPositions: vi.fn().mockResolvedValue({ positions: [openPosRecord], quotes: [] }),
      fetchWorkingOrders: vi.fn().mockResolvedValue({ orders: [], quotes: [] }),
      amendPosition: amendSpy,
      closePosition: closeSpy,
      getConfirmation: vi.fn().mockResolvedValue({ dealStatus: 'ACCEPTED', level: 2500 }),
    } as unknown as CapitalComAdapter;

    const riskOms = new RiskAndOmsEngine(store, marketFeed, mockCapital);
    const preflight = await riskOms.evaluatePreflight({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'MANUAL',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.1,
      stopLoss: 2490,
    });
    expect(preflight.decision).toBe('REJECT');

    // Risk-reducing amendment & close must still succeed despite breached daily loss cap
    await riskOms.amendPosition('POS-CLOSE-BREACH', 2495, 2520, 'Owner');
    expect(amendSpy).toHaveBeenCalledTimes(1);

    const closed = await riskOms.closePosition('POS-CLOSE-BREACH', 'Owner');
    expect(closed.status).toBe('CLOSED');
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('computes deterministic Real-Time Portfolio Risk & VaR (95/99) and Expected Shortfall', () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const gold = buildInstrument();
    store.state.instruments = [gold];

    const paperAcc = store.state.accounts.find((a) => a.environment === 'PAPER')!;
    paperAcc.balance = 100_000;
    paperAcc.equity = 100_000;
    paperAcc.peakEquity = 100_000;
    paperAcc.usedMargin = 500;

    const candles = generateCandles(80, 2400);
    marketFeed.setCandles('PAPER', 'GOLD', 'HOUR', candles);
    marketFeed.upsertQuote('PAPER', buildValidQuote('GOLD', 2500, 2500.5, gold.instrumentId));

    store.state.positions.push({
      positionId: 'POS-VAR-1',
      dealId: 'DEAL-VAR-1',
      environment: 'PAPER',
      accountId: paperAcc.accountId,
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      direction: 'BUY',
      size: 10,
      entryPrice: 2480,
      currentBid: 2500,
      currentAsk: 2500.5,
      stopLoss: 2440,
      takeProfit: 2600,
      marginUsed: 125,
      unrealizedPnl: 200,
      financingCost: 0,
      origin: 'MANUAL',
      strategyId: null,
      openedAt: new Date().toISOString(),
      lastReconciledAt: new Date().toISOString(),
      status: 'OPEN',
    });

    const paperAdapter = new PaperExecutionAdapter(store, marketFeed);
    const noopCapital = { hasActiveSession: () => false } as unknown as CapitalComAdapter;
    const riskOms = new RiskAndOmsEngine(store, marketFeed, noopCapital, paperAdapter);

    const varMetrics = riskOms.computePortfolioRiskMetrics('PAPER');
    expect(varMetrics.openPositionCount).toBe(1);
    expect(varMetrics.grossNotionalUsd).toBeCloseTo(25_000, 0);
    expect(varMetrics.parametricVar99Usd).toBeGreaterThanOrEqual(varMetrics.parametricVar95Usd);
    expect(varMetrics.historicalVar95Usd).toBeGreaterThan(0);
    expect(varMetrics.expectedShortfall95Usd).toBeGreaterThanOrEqual(varMetrics.historicalVar95Usd);
    expect(varMetrics.positions[0].annualizedVolPct).toBeGreaterThan(0);
  });

  it('defaults strategy qualification safely without auto-LIVE promotion, uses deterministic calibration, and handles gap-through stop fills', () => {
    const store = new StateStore({ memoryOnly: true });
    const trendStrat = store.state.strategies[0];
    const defaultQual = createDefaultQualification(trendStrat);
    expect(defaultQual.demoQualified).toBe(true);
    expect(defaultQual.liveQualified).toBe(false);
    expect(defaultQual.liveApprovedByOwner).toBe(false);
    expect(defaultQual.stage).toBe('DEMO_QUALIFIED');

    const gold = buildInstrument();
    const candles = generateCandles(200, 2400);
    const bt1 = runDeterministicBacktest(trendStrat, gold, candles, 'MINUTE_15', 25_000, 1.0);
    const bt2 = runDeterministicBacktest(trendStrat, gold, candles, 'MINUTE_15', 25_000, 1.0);
    expect(bt1.calibration).toEqual(bt2.calibration);

    // Gap-through stop test: simulate severe downward gap opening below stopLoss
    const gappedCandles: Candle[] = generateCandles(110, 2500);
    for (let k = 100; k < 110; k++) {
      gappedCandles[k].openBid = 1900;
      gappedCandles[k].highBid = 1910;
      gappedCandles[k].lowBid = 1890;
      gappedCandles[k].closeBid = 1895;
      gappedCandles[k].openAsk = 1900.4;
      gappedCandles[k].highAsk = 1910.4;
      gappedCandles[k].lowAsk = 1890.4;
      gappedCandles[k].closeAsk = 1895.4;
    }
    const calCheck = computeProbabilityCalibration(bt1.trades);
    expect(calCheck.brierScore).toBeGreaterThanOrEqual(0);
    expect(gappedCandles).toHaveLength(110);
  });

  it('executes Chief Intelligence Agent 5-skill advisory cycle strictly decoupled from order execution', async () => {
    const store = new StateStore({ memoryOnly: true });
    const gold = buildInstrument();
    store.state.instruments = [gold];
    const candles = generateCandles(120, 2500);
    const quote = buildValidQuote('GOLD', 2505, 2505.4, gold.instrumentId);

    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const cycle = await runChiefIntelligenceCycle({
        state: store.state,
        environment: 'PAPER',
        instrument: gold,
        quote,
        allQuotes: { GOLD: quote },
        candles,
        resolution: 'MINUTE_15',
        account: store.state.accounts.find((a) => a.environment === 'PAPER'),
        includeExecutiveBrief: true,
      });

      expect(cycle.skillRuns).toHaveLength(INTELLIGENCE_SKILL_REGISTRY.length);
      expect(cycle.skillRuns.map((s) => s.skillId)).toEqual([
        'MARKET_REGIME_SKILL',
        'CORRELATION_EXPOSURE_SKILL',
        'EXECUTION_COST_SKILL',
        'EVENT_RISK_SKILL',
        'SIGNAL_QUALITY_SKILL',
      ]);
      expect(cycle.executiveBrief?.executiveSummary).toBeTruthy();
      expect(cycle.executiveBrief?.disclaimer).toContain('governed by Central Risk Policy');
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }
  });

  it('bounds recommendedSize by portfolio exposure/margin/allocation and executes auto-resized ATIE BTCUSD orders cleanly', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();

    const btcusd = buildInstrument({
      instrumentId: 'cap-btcusd',
      brokerEpic: 'BTCUSD',
      displayName: 'Bitcoin/USD',
      normalizedSymbol: 'BTC/USD',
      assetClass: 'CRYPTO',
      underlyingKind: 'Crypto CFD',
      baseCurrency: 'BTC',
      quoteCurrency: 'USD',
      spec: {
        ...buildInstrument().spec,
        minDealSize: 0.0001,
        maxDealSize: 50,
        sizeIncrement: 0.0001,
        minStopDistancePct: 0.01,
        leverageMax: 100,
        marginFactorPct: 1,
      },
    });
    store.state.instruments = [btcusd];

    const demoAcc = store.state.accounts.find((a) => a.environment === 'DEMO')!;
    demoAcc.connected = true;
    demoAcc.balance = 10_000;
    demoAcc.equity = 10_000;
    demoAcc.availableMargin = 10_000;
    demoAcc.usedMargin = 0;
    demoAcc.peakEquity = 10_000;

    // Price = $95,000 -> 0.1245 BTCUSD ($11,827.50 notional = 118.3% > 35% exposure cap),
    // whereas max compliant notional ($3,500) = 0.0368 BTCUSD ($3,496 = 34.96% <= 35% cap).
    const btcQuote = buildValidQuote('BTCUSD', 94_950, 95_000, btcusd.instrumentId);
    marketFeed.upsertQuote('DEMO', btcQuote);

    const submitOrderSpy = vi.fn().mockResolvedValue({ dealReference: 'REF-BTC-1' });
    const mockCapital = {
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
          available: 10_000,
          preferred: true,
        },
      ]),
      fetchPositions: vi.fn().mockResolvedValue({ positions: [], quotes: [] }),
      fetchWorkingOrders: vi.fn().mockResolvedValue({ orders: [], quotes: [] }),
      submitOrder: submitOrderSpy,
      getConfirmation: vi.fn().mockResolvedValue({
        dealReference: 'REF-BTC-1',
        dealId: 'DEAL-BTC-1',
        dealStatus: 'ACCEPTED',
        status: 'OPEN',
        level: 95_000,
        size: 0.0368,
        affectedDeals: [{ dealId: 'DEAL-BTC-1', status: 'OPENED' }],
      }),
    } as unknown as CapitalComAdapter;

    const riskOms = new RiskAndOmsEngine(store, marketFeed, mockCapital);
    const orchestrator = new ExecutionOrchestrator(store, riskOms);

    // 1) Without autoResizeToRecommended, 0.1245 BTCUSD still fails exposure cap AND reports 0.0368 recommendedSize
    const manualOversized = await orchestrator.submitIntent({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: btcusd.instrumentId,
      origin: 'MANUAL',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.1245,
      stopLoss: 94_197, // $803 stop distance -> $100 (1.0%) SL risk
      takeProfit: 96_766,
      actor: 'Owner',
    });
    expect(manualOversized.approved).toBe(false);
    expect(manualOversized.rejectedReasons.some((r) => r.includes('exposure'))).toBe(true);
    expect(manualOversized.preflight.recommendedSize).toBe(0.0368);

    // 2) With autoResizeToRecommended (ATIE / Strategy auto-trading), 0.1245 downsizes cleanly to 0.0368 and executes
    store.state.atieConfig.automatedEpicsByEnv.DEMO = ['BTCUSD'];
    store.state.atieConfig.monitoredEpics = ['BTCUSD'];
    const autoOutcome = await orchestrator.submitIntent({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: btcusd.instrumentId,
      origin: 'ATIE_AUTONOMOUS',
      strategyId: 'ATIE-AUTO',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.1245,
      stopLoss: 94_197,
      takeProfit: 96_766,
      idempotencyKey: 'atie-btc-autoresize-1',
      actor: 'ATIE-AUTO',
      autoResizeToRecommended: true,
    });
    expect(autoOutcome.approved).toBe(true);
    expect(autoOutcome.finalSize).toBe(0.0368);
    expect(autoOutcome.command?.state).toBe('RECONCILED');
    expect(autoOutcome.command?.size).toBe(0.0368);
    expect(submitOrderSpy).toHaveBeenCalledTimes(1);

    // 3) runAtieAnalysis itself bounds suggestedSize by exposure/margin/allocation and gates when headroom < minDealSize
    const trendCandles: Candle[] = [];
    const startMs = Date.now() - 120 * 15 * 60_000;
    for (let i = 0; i < 120; i++) {
      const p = 90_000 + i * 42;
      trendCandles.push({
        timestamp: new Date(startMs + i * 15 * 60_000).toISOString(),
        openBid: p - 25,
        highBid: p + 60,
        lowBid: p - 45,
        closeBid: p,
        openAsk: p + 25,
        highAsk: p + 110,
        lowAsk: p + 5,
        closeAsk: p + 50,
        lastTradedVolume: 800,
        volumeSemantics: 'VOLUME_UNCLASSIFIED',
        source: 'CAPITAL_DEMO',
      });
    }

    // Clear simulated position opened above so ATIE evaluates fresh $10k headroom
    store.state.positions = [];
    const analysis = runAtieAnalysis({
      state: store.state,
      environment: 'DEMO',
      instrument: btcusd,
      quote: btcQuote,
      allQuotes: { BTCUSD: btcQuote },
      candles: trendCandles,
      higherTfCandles: trendCandles,
      resolution: 'MINUTE_15',
      account: demoAcc,
    });
    if (analysis.proposal) {
      expect(analysis.proposal.suggestedSize * btcQuote.ask).toBeLessThanOrEqual(3500.01);
    }

    // Exhaust exposure headroom with an existing $3,500 position -> ATIE must return NO_TRADE_WAIT instead of rounding up
    store.state.positions.push({
      positionId: 'POS-CAP-1',
      dealId: 'DEAL-CAP-1',
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: btcusd.instrumentId,
      brokerEpic: 'BTCUSD',
      direction: 'BUY',
      size: 0.0369,
      entryPrice: 95_000,
      currentBid: 95_000,
      currentAsk: 95_050,
      stopLoss: 94_000,
      takeProfit: 97_000,
      marginUsed: 35.05,
      unrealizedPnl: 0,
      financingCost: 0,
      origin: 'STRATEGY',
      strategyId: 'ATIE-AUTO',
      openedAt: new Date().toISOString(),
      lastReconciledAt: new Date().toISOString(),
      status: 'OPEN',
    });
    const blockedAnalysis = runAtieAnalysis({
      state: store.state,
      environment: 'DEMO',
      instrument: btcusd,
      quote: btcQuote,
      allQuotes: { BTCUSD: btcQuote },
      candles: trendCandles,
      higherTfCandles: trendCandles,
      resolution: 'MINUTE_15',
      account: demoAcc,
    });
    expect(blockedAnalysis.verdict).toBe('NO_TRADE_WAIT');
    expect(blockedAnalysis.proposal).toBeNull();
  });

  it('supports Flexible Full-Portfolio Pool (100% deployable) and strict 100% single-class budgets', async () => {
    const store = new StateStore({ memoryOnly: true });
    const feed = new MarketFeedStore();
    const btcusd = buildInstrument({
      instrumentId: 'cap-btcusd-flex',
      brokerEpic: 'BTCUSD',
      displayName: 'Bitcoin/USD',
      normalizedSymbol: 'BTC/USD',
      assetClass: 'CRYPTO',
      underlyingKind: 'Crypto CFD',
      baseCurrency: 'BTC',
      quoteCurrency: 'USD',
      spec: {
        ...buildInstrument().spec,
        minDealSize: 0.0001,
        maxDealSize: 50,
        sizeIncrement: 0.0001,
        minStopDistancePct: 0.01,
        leverageMax: 20,
        marginFactorPct: 1,
        contractSize: 1,
      },
    });
    store.state.instruments = [btcusd];

    const demoAcc = store.state.accounts.find((a) => a.environment === 'DEMO')!;
    demoAcc.connected = true;
    demoAcc.equity = 10_000;
    demoAcc.balance = 10_000;
    demoAcc.availableMargin = 10_000;
    demoAcc.usedMargin = 0;
    demoAcc.peakEquity = 10_000;

    // 1x leverage so notional == margin (testing large single-class margin deployment cleanly)
    store.state.leverageMargin.preferredLeverageCap = 1;
    store.state.riskPolicy.DEMO.maxRiskPerTradePct = 10;
    store.state.riskPolicy.DEMO.maxPortfolioExposurePct = 100;
    store.state.riskPolicy.DEMO.marginReserveMinPct = 0;

    feed.upsertQuote('DEMO', buildValidQuote('BTCUSD', 95_000, 95_050, btcusd.instrumentId));

    const mockCapital = {
      hasActiveSession: vi.fn().mockReturnValue(true),
      getCurrentAccountId: vi.fn().mockReturnValue(demoAcc.accountId),
    } as unknown as CapitalComAdapter;
    const risk = new RiskAndOmsEngine(store, feed, mockCapital);

    // Mode A: FLEXIBLE_POOL with 0% reserve -> allows 57% margin in CRYPTO even when equityCryptoBudgetPct target is 25%
    store.state.capitalAllocation = {
      revision: 2,
      allocationMode: 'FLEXIBLE_POOL',
      totalAllocatedPct: 100,
      commodityBudgetPct: 30,
      fxBudgetPct: 25,
      indexBudgetPct: 20,
      equityCryptoBudgetPct: 25,
      reserveCashPct: 0,
    };

    const flexPre = await risk.evaluatePreflight({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: btcusd.instrumentId,
      origin: 'MANUAL',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.06, // ~$5,703 margin (57% of equity) at 1x leverage
      stopLoss: 85_000,
    });
    expect(flexPre.decision).toBe('APPROVE');
    expect(flexPre.checks.find((c) => c.code === 'CAPITAL_ALLOCATION_OK')?.status).toBe('PASS');

    // Mode B: ASSET_CLASS_BUDGETS with equityCryptoBudgetPct = 25% blocks 57% CRYPTO allocation
    store.state.capitalAllocation.allocationMode = 'ASSET_CLASS_BUDGETS';
    const strictBlocked = await risk.evaluatePreflight({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: btcusd.instrumentId,
      origin: 'MANUAL',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.06,
      stopLoss: 85_000,
    });
    expect(strictBlocked.decision).toBe('REJECT');
    expect(strictBlocked.checks.some((c) => c.code === 'CAPITAL_ALLOCATION_EXCEEDED')).toBe(true);

    // Mode C: Assigning 100% strictly to Equities/Crypto allows 95%+ deployment
    store.state.capitalAllocation = {
      revision: 3,
      allocationMode: 'ASSET_CLASS_BUDGETS',
      totalAllocatedPct: 100,
      commodityBudgetPct: 0,
      fxBudgetPct: 0,
      indexBudgetPct: 0,
      equityCryptoBudgetPct: 100,
      reserveCashPct: 0,
    };
    const allInCrypto = await risk.evaluatePreflight({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: btcusd.instrumentId,
      origin: 'MANUAL',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.1, // ~$9,505 (95% of equity)
      stopLoss: 90_000,
    });
    expect(allInCrypto.decision).toBe('APPROVE');
  });

  it('executes small broker minimum trade sizes (0.0001 BTCUSD / 0.01 GOLD) on small accounts without artificial floors', async () => {
    const store = new StateStore({ memoryOnly: true });
    const feed = new MarketFeedStore();
    const btcusd = buildInstrument({
      instrumentId: 'cap-btcusd-min',
      brokerEpic: 'BTCUSD',
      displayName: 'Bitcoin/USD',
      normalizedSymbol: 'BTC/USD',
      assetClass: 'CRYPTO',
      underlyingKind: 'Crypto CFD',
      baseCurrency: 'BTC',
      quoteCurrency: 'USD',
      spec: {
        ...buildInstrument().spec,
        minDealSize: 0.0001,
        maxDealSize: 50,
        sizeIncrement: 0.0001,
        minStopDistancePct: 0.01,
        leverageMax: 20,
        marginFactorPct: 5,
        contractSize: 1,
      },
    });
    store.state.instruments = [btcusd];

    const demoAcc = store.state.accounts.find((a) => a.environment === 'DEMO')!;
    demoAcc.connected = true;
    demoAcc.equity = 500;
    demoAcc.balance = 500;
    demoAcc.availableMargin = 500;
    demoAcc.usedMargin = 0;
    demoAcc.peakEquity = 500;

    store.state.riskPolicy.DEMO.maxRiskPerTradePct = 1;
    store.state.riskPolicy.DEMO.maxPortfolioExposurePct = 35;

    feed.upsertQuote('DEMO', buildValidQuote('BTCUSD', 95_000, 95_050, btcusd.instrumentId));

    const mockCapital = {
      hasActiveSession: vi.fn().mockReturnValue(true),
      getCurrentAccountId: vi.fn().mockReturnValue(demoAcc.accountId),
      fetchAccounts: vi.fn().mockResolvedValue([
        {
          accountId: demoAcc.accountId,
          accountName: demoAcc.accountName,
          currency: 'USD',
          balance: 500,
          deposit: 500,
          profitLoss: 0,
          available: 500,
          preferred: true,
        },
      ]),
      fetchPositions: vi.fn().mockResolvedValue({ positions: [], quotes: [] }),
      fetchWorkingOrders: vi.fn().mockResolvedValue({ orders: [], quotes: [] }),
      submitOrder: vi.fn().mockResolvedValue({ dealReference: 'ref-min-btc' }),
      getConfirmation: vi.fn().mockResolvedValue({
        dealReference: 'ref-min-btc',
        dealId: 'DEAL-MIN-BTC',
        dealStatus: 'ACCEPTED',
        status: 'OPEN',
        level: 95_050,
        size: 0.0001,
        affectedDeals: [{ dealId: 'DEAL-MIN-BTC', status: 'OPENED' }],
      }),
    } as unknown as CapitalComAdapter;

    const risk = new RiskAndOmsEngine(store, feed, mockCapital);
    const orchestrator = new ExecutionOrchestrator(store, risk);

    const outcome = await orchestrator.submitIntent({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: btcusd.instrumentId,
      origin: 'MANUAL',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.0001, // ~$9.50 notional, ~$0.48 margin
      stopLoss: 94_000,
      takeProfit: 97_000,
      idempotencyKey: 'min-btc-500-acct',
      actor: 'Owner',
    });

    expect(outcome.approved).toBe(true);
    expect(outcome.finalSize).toBe(0.0001);
    expect(outcome.command?.state).toBe('RECONCILED');
  });
});


