import { describe, expect, it, vi } from 'vitest';
import type { CapitalComAdapter } from '../server/capitalAdapter.ts';
import { ExecutionOrchestrator } from '../server/executionOrchestrator.ts';
import { MarketFeedStore } from '../server/marketFeed.ts';
import { PaperExecutionAdapter } from '../server/paperAdapter.ts';
import { PositionSupervisionEngine } from '../server/positionManager.ts';
import { RiskAndOmsEngine } from '../server/riskAndOms.ts';
import { StateStore } from '../server/store.ts';
import type { Candle, Instrument, MarketQuote, Position } from '../server/types.ts';

function buildInst(
  epic: string,
  assetClass: Instrument['assetClass'] = 'COMMODITY',
  quoteCurrency = 'USD'
): Instrument {
  return {
    instrumentId: `CAP-${epic}`,
    provider: 'CAPITAL_COM',
    brokerEpic: epic,
    displayName: epic,
    normalizedSymbol: epic,
    assetClass,
    underlyingKind: 'CFD',
    contractType: 'CFD',
    marketRegion: 'Global',
    baseCurrency: epic.slice(0, 3),
    quoteCurrency,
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
      overnightFeeLongPct: -0.01,
      overnightFeeShortPct: 0.005,
      commissionPerLot: 0,
      verifiedAt: new Date().toISOString(),
    },
  };
}

function makeQuote(epic: string, bid: number, ask: number, env: 'PAPER' | 'DEMO' | 'LIVE'): MarketQuote {
  const now = new Date().toISOString();
  return {
    quoteId: `q-${epic}-${env}`,
    instrumentId: `CAP-${epic}`,
    brokerEpic: epic,
    bid,
    ask,
    spread: Number((ask - bid).toFixed(4)),
    changePct24h: 0.5,
    high24h: ask * 1.01,
    low24h: bid * 0.99,
    source: env === 'PAPER' ? 'PAPER_SIM' : env === 'LIVE' ? 'CAPITAL_LIVE' : 'CAPITAL_DEMO',
    quality: 'VALID',
    volumeSemantics: 'VOLUME_UNCLASSIFIED',
    lastTradedVolume: 1000,
    timestamp: now,
    ingestedAt: now,
  };
}

function makeBullCandles(count = 80, startPrice = 2400): Candle[] {
  const out: Candle[] = [];
  const startMs = Date.now() - count * 15 * 60_000;
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    const open = Number(price.toFixed(2));
    const close = Number((price + 2.5).toFixed(2));
    price = close;
    out.push({
      timestamp: new Date(startMs + i * 15 * 60_000).toISOString(),
      openBid: open,
      highBid: Number((close + 1.2).toFixed(2)),
      lowBid: Number((open - 0.8).toFixed(2)),
      closeBid: close,
      openAsk: Number((open + 0.4).toFixed(2)),
      highAsk: Number((close + 1.6).toFixed(2)),
      lowAsk: Number((open - 0.4).toFixed(2)),
      closeAsk: Number((close + 0.4).toFixed(2)),
      lastTradedVolume: 600 + i * 5,
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      source: 'CAPITAL_DEMO',
    });
  }
  return out;
}

