import { describe, expect, it, vi } from 'vitest';
import type { CapitalComAdapter } from '../server/capitalAdapter.ts';
import { MarketFeedStore } from '../server/marketFeed.ts';
import { PaperExecutionAdapter } from '../server/paperAdapter.ts';
import {
  appendLedgerTransaction,
  computePortfolioPerformanceSummary,
  getDateKeyInTimezone,
  supersedeProvisionalDealLedger,
} from '../server/performanceLedger.ts';
import { RiskAndOmsEngine } from '../server/riskAndOms.ts';
import { computeSmallAccountSizingDiagnostics, computeMaxCompliantOrderSize } from '../server/sizingAndFx.ts';
import { StateStore } from '../server/store.ts';
import type { Instrument } from '../server/types.ts';

function buildGoldInstrument(overrides?: Partial<Instrument['spec']>): Instrument {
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
      commissionPerLot: 2.0,
      verifiedAt: new Date().toISOString(),
      ...overrides,
    },
  };
}

describe('Capital & Performance Ledger Integrity', () => {
  it('deduplicates ledger transactions by externalRef and supersedes provisional OMS close estimates on broker sync without mutating broker balance', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const demoAcc = store.state.accounts.find((a) => a.environment === 'DEMO')!;
    demoAcc.connected = true;
    demoAcc.balance = 5_000;
    demoAcc.equity = 5_000;
    demoAcc.availableMargin = 5_000;

    // Seed provisional OMS close & partial close rows
    appendLedgerTransaction(store.state, {
      externalRef: 'oms-pclose-DEAL-1-111',
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      brokerEpic: 'GOLD',
      dealId: 'DEAL-1',
      type: 'PARTIAL_CLOSE',
      grossAmount: 45,
      commission: 0,
      financing: 0,
      netAmount: 45,
      source: 'CAPITAL_COM',
      note: 'Provisional partial close',
    });
    appendLedgerTransaction(store.state, {
      externalRef: 'oms-close-DEAL-1-222',
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      brokerEpic: 'GOLD',
      dealId: 'DEAL-1',
      type: 'TRADE_CLOSE',
      grossAmount: 80,
      commission: 0,
      financing: 0,
      netAmount: 80,
      source: 'CAPITAL_COM',
      note: 'Provisional close',
    });

    const firstDup = appendLedgerTransaction(store.state, {
      externalRef: 'oms-close-DEAL-1-222',
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      dealId: 'DEAL-1',
      type: 'TRADE_CLOSE',
      grossAmount: 80,
      netAmount: 80,
      source: 'CAPITAL_COM',
      note: 'Duplicate insert should be rejected',
    });
    expect(firstDup.inserted).toBe(false);

    const mockAdapter = {
      hasActiveSession: vi.fn().mockReturnValue(true),
      getCurrentAccountId: vi.fn().mockReturnValue(demoAcc.accountId),
      fetchTransactions: vi.fn().mockResolvedValue([
        {
          reference: 'CAP-REF-901',
          transactionType: 'TRADE_CLOSE',
          dealId: 'DEAL-1',
          instrumentName: 'GOLD',
          size: 1.0,
          amount: 122.5,
          currency: 'USD',
          dateUtc: new Date().toISOString(),
          note: 'Settled GOLD close',
        },
        {
          reference: 'CAP-REF-902',
          transactionType: 'SWAP',
          dealId: 'DEAL-1',
          instrumentName: 'GOLD',
          amount: -2.5,
          currency: 'USD',
          dateUtc: new Date().toISOString(),
          note: 'Overnight financing',
        },
      ]),
    } as unknown as CapitalComAdapter;

    const riskOms = new RiskAndOmsEngine(store, marketFeed, mockAdapter);
    const res1 = await riskOms.syncBrokerLedgerTransactions('DEMO', demoAcc.accountId);
    expect(res1.inserted).toBe(2);

    // Syncing again must deduplicate identical broker refs
    const res2 = await riskOms.syncBrokerLedgerTransactions('DEMO', demoAcc.accountId);
    expect(res2.inserted).toBe(0);

    // Provisional rows for DEAL-1 must have been superseded
    const deal1Rows = (store.state.ledgerTransactions ?? []).filter((t) => t.dealId === 'DEAL-1');
    expect(deal1Rows.some((t) => t.externalRef.startsWith('oms-'))).toBe(false);
    expect(deal1Rows).toHaveLength(2);

    // Broker account balance must NEVER be mutated by ledger sync
    expect(demoAcc.balance).toBe(5_000);

    // Verify supersedeProvisionalDealLedger helper directly
    expect(supersedeProvisionalDealLedger(store.state, 'DEMO', 'NONEXISTENT')).toBe(false);
  });

  it('tracks Paper multi-partial closes, commissions, and financing accurately without double-counting P&L', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const gold = buildGoldInstrument({ commissionPerLot: 2.0 });
    store.state.instruments = [gold];

    const paperAdapter = new PaperExecutionAdapter(store, marketFeed);
    const acc = (await paperAdapter.fetchAccounts('PAPER'))[0];
    expect(acc.balance).toBe(100_000);

    marketFeed.upsertQuote('PAPER', {
      quoteId: 'q-gold-p1',
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      bid: 2500.0,
      ask: 2501.0,
      spread: 1.0,
      changePct24h: 0.2,
      high24h: 2510,
      low24h: 2490,
      source: 'PAPER_SIM',
      quality: 'VALID',
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      lastTradedVolume: 100,
      timestamp: new Date().toISOString(),
      ingestedAt: new Date().toISOString(),
    });

    // Open BUY 2.0 GOLD @ ask 2501.0 -> open commission = 2.0 * 2.0 = $4.00
    const openRef = await paperAdapter.submitOrder('PAPER', {
      epic: 'GOLD',
      direction: 'BUY',
      size: 2.0,
      orderType: 'MARKET',
      stopLevel: 2480,
      profitLevel: 2540,
    });
    const openConf = await paperAdapter.getConfirmation('PAPER', openRef.dealReference);
    expect(openConf.dealStatus).toBe('ACCEPTED');
    const dealId = openConf.dealId!;
    const paperAcc = store.state.accounts.find((a) => a.environment === 'PAPER')!;
    expect(paperAcc.balance).toBe(99_996);

    // Charge overnight financing $6.00 (debited immediately from balance & tracked on position)
    paperAdapter.recordFinancingCharge(dealId, 6.0, 'Overnight swap');
    expect(paperAcc.balance).toBe(99_990);

    // Price moves up: bid 2521.0 (+20 points per unit). Partial close 1.0 unit:
    // gross = +20, close comm = 1.0 * 2 = $2, prop financing = 50% * $6 = $3
    // netPartialLeg = 20 - 2 - 3 = +$15; balance = 99_990 + 15 = 100_005
    marketFeed.upsertQuote('PAPER', {
      quoteId: 'q-gold-p2',
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      bid: 2521.0,
      ask: 2522.0,
      spread: 1.0,
      changePct24h: 1.0,
      high24h: 2525,
      low24h: 2490,
      source: 'PAPER_SIM',
      quality: 'VALID',
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      lastTradedVolume: 120,
      timestamp: new Date().toISOString(),
      ingestedAt: new Date().toISOString(),
    });
    const partRes = await paperAdapter.partialClosePosition('PAPER', dealId, 1.0);
    expect(partRes.closedFull).toBe(false);
    expect(partRes.remainingSize).toBe(1.0);
    expect(paperAcc.balance).toBe(100_005);

    // Price moves to bid 2531.0 (+30 points per unit on remaining 1.0 unit). Full close:
    // gross = +30, close comm = $2, remaining financing = $3
    // netFinalLeg = 30 - 2 - 3 = +$25; balance = 100_005 + 25 = 100_030
    marketFeed.upsertQuote('PAPER', {
      quoteId: 'q-gold-p3',
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      bid: 2531.0,
      ask: 2532.0,
      spread: 1.0,
      changePct24h: 1.4,
      high24h: 2535,
      low24h: 2490,
      source: 'PAPER_SIM',
      quality: 'VALID',
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      lastTradedVolume: 150,
      timestamp: new Date().toISOString(),
      ingestedAt: new Date().toISOString(),
    });
    await paperAdapter.closePosition('PAPER', dealId);
    expect(paperAcc.balance).toBe(100_030);

    const closedPos = store.state.positions.find((p) => p.dealId === dealId)!;
    expect(closedPos.status).toBe('CLOSED');
    // realizedPnl on position = netPartialLeg (15) + netFinalLeg (25) = 40
    expect(closedPos.realizedPnl).toBe(40);
    // Total trading P&L in ledger = -4 (open comm) - 6 (financing) + 15 (partial) + 25 (final) = +30 (matches balance delta +30!)
    const summary = computePortfolioPerformanceSummary(store.state, 'PAPER');
    expect(summary.realizedTradingPnlTotal).toBe(30);
    expect(summary.totalCommissions).toBe(8);
    expect(summary.totalFinancing).toBe(-12);
    expect(summary.closedTradeCount).toBe(1);
    expect(summary.partialCloseCount).toBe(1);
  });

  it('handles reporting timezone midnight rollover cleanly between UTC and Asia/Dubai (UTC+4)', () => {
    const utcTimestamp = '2026-05-10T21:30:00.000Z';
    expect(getDateKeyInTimezone(utcTimestamp, 'UTC')).toBe('2026-05-10');
    // 21:30 UTC + 4 hours = 01:30 next calendar day in Dubai
    expect(getDateKeyInTimezone(utcTimestamp, 'Asia/Dubai')).toBe('2026-05-11');
  });

  it('isolates DEPOSIT/WITHDRAWAL cashflows from trading P&L, loss circuit breakers, TWR, and Modified Dietz', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const gold = buildGoldInstrument();
    store.state.instruments = [gold];

    const paperAdapter = new PaperExecutionAdapter(store, marketFeed);
    const paperAcc = store.state.accounts.find((a) => a.environment === 'PAPER')!;
    // Start cleanly at $10,000 via reset + deposit cashflows on a multi-day timeline
    paperAdapter.resetPaperAccount(10_000);

    const day0 = '2026-05-01T09:00:00.000Z';
    const day5 = '2026-05-06T09:00:00.000Z';
    const day10 = '2026-05-11T09:00:00.000Z';

    // Period 1: Start $10,000, trade makes +$1,000 (+10%) before mid-period deposit
    appendLedgerTransaction(store.state, {
      externalRef: 'test-trade-1',
      environment: 'PAPER',
      accountId: paperAcc.accountId,
      brokerEpic: 'GOLD',
      dealId: 'D-T1',
      type: 'TRADE_CLOSE',
      grossAmount: 1_000,
      netAmount: 1_000,
      executedAt: '2026-05-03T12:00:00.000Z',
      source: 'PAPER_SIM',
      note: 'Period 1 win',
    });
    paperAcc.balance += 1_000;

    // Midpoint (day 5): User deposits $9,000 -> account moves from $11,000 to $20,000
    paperAdapter.applyCashflow('DEPOSIT', 9_000, 'Midpoint top-up', day5);

    // Period 2: Trade makes +$2,000 (+10% on $20,000)
    appendLedgerTransaction(store.state, {
      externalRef: 'test-trade-2',
      environment: 'PAPER',
      accountId: paperAcc.accountId,
      brokerEpic: 'GOLD',
      dealId: 'D-T2',
      type: 'TRADE_CLOSE',
      grossAmount: 2_000,
      netAmount: 2_000,
      executedAt: '2026-05-09T12:00:00.000Z',
      source: 'PAPER_SIM',
      note: 'Period 2 win',
    });
    paperAcc.balance += 2_000;

    // Later same day (day 10): Huge withdrawal of $12,000 (60% of equity!)
    paperAdapter.applyCashflow('WITHDRAWAL', 12_000, 'Owner profit sweep', day10);
    // Reject withdrawal exceeding available margin
    expect(() => paperAdapter.applyCashflow('WITHDRAWAL', 50_000, 'Too large')).toThrow(
      /Insufficient available paper margin/
    );

    const summary = computePortfolioPerformanceSummary(store.state, 'PAPER', day10);
    // Trading P&L is strictly +$3,000 (ignoring +$9,000 deposit and -$12,000 withdrawal)
    expect(summary.realizedTradingPnlTotal).toBe(3_000);
    expect(summary.depositsTotal).toBe(9_000);
    expect(summary.withdrawalsTotal).toBe(12_000);
    expect(summary.netExternalCashflow).toBe(-3_000);

    // TWR = ((1 + 0.10) * (1 + 0.10) * 1) - 1 = +21.00%
    expect(summary.twrReturnPct).toBeCloseTo(21.0, 2);

    // Modified Dietz between day0 ('2026-05-03' first tx) and day10 ('2026-05-11') with $10k start,
    // +$9k on May 6 and -$12k on May 11 (weight 0): totalGain = $3,000
    expect(summary.modifiedDietzReturnPct).toBeGreaterThan(15);
    expect(summary.modifiedDietzReturnPct).toBeLessThan(25);

    // Verify daily/weekly loss circuit breaker is NOT tripped by the -$12,000 withdrawal!
    marketFeed.upsertQuote('PAPER', {
      quoteId: 'q-gold-cf',
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      bid: 2500,
      ask: 2500.5,
      spread: 0.5,
      changePct24h: 0,
      high24h: 2510,
      low24h: 2490,
      source: 'PAPER_SIM',
      quality: 'VALID',
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      lastTradedVolume: 100,
      timestamp: new Date().toISOString(),
      ingestedAt: new Date().toISOString(),
    });
    const mockCap = { hasActiveSession: vi.fn().mockReturnValue(false) } as unknown as CapitalComAdapter;
    const riskOms = new RiskAndOmsEngine(store, marketFeed, mockCap, paperAdapter);
    const preflight = await riskOms.evaluatePreflight({
      environment: 'PAPER',
      accountId: paperAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'MANUAL',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.1,
      stopLoss: 2490,
    });
    const dailyCheck = preflight.checks.find((c) => c.code === 'DAILY_LOSS_OK' || c.code === 'DAILY_LOSS_CAP_BREACH');
    expect(dailyCheck?.code).toBe('DAILY_LOSS_OK');
    expect(dailyCheck?.detail).toContain('0.00%');
    // day0 reference unused check silence
    expect(day0).toBeTruthy();
  });

  it('produces small-account sizing diagnostics on a $1 account without ever rounding recommendedSize upward', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const gold = buildGoldInstrument({ minDealSize: 0.1, sizeIncrement: 0.1, marginFactorPct: 0.5 });
    store.state.instruments = [gold];

    const demoAcc = store.state.accounts.find((a) => a.environment === 'DEMO')!;
    demoAcc.connected = true;
    demoAcc.balance = 1.0;
    demoAcc.equity = 1.0;
    demoAcc.availableMargin = 1.0;
    demoAcc.usedMargin = 0;
    demoAcc.peakEquity = 1.0;

    marketFeed.upsertQuote('DEMO', {
      quoteId: 'q-gold-small',
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      bid: 2500.0,
      ask: 2500.5,
      spread: 0.5,
      changePct24h: 0,
      high24h: 2510,
      low24h: 2490,
      source: 'CAPITAL_DEMO',
      quality: 'VALID',
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      lastTradedVolume: 100,
      timestamp: new Date().toISOString(),
      ingestedAt: new Date().toISOString(),
    });

    const mockCap = {
      hasActiveSession: vi.fn().mockReturnValue(true),
      getCurrentAccountId: vi.fn().mockReturnValue(demoAcc.accountId),
    } as unknown as CapitalComAdapter;
    const riskOms = new RiskAndOmsEngine(store, marketFeed, mockCap);

    const preflight = await riskOms.evaluatePreflight({
      environment: 'DEMO',
      accountId: demoAcc.accountId,
      instrumentId: gold.instrumentId,
      origin: 'MANUAL',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.1,
      stopLoss: 2490.5, // $10 stop distance => min deal 0.1 = $1.00 stop risk + $1.25 margin
    });

    expect(preflight.recommendedSize).toBe(0);
    expect(preflight.sizingDiagnostics).toBeDefined();
    expect(preflight.sizingDiagnostics?.smallAccountFeasible).toBe(false);
    expect(preflight.sizingDiagnostics?.minDealSize).toBe(0.1);
    expect(preflight.sizingDiagnostics?.minDealMargin).toBeCloseTo(1.2503, 2);
    expect(preflight.sizingDiagnostics?.minDealRiskCash).toBeCloseTo(1.0, 2);
    expect(preflight.sizingDiagnostics?.minimumEquityForMinDealPolicy).toBeGreaterThan(25);

    // Direct sizing math verification: never rounds up
    const directSizing = computeMaxCompliantOrderSize({
      equity: 1.0,
      availableMargin: 1.0,
      usedMargin: 0,
      executablePrice: 2500.5,
      contractSize: 1,
      quoteToAccountRate: 1,
      stopDistance: 10,
      effectiveMaxRiskPerTradePct: 1,
      effectiveMarginFactor: 0.005,
      maxPortfolioExposurePct: 300,
      marginReserveMinPct: 25,
      existingOpenNotional: 0,
      assetClassBudgetPct: 100,
      existingClassMargin: 0,
      sizeIncrement: 0.1,
      maxDealSize: 500,
    });
    expect(directSizing.recommendedSize).toBe(0);
    const diag = computeSmallAccountSizingDiagnostics({
      equity: 1.0,
      executablePrice: 2500.5,
      contractSize: 1,
      quoteToAccountRate: 1,
      stopDistance: 10,
      effectiveMaxRiskPerTradePct: 1,
      effectiveMarginFactor: 0.005,
      maxPortfolioExposurePct: 300,
      marginReserveMinPct: 25,
      assetClassBudgetPct: 100,
      minDealSize: 0.1,
      sizeIncrement: 0.1,
      sizingResult: directSizing,
    });
    expect(diag.smallAccountFeasible).toBe(false);
    expect(diag.minimumEquityForMinDealPolicy).toBeGreaterThanOrEqual(100);
  });
});
