import { describe, expect, it, vi } from 'vitest';
import {
  computeRatchetedTrailingStop,
  evaluateActivePositionDecision,
  extractCandlestickMicrostructure,
  quantizePartialCloseSize,
} from '../server/atieEngine.ts';
import type { CapitalComAdapter } from '../server/capitalAdapter.ts';
import { MarketFeedStore } from '../server/marketFeed.ts';
import { PaperExecutionAdapter } from '../server/paperAdapter.ts';
import { RiskAndOmsEngine } from '../server/riskAndOms.ts';
import { StateStore } from '../server/store.ts';
import type { Candle, Instrument, MarketQuote, Position } from '../server/types.ts';

function buildTestInstrument(overrides?: Partial<Instrument>): Instrument {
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

function buildQuote(epic: string, bid: number, ask: number, instrumentId = `CAP-${epic}`): MarketQuote {
  const nowIso = new Date().toISOString();
  return {
    quoteId: `q-${epic}-${Date.now()}`,
    instrumentId,
    brokerEpic: epic,
    bid,
    ask,
    spread: Number((ask - bid).toFixed(6)),
    changePct24h: 0.4,
    high24h: ask + 10,
    low24h: bid - 10,
    source: 'CAPITAL_DEMO',
    quality: 'VALID',
    volumeSemantics: 'VOLUME_UNCLASSIFIED',
    lastTradedVolume: 1000,
    timestamp: nowIso,
    ingestedAt: nowIso,
  };
}

function makeBar(
  idx: number,
  openBid: number,
  highBid: number,
  lowBid: number,
  closeBid: number
): Candle {
  const startMs = Date.UTC(2026, 0, 1, 0, 0, 0) + idx * 15 * 60_000;
  return {
    timestamp: new Date(startMs).toISOString(),
    openBid,
    highBid,
    lowBid,
    closeBid,
    openAsk: openBid + 0.3,
    highAsk: highBid + 0.3,
    lowAsk: lowBid + 0.3,
    closeAsk: closeBid + 0.3,
    lastTradedVolume: 500,
    volumeSemantics: 'VOLUME_UNCLASSIFIED',
    source: 'CAPITAL_DEMO',
  };
}

function makeFlatLookbackBars(count: number, base = 2500): Candle[] {
  const bars: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const o = base + (i % 3) * 1.2;
    const c = o + (i % 2 === 0 ? 1.5 : -1.0);
    bars.push(makeBar(i, o, Math.max(o, c) + 3, Math.min(o, c) - 3, c));
  }
  return bars;
}

