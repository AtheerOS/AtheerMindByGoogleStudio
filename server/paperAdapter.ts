import crypto from 'crypto';
import type {
  ExecutionConfirmResult,
  ExecutionOrderPayload,
  IExecutionAdapter,
} from './executionAdapter.ts';
import type { MarketFeedStore } from './marketFeed.ts';
import {
  resolveInstrumentLeverage,
  resolveQuoteToAccountRateStrict,
} from './sizingAndFx.ts';
import type { StateStore } from './store.ts';
import type {
  BrokerAccount,
  BrokerEnvironment,
  BrokerSubAccount,
  Instrument,
  MarketQuote,
  OrderCommand,
  Position,
} from './types.ts';

interface PaperConfirmationEntry {
  confirm: ExecutionConfirmResult;
  createdAtMs: number;
}

/**
 * Isolated Paper Trading Execution Adapter (PAPER environment).
 * Maintains an independent $100,000 simulated ledger, fills against real market quotes
 * ingested into MarketFeedStore, evaluates working LIMIT/STOP entries and SL/TP stops on ticks,
 * and never touches DEMO or LIVE Capital.com accounts.
 */
export class PaperExecutionAdapter implements IExecutionAdapter {
  private confirmations: Map<string, PaperConfirmationEntry> = new Map();

  constructor(
    private store: StateStore,
    private marketFeed: MarketFeedStore
  ) {}

  private ensurePaperEnvironment(environment: BrokerEnvironment): void {
    if (environment !== 'PAPER') {
      throw new Error(`PaperExecutionAdapter cannot handle ${environment} environment`);
    }
  }

  private getPaperAccount(accountId?: string): BrokerAccount {
    let acc = this.store.state.accounts.find((a) => a.environment === 'PAPER');
    if (!acc) {
      const nowIso = new Date().toISOString();
      acc = {
        accountId: 'paper-acc-01',
        accountName: 'Paper Simulation Account',
        environment: 'PAPER',
        mode: 'PAPER_SIM',
        currency: 'USD',
        balance: 100_000,
        equity: 100_000,
        availableMargin: 100_000,
        usedMargin: 0,
        unrealizedPnl: 0,
        realizedPnlToday: 0,
        peakEquity: 100_000,
        connected: true,
        liveArmed: false,
        lastReconciledAt: nowIso,
        apiHost: 'paper://local-ledger',
        subAccounts: [
          {
            accountId: 'paper-acc-01',
            accountName: 'Paper Simulation Account',
            currency: 'USD',
            balance: 100_000,
            deposit: 100_000,
            profitLoss: 0,
            available: 100_000,
            preferred: true,
            equity: 100_000,
            usedMargin: 0,
            openPositionCount: 0,
            workingOrderCount: 0,
            lastReconciledAt: nowIso,
          },
        ],
      };
      this.store.state.accounts.unshift(acc);
    }
    if (accountId && acc.accountId !== accountId) {
      const sub = acc.subAccounts?.find((s) => s.accountId === accountId);
      if (!sub) {
        throw new Error(`Paper account ${accountId} not found`);
      }
    }
    acc.connected = true;
    acc.mode = 'PAPER_SIM';
    return acc;
  }

  private getPaperQuote(epic: string): MarketQuote | undefined {
    const paperQ = this.marketFeed.getQuote('PAPER', epic);
    if (paperQ && paperQ.quality === 'VALID' && paperQ.bid > 0 && paperQ.ask > 0) {
      return paperQ;
    }
    const demoQ = this.marketFeed.getQuote('DEMO', epic);
    if (demoQ && demoQ.quality === 'VALID' && demoQ.bid > 0 && demoQ.ask > 0) {
      const mirrored: MarketQuote = {
        ...demoQ,
        source: 'PAPER_SIM',
      };
      this.marketFeed.upsertQuote('PAPER', mirrored);
      return mirrored;
    }
    return paperQ;
  }

