import { describe, expect, it, vi } from 'vitest';
import { AuthorizationService } from '../server/authorizationService.ts';
import type { CapitalComAdapter } from '../server/capitalAdapter.ts';
import { ExecutionOrchestrator } from '../server/executionOrchestrator.ts';
import { MarketFeedStore } from '../server/marketFeed.ts';
import { RiskAndOmsEngine } from '../server/riskAndOms.ts';
import { StateStore } from '../server/store.ts';
import type { BrokerSubAccount, Instrument, OrderCommand, Position } from '../server/types.ts';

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

describe('Capital.com Multi-Sub-Account Synchronization & Execution Routing', () => {
  it('syncs primary and linked sub-accounts concurrently without falsely closing positions and preserves active non-primary selection', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const gold = buildGoldInstrument();
    store.state.instruments = [gold];

    const subPrimary: BrokerSubAccount = {
      accountId: '332352029728256286',
      accountName: 'ATHEER Trading',
      currency: 'USD',
      balance: 2967.89,
      deposit: 2967.89,
      profitLoss: 42.5,
      available: 2950.0,
      preferred: true,
    };
    const subSecondary: BrokerSubAccount = {
      accountId: '334276905221304606',
      accountName: 'Hossam',
      currency: 'USD',
      balance: 1000.0,
      deposit: 1000.0,
      profitLoss: 15.0,
      available: 980.0,
      preferred: false,
    };

    const demoAcc = store.state.accounts.find((a) => a.environment === 'DEMO')!;
    demoAcc.connected = true;
    demoAcc.accountId = subSecondary.accountId; // Owner previously selected Hossam
    demoAcc.accountName = subSecondary.accountName;

    const posPrimary: Position = {
      positionId: 'DEAL-PRIMARY-1',
      dealId: 'DEAL-PRIMARY-1',
      environment: 'DEMO',
      accountId: subPrimary.accountId,
      accountName: subPrimary.accountName,
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      direction: 'BUY',
      size: 0.5,
      entryPrice: 2600,
      currentBid: 2685,
      currentAsk: 2685.4,
      stopLoss: 2580,
      takeProfit: 2720,
      marginUsed: 6.5,
      unrealizedPnl: 42.5,
      financingCost: 0,
      origin: 'MANUAL',
      strategyId: null,
      openedAt: new Date().toISOString(),
      lastReconciledAt: new Date().toISOString(),
      status: 'OPEN',
    };

    const posSecondary: Position = {
      positionId: 'DEAL-HOSSAM-1',
      dealId: 'DEAL-HOSSAM-1',
      environment: 'DEMO',
      accountId: subSecondary.accountId,
      accountName: subSecondary.accountName,
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      direction: 'SELL',
      size: 0.2,
      entryPrice: 2690,
      currentBid: 2685,
      currentAsk: 2685.4,
      stopLoss: 2710,
      takeProfit: 2650,
      marginUsed: 2.7,
      unrealizedPnl: 0.92,
      financingCost: 0,
      origin: 'MANUAL',
      strategyId: null,
      openedAt: new Date().toISOString(),
      lastReconciledAt: new Date().toISOString(),
      status: 'OPEN',
    };

    const woSecondary: OrderCommand = {
      commandId: 'WO-HOSSAM-1',
      correlationId: 'WO-HOSSAM-1',
      dealReference: 'WO-HOSSAM-1',
      dealId: 'WO-HOSSAM-1',
      environment: 'DEMO',
      accountId: subSecondary.accountId,
      accountName: subSecondary.accountName,
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      specVersion: 'v1',
      origin: 'MANUAL',
      strategyId: null,
      strategyVersion: null,
      direction: 'BUY',
      orderType: 'LIMIT',
      size: 0.3,
      requestedPrice: 2620,
      executedPrice: null,
      stopLoss: 2600,
      takeProfit: 2680,
      riskApprovalId: null,
      riskPolicyRevision: 1,
      state: 'CONFIRMED',
      rejectReason: null,
      brokerResponseSummary: 'Capital.com working order',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const fetchAllSpy = vi.fn().mockResolvedValue({
      positionsByAccount: new Map<string, Position[]>([
        [subPrimary.accountId, [posPrimary]],
        [subSecondary.accountId, [posSecondary]],
      ]),
      ordersByAccount: new Map<string, OrderCommand[]>([
        [subPrimary.accountId, []],
        [subSecondary.accountId, [woSecondary]],
      ]),
      quotes: [],
      queriedAccountIds: [subPrimary.accountId, subSecondary.accountId],
    });

    const mockAdapter = {
      hasActiveSession: vi.fn().mockReturnValue(true),
      getCurrentAccountId: vi.fn().mockReturnValue(subPrimary.accountId),
      fetchAccounts: vi.fn().mockResolvedValue([subPrimary, subSecondary]),
      fetchAllSubAccountsActivity: fetchAllSpy,
      fetchPositions: vi.fn().mockResolvedValue({ positions: [], quotes: [] }),
      fetchWorkingOrders: vi.fn().mockResolvedValue({ orders: [], quotes: [] }),
    } as unknown as CapitalComAdapter;

    const riskOms = new RiskAndOmsEngine(store, marketFeed, mockAdapter);

    const res = await riskOms.reconcileBrokerState('DEMO', { fullSubAccountSweep: true });
    expect(res.closedPositions).toHaveLength(0);
    expect(fetchAllSpy).toHaveBeenCalledTimes(1);

    // Owner's selected non-primary sub-account ('Hossam') must stay active even though broker marks primary preferred=true
    const updatedAcc = store.state.accounts.find((a) => a.environment === 'DEMO')!;
    expect(updatedAcc.accountId).toBe(subSecondary.accountId);
    expect(updatedAcc.accountName).toBe('Hossam');
    expect(updatedAcc.subAccounts).toHaveLength(2);
    expect(updatedAcc.subAccounts?.find((s) => s.accountId === subPrimary.accountId)?.openPositionCount).toBe(1);
    expect(updatedAcc.subAccounts?.find((s) => s.accountId === subSecondary.accountId)?.openPositionCount).toBe(1);
    expect(updatedAcc.subAccounts?.find((s) => s.accountId === subSecondary.accountId)?.workingOrderCount).toBe(1);

    // Both sub-accounts' open positions exist concurrently in state
    const openPos = store.state.positions.filter((p) => p.environment === 'DEMO' && p.status === 'OPEN');
    expect(openPos).toHaveLength(2);

    // On a subsequent fast tick that only queries Hossam, ATHEER Trading's position must NOT be marked closed
    fetchAllSpy.mockResolvedValueOnce({
      positionsByAccount: new Map<string, Position[]>([[subSecondary.accountId, [posSecondary]]]),
      ordersByAccount: new Map<string, OrderCommand[]>([[subSecondary.accountId, [woSecondary]]]),
      quotes: [],
      queriedAccountIds: [subSecondary.accountId],
    });
    const fastTick = await riskOms.reconcileBrokerState('DEMO', { fullSubAccountSweep: false });
    expect(fastTick.closedPositions).toHaveLength(0);
    expect(store.state.positions.filter((p) => p.environment === 'DEMO' && p.status === 'OPEN')).toHaveLength(2);
  });

  it('authorizes, evaluates risk, executes, amends, and closes orders on a linked non-primary sub-account', async () => {
    const store = new StateStore({ memoryOnly: true });
    const marketFeed = new MarketFeedStore();
    const gold = buildGoldInstrument();
    store.state.instruments = [gold];

    const subPrimary: BrokerSubAccount = {
      accountId: 'acc-primary',
      accountName: 'ATHEER Trading',
      currency: 'USD',
      balance: 5000,
      deposit: 5000,
      profitLoss: 0,
      available: 5000,
      preferred: true,
    };
    const subHossam: BrokerSubAccount = {
      accountId: 'acc-hossam',
      accountName: 'Hossam',
      currency: 'USD',
      balance: 1000,
      deposit: 1000,
      profitLoss: 0,
      available: 1000,
      preferred: false,
    };

    const demoAcc = store.state.accounts.find((a) => a.environment === 'DEMO')!;
    demoAcc.connected = true;
    demoAcc.accountId = subPrimary.accountId;
    demoAcc.accountName = subPrimary.accountName;
    demoAcc.balance = subPrimary.balance;
    demoAcc.equity = subPrimary.balance;
    demoAcc.availableMargin = subPrimary.available;
    demoAcc.peakEquity = subPrimary.balance;
    demoAcc.subAccounts = [subPrimary, subHossam];

    marketFeed.upsertQuote('DEMO', {
      quoteId: 'q-gold-sub',
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      bid: 2500.0,
      ask: 2500.5,
      spread: 0.5,
      changePct24h: 0.2,
      high24h: 2510,
      low24h: 2490,
      source: 'CAPITAL_DEMO',
      quality: 'VALID',
      volumeSemantics: 'VOLUME_UNCLASSIFIED',
      lastTradedVolume: 100,
      timestamp: new Date().toISOString(),
      ingestedAt: new Date().toISOString(),
    });

    const submitOrderSpy = vi.fn().mockResolvedValue({ dealReference: 'REF-HOSSAM-1' });
    const amendSpy = vi.fn().mockResolvedValue({ dealReference: 'REF-AMEND-1' });
    const closeSpy = vi.fn().mockResolvedValue({ dealReference: 'REF-CLOSE-1' });

    const openedPositionRecord: Position = {
      positionId: 'DEAL-HOSSAM-99',
      dealId: 'DEAL-HOSSAM-99',
      environment: 'DEMO',
      accountId: subHossam.accountId,
      accountName: subHossam.accountName,
      instrumentId: gold.instrumentId,
      brokerEpic: 'GOLD',
      direction: 'BUY',
      size: 0.1,
      entryPrice: 2500.5,
      currentBid: 2500.0,
      currentAsk: 2500.5,
      stopLoss: 2490,
      takeProfit: 2525,
      marginUsed: 1.25,
      unrealizedPnl: -0.05,
      financingCost: 0,
      origin: 'MANUAL',
      strategyId: null,
      openedAt: new Date().toISOString(),
      lastReconciledAt: new Date().toISOString(),
      status: 'OPEN',
    };

    const mockAdapter = {
      hasActiveSession: vi.fn().mockReturnValue(true),
      getCurrentAccountId: vi.fn().mockReturnValue(subPrimary.accountId),
      fetchAccounts: vi.fn().mockResolvedValue([subPrimary, subHossam]),
      fetchAllSubAccountsActivity: vi.fn().mockResolvedValue({
        positionsByAccount: new Map<string, Position[]>([
          [subPrimary.accountId, []],
          [subHossam.accountId, [openedPositionRecord]],
        ]),
        ordersByAccount: new Map<string, OrderCommand[]>([
          [subPrimary.accountId, []],
          [subHossam.accountId, []],
        ]),
        quotes: [],
        queriedAccountIds: [subPrimary.accountId, subHossam.accountId],
      }),
      fetchPositions: vi.fn().mockResolvedValue({ positions: [], quotes: [] }),
      fetchWorkingOrders: vi.fn().mockResolvedValue({ orders: [], quotes: [] }),
      fetchMarketDetail: vi.fn().mockResolvedValue({ instrument: gold, quote: null }),
      submitOrder: submitOrderSpy,
      amendPosition: amendSpy,
      closePosition: closeSpy,
      getConfirmation: vi.fn().mockResolvedValue({
        dealReference: 'REF-HOSSAM-1',
        dealId: 'DEAL-HOSSAM-99',
        dealStatus: 'ACCEPTED',
        status: 'OPEN',
        level: 2500.5,
        size: 0.1,
        affectedDeals: [{ dealId: 'DEAL-HOSSAM-99', status: 'OPENED' }],
      }),
    } as unknown as CapitalComAdapter;

    const authService = new AuthorizationService(store);
    const riskOms = new RiskAndOmsEngine(store, marketFeed, mockAdapter);
    const orchestrator = new ExecutionOrchestrator(store, riskOms);

    // Owner Authorization must allow linked sub-account ID even when primary is active
    const authRes = authService.checkExecutionAuthorized({
      environment: 'DEMO',
      accountId: subHossam.accountId,
      origin: 'ATIE_AUTONOMOUS',
      orderType: 'MARKET',
      assetClass: 'COMMODITY',
      brokerEpic: 'GOLD',
      quantity: 0.5,
    });
    expect(authRes.allowed).toBe(true);

    // 0.5 units ($1,250.25 notional on $1,000 Hossam balance = 125% > 35% cap) must be evaluated against Hossam's $1,000 equity, NOT Primary's $5,000!
    const oversizedForSub = await orchestrator.submitIntent({
      environment: 'DEMO',
      accountId: subHossam.accountId,
      instrumentId: gold.instrumentId,
      origin: 'MANUAL',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.5,
      stopLoss: 2490,
      takeProfit: 2525,
      actor: 'Owner',
    });
    expect(oversizedForSub.approved).toBe(false);
    expect(oversizedForSub.rejectedReasons.some((r) => r.includes('exposure'))).toBe(true);

    // 0.1 units ($250.05 notional = 25% <= 35% cap, $1.05 risk = 0.105% <= 1% cap on Hossam) must succeed and route to Hossam
    const outcome = await orchestrator.submitIntent({
      environment: 'DEMO',
      accountId: subHossam.accountId,
      instrumentId: gold.instrumentId,
      origin: 'MANUAL',
      direction: 'BUY',
      orderType: 'MARKET',
      requestedSize: 0.1,
      stopLoss: 2490,
      takeProfit: 2525,
      actor: 'Owner',
    });

    expect(outcome.approved).toBe(true);
    expect(outcome.command?.accountId).toBe(subHossam.accountId);
    expect(outcome.command?.accountName).toBe('Hossam');
    expect(submitOrderSpy).toHaveBeenCalledTimes(1);
    expect(submitOrderSpy.mock.calls[0][2]).toBe(subHossam.accountId);

    const openedPos = store.state.positions.find((p) => p.dealId === 'DEAL-HOSSAM-99')!;
    expect(openedPos.accountId).toBe(subHossam.accountId);
    expect(openedPos.accountName).toBe('Hossam');

    // Amending and closing must pass Hossam's accountId to CapitalComAdapter
    await riskOms.amendPosition(openedPos.positionId, 2495, 2530, 'Owner');
    expect(amendSpy).toHaveBeenCalledWith('DEMO', 'DEAL-HOSSAM-99', 2495, 2530, subHossam.accountId);

    await riskOms.closePosition(openedPos.positionId, 'Owner');
    expect(closeSpy).toHaveBeenCalledWith('DEMO', 'DEAL-HOSSAM-99', subHossam.accountId);
  });
});
