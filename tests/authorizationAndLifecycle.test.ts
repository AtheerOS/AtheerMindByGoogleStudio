import { describe, expect, it, vi } from 'vitest';
import { AIProviderRegistry, DeterministicQuantAIProvider, GeminiAIProvider } from '../server/aiProvider.ts';
import { AuthorizationService } from '../server/authorizationService.ts';
import type { CapitalComAdapter } from '../server/capitalAdapter.ts';
import { MarketFeedStore } from '../server/marketFeed.ts';
import { PositionSupervisionEngine } from '../server/positionManager.ts';
import { RiskAndOmsEngine } from '../server/riskAndOms.ts';
import { verifyAuditChain } from '../server/security.ts';
import { StateStore } from '../server/store.ts';
import {
  computeProbabilityCalibration,
  runDeterministicBacktest,
  runSpreadSlippageStressTests,
  transitionStrategyLifecycle,
} from '../server/strategies.ts';
import type { Candle, Instrument, Position } from '../server/types.ts';

function buildGold(): Instrument {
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

function generateCandles(count: number): Candle[] {
  const out: Candle[] = [];
  let price = 2400;
  const startMs = Date.now() - count * 15 * 60_000;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 6) * 12 + (i % 17 === 0 ? 18 : -4);
    const openBid = Number(price.toFixed(2));
    const closeBid = Number((price + wave * 0.25).toFixed(2));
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
      lastTradedVolume: 500 + (i % 40) * 10,
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      source: 'CAPITAL_DEMO',
    });
  }
  return out;
}