  private recomputePaperAccountBalances(): void {
    const acc = this.getPaperAccount();
    const quotes = this.marketFeed.getAllQuotes('PAPER');
    const openPositions = this.store.state.positions.filter(
      (p) => p.environment === 'PAPER' && p.status === 'OPEN'
    );
    const workingCount = this.store.state.orders.filter(
      (o) =>
        o.environment === 'PAPER' &&
        o.orderType !== 'MARKET' &&
        (o.state === 'CONFIRMED' || o.state === 'SUBMITTED')
    ).length;

    let unrealizedTotal = 0;
    let usedMarginTotal = 0;

    for (const pos of openPositions) {
      const inst = this.store.state.instruments.find(
        (i) => i.brokerEpic === pos.brokerEpic || i.instrumentId === pos.instrumentId
      );
      const q = this.getPaperQuote(pos.brokerEpic);
      if (q) {
        pos.currentBid = q.bid;
        pos.currentAsk = q.ask;
      }
      const markPrice = pos.direction === 'BUY' ? pos.currentBid : pos.currentAsk;
      const contractSize = inst?.spec.contractSize ?? 1;
      const fx = resolveQuoteToAccountRateStrict(
        inst?.quoteCurrency ?? acc.currency,
        acc.currency,
        quotes
      );
      const rate = fx.rate ?? 1;
      const pnl =
        (pos.direction === 'BUY'
          ? (markPrice - pos.entryPrice) * pos.size * contractSize
          : (pos.entryPrice - markPrice) * pos.size * contractSize) * rate;
      pos.unrealizedPnl = Number(pnl.toFixed(2));
      unrealizedTotal += pos.unrealizedPnl;
      usedMarginTotal += Math.max(0, pos.marginUsed);
    }

    const todayPrefix = new Date().toISOString().slice(0, 10);
    const realizedToday = this.store.state.positions
      .filter(
        (p) =>
          p.environment === 'PAPER' &&
          p.status === 'CLOSED' &&
          (p.closedAt ?? '').startsWith(todayPrefix)
      )
      .reduce((sum, p) => sum + (p.realizedPnl ?? 0), 0);

    acc.unrealizedPnl = Number(unrealizedTotal.toFixed(2));
    acc.realizedPnlToday = Number(realizedToday.toFixed(2));
    acc.equity = Number((acc.balance + acc.unrealizedPnl).toFixed(2));
    acc.usedMargin = Number(usedMarginTotal.toFixed(2));
    acc.availableMargin = Number(Math.max(0, acc.equity - acc.usedMargin).toFixed(2));
    acc.peakEquity = Math.max(acc.peakEquity, acc.equity);
    acc.lastReconciledAt = new Date().toISOString();

    if (acc.subAccounts && acc.subAccounts.length > 0) {
      const sub = acc.subAccounts[0];
      sub.balance = acc.balance;
      sub.profitLoss = acc.unrealizedPnl;
      sub.equity = acc.equity;
      sub.usedMargin = acc.usedMargin;
      sub.available = acc.availableMargin;
      sub.openPositionCount = openPositions.length;
      sub.workingOrderCount = workingCount;
      sub.lastReconciledAt = acc.lastReconciledAt;
    }
  }

  public hasActiveSession(environment: BrokerEnvironment): boolean {
    return environment === 'PAPER';
  }

  public async fetchAccounts(environment: BrokerEnvironment): Promise<BrokerSubAccount[]> {
    this.ensurePaperEnvironment(environment);
    this.recomputePaperAccountBalances();
    const acc = this.getPaperAccount();
    return acc.subAccounts ? [...acc.subAccounts] : [];
  }

  public async fetchPositions(
    environment: BrokerEnvironment
  ): Promise<{ positions: Position[]; quotes: MarketQuote[] }> {
    this.ensurePaperEnvironment(environment);
    this.recomputePaperAccountBalances();
    const positions = this.store.state.positions.filter(
      (p) => p.environment === 'PAPER' && p.status === 'OPEN'
    );
    const quotes = Object.values(this.marketFeed.getAllQuotes('PAPER'));
    return { positions: positions.map((p) => ({ ...p })), quotes };
  }

  public async fetchWorkingOrders(
    environment: BrokerEnvironment
  ): Promise<{ orders: OrderCommand[]; quotes: MarketQuote[] }> {
    this.ensurePaperEnvironment(environment);
    const orders = this.store.state.orders.filter(
      (o) =>
        o.environment === 'PAPER' &&
        o.orderType !== 'MARKET' &&
        (o.state === 'CONFIRMED' || o.state === 'SUBMITTED')
    );
    const quotes = Object.values(this.marketFeed.getAllQuotes('PAPER'));
    return { orders: orders.map((o) => ({ ...o })), quotes };
  }

  public async fetchMarketDetail(
    environment: BrokerEnvironment,
    epic: string
  ): Promise<{ instrument: Instrument; quote: MarketQuote | null }> {
    this.ensurePaperEnvironment(environment);
    const inst = this.store.state.instruments.find((i) => i.brokerEpic === epic);
    if (!inst) {
      throw new Error(`Paper market ${epic} not found in discovered instruments`);
    }
    const quote = this.getPaperQuote(epic) ?? null;
    return { instrument: inst, quote };
  }

