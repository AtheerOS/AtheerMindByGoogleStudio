import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyGeminiApiError, withGeminiRetry } from '../server/aiProvider.ts';
import type { CapitalComAdapter } from '../server/capitalAdapter.ts';
import { ExecutionOrchestrator } from '../server/executionOrchestrator.ts';
import { MarketFeedStore } from '../server/marketFeed.ts';
import { NewsSentinel } from '../server/newsSentinel.ts';
import { PaperExecutionAdapter } from '../server/paperAdapter.ts';
import { RiskAndOmsEngine } from '../server/riskAndOms.ts';
import {
  ATIEDeterministicQuant,
  LocalAIGatekeeper,
  SkillRepository,
  type SkillMarketContext,
} from '../server/skillRepository.ts';
import { SkillRuntimeEngine } from '../server/skillRuntime.ts';
import { calculatePipsBetweenPrices, SMCMarketDetector } from '../server/smcDetector.ts';
import { StateStore } from '../server/store.ts';
import type { Candle, Instrument } from '../server/types.ts';

function buildOilInstrument(): Instrument {
  return {
    instrumentId: 'CAP-OIL_CRUDE',
    provider: 'CAPITAL_COM',
    brokerEpic: 'OIL_CRUDE',
    displayName: 'US Crude Oil (WTI)',
    normalizedSymbol: 'USOIL',
    assetClass: 'COMMODITY',
    underlyingKind: 'ENERGY_CFD',
    contractType: 'CFD',
    marketRegion: 'Global',
    baseCurrency: 'OIL',
    quoteCurrency: 'USD',
    marketStatus: 'TRADEABLE',
    accountEligibility: 'ELIGIBLE',
    eligibilityReason: 'Verified dealing rules',
    inWatchlist: true,
    spec: {
      specVersion: 'v1',
      tickSize: 0.001,
      decimalPlacesFactor: 3,
      lotSize: 1,
      contractSize: 1,
      minDealSize: 0.1,
      maxDealSize: 200,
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
      overnightFeeLongPct: -0.02,
      overnightFeeShortPct: 0.005,
      commissionPerLot: 0,
      verifiedAt: new Date().toISOString(),
    },
  };
}

function makeCandleSeries(prices: Array<[number, number, number, number]>): Candle[] {
  const base = Date.now() - prices.length * 60_000;
  return prices.map(([o, h, l, c], idx) => ({
    timestamp: new Date(base + idx * 60_000).toISOString(),
    openBid: o,
    highBid: h,
    lowBid: l,
    closeBid: c,
    openAsk: o + 0.02,
    highAsk: h + 0.02,
    lowAsk: l + 0.02,
    closeAsk: c + 0.02,
    lastTradedVolume: 100,
    volumeSemantics: 'VOLUME_UNCLASSIFIED',
    source: 'PAPER_SIM',
  }));
}