describe('Owner Authorization, Active Position Supervision, Strategy Lifecycle & AI Abstraction', () => {
  it('records historical authorization revocation and cancels pending working orders without blocking unified execution under ADR-001', async () => {
    const store = new StateStore({ memoryOnly: true });
    const auth = new AuthorizationService(store);

    const openPos: Position = {
      positionId: 'POS-1',
      dealId: 'DEAL-1',
      environment: 'DEMO',
      accountId: 'demo-acc-01',
      instrumentId: 'CAP-GOLD',
      brokerEpic: 'GOLD',
      direction: 'BUY',
      size: 1.0,
      entryPrice: 2500,
      currentBid: 2510,
      currentAsk: 2510.5,
      stopLoss: 2480,
      takeProfit: 2550,
      marginUsed: 12.5,
      unrealizedPnl: 10,
      financingCost: 0,
      origin: 'STRATEGY',
      strategyId: 'ATP-STRAT-GOLD-TREND',
      openedAt: new Date().toISOString(),
      lastReconciledAt: new Date().toISOString(),
      status: 'OPEN',
    };
    store.state.positions.push(openPos);

    store.state.orders.push({
      commandId: 'cmd-wo-1',
      correlationId: 'corr-1',
      dealReference: 'REF-WO',
      dealId: 'WO-1',
      environment: 'DEMO',
      accountId: 'demo-acc-01',
      instrumentId: 'CAP-GOLD',
      brokerEpic: 'GOLD',
      specVersion: 'v1',
      origin: 'MANUAL',
      strategyId: null,
      strategyVersion: null,
      direction: 'BUY',
      orderType: 'LIMIT',
      size: 1,
      requestedPrice: 2450,
      executedPrice: null,
      stopLoss: 2430,
      takeProfit: 2500,
      riskApprovalId: null,
      riskPolicyRevision: 1,
      state: 'CONFIRMED',
      rejectReason: null,
      brokerResponseSummary: 'Confirmed working order',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const cancelSpy = vi.fn().mockResolvedValue({});
    const revokeRes = await auth.revokeAgreement({
      actor: 'Owner',
      reason: 'Scheduled review pause',
      overridePolicy: 'BLOCK_NEW_AND_CANCEL_PENDING',
      cancelWorkingOrder: cancelSpy,
    });

    expect(revokeRes.agreement.status).toBe('REVOKED');
    expect(revokeRes.cancelledWorkingOrders).toBe(1);
    expect(revokeRes.openPositionsRetained).toBe(1);
    expect(store.state.positions[0].status).toBe('OPEN'); // Never auto-liquidated

    // ADR-001: Historical agreement revocation is audited without gating the unified execution pipeline
    const gate = auth.checkExecutionAuthorized({
      environment: 'DEMO',
      accountId: 'demo-acc-01',
      origin: 'ATIE_AUTONOMOUS',
      orderType: 'MARKET',
      assetClass: 'COMMODITY',
      brokerEpic: 'GOLD',
      quantity: 1,
    });
    expect(gate.allowed).toBe(true);
  });

  it('tightens stop-loss to breakeven on favorable R-multiple move within Owner Authorization', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const gold = buildGold();
    store.state.instruments = [gold];
    const demoAcc = store.state.accounts.find((a) => a.environment === 'DEMO')!;
    demoAcc.connected = true;

    marketFeed.upsertQuote('DEMO', {
      quoteId: 'q-be',
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      bid: 2525.0,
      ask: 2525.4,
      spread: 0.4,
      changePct24h: 1.0,
      high24h: 2530,
      low24h: 2495,
      source: 'CAPITAL_DEMO',
      quality: 'VALID',
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      lastTradedVolume: 1000,
      timestamp: new Date().toISOString(),
      ingestedAt: new Date().toISOString(),
    });

    store.state.positions.push({
      positionId: 'POS-BE',
      dealId: 'DEAL-BE',
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      direction: 'BUY',
      size: 1,
      entryPrice: 2500.0,
      currentBid: 2525.0,
      currentAsk: 2525.4,
      stopLoss: 2480.0, // Initial 20pt risk -> +25pt = +1.25R (>= breakeven 1.0R)
      takeProfit: 2560.0,
      marginUsed: 12.6,
      unrealizedPnl: 25.0,
      financingCost: 0,
      origin: 'STRATEGY',
      strategyId: 'ATP-STRAT-GOLD-TREND',
      openedAt: new Date().toISOString(),
      lastReconciledAt: new Date().toISOString(),
      status: 'OPEN',
    });

    const amendSpy = vi.fn().mockResolvedValue({});
    const mockAdapter = {
      hasActiveSession: vi.fn().mockReturnValue(true),
      getCurrentAccountId: vi.fn().mockReturnValue(demoAcc.accountId),
      fetchAccounts: vi.fn().mockResolvedValue([
        {
          accountId: demoAcc.accountId,
          accountName: demoAcc.accountName,
          currency: 'USD',
          balance: demoAcc.balance,
          deposit: demoAcc.balance,
          profitLoss: 25.0,
          available: demoAcc.availableMargin,
          preferred: true,
        },
      ]),
      fetchPositions: vi.fn().mockResolvedValue({
        positions: [store.state.positions[0]],
        quotes: [],
      }),
      fetchWorkingOrders: vi.fn().mockResolvedValue({ orders: [], quotes: [] }),
      amendPosition: amendSpy,
    } as unknown as CapitalComAdapter;

    const riskOms = new RiskAndOmsEngine(store, marketFeed, mockAdapter);
    const supervision = new PositionSupervisionEngine(store, marketFeed, riskOms);

    const events = await supervision.runSupervisionSweep('DEMO', true);
    expect(events).toHaveLength(1);
    expect(events[0].action).toBe('MOVE_SL_BREAKEVEN');
    expect(events[0].executed).toBe(true);
    expect(events[0].newStopLoss!).toBeGreaterThan(2500);
    expect(amendSpy).toHaveBeenCalledTimes(1);
  });

  it('enforces independent DEMO vs LIVE strategy qualification lifecycle and records parameter audits', () => {
    const store = new StateStore({ memoryOnly: true });
    const strat = store.state.strategies.find((s) => !s.requiresMultiVenue)!;
    const arb = store.state.strategies.find((s) => s.requiresMultiVenue)!;

    // Multi-venue strategy cannot transition to LIVE_QUALIFIED
    expect(() =>
      transitionStrategyLifecycle({
        strategy: arb,
        targetStage: 'LIVE_QUALIFIED',
        actor: 'Owner',
        reason: 'Attempt override',
        ownerApprovedLive: true,
      })
    ).toThrow(/Multi-venue gated/);

    // Reset a strategy to RESEARCH and verify DEMO -> LIVE separation
    strat.qualification = {
      stage: 'RESEARCH',
      demoQualified: false,
      demoQualifiedAt: null,
      liveQualified: false,
      liveQualifiedAt: null,
      liveApprovedByOwner: false,
      lastTransitionReason: 'Reset for test',
      updatedAt: new Date().toISOString(),
    };
    strat.lifecycleStage = 'RESEARCH';

    const demoStep = transitionStrategyLifecycle({
      strategy: strat,
      targetStage: 'DEMO_QUALIFIED',
      actor: 'QuantResearch',
      reason: 'Walk-forward DEMO pass',
    });
    expect(demoStep.strategy.qualification?.demoQualified).toBe(true);
    expect(demoStep.strategy.qualification?.liveQualified).toBe(false);
    expect(demoStep.auditEntry.actor).toBe('QuantResearch');
  });

  it('computes out-of-sample probability calibration and spread/slippage stress metrics', () => {
    const store = new StateStore({ memoryOnly: true });
    const strat = store.state.strategies[0];
    const gold = buildGold();
    const candles = generateCandles(240);

    const bt = runDeterministicBacktest(strat, gold, candles, 'MINUTE_15', 25_000, 1.0);
    expect(bt.barsTested).toBe(240);
    expect(bt.calibration).toBeDefined();
    expect(bt.stressTests?.length).toBe(4);
    expect(bt.parameterSensitivity?.length).toBeGreaterThan(0);

    const stress = runSpreadSlippageStressTests(strat, gold, candles, 'MINUTE_15', 25_000, 1.0);
    expect(stress).toHaveLength(4);

    const cal = computeProbabilityCalibration(bt.trades);
    expect(cal.brierScore).toBeGreaterThanOrEqual(0);
    expect(cal.brierScore).toBeLessThanOrEqual(1);
  });

  it('maintains SHA-256 tamper-evident audit hash chains and provider-independent AI registry', async () => {
    const store = new StateStore({ memoryOnly: true });
    store.appendAudit({
      actor: 'Owner',
      domain: 'AUTHORIZATION',
      environment: 'GLOBAL',
      action: 'TEST_EVENT_1',
      correlationId: 'c-1',
      summary: 'First hashed audit event',
    });
    store.appendAudit({
      actor: 'Owner',
      domain: 'OMS',
      environment: 'DEMO',
      action: 'TEST_EVENT_2',
      correlationId: 'c-2',
      summary: 'Second hashed audit event',
    });

    const oldestFirst = [...store.state.auditLog].reverse();
    expect(verifyAuditChain(oldestFirst).valid).toBe(true);

    // Tamper with a summary after hashing
    oldestFirst[oldestFirst.length - 1].summary = 'Tampered summary';
    const tamperedCheck = verifyAuditChain(oldestFirst);
    expect(tamperedCheck.valid).toBe(false);

    // AIProviderRegistry fallback + Gemini missing key error transparency
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    const reg = new AIProviderRegistry();
    expect(reg.getStatus().activeProviderId).toBe('DETERMINISTIC_QUANT');
    const det = new DeterministicQuantAIProvider();
    expect(det.isConfigured()).toBe(true);
    const gemini = new GeminiAIProvider();
    expect(gemini.isConfigured()).toBe(false);
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  });
});