  public async submitOrder(
    environment: BrokerEnvironment,
    payload: ExecutionOrderPayload,
    accountId?: string
  ): Promise<{ dealReference: string }> {
    this.ensurePaperEnvironment(environment);
    const acc = this.getPaperAccount(accountId);
    const inst = this.store.state.instruments.find((i) => i.brokerEpic === payload.epic);
    const quote = this.getPaperQuote(payload.epic);
    const dealReference = `PAPER-REF-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;

    if (!quote || quote.bid <= 0 || quote.ask <= 0 || !Number.isFinite(quote.bid) || !Number.isFinite(quote.ask)) {
      this.confirmations.set(dealReference, {
        createdAtMs: Date.now(),
        confirm: {
          dealReference,
          dealStatus: 'REJECTED',
          status: 'REJECTED',
          reason: `Valid bid/ask quote unavailable for ${payload.epic} in PAPER`,
          epic: payload.epic,
          direction: payload.direction,
        },
      });
      return { dealReference };
    }

    const dealId = `PAPER-DEAL-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
    const nowIso = new Date().toISOString();
    const quotes = this.marketFeed.getAllQuotes('PAPER');
    const fx = resolveQuoteToAccountRateStrict(
      inst?.quoteCurrency ?? acc.currency,
      acc.currency,
      quotes
    );
    if (fx.status === 'UNAVAILABLE' || !fx.rate) {
      this.confirmations.set(dealReference, {
        createdAtMs: Date.now(),
        confirm: {
          dealReference,
          dealStatus: 'REJECTED',
          status: 'REJECTED',
          reason: fx.reason,
          epic: payload.epic,
          direction: payload.direction,
        },
      });
      return { dealReference };
    }

    const levInfo = inst
      ? resolveInstrumentLeverage(inst, this.store.state.leverageMargin)
      : {
          effectiveMarginFactor: 0.005,
          effectiveLeverage: 200,
        };

    if (payload.orderType === 'MARKET') {
      const fillPrice = payload.direction === 'BUY' ? quote.ask : quote.bid;
      const contractSize = inst?.spec.contractSize ?? 1;
      const marginUsed = Number(
        (fillPrice * payload.size * contractSize * fx.rate * levInfo.effectiveMarginFactor).toFixed(2)
      );

      if (marginUsed > acc.availableMargin) {
        this.confirmations.set(dealReference, {
          createdAtMs: Date.now(),
          confirm: {
            dealReference,
            dealStatus: 'REJECTED',
            status: 'REJECTED',
            reason: `Insufficient paper margin: required $${marginUsed.toFixed(2)} > available $${acc.availableMargin.toFixed(2)}`,
            epic: payload.epic,
            direction: payload.direction,
          },
        });
        return { dealReference };
      }

      const pos: Position = {
        positionId: `pos-paper-${crypto.randomBytes(4).toString('hex')}`,
        dealId,
        environment: 'PAPER',
        accountId: acc.accountId,
        accountName: acc.accountName,
        instrumentId: inst?.instrumentId ?? `cap-${payload.epic}`,
        brokerEpic: payload.epic,
        direction: payload.direction,
        size: payload.size,
        entryPrice: fillPrice,
        currentBid: quote.bid,
        currentAsk: quote.ask,
        stopLoss: payload.stopLevel ?? null,
        takeProfit: payload.profitLevel ?? null,
        marginUsed,
        leverageUsed: levInfo.effectiveLeverage,
        unrealizedPnl: 0,
        financingCost: 0,
        origin: 'MANUAL',
        strategyId: null,
        openedAt: nowIso,
        lastReconciledAt: nowIso,
        status: 'OPEN',
      };
      this.store.state.positions.unshift(pos);
      this.recomputePaperAccountBalances();

      this.confirmations.set(dealReference, {
        createdAtMs: Date.now(),
        confirm: {
          dealReference,
          dealId,
          affectedDeals: [{ dealId, status: 'OPENED' }],
          dealStatus: 'ACCEPTED',
          status: 'OPEN',
          level: fillPrice,
          size: payload.size,
          direction: payload.direction,
          epic: payload.epic,
        },
      });
      return { dealReference };
    }

    // Working order (LIMIT / STOP) accepted into Paper working order book
    const workingLevel = payload.level ?? (payload.direction === 'BUY' ? quote.ask : quote.bid);
    this.confirmations.set(dealReference, {
      createdAtMs: Date.now(),
      confirm: {
        dealReference,
        dealId,
        affectedDeals: [{ dealId, status: 'WORKING' }],
        dealStatus: 'ACCEPTED',
        status: 'WORKING',
        level: workingLevel,
        size: payload.size,
        direction: payload.direction,
        epic: payload.epic,
      },
    });
    return { dealReference };
  }