describe('Phase 2: Owner-Defined Automated Trading Universe', () => {
  it('defaults to empty per-environment automated universe with zero hardcoded fallback epics', () => {
    const store = new StateStore({ memoryOnly: true });
    expect(store.state.atieConfig.monitoredEpics).toEqual([]);
    expect(store.state.atieConfig.automatedEpicsByEnv).toEqual({
      PAPER: [],
      DEMO: [],
      LIVE: [],
    });
  });

  it('blocks automated origins (ATIE_AUTONOMOUS, STRATEGY, AI_AGENT) when allowlist is empty while allowing MANUAL trades and open position supervision', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const gold = buildInst('GOLD');
    const btc = buildInst('BTCUSD', 'CRYPTO');
    store.state.instruments = [gold, btc];

    marketFeed.upsertQuote('PAPER', makeQuote('GOLD', 2500, 2500.5, 'PAPER'));
    marketFeed.upsertQuote('PAPER', makeQuote('BTCUSD', 90000, 90040, 'PAPER'));

    const mockCapital = {
      hasActiveSession: vi.fn().mockReturnValue(false),
    } as unknown as CapitalComAdapter;

    const paperAdapter = new PaperExecutionAdapter(store, marketFeed);
    const riskOms = new RiskAndOmsEngine(store, marketFeed, mockCapital, paperAdapter);
    const orchestrator = new ExecutionOrchestrator(store, riskOms);
    const supervision = new PositionSupervisionEngine(store, marketFeed, riskOms);

    const paperAcc = store.state.accounts.find((a) => a.environment === 'PAPER')!;

    // Empty automatedEpicsByEnv.PAPER must block ATIE_AUTONOMOUS, STRATEGY, and AI_AGENT
    for (const origin of ['ATIE_AUTONOMOUS', 'STRATEGY', 'AI_AGENT'] as const) {
      const blocked = await orchestrator.submitIntent({
        environment: 'PAPER',
        accountId: paperAcc.accountId,
        instrumentId: gold.instrumentId,
        origin,
        direction: 'BUY',
        orderType: 'MARKET',
        requestedSize: 0.2,
        stopLoss: 2480,
        takeProfit: 2540,
        actor: origin,
      });
      expect(blocked.approved).toBe(false);
      expect(blocked.command).toBeNull();
      expect(
        blocked.preflight.checks.some(
          (c) => c.code === 'AUTOMATED_UNIVERSE_EMPTY' && c.status === 'FAIL'
        )
      ).toBe(true);
    }

    // MANUAL order on the same instrument MUST succeed cleanly
    const manual = await orchestrator.submitIntent({
      environment: 'PAPER',
      accountId: paperAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'MANUAL',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.2,
      stopLoss: 2480,
      takeProfit: 2540,
      actor: 'Owner',
    });
    expect(manual.approved).toBe(true);
    expect(manual.command?.state).toBe('RECONCILED');

    // Open position remains actively supervised (and finds zero competing alternatives when universe is empty)
    const openPos: Position = store.state.positions.find((p) => p.status === 'OPEN')!;
    openPos.currentBid = 2526;
    openPos.currentAsk = 2526.5;
    marketFeed.upsertQuote('PAPER', makeQuote('GOLD', 2526, 2526.5, 'PAPER'));
    marketFeed.setCandles('PAPER', 'GOLD', 'MINUTE_15', makeBullCandles(80, 2320));
    marketFeed.setCandles('PAPER', 'BTCUSD', 'MINUTE_15', makeBullCandles(80, 88000));

    const decisions = await supervision.evaluateActivePortfolio('PAPER', true);
    expect(decisions).toHaveLength(1);
    expect(decisions[0].bestAlternativeEpic).toBeNull();
  });

  it('enforces strict per-environment isolation and blocks automated entries for epics outside that environment allowlist', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const gold = buildInst('GOLD');
    const silver = buildInst('SILVER');
    store.state.instruments = [gold, silver];

    // Configure PAPER allowlist to ['GOLD'] ONLY; DEMO remains empty []
    store.state.atieConfig.automatedEpicsByEnv.PAPER = ['GOLD'];

    marketFeed.upsertQuote('PAPER', makeQuote('GOLD', 2500, 2500.5, 'PAPER'));
    marketFeed.upsertQuote('PAPER', makeQuote('SILVER', 30, 30.05, 'PAPER'));
    marketFeed.upsertQuote('DEMO', makeQuote('GOLD', 2500, 2500.5, 'DEMO'));

    const demoAcc = store.state.accounts.find((a) => a.environment === 'DEMO')!;
    demoAcc.connected = true;
    demoAcc.balance = 10_000;
    demoAcc.equity = 10_000;
    demoAcc.availableMargin = 10_000;

    const mockCapital = {
      hasActiveSession: (env: string) => env === 'DEMO',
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
      submitOrder: vi.fn(),
    } as unknown as CapitalComAdapter;

    const paperAdapter = new PaperExecutionAdapter(store, marketFeed);
    const riskOms = new RiskAndOmsEngine(store, marketFeed, mockCapital, paperAdapter);
    const orchestrator = new ExecutionOrchestrator(store, riskOms);
    const paperAcc = store.state.accounts.find((a) => a.environment === 'PAPER')!;

    // 1. PAPER + GOLD (in PAPER allowlist) -> APPROVED
    const paperGold = await orchestrator.submitIntent({
      environment: 'PAPER',
      accountId: paperAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'ATIE_AUTONOMOUS',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.2,
      stopLoss: 2480,
      takeProfit: 2540,
      actor: 'ATIE-AUTO',
    });
    expect(paperGold.approved).toBe(true);

    // 2. PAPER + SILVER (not in PAPER allowlist ['GOLD']) -> BLOCKED
    const paperSilver = await orchestrator.submitIntent({
      environment: 'PAPER',
      accountId: paperAcc.accountId,
      instrumentId: silver.instrumentId,
      origin: 'STRATEGY',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.2,
      stopLoss: 28,
      takeProfit: 34,
      actor: 'STRATEGY',
    });
    expect(paperSilver.approved).toBe(false);
    expect(
      paperSilver.preflight.checks.some((c) => c.code === 'AUTOMATED_UNIVERSE_BLOCKED')
    ).toBe(true);

    // 3. DEMO + GOLD (allowed in PAPER, NOT allowed in DEMO) -> BLOCKED
    const demoGold = await orchestrator.submitIntent({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'ATIE_AUTONOMOUS',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.2,
      stopLoss: 2480,
      takeProfit: 2540,
      actor: 'ATIE-AUTO',
    });
    expect(demoGold.approved).toBe(false);
    expect(
      demoGold.preflight.checks.some((c) => c.code === 'AUTOMATED_UNIVERSE_EMPTY')
    ).toBe(true);
    expect(mockCapital.submitOrder).not.toHaveBeenCalled();
  });

  it('restricts competing-alternative opportunity search strictly to Owner Automated Universe', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const gold = buildInst('GOLD');
    const silver = buildInst('SILVER');
    const btc = buildInst('BTCUSD', 'CRYPTO');
    store.state.instruments = [gold, silver, btc];

    // Only allow GOLD (exclude SILVER & BTCUSD even though both have valid quotes & bull candles)
    store.state.atieConfig.automatedEpicsByEnv.PAPER = ['GOLD'];

    marketFeed.upsertQuote('PAPER', makeQuote('GOLD', 2500, 2500.5, 'PAPER'));
    marketFeed.upsertQuote('PAPER', makeQuote('SILVER', 32, 32.02, 'PAPER'));
    marketFeed.upsertQuote('PAPER', makeQuote('BTCUSD', 92000, 92010, 'PAPER'));
    marketFeed.setCandles('PAPER', 'GOLD', 'MINUTE_15', makeBullCandles(80, 2320));
    marketFeed.setCandles('PAPER', 'SILVER', 'MINUTE_15', makeBullCandles(80, 28));
    marketFeed.setCandles('PAPER', 'BTCUSD', 'MINUTE_15', makeBullCandles(80, 88000));

    store.state.positions.push({
      positionId: 'POS-GOLD-1',
      dealId: 'DEAL-GOLD-1',
      environment: 'PAPER',
      accountId: 'paper-acc-01',
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      direction: 'BUY',
      size: 0.2,
      entryPrice: 2500,
      currentBid: 2500,
      currentAsk: 2500.5,
      stopLoss: 2480,
      takeProfit: 2550,
      marginUsed: 2.5,
      unrealizedPnl: 0,
      financingCost: 0,
      origin: 'MANUAL',
      strategyId: null,
      openedAt: new Date().toISOString(),
      lastReconciledAt: new Date().toISOString(),
      status: 'OPEN',
    });

    const mockCapital = { hasActiveSession: vi.fn().mockReturnValue(false) } as unknown as CapitalComAdapter;
    const riskOms = new RiskAndOmsEngine(
      store,
      marketFeed,
      mockCapital,
      new PaperExecutionAdapter(store, marketFeed)
    );
    const supervision = new PositionSupervisionEngine(store, marketFeed, riskOms);

    const decisions = await supervision.evaluateActivePortfolio('PAPER', true);
    expect(decisions).toHaveLength(1);
    // SILVER & BTCUSD are NOT in automatedEpicsByEnv.PAPER, so bestAlternativeEpic must be null
    expect(decisions[0].bestAlternativeEpic).toBeNull();
  });
});