describe('Adaptive AI Active Trade Management & Candlestick Microstructure', () => {
  it('extracts causal candlestick liquidity sweeps and buyer/seller dominance with zero future leakage', () => {
    const baseBars = makeFlatLookbackBars(16, 2500);
    const priorLow = Math.min(...baseBars.slice(4, 16).map((b) => b.lowBid));
    const priorHigh = Math.max(...baseBars.slice(4, 16).map((b) => b.highBid));

    // Bar 16: Bull sweep below prior 12-bar low, closes strong near high
    const bullSweepBar = makeBar(16, priorLow + 1.5, priorLow + 8, priorLow - 7, priorLow + 6.5);
    // Bar 17: Bear sweep above prior 12-bar high, closes weak near low
    const bearSweepBar = makeBar(17, priorHigh - 1.5, priorHigh + 9, priorHigh - 6, priorHigh - 5);
    // Bar 18: Buyer dominance impulse candle
    const bullDomBar = makeBar(18, 2500, 2514, 2499.5, 2513.5);
    // Future Bar 19: Wild crash that must NOT leak into Bar 16..18
    const futureBar = makeBar(19, 2513, 2514, 2100, 2110);

    const seriesA = [...baseBars, bullSweepBar, bearSweepBar, bullDomBar, futureBar];
    const seriesB = [...baseBars, bullSweepBar, bearSweepBar, bullDomBar, makeBar(19, 2513, 2900, 2510, 2890)];

    const bullMicroA = extractCandlestickMicrostructure(seriesA, undefined, 8, 16);
    const bullMicroB = extractCandlestickMicrostructure(seriesB, undefined, 8, 16);
    expect(bullMicroA).toEqual(bullMicroB);
    expect(bullMicroA.liquiditySweep).toBe('BULL_SWEEP_REJECT');
    expect(bullMicroA.battleVerdict).toBe('BUYER_ABSORPTION');
    expect(bullMicroA.absorptionDetected).toBe(true);
    expect(bullMicroA.momentumScore).toBeGreaterThan(0);

    const bearMicro = extractCandlestickMicrostructure(seriesA, undefined, 8, 17);
    expect(bearMicro.liquiditySweep).toBe('BEAR_SWEEP_REJECT');
    expect(bearMicro.battleVerdict).toBe('SELLER_ABSORPTION');
    expect(bearMicro.momentumScore).toBeLessThan(0);

    const domMicro = extractCandlestickMicrostructure(seriesA, undefined, 8, 18);
    expect(domMicro.battleVerdict).toBe('BUYER_DOMINANCE');
    expect(domMicro.bodyRatio).toBeGreaterThan(0.8);
  });

  it('ratchets trailing stops monotonically across CRYPTO, CURRENCY, and BOND and never loosens', () => {
    // BUY on CRYPTO (2.2x ATR)
    const cryptoTighten = computeRatchetedTrailingStop({
      direction: 'BUY',
      markPrice: 95_000,
      atr14: 400,
      currentStopLoss: 93_500,
      assetClass: 'CRYPTO',
      tickSize: 0.01,
      minStopDistancePct: 0.05,
    });
    expect(cryptoTighten.tightened).toBe(true);
    expect(cryptoTighten.suggestedStop).toBeCloseTo(95_000 - 400 * 2.2, 2);

    // Pullback would place raw stop below current SL -> must NOT loosen
    const cryptoPullback = computeRatchetedTrailingStop({
      direction: 'BUY',
      markPrice: 94_300,
      atr14: 400,
      currentStopLoss: cryptoTighten.suggestedStop,
      assetClass: 'CRYPTO',
      tickSize: 0.01,
      minStopDistancePct: 0.05,
    });
    expect(cryptoPullback.tightened).toBe(false);
    expect(cryptoPullback.suggestedStop).toBe(cryptoTighten.suggestedStop);

    // SELL on CURRENCY (1.5x ATR)
    const fxTighten = computeRatchetedTrailingStop({
      direction: 'SELL',
      markPrice: 1.075,
      atr14: 0.002,
      currentStopLoss: 1.081,
      assetClass: 'CURRENCY',
      tickSize: 0.00001,
      minStopDistancePct: 0.02,
    });
    expect(fxTighten.tightened).toBe(true);
    expect(fxTighten.suggestedStop!).toBeLessThan(1.081);
    expect(fxTighten.suggestedStop!).toBeCloseTo(1.075 + 0.002 * 1.5, 5);

    // SELL bounce -> must NOT loosen stop upwards
    const fxNoLoosen = computeRatchetedTrailingStop({
      direction: 'SELL',
      markPrice: 1.0775,
      atr14: 0.002,
      currentStopLoss: fxTighten.suggestedStop,
      assetClass: 'CURRENCY',
      tickSize: 0.00001,
      minStopDistancePct: 0.02,
    });
    expect(fxNoLoosen.tightened).toBe(false);
    expect(fxNoLoosen.suggestedStop).toBe(fxTighten.suggestedStop);

    // BUY on BOND (1.3x ATR)
    const bondTighten = computeRatchetedTrailingStop({
      direction: 'BUY',
      markPrice: 112.5,
      atr14: 0.4,
      currentStopLoss: 111.2,
      assetClass: 'BOND',
      tickSize: 0.01,
      minStopDistancePct: 0.05,
    });
    expect(bondTighten.tightened).toBe(true);
    expect(bondTighten.suggestedStop).toBeCloseTo(112.5 - 0.4 * 1.3, 2);
  });

  it('quantizes partial close size to broker increment and folds dust remainders into full close', () => {
    const split = quantizePartialCloseSize({
      openSize: 1.0,
      closeFraction: 0.5,
      minDealSize: 0.1,
      sizeIncrement: 0.1,
    });
    expect(split.convertedToFullClose).toBe(false);
    expect(split.closeSize).toBe(0.5);

    // Open size 0.15 with minDealSize 0.1 leaves remainder 0.05 < minDealSize -> full close rollup
    const dustRollup = quantizePartialCloseSize({
      openSize: 0.15,
      closeFraction: 0.5,
      minDealSize: 0.1,
      sizeIncrement: 0.05,
    });
    expect(dustRollup.convertedToFullClose).toBe(true);
    expect(dustRollup.closeSize).toBe(0.15);
    expect(dustRollup.effectiveFraction).toBe(1);
  });

  it('evaluates HOLD, TRAIL_STOP, PARTIAL_CLOSE, TAKE_PROFIT_NOW, and EXIT_FLAT accurately', () => {
    const gold = buildTestInstrument();

    // Build upward-trending bars
    const upBars: Candle[] = [];
    for (let i = 0; i < 45; i++) {
      const o = 2460 + i * 1.2;
      upBars.push(makeBar(i, o, o + 2.6, o - 0.8, o + 1.1));
    }
    const basePos: Position = {
      positionId: 'pos-eval-1',
      dealId: 'deal-eval-1',
      environment: 'PAPER',
      accountId: 'paper-acc-01',
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      direction: 'BUY',
      size: 2.0,
      entryPrice: 2500,
      currentBid: 2504,
      currentAsk: 2504.4,
      stopLoss: 2492,
      takeProfit: 2524,
      marginUsed: 25,
      unrealizedPnl: 8,
      financingCost: 0,
      origin: 'STRATEGY',
      strategyId: 'ATIE',
      openedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
      lastReconciledAt: new Date().toISOString(),
      status: 'OPEN',
    };

    // 1. HOLD early in trade with aligned structure and no stronger alt
    const holdDecision = evaluateActivePositionDecision({
      position: basePos,
      instrument: gold,
      quote: buildQuote('GOLD', 2503, 2503.4, gold.instrumentId),
      candles: upBars,
      bestAlternative: null,
      partialAlreadyTaken: false,
      holdingBars: 2,
    });
    expect(holdDecision.action).toBe('HOLD');

    // 2. TRAIL_STOP at ~+1.0R with aligned candle when partial hasn't triggered yet
    const trailPos: Position = {
      ...basePos,
      currentBid: 2508.5,
      stopLoss: 2492,
      takeProfit: 2536, // far target so progress < 0.65 -> doesn't jump straight to PARTIAL_CLOSE
    };
    const trailBars = [
      ...upBars.slice(0, 43),
      makeBar(43, 2506, 2509, 2505.8, 2508.6),
      makeBar(44, 2508.6, 2509.5, 2508.2, 2509),
    ];
    const trailDecision = evaluateActivePositionDecision({
      position: trailPos,
      instrument: gold,
      quote: buildQuote('GOLD', 2508.5, 2508.9, gold.instrumentId),
      candles: trailBars,
      bestAlternative: null,
      partialAlreadyTaken: false,
      holdingBars: 3,
    });
    expect(trailDecision.action).toBe('TRAIL_STOP');
    expect(trailDecision.suggestedStopLevel).toBeGreaterThan(2492);

    // 3. PARTIAL_CLOSE at >= +1.15R when >= 65% target reached
    const partialPos: Position = {
      ...basePos,
      currentBid: 2517,
      stopLoss: 2492,
      takeProfit: 2524,
    };
    const partialDecision = evaluateActivePositionDecision({
      position: partialPos,
      instrument: gold,
      quote: buildQuote('GOLD', 2517, 2517.4, gold.instrumentId),
      candles: trailBars,
      bestAlternative: null,
      partialAlreadyTaken: false,
      holdingBars: 5,
    });
    expect(partialDecision.action).toBe('PARTIAL_CLOSE');
    expect(partialDecision.suggestedCloseSize).toBe(1.0);

    // 4. TAKE_PROFIT_NOW when competing watchlist opportunity exceeds threshold (+0.7R+ profit)
    const tpNowDecision = evaluateActivePositionDecision({
      position: partialPos,
      instrument: gold,
      quote: buildQuote('GOLD', 2517, 2517.4, gold.instrumentId),
      candles: trailBars,
      bestAlternative: { epic: 'EURUSD', expectedValueR: 0.95 },
      partialAlreadyTaken: true,
      holdingBars: 5,
    });
    expect(tpNowDecision.action).toBe('TAKE_PROFIT_NOW');
    expect(tpNowDecision.bestAlternativeEpic).toBe('EURUSD');
    expect(tpNowDecision.opportunityCostR).toBeGreaterThanOrEqual(0.25);

    // 5. EXIT_FLAT on regime reversal + opposing seller absorption + negative EV
    const downBars: Candle[] = [];
    for (let i = 0; i < 42; i++) {
      const o = 2640 - i * 3.2;
      downBars.push(makeBar(i, o, o + 2.0, o - 3.6, o - 2.9));
    }
    const lastDown = downBars[downBars.length - 1];
    // Upper rejection wick >= 42%, weak close <= 42%, within normal ATR volatility
    const bearRejection = makeBar(
      42,
      lastDown.closeBid,
      lastDown.closeBid + 4.8,
      lastDown.closeBid - 1.6,
      lastDown.closeBid - 1.2
    );
    const livePlaceholder = makeBar(
      43,
      bearRejection.closeBid,
      bearRejection.closeBid + 0.8,
      bearRejection.closeBid - 2.0,
      bearRejection.closeBid - 1.5
    );
    const exitPos: Position = {
      ...basePos,
      entryPrice: 2500,
      currentBid: 2499.0,
      stopLoss: 2490,
      takeProfit: 2516,
    };
    const exitDecision = evaluateActivePositionDecision({
      position: exitPos,
      instrument: gold,
      quote: buildQuote('GOLD', 2499.0, 2499.5, gold.instrumentId),
      candles: [...downBars, bearRejection, livePlaceholder],
      bestAlternative: null,
      partialAlreadyTaken: false,
      holdingBars: 8,
    });
    expect(exitDecision.action).toBe('EXIT_FLAT');
    expect(exitDecision.expectedValueHoldR).toBeLessThan(-0.08);
  });

  it('executes RiskAndOmsEngine.partialClosePosition cleanly, bypasses entry kill switches, and blocks hedging-mode opposing legs', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const gold = buildTestInstrument();
    store.state.instruments = [gold];

    const paperAdapter = new PaperExecutionAdapter(store, marketFeed);
    const mockCapital = {
      hasActiveSession: (env: string) => env === 'DEMO',
      getCurrentAccountId: vi.fn().mockReturnValue(undefined),
      getCachedPreferences: vi.fn().mockReturnValue({ hedgingMode: true, leverages: {} }),
      submitOrder: vi.fn(),
      getConfirmation: vi.fn(),
      closePosition: vi.fn(),
      getAccounts: vi.fn().mockResolvedValue([]),
      getPositions: vi.fn().mockResolvedValue([]),
      getWorkingOrders: vi.fn().mockResolvedValue([]),
    } as unknown as CapitalComAdapter;

    const riskOms = new RiskAndOmsEngine(store, marketFeed, mockCapital, paperAdapter);

    // Open 2.0 GOLD on PAPER at 2500.50
    marketFeed.upsertQuote('PAPER', buildQuote('GOLD', 2500, 2500.5, gold.instrumentId));
    const openCmd = await riskOms.submitDirectOrder(
      {
        environment: 'PAPER',
        accountId: 'paper-acc-01',
        instrumentId: gold.instrumentId,
        origin: 'MANUAL',
        direction: 'BUY',
        orderType: 'MARKET',
        requestedSize: 2.0,
        stopLoss: 2480,
        takeProfit: 2540,
      },
      'Owner',
      'paper-pclose-open-1'
    );
    expect(openCmd.state).toBe('RECONCILED');

    const pos = store.state.positions.find((p) => p.environment === 'PAPER' && p.status === 'OPEN')!;
    const initialMargin = pos.marginUsed;

    // Price moves up +$20 -> Bid = 2520.0
    marketFeed.upsertQuote('PAPER', buildQuote('GOLD', 2520, 2520.5, gold.instrumentId));

    // Activate Global Emergency Halt (ADR-001: protective partial-close MUST still succeed!)
    store.state.emergency.globalNewEntriesBlocked = true;
    store.state.riskPolicy.PAPER.allowAutomatedTrading = false;

    const pRes = await riskOms.partialClosePosition(pos.positionId, { closeFraction: 0.5 }, 'ATIE Active Manager');
    expect(pRes.closedFull).toBe(false);
    expect(pRes.closedSize).toBe(1.0);
    expect(pRes.position.size).toBe(1.0);
    expect(pRes.position.marginUsed).toBeCloseTo(initialMargin / 2, 2);

    const paperAcc = store.state.accounts.find((a) => a.environment === 'PAPER')!;
    // Partial realized PnL = (2520 - 2500.5) * 1.0 = +19.50 -> balance ~ 100,019.50
    expect(paperAcc.balance).toBeGreaterThan(100_015);

    // Non-tradeable market rejects partial close cleanly
    gold.marketStatus = 'CLOSED';
    await expect(
      riskOms.partialClosePosition(pos.positionId, { closeFraction: 0.5 }, 'ATIE Active Manager')
    ).rejects.toThrow(/TRADEABLE/i);
    gold.marketStatus = 'TRADEABLE';

    // DEMO position with hedgingMode = true refuses opposing partial order
    store.state.positions.push({
      positionId: 'demo-hedge-pos',
      dealId: 'deal-hedge-1',
      environment: 'DEMO',
      accountId: 'demo-acc-01',
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      direction: 'BUY',
      size: 2.0,
      entryPrice: 2500,
      currentBid: 2510,
      currentAsk: 2510.5,
      stopLoss: 2480,
      takeProfit: 2540,
      marginUsed: 25,
      unrealizedPnl: 20,
      financingCost: 0,
      origin: 'MANUAL',
      strategyId: null,
      openedAt: new Date().toISOString(),
      lastReconciledAt: new Date().toISOString(),
      status: 'OPEN',
    });
    marketFeed.upsertQuote('DEMO', buildQuote('GOLD', 2510, 2510.5, gold.instrumentId));
    await expect(
      riskOms.partialClosePosition('demo-hedge-pos', { closeFraction: 0.5 }, 'ATIE Active Manager')
    ).rejects.toThrow(/Hedging mode active/i);
  });
});