  public async getConfirmation(
    environment: BrokerEnvironment,
    dealReference: string
  ): Promise<ExecutionConfirmResult> {
    this.ensurePaperEnvironment(environment);
    const entry = this.confirmations.get(dealReference);
    if (!entry) {
      throw new Error(`Paper confirmation not found for ${dealReference}`);
    }
    return entry.confirm;
  }

  public async closePosition(
    environment: BrokerEnvironment,
    dealId: string,
    accountId?: string
  ): Promise<{ dealReference: string }> {
    this.ensurePaperEnvironment(environment);
    const acc = this.getPaperAccount(accountId);
    const pos = this.store.state.positions.find(
      (p) => p.environment === 'PAPER' && p.dealId === dealId && p.status === 'OPEN'
    );
    if (!pos) {
      throw new Error(`Open paper position ${dealId} not found`);
    }

    const q = this.getPaperQuote(pos.brokerEpic);
    const closePrice =
      pos.direction === 'BUY'
        ? q?.bid ?? pos.currentBid ?? pos.entryPrice
        : q?.ask ?? pos.currentAsk ?? pos.entryPrice;
    const inst = this.store.state.instruments.find((i) => i.brokerEpic === pos.brokerEpic);
    const contractSize = inst?.spec.contractSize ?? 1;
    const quotes = this.marketFeed.getAllQuotes('PAPER');
    const fx = resolveQuoteToAccountRateStrict(
      inst?.quoteCurrency ?? acc.currency,
      acc.currency,
      quotes
    );
    const rate = fx.rate ?? 1;
    const realized =
      (pos.direction === 'BUY'
        ? (closePrice - pos.entryPrice) * pos.size * contractSize
        : (pos.entryPrice - closePrice) * pos.size * contractSize) * rate;
    const realizedRounded = Number(realized.toFixed(2));
    const nowIso = new Date().toISOString();

    pos.status = 'CLOSED';
    pos.closePrice = closePrice;
    pos.realizedPnl = realizedRounded;
    pos.unrealizedPnl = 0;
    pos.closedAt = nowIso;
    pos.lastReconciledAt = nowIso;

    acc.balance = Number((acc.balance + realizedRounded).toFixed(2));
    this.recomputePaperAccountBalances();

    const dealReference = `PAPER-CLOSE-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    this.confirmations.set(dealReference, {
      createdAtMs: Date.now(),
      confirm: {
        dealReference,
        dealId,
        dealStatus: 'ACCEPTED',
        status: 'CLOSED',
        level: closePrice,
        size: pos.size,
        direction: pos.direction,
        epic: pos.brokerEpic,
      },
    });
    return { dealReference };
  }

  public async partialClosePosition(
    environment: BrokerEnvironment,
    dealId: string,
    closeSize: number,
    accountId?: string
  ): Promise<{ dealReference: string; remainingSize: number; closedFull: boolean }> {
    this.ensurePaperEnvironment(environment);
    const acc = this.getPaperAccount(accountId);
    const pos = this.store.state.positions.find(
      (p) => p.environment === 'PAPER' && p.dealId === dealId && p.status === 'OPEN'
    );
    if (!pos) {
      throw new Error(`Open paper position ${dealId} not found`);
    }
    if (!Number.isFinite(closeSize) || closeSize <= 0) {
      throw new Error('Partial close size must be greater than 0');
    }
    const inst = this.store.state.instruments.find((i) => i.brokerEpic === pos.brokerEpic);
    const minDeal = inst?.spec.minDealSize ?? 0.01;
    const remainder = Number((pos.size - closeSize).toFixed(6));

    if (closeSize >= pos.size || remainder < minDeal) {
      const fullRes = await this.closePosition(environment, dealId, accountId);
      return { dealReference: fullRes.dealReference, remainingSize: 0, closedFull: true };
    }

    const q = this.getPaperQuote(pos.brokerEpic);
    const closePrice =
      pos.direction === 'BUY'
        ? q?.bid ?? pos.currentBid ?? pos.entryPrice
        : q?.ask ?? pos.currentAsk ?? pos.entryPrice;
    const contractSize = inst?.spec.contractSize ?? 1;
    const quotes = this.marketFeed.getAllQuotes('PAPER');
    const fx = resolveQuoteToAccountRateStrict(
      inst?.quoteCurrency ?? acc.currency,
      acc.currency,
      quotes
    );
    const rate = fx.rate ?? 1;
    const realizedPart =
      (pos.direction === 'BUY'
        ? (closePrice - pos.entryPrice) * closeSize * contractSize
        : (pos.entryPrice - closePrice) * closeSize * contractSize) * rate;
    const realizedRounded = Number(realizedPart.toFixed(2));
    const oldSize = pos.size;
    const remainingRatio = remainder / Math.max(oldSize, 1e-8);
    const nowIso = new Date().toISOString();

    pos.size = remainder;
    pos.marginUsed = Number((pos.marginUsed * remainingRatio).toFixed(2));
    pos.lastReconciledAt = nowIso;

    acc.balance = Number((acc.balance + realizedRounded).toFixed(2));
    this.recomputePaperAccountBalances();

    const dealReference = `PAPER-PCLOSE-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    this.confirmations.set(dealReference, {
      createdAtMs: Date.now(),
      confirm: {
        dealReference,
        dealId,
        dealStatus: 'ACCEPTED',
        status: 'OPEN',
        level: closePrice,
        size: closeSize,
        direction: pos.direction === 'BUY' ? 'SELL' : 'BUY',
        epic: pos.brokerEpic,
      },
    });
    return { dealReference, remainingSize: remainder, closedFull: false };
  }

