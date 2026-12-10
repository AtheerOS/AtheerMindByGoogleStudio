import { describe, expect, it, vi } from 'vitest';
import type { CapitalComAdapter } from '../server/capitalAdapter.ts';
import { ConflictAdjudicator, type CandidateSkillThesis } from '../server/conflictAdjudicator.ts';
import {
  computeTrialBalance,
  fromScaled,
  GL_SCALE,
  postCloseSettlementBatch,
  postDemoTopUpBatch,
  postJournalBatch,
  postOpenMarginEncumbranceBatch,
  toScaled,
  verifyLedgerIntegrity,
} from '../server/doubleEntryLedger.ts';
import { MarketFeedStore } from '../server/marketFeed.ts';
import { RiskAndOmsEngine } from '../server/riskAndOms.ts';
import { parseSkillMetadata, validateSkillNoLookahead } from '../server/skillRepository.ts';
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

describe('Double-Entry GL (10^8), ConflictAdjudicator, RiskWarden 2000ms Lockout, Anti-Lookahead & OTC Synth CVD', () => {
  it('enforces exact 10^8 fixed-point Double-Entry invariants across open, partial close, full close, swap, and demo top-up (rejecting LIVE)', () => {
    const store = new StateStore({ memoryOnly: true });
    const mockCap = { hasActiveSession: vi.fn().mockReturnValue(true) } as unknown as CapitalComAdapter;
    const marketFeed = new MarketFeedStore();
    const riskOms = new RiskAndOmsEngine(store, marketFeed, mockCap);

    // 10^8 exact scaling check
    expect(GL_SCALE).toBe(100_000_000);
    expect(toScaled(123.45678901)).toBe(12_345_678_901);
    expect(fromScaled(12_345_678_901)).toBe(123.45678901);

    // 1) DEMO_TOPUP via RiskAndOmsEngine
    const topUpRes = riskOms.postDemoTopUp({
      environment: 'DEMO',
      amountUsd: 5000,
      actor: 'Owner',
      note: 'Unit test replenishment',
    });
    expect(topUpRes.batch.eventType).toBe('DEMO_TOPUP');
    expect(topUpRes.batch.isBalanced).toBe(true);
    expect(topUpRes.batch.totalDebitScaled).toBe(toScaled(5000));
    expect(topUpRes.batch.totalCreditScaled).toBe(toScaled(5000));

    // Reject DEMO_TOPUP on LIVE accounts
    expect(() =>
      riskOms.postDemoTopUp({
        environment: 'LIVE',
        amountUsd: 1000,
        actor: 'Owner',
      })
    ).toThrow(/cannot be applied to LIVE/i);

    // 2) OPEN_MARGIN_ENCUMBRANCE
    const openBatch = postOpenMarginEncumbranceBatch(store.state, {
      environment: 'DEMO',
      accountId: 'demo-acc-01',
      dealId: 'DEAL-1',
      positionId: 'pos-1',
      brokerEpic: 'GOLD',
      marginUsd: 125.5,
      commissionUsd: 1.25,
    });
    expect(openBatch?.eventType).toBe('OPEN_MARGIN_ENCUMBRANCE');
    expect(openBatch?.isBalanced).toBe(true);

    // 3) PARTIAL_CLOSE_SETTLEMENT
    const partialBatch = postCloseSettlementBatch(store.state, {
      environment: 'DEMO',
      accountId: 'demo-acc-01',
      dealId: 'DEAL-1',
      positionId: 'pos-1',
      brokerEpic: 'GOLD',
      releasedMarginUsd: 62.75,
      realizedPnlUsd: 48.12,
      isPartial: true,
      externalRefSuffix: 'p1',
    });
    expect(partialBatch?.eventType).toBe('PARTIAL_CLOSE_SETTLEMENT');
    expect(partialBatch?.isBalanced).toBe(true);

    // 4) CLOSE_REALIZED_SETTLEMENT (loss + exit commission)
    const closeBatch = postCloseSettlementBatch(store.state, {
      environment: 'DEMO',
      accountId: 'demo-acc-01',
      dealId: 'DEAL-1',
      positionId: 'pos-1',
      brokerEpic: 'GOLD',
      releasedMarginUsd: 62.75,
      realizedPnlUsd: -14.3,
      commissionUsd: 0.75,
      isPartial: false,
      externalRefSuffix: 'f1',
    });
    expect(closeBatch?.eventType).toBe('CLOSE_REALIZED_SETTLEMENT');
    expect(closeBatch?.isBalanced).toBe(true);

    // 5) OVERNIGHT_SWAP
    const swapScaled = toScaled(3.45);
    const swapBatch = postJournalBatch(store.state, {
      externalRef: 'swap-pos-1',
      environment: 'DEMO',
      accountId: 'demo-acc-01',
      eventType: 'OVERNIGHT_SWAP',
      dealId: 'DEAL-1',
      positionId: 'pos-1',
      brokerEpic: 'GOLD',
      note: 'Overnight financing charge',
      lines: [
        { accountCode: '5020', debitScaled: swapScaled, creditScaled: 0, memo: 'Swap expense' },
        { accountCode: '1010', debitScaled: 0, creditScaled: swapScaled, memo: 'Cash credit' },
      ],
    });
    expect(swapBatch.eventType).toBe('OVERNIGHT_SWAP');
    expect(swapBatch.isBalanced).toBe(true);

    // Direct batch helper preserves DEMO_TOPUP and integrity across all batches
    postDemoTopUpBatch(store.state, {
      accountId: 'demo-acc-01',
      environment: 'DEMO',
      amountUsd: 250,
      actor: 'Test',
      externalRef: 'topup-direct-1',
    });

    const integrity = verifyLedgerIntegrity(store.state.glBatches);
    expect(integrity.balanced).toBe(true);
    expect(integrity.totalDebitScaled).toBe(integrity.totalCreditScaled);
    expect(integrity.unbalancedBatchIds).toHaveLength(0);

    const trial = computeTrialBalance(store.state.glBatches);
    const totalDebits = trial.reduce((acc, r) => acc + toScaled(r.debitTotal), 0);
    const totalCredits = trial.reduce((acc, r) => acc + toScaled(r.creditTotal), 0);
    expect(totalDebits).toBe(totalCredits);
  });

  it('enforces 2000ms strict stale-quote lockout for AI_AGENT autonomous orders in RiskWarden', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const gold = buildGoldInstrument();
    store.state.instruments = [gold];
    store.state.atieConfig.automatedEpicsByEnv.DEMO = ['GOLD'];
    const demoAcc = store.state.accounts.find((a) => a.environment === 'DEMO')!;
    demoAcc.connected = true;
    demoAcc.balance = 10_000;
    demoAcc.equity = 10_000;
    demoAcc.availableMargin = 10_000;

    // Quote is 2500ms old — acceptable for general 15000ms policy, but MUST fail AI_AGENT 2000ms lockout
    const staleForAiIso = new Date(Date.now() - 2500).toISOString();
    marketFeed.upsertQuote('DEMO', {
      quoteId: 'q-gold-2500ms',
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      bid: 2500.0,
      ask: 2500.4,
      spread: 0.4,
      changePct24h: 0.1,
      high24h: 2510,
      low24h: 2490,
      source: 'CAPITAL_DEMO',
      quality: 'VALID',
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      lastTradedVolume: 100,
      timestamp: staleForAiIso,
      ingestedAt: staleForAiIso,
    });

    const mockCap = { hasActiveSession: vi.fn().mockReturnValue(true) } as unknown as CapitalComAdapter;
    const riskOms = new RiskAndOmsEngine(store, marketFeed, mockCap);

    const aiPreflight = await riskOms.evaluatePreflight({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'AI_AGENT',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.2,
      stopLoss: 2490,
    });
    expect(aiPreflight.decision).toBe('REJECT');
    expect(
      aiPreflight.checks.some((c) => c.code === 'QUOTE_STALE_OR_UNKNOWN' && c.detail.includes('max 2000ms'))
    ).toBe(true);

    // Fresh quote (< 500ms) passes AI_AGENT 2000ms lockout
    const freshIso = new Date().toISOString();
    marketFeed.upsertQuote('DEMO', {
      quoteId: 'q-gold-fresh',
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      bid: 2500.0,
      ask: 2500.4,
      spread: 0.4,
      changePct24h: 0.1,
      high24h: 2510,
      low24h: 2490,
      source: 'CAPITAL_DEMO',
      quality: 'VALID',
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      lastTradedVolume: 100,
      timestamp: freshIso,
      ingestedAt: freshIso,
    });
    const freshAiPreflight = await riskOms.evaluatePreflight({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'AI_AGENT',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.2,
      stopLoss: 2490,
    });
    expect(freshAiPreflight.decision).toBe('APPROVE');
  });

  it('resolves ConflictAdjudicator deadband (±15%), size haircut, and automatic STRICT_CONSENSUS_FLAT override on HIGH_VOL_NEWS_SHOCK & Laser Focus', () => {
    const buyCandidate: CandidateSkillThesis = {
      skillId: 'multi_sniper',
      agentName: 'Sniper Intraday',
      horizon: 'INTRADAY',
      action: 'BUY',
      confidenceScore: 90,
      entryPrice: 2500,
      stopLoss: 2490,
      takeProfit: 2525,
      rationale: 'Bullish FVG mitigation.',
    };
    const closeOppositionSell: CandidateSkillThesis = {
      skillId: 'usoil_pingpong',
      agentName: 'PingPong Scalp',
      horizon: 'INTRADAY',
      action: 'SELL',
      confidenceScore: 80, // oppositionRatio = 80/90 = 0.889 >= 0.85 -> inside ±15% deadband
      entryPrice: 2500,
      stopLoss: 2510,
      takeProfit: 2480,
      rationale: 'Bearish OB rejection.',
    };

    // 1) Inside ±15% deadband -> HOLD / deadbandBlocked = true
    const deadbandRes = ConflictAdjudicator.adjudicate({
      environment: 'DEMO',
      epic: 'GOLD',
      regime: 'LOW_VOLATILITY',
      isNewsWindow: false,
      isTrendExplosion: false,
      laserFocusActive: false,
      requestedPolicy: 'DOMINANT_CONVICTION_SIZE_HAIRCUT',
      candidates: [buyCandidate, closeOppositionSell],
    });
    expect(deadbandRes.winningAction).toBe('HOLD');
    expect(deadbandRes.deadbandBlocked).toBe(true);
    expect(deadbandRes.sizeMultiplier).toBe(0);
    expect(deadbandRes.suppressedTheses.length).toBeGreaterThanOrEqual(2);

    // 2) Clear dominant winner outside deadband -> sizeMultiplier = max(0.25, 1 - opp/dom)
    const weakerOpposition: CandidateSkillThesis = {
      ...closeOppositionSell,
      confidenceScore: 45, // 45/90 = 0.5 -> sizeMultiplier = 0.50
    };
    const haircutRes = ConflictAdjudicator.adjudicate({
      environment: 'DEMO',
      epic: 'GOLD',
      regime: 'LOW_VOLATILITY',
      isNewsWindow: false,
      isTrendExplosion: false,
      laserFocusActive: false,
      requestedPolicy: 'DOMINANT_CONVICTION_SIZE_HAIRCUT',
      candidates: [buyCandidate, weakerOpposition],
    });
    expect(haircutRes.policyApplied).toBe('DOMINANT_CONVICTION_SIZE_HAIRCUT');
    expect(haircutRes.winningAction).toBe('BUY');
    expect(haircutRes.deadbandBlocked).toBe(false);
    expect(haircutRes.sizeMultiplier).toBeCloseTo(0.5, 2);
    expect(haircutRes.suppressedTheses).toHaveLength(1);

    // 3) HIGH_VOL_NEWS_SHOCK overrides DOMINANT_CONVICTION_SIZE_HAIRCUT -> STRICT_CONSENSUS_FLAT
    const newsOverrideRes = ConflictAdjudicator.adjudicate({
      environment: 'DEMO',
      epic: 'GOLD',
      regime: 'EVENT_DRIVEN',
      isNewsWindow: true,
      isTrendExplosion: true,
      laserFocusActive: false,
      requestedPolicy: 'DOMINANT_CONVICTION_SIZE_HAIRCUT',
      candidates: [buyCandidate, weakerOpposition],
    });
    expect(newsOverrideRes.policyApplied).toBe('STRICT_CONSENSUS_FLAT');
    expect(newsOverrideRes.policyOverriddenReason).toContain('HIGH_VOL_NEWS_SHOCK');
    expect(newsOverrideRes.winningAction).toBe('HOLD');

    // 4) Single-Asset Laser Focus overrides DOMINANT_CONVICTION_SIZE_HAIRCUT -> STRICT_CONSENSUS_FLAT
    const laserFocusRes = ConflictAdjudicator.adjudicate({
      environment: 'DEMO',
      epic: 'GOLD',
      regime: 'LOW_VOLATILITY',
      isNewsWindow: false,
      isTrendExplosion: false,
      laserFocusActive: true,
      requestedPolicy: 'DOMINANT_CONVICTION_SIZE_HAIRCUT',
      candidates: [buyCandidate, weakerOpposition],
    });
    expect(laserFocusRes.policyApplied).toBe('STRICT_CONSENSUS_FLAT');
    expect(laserFocusRes.policyOverriddenReason).toContain('Laser Focus');
    expect(laserFocusRes.winningAction).toBe('HOLD');
  });

  it('quarantines skills referencing lookahead data via validateSkillNoLookahead', () => {
    const cleanSkill = `# Skill Profile: Clean Breakout\n**Target Asset:** \`GOLD\`\n**Autonomy Mode:** \`AUTO\`\nEvaluate completed candles only.`;
    expect(validateSkillNoLookahead(cleanSkill).passed).toBe(true);

    const lookaheadPatterns = [
      'Check the future bar close before entering.',
      'Wait for next candle open to verify.',
      'Use df["close"].shift(-1) as feature.',
      'Inspect candles[i + 1] high.',
      'Compute tomorrow\'s close bias.',
    ];
    for (const badText of lookaheadPatterns) {
      const check = validateSkillNoLookahead(badText);
      expect(check.passed).toBe(false);
      expect(check.issues.length).toBeGreaterThan(0);

      const meta = parseSkillMetadata(
        'bad_skill',
        `# Skill Profile: Bad\n**Autonomy Mode:** \`AUTO\`\n${badText}`,
        new Date().toISOString(),
        'AUTO'
      );
      expect(meta.quarantined).toBe(true);
      expect(meta.autonomyMode).toBe('OFF');
      expect(meta.quarantineReason).toContain('Quarantined');
    }
  });

  it('updates synthetic OTC flow proxies (synthCvd & tickArrivalIntensity) while preserving VOLUME_UNCLASSIFIED', () => {
    const feed = new MarketFeedStore();
    const baseMs = Date.now() - 2000;
    const t1 = feed.applyStreamingTick('DEMO', 'CAP-OIL_CRUDE', {
      brokerEpic: 'OIL_CRUDE',
      bid: 68.50,
      ask: 68.52,
      timestamp: new Date(baseMs).toISOString(),
    });
    const t2 = feed.applyStreamingTick('DEMO', 'CAP-OIL_CRUDE', {
      brokerEpic: 'OIL_CRUDE',
      bid: 68.55,
      ask: 68.57,
      timestamp: new Date(baseMs + 500).toISOString(),
    });
    expect(t1?.volumeSemantics).toBe('VOLUME_UNCLASSIFIED');
    expect(t2?.volumeSemantics).toBe('VOLUME_UNCLASSIFIED');

    const flow = feed.getSyntheticFlow('DEMO', 'OIL_CRUDE');
    expect(flow).toBeDefined();
    expect(flow!.tickArrivalIntensity).toBeGreaterThan(0);
    expect(flow!.synthCvd).toBeGreaterThan(0);
    expect(flow!.spreadAdjustedStress).toBeGreaterThan(0);
  });
});