describe('Plug-and-Play Skills, SMC Detector, News Sentinel & Ping-Pong Manager', () => {
  const tempDirs: string[] = [];
  afterEach(() => {
    for (const d of tempDirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('enforces strict path confinement in SkillRepository and persists Markdown runtime edits', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atheer-skills-'));
    tempDirs.push(tmpDir);
    const repo = new SkillRepository(tmpDir);

    expect(() => repo.getSkill('../etc/passwd')).toThrow(/Invalid skill identifier/);
    expect(() => repo.saveSkill('bad/path', 'test')).toThrow(/Invalid skill identifier/);

    const saved = repo.saveSkill(
      'usoil_pingpong',
      '# Skill Profile: Custom USOIL Ping-Pong\n**Target Asset:** `OIL_CRUDE`\nFIXED_MIN_LOT'
    );
    expect(saved.skillId).toBe('usoil_pingpong');
    expect(saved.lotMode).toBe('FIXED_MIN_LOT');
    expect(repo.listSkills()).toHaveLength(1);
  });

  it('detects Bullish/Bearish FVG, Order Blocks, and Trend Explosion momentum spikes', () => {
    const detector = new SMCMarketDetector(0.015, 3);
    const oil = buildOilInstrument();

    const candles = makeCandleSeries([
      [68.30, 68.40, 68.25, 68.35],
      [68.35, 68.44, 68.32, 68.42],
      [68.42, 68.48, 68.38, 68.45],
      [68.45, 68.52, 68.40, 68.48],
      [68.48, 68.50, 68.41, 68.42],
      [68.43, 68.78, 68.42, 68.75],
      [68.75, 68.96, 68.62, 68.95],
      [68.95, 69.25, 68.92, 69.22],
    ]);

    const smc = detector.analyze({
      epic: 'OIL_CRUDE',
      candles,
      instrument: oil,
      quote: {
        quoteId: 'q-oil',
        instrumentId: oil.instrumentId,
        brokerEpic: 'OIL_CRUDE',
        bid: 69.22,
        ask: 69.245,
        spread: 0.025,
        changePct24h: 1.1,
        high24h: 69.3,
        low24h: 68.25,
        source: 'PAPER_SIM',
        quality: 'VALID',
        volumeSemantics: 'VOLUME_UNCLASSIFIED',
        lastTradedVolume: 200,
        timestamp: new Date().toISOString(),
        ingestedAt: new Date().toISOString(),
      },
    });

    expect(smc.decimalPlaces).toBe(3);
    expect(smc.spreadPips).toBeCloseTo(2.5, 1);
    expect(smc.fvgs.some((f) => f.direction === 'BULLISH')).toBe(true);
    expect(smc.orderBlocks.some((o) => o.direction === 'BULLISH')).toBe(true);
    expect(smc.pivots.isTrendExplosion).toBe(true);
    expect(smc.pivots.consecutiveDirection).toBe('BULL');
  });

  it('blocks USOIL trading during Wednesday EIA Crude Oil Inventories release window', () => {
    const sentinel = new NewsSentinel();
    // Wednesday 2026-05-06 15:15 UTC (15 minutes before 15:30 UTC EIA release)
    const wedBeforeEia = new Date('2026-05-06T15:15:00.000Z');
    const blocked = sentinel.checkNewsGuard({
      epic: 'OIL_CRUDE',
      economicCalendar: [],
      now: wedBeforeEia,
    });
    expect(blocked.isBlocked).toBe(true);
    expect(blocked.nextEventTitle).toContain('EIA');

    // Non-Wednesday clear
    const thuSameTime = new Date('2026-05-07T15:15:00.000Z');
    const clear = sentinel.checkNewsGuard({
      epic: 'OIL_CRUDE',
      economicCalendar: [],
      now: thuSameTime,
    });
    expect(clear.isBlocked).toBe(false);
  });

  it('computes accurate Oil pips, moves Break-Even SL at +10 Pips, and enforces 2-loss cooldown firewall', async () => {
    expect(calculatePipsBetweenPrices('OIL_CRUDE', 68.5, 68.85, 'BUY')).toBe(35);
    expect(calculatePipsBetweenPrices('EURUSD', 1.1000, 1.1025, 'BUY')).toBe(25);

    const store = new StateStore({ memoryOnly: true });
    store.state.activeEnvironment = 'PAPER';
    const oil = buildOilInstrument();
    store.state.instruments = [oil];
    store.state.atieConfig.automatedEpicsByEnv.PAPER = ['OIL_CRUDE'];
    store.state.atieConfig.monitoredEpics = ['OIL_CRUDE'];

    const marketFeed = new MarketFeedStore();
    const paperAdapter = new PaperExecutionAdapter(store, marketFeed);
    await paperAdapter.fetchAccounts('PAPER');

    const mockCap = { hasActiveSession: vi.fn().mockReturnValue(false) } as unknown as CapitalComAdapter;
    const riskOms = new RiskAndOmsEngine(store, marketFeed, mockCap, paperAdapter);
    const orchestrator = new ExecutionOrchestrator(store, riskOms);
    const runtime = new SkillRuntimeEngine(store, marketFeed, riskOms, orchestrator);

    // Open a BUY OIL_CRUDE position at 68.50 (ask), stopLoss 68.35
    marketFeed.upsertQuote('PAPER', {
      quoteId: 'q-oil-1',
      instrumentId: oil.instrumentId,
      brokerEpic: 'OIL_CRUDE',
      bid: 68.48,
      ask: 68.50,
      spread: 0.02,
      changePct24h: 0,
      high24h: 68.8,
      low24h: 68.2,
      source: 'PAPER_SIM',
      quality: 'VALID',
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      lastTradedVolume: 100,
      timestamp: new Date().toISOString(),
      ingestedAt: new Date().toISOString(),
    });

    const outcome = await orchestrator.submitIntent({
      environment: 'PAPER',
      accountId: 'paper-acc-01',
      instrumentId: oil.instrumentId,
      origin: 'AI_AGENT',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.1,
      stopLoss: 68.35,
      takeProfit: 68.85,
      actor: 'Owner',
    });
    expect(outcome.approved).toBe(true);

    // Move bid to 68.62 (+12 Pips from 68.50 entry >= +10 Pips BE trigger)
    marketFeed.upsertQuote('PAPER', {
      quoteId: 'q-oil-2',
      instrumentId: oil.instrumentId,
      brokerEpic: 'OIL_CRUDE',
      bid: 68.62,
      ask: 68.64,
      spread: 0.02,
      changePct24h: 0.2,
      high24h: 68.8,
      low24h: 68.2,
      source: 'PAPER_SIM',
      quality: 'VALID',
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      lastTradedVolume: 110,
      timestamp: new Date().toISOString(),
      ingestedAt: new Date().toISOString(),
    });

    await runtime.monitorPingPongTick('PAPER', 'OIL_CRUDE');
    const pos = store.state.positions.find((p) => p.brokerEpic === 'OIL_CRUDE' && p.status === 'OPEN')!;
    // Entry 68.50 + spread 0.02 = 68.52 break-even stop
    expect(pos.stopLoss).toBeCloseTo(68.52, 3);

    // Record 2 consecutive losses -> triggers 60-min cooldown firewall
    runtime.recordClosedTradeOutcome({ epic: 'OIL_CRUDE', pipsEarned: -14, realizedPnl: -1.4, reason: 'SL 1' });
    runtime.recordClosedTradeOutcome({ epic: 'OIL_CRUDE', pipsEarned: -15, realizedPnl: -1.5, reason: 'SL 2' });
    const check = runtime.validateSkillFirewall({
      decision: {
        skillId: 'usoil_pingpong',
        symbol: 'OIL_CRUDE',
        waveDirection: 'GO_LONG',
        action: 'BUY',
        lotMode: 'FIXED_MIN_LOT',
        confidenceScore: 85,
        levels: { entryPrice: 68.64, stopLoss: 68.49, takeProfit: 68.89, expectedPips: 25, slPips: 15 },
        filtersStatus: { spreadPips: 2.0, isSpreadValid: true, isTrendExplosion: false, isNewsWindow: false, marginLevelPct: 500 },
        rationale: 'Test buy',
        providerUsed: 'DETERMINISTIC_SMC_QUANT',
        evaluatedAt: new Date().toISOString(),
      },
      account: store.state.accounts.find((a) => a.environment === 'PAPER'),
      instrument: oil,
      spreadPips: 2.0,
      newsStatus: { isBlocked: false, reason: null, nextEventTitle: null, minutesToEvent: null },
    });
    expect(check.allowed).toBe(false);
    expect(check.reason.toLowerCase()).toContain('cooldown');
  });

  it('classifies Gemini 429 RESOURCE_EXHAUSTED quota errors with retry delay and does not retry quota failures', async () => {
    const raw429 = JSON.stringify({
      error: {
        code: 429,
        message:
          'You exceeded your current quota, limit: 20, model: gemini-4-hydrogen. Please retry in 21h24m15.12969655s.',
        status: 'RESOURCE_EXHAUSTED',
        details: [{ retryDelay: '77055s' }],
      },
    });
    const classified = classifyGeminiApiError(new Error(raw429), 'gemini-4-hydrogen');
    expect(classified.httpStatus).toBe(429);
    expect(classified.geminiStatus).toBe('RESOURCE_EXHAUSTED');
    expect(classified.retryDelay).toBe('77055s');
    expect(classified.message).toContain('Settings > Secrets');

    const op = vi.fn().mockRejectedValue(new Error(raw429));
    await expect(withGeminiRetry('gemini-2.5-flash', op)).rejects.toMatchObject({
      httpStatus: 429,
      geminiStatus: 'RESOURCE_EXHAUSTED',
    });
    expect(op).toHaveBeenCalledTimes(1);
  });

  it('enforces LocalAIGatekeeper filters (cooldown, 5.5p spread, liquidity proximity) and auto-falls back to ATIEDeterministicQuant on 429', async () => {
    const gatekeeper = new LocalAIGatekeeper(60, 0.06);
    const baseCtx: SkillMarketContext = {
      skillId: 'usoil_pingpong',
      epic: 'OIL_CRUDE',
      lotMode: 'FIXED_MIN_LOT',
      bid: 68.5,
      ask: 68.54,
      spreadPips: 4.0,
      maxSpreadPips: 5.5,
      smc: {
        epic: 'OIL_CRUDE',
        decimalPlaces: 3,
        currentPrice: 68.5,
        spreadPips: 4.0,
        fvgs: [],
        orderBlocks: [],
        pivots: {
          lastSwingHigh: 68.9,
          lastSwingLow: 68.1,
          isTrendExplosion: false,
          consecutiveDirection: 'MIXED',
          recentMoveMagnitude: 0.1,
        },
        computedAt: new Date().toISOString(),
      },
      account: { equity: 1000, availableMargin: 900, usedMargin: 100, marginLevelPct: 1000 },
      openPosition: null,
      isNewsWindow: false,
    };

    const t0 = 1_700_000_000_000;
    // 1) Mid-range price -> blocked locally
    const midGate = gatekeeper.shouldCallAi(baseCtx, 5.5, t0);
    expect(midGate.allowed).toBe(false);
    expect(midGate.reason.toLowerCase()).toContain('mid-range');

    // 2) Excessive spread > 5.5p -> blocked locally
    const wideSpreadGate = gatekeeper.shouldCallAi(
      { ...baseCtx, spreadPips: 6.2 },
      5.5,
      t0 + 1000
    );
    expect(wideSpreadGate.allowed).toBe(false);
    expect(wideSpreadGate.reason.toLowerCase()).toContain('spread');

    // 3) Near swing low with 4.0p spread (<= 5.5p) -> allowed
    const nearLowCtx: SkillMarketContext = {
      ...baseCtx,
      bid: 68.12,
      ask: 68.16,
      smc: { ...baseCtx.smc, currentPrice: 68.12 },
    };
    const passGate = gatekeeper.shouldCallAi(nearLowCtx, 5.5, t0 + 2000);
    expect(passGate.allowed).toBe(true);

    // 4) Immediate retry within 60s -> blocked by cooldown
    const cooldownGate = gatekeeper.shouldCallAi(nearLowCtx, 5.5, t0 + 15_000);
    expect(cooldownGate.allowed).toBe(false);
    expect(cooldownGate.reason.toLowerCase()).toContain('cooldown');

    // 5) ATIEDeterministicQuant triggers BUY near swing low
    const quantDecision = ATIEDeterministicQuant.evaluate(nearLowCtx);
    expect(quantDecision.action).toBe('BUY');
    expect(quantDecision.providerUsed).toBe('ATIE_DETERMINISTIC_QUANT');

    // 6) SkillRuntimeEngine auto-falls back for 1 hour when Gemini throws 429 RESOURCE_EXHAUSTED
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'test-key-for-429-fallback';
    try {
      const store = new StateStore({ memoryOnly: true });
      store.state.activeEnvironment = 'PAPER';
      const oil = buildOilInstrument();
      store.state.instruments = [oil];
      const marketFeed = new MarketFeedStore();
      const paperAdapter = new PaperExecutionAdapter(store, marketFeed);
      await paperAdapter.fetchAccounts('PAPER');
      const mockCap = { hasActiveSession: vi.fn().mockReturnValue(false) } as unknown as CapitalComAdapter;
      const riskOms = new RiskAndOmsEngine(store, marketFeed, mockCap, paperAdapter);
      const orchestrator = new ExecutionOrchestrator(store, riskOms);
      const runtime = new SkillRuntimeEngine(store, marketFeed, riskOms, orchestrator);

      // Default USOIL maxSpreadPips must now be 5.5
      expect(runtime.getRuntimeState().maxSpreadPips).toBe(5.5);

      const candles = makeCandleSeries([
        [68.45, 68.58, 68.4, 68.52],
        [68.52, 68.65, 68.48, 68.6],
        [68.6, 68.64, 68.5, 68.54],
        [68.54, 68.56, 68.42, 68.45],
        [68.45, 68.48, 68.32, 68.36],
        [68.36, 68.39, 68.2, 68.24],
        [68.24, 68.26, 68.1, 68.14],
        [68.14, 68.18, 68.11, 68.12],
      ]);
      marketFeed.upsertQuote('PAPER', {
        quoteId: 'q-oil-429',
        instrumentId: oil.instrumentId,
        brokerEpic: 'OIL_CRUDE',
        bid: 68.12,
        ask: 68.16,
        spread: 0.04,
        changePct24h: -0.2,
        high24h: 68.65,
        low24h: 68.1,
        source: 'PAPER_SIM',
        quality: 'VALID',
        volumeSemantics: 'VOLUME_UNCLASSIFIED',
        lastTradedVolume: 100,
        timestamp: new Date().toISOString(),
        ingestedAt: new Date().toISOString(),
      });

      const evalSpy = vi
        .spyOn((runtime as unknown as { geminiBrain: { evaluateMarket: () => Promise<never> } }).geminiBrain, 'evaluateMarket')
        .mockRejectedValueOnce(new Error('429 RESOURCE_EXHAUSTED: Quota exceeded'));

      const firstEval = await runtime.evaluateCycle({
        environment: 'PAPER',
        epic: 'OIL_CRUDE',
        resolution: 'MINUTE',
        candlesOverride: candles,
        executeSignal: false,
        preferGemini: true,
        actor: 'Test',
      });

      expect(evalSpy).toHaveBeenCalledTimes(1);
      expect(runtime.aiGatekeeper.isFallbackActive()).toBe(true);
      expect(firstEval.decision.providerUsed).toContain('ATIE_DETERMINISTIC_QUANT');
      expect(firstEval.runtime.aiGatekeeperMode).toBe('FALLBACK_QUANT');

      // Second call during 1-hour fallback should NOT invoke Gemini again
      const secondEval = await runtime.evaluateCycle({
        environment: 'PAPER',
        epic: 'OIL_CRUDE',
        resolution: 'MINUTE',
        candlesOverride: candles,
        executeSignal: false,
        preferGemini: true,
        actor: 'Test',
      });
      expect(evalSpy).toHaveBeenCalledTimes(1);
      expect(secondEval.decision.providerUsed).toContain('ATIE_DETERMINISTIC_QUANT');
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });
});