  public async amendPosition(
    environment: BrokerEnvironment,
    dealId: string,
    stopLevel: number | null,
    profitLevel: number | null
  ): Promise<void> {
    this.ensurePaperEnvironment(environment);
    const pos = this.store.state.positions.find(
      (p) => p.environment === 'PAPER' && p.dealId === dealId && p.status === 'OPEN'
    );
    if (!pos) {
      throw new Error(`Open paper position ${dealId} not found`);
    }
    pos.stopLoss = stopLevel;
    pos.takeProfit = profitLevel;
    pos.lastReconciledAt = new Date().toISOString();
  }

  public async cancelWorkingOrder(
    environment: BrokerEnvironment,
    dealId: string
  ): Promise<void> {
    this.ensurePaperEnvironment(environment);
    const cmd = this.store.state.orders.find(
      (o) => o.environment === 'PAPER' && o.dealId === dealId
    );
    if (!cmd) {
      throw new Error(`Paper working order ${dealId} not found`);
    }
    cmd.state = 'CANCELLED';
    cmd.brokerResponseSummary = 'Paper working order cancelled';
    cmd.updatedAt = new Date().toISOString();
  }

  /**
   * Evaluates live ticks against open PAPER positions (SL/TP triggers) and
   * working LIMIT/STOP orders. Invoked asynchronously from market tick handlers.
   */
  public async evaluateTick(quote: MarketQuote): Promise<boolean> {
    let changed = false;
    const epic = quote.brokerEpic;
    const nowIso = new Date().toISOString();

    // 1. Check SL/TP exits on open PAPER positions
    const openForEpic = this.store.state.positions.filter(
      (p) => p.environment === 'PAPER' && p.status === 'OPEN' && p.brokerEpic === epic
    );
    for (const pos of openForEpic) {
      const exitRefPrice = pos.direction === 'BUY' ? quote.bid : quote.ask;
      const hitStop =
        pos.stopLoss !== null &&
        (pos.direction === 'BUY' ? exitRefPrice <= pos.stopLoss : exitRefPrice >= pos.stopLoss);
      const hitTarget =
        pos.takeProfit !== null &&
        (pos.direction === 'BUY' ? exitRefPrice >= pos.takeProfit : exitRefPrice <= pos.takeProfit);
      if (hitStop || hitTarget) {
        await this.closePosition('PAPER', pos.dealId, pos.accountId);
        this.store.appendAudit({
          actor: 'Paper Execution Engine',
          domain: 'OMS',
          environment: 'PAPER',
          action: hitStop ? 'PAPER_STOP_LOSS_TRIGGERED' : 'PAPER_TAKE_PROFIT_TRIGGERED',
          correlationId: pos.dealId,
          summary: `${pos.brokerEpic} ${pos.direction} ${pos.size} closed @ ${exitRefPrice}`,
        });
        changed = true;
      }
    }

    // 2. Check working LIMIT/STOP orders for fill conditions
    const workingForEpic = this.store.state.orders.filter(
      (o) =>
        o.environment === 'PAPER' &&
        o.brokerEpic === epic &&
        o.orderType !== 'MARKET' &&
        (o.state === 'CONFIRMED' || o.state === 'SUBMITTED')
    );
    for (const wo of workingForEpic) {
      const triggerSidePrice = wo.direction === 'BUY' ? quote.ask : quote.bid;
      let shouldFill = false;
      if (wo.orderType === 'LIMIT') {
        shouldFill =
          wo.direction === 'BUY'
            ? triggerSidePrice <= wo.requestedPrice
            : triggerSidePrice >= wo.requestedPrice;
      } else if (wo.orderType === 'STOP') {
        shouldFill =
          wo.direction === 'BUY'
            ? triggerSidePrice >= wo.requestedPrice
            : triggerSidePrice <= wo.requestedPrice;
      }
      if (!shouldFill) continue;

      const acc = this.getPaperAccount(wo.accountId);
      const inst = this.store.state.instruments.find((i) => i.brokerEpic === epic);
      const quotes = this.marketFeed.getAllQuotes('PAPER');
      const fx = resolveQuoteToAccountRateStrict(
        inst?.quoteCurrency ?? acc.currency,
        acc.currency,
        quotes
      );
      const rate = fx.rate ?? 1;
      const lev = inst
        ? resolveInstrumentLeverage(inst, this.store.state.leverageMargin)
        : { effectiveMarginFactor: 0.005, effectiveLeverage: 200 };
      const marginUsed = Number(
        (
          triggerSidePrice *
          wo.size *
          (inst?.spec.contractSize ?? 1) *
          rate *
          lev.effectiveMarginFactor
        ).toFixed(2)
      );
      if (marginUsed > acc.availableMargin) continue;

      const dealId = wo.dealId ?? `PAPER-DEAL-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      this.store.state.positions.unshift({
        positionId: `pos-paper-${crypto.randomBytes(4).toString('hex')}`,
        dealId,
        environment: 'PAPER',
        accountId: acc.accountId,
        accountName: acc.accountName,
        instrumentId: wo.instrumentId,
        brokerEpic: epic,
        direction: wo.direction,
        size: wo.size,
        entryPrice: triggerSidePrice,
        currentBid: quote.bid,
        currentAsk: quote.ask,
        stopLoss: wo.stopLoss,
        takeProfit: wo.takeProfit,
        marginUsed,
        leverageUsed: lev.effectiveLeverage,
        unrealizedPnl: 0,
        financingCost: 0,
        origin: wo.origin === 'MANUAL' ? 'MANUAL' : 'STRATEGY',
        strategyId: wo.strategyId,
        openedAt: nowIso,
        lastReconciledAt: nowIso,
        status: 'OPEN',
      });
      wo.dealId = dealId;
      wo.executedPrice = triggerSidePrice;
      wo.filledSize = wo.size;
      wo.remainingSize = 0;
      wo.state = 'FILLED';
      wo.brokerResponseSummary = `Paper ${wo.orderType} order filled @ ${triggerSidePrice}`;
      wo.updatedAt = nowIso;
      changed = true;
    }

    if (changed) {
      this.recomputePaperAccountBalances();
      this.store.save();
    }
    return changed;
  }

  public resetPaperAccount(balance = 100_000): BrokerAccount {
    const acc = this.getPaperAccount();
    const nowIso = new Date().toISOString();
    this.store.state.positions = this.store.state.positions.filter(
      (p) => p.environment !== 'PAPER'
    );
    this.store.state.orders = this.store.state.orders.filter(
      (o) => o.environment !== 'PAPER'
    );
    acc.balance = balance;
    acc.equity = balance;
    acc.availableMargin = balance;
    acc.usedMargin = 0;
    acc.unrealizedPnl = 0;
    acc.realizedPnlToday = 0;
    acc.peakEquity = balance;
    acc.lastReconciledAt = nowIso;
    if (acc.subAccounts && acc.subAccounts[0]) {
      acc.subAccounts[0] = {
        ...acc.subAccounts[0],
        balance,
        deposit: balance,
        profitLoss: 0,
        available: balance,
        equity: balance,
        usedMargin: 0,
        openPositionCount: 0,
        workingOrderCount: 0,
        lastReconciledAt: nowIso,
      };
    }
    this.store.save();
    return acc;
  }
}
