import crypto from 'crypto';
import {
  quantizePartialCloseSize,
  updatePositionExcursionTelemetry,
} from './atieEngine.ts';
import {
  closeTradeDossier,
  createTradeDossier,
  postCloseSettlementBatch,
  postDemoTopUpBatch,
  postOpenMarginEncumbranceBatch,
  updateDossierExcursion,
} from './doubleEntryLedger.ts';
import type { CapitalComAdapter } from './capitalAdapter.ts';
import type { IExecutionAdapter } from './executionAdapter.ts';
import type { MarketFeedStore } from './marketFeed.ts';
import { PaperExecutionAdapter } from './paperAdapter.ts';
import {
  appendLedgerTransaction,
  computeLedgerTradingPnlInWindow,
  supersedeProvisionalDealLedger,
} from './performanceLedger.ts';
import {
  computeMaxCompliantOrderSize,
  computeSmallAccountSizingDiagnostics,
  getAssetClassAllocationBucket,
  getQuoteToAccountRate,
  resolveEffectiveAllocationLimit,
  resolveInstrumentLeverage,
  resolveQuoteToAccountRateStrict,
} from './sizingAndFx.ts';
import { calculatePipsBetweenPrices } from './smcDetector.ts';
import type { StateStore } from './store.ts';
import type {
  AssetClass,
  BrokerAccount,
  BrokerEnvironment,
  BrokerSubAccount,
  GlJournalBatch,
  LedgerTransactionType,
  MarketQuote,
  OrderCommand,
  OrderDirection,
  OutboxCommandRecord,
  PortfolioRiskMetrics,
  Position,
  PositionRiskBreakdown,
  QuickCalcPreview,
  RiskCheckItem,
  RiskPreflightRequest,
  RiskPreflightResult,
  RiskSizingDiagnostics,
} from './types.ts';

export class RiskAndOmsEngine {
  private recentOrderTimestamps: number[] = [];
  private idempotencyRegistry: Map<string, string> = new Map();
  private inFlightPositionOps: Map<string, string> = new Map();
  private inFlightPositionIdempotency: Map<string, Promise<unknown>> = new Map();
  private inFlightOrderIdempotency: Map<string, Promise<OrderCommand>> = new Map();
  private lastLedgerSyncMs: Partial<Record<BrokerEnvironment, number>> = {};
  private paperAdapter: PaperExecutionAdapter;

  constructor(
    private store: StateStore,
    private marketFeed: MarketFeedStore,
    private capitalAdapter: CapitalComAdapter,
    paperAdapter?: PaperExecutionAdapter,
    _deprecatedAuthService?: unknown
  ) {
    this.paperAdapter =
      paperAdapter instanceof PaperExecutionAdapter
        ? paperAdapter
        : new PaperExecutionAdapter(store, marketFeed);
    if (!store.state.outboxCommands) {
      store.state.outboxCommands = [];
    }
    if (!store.state.idempotencyRecords) {
      store.state.idempotencyRecords = {};
    }
    if (!store.state.positionIdempotencyRecords) {
      store.state.positionIdempotencyRecords = {};
    }
    for (const [k, v] of Object.entries(store.state.idempotencyRecords)) {
      this.idempotencyRegistry.set(k, v);
    }
    for (const o of store.state.orders) {
      if (o.idempotencyKey) {
        this.idempotencyRegistry.set(o.idempotencyKey, o.commandId);
        store.state.idempotencyRecords[o.idempotencyKey] = o.commandId;
      }
    }
  }

  private async withPositionLock<T>(
    positionId: string,
    operationName: string,
    fn: () => Promise<T>
  ): Promise<T> {
    const activeOp = this.inFlightPositionOps.get(positionId);
    if (activeOp) {
      throw new Error(
        `Concurrent position operation blocked: ${activeOp} already in progress for ${positionId}`
      );
    }
    this.inFlightPositionOps.set(positionId, operationName);
    try {
      return await fn();
    } finally {
      this.inFlightPositionOps.delete(positionId);
    }
  }

  private getAdapter(environment: BrokerEnvironment): IExecutionAdapter {
    return environment === 'PAPER' ? this.paperAdapter : this.capitalAdapter;
  }

  private resolveTargetAccount(
    environment: BrokerEnvironment,
    accountId: string
  ): BrokerAccount | undefined {
    const envAcc = this.store.state.accounts.find((a) => a.environment === environment);
    if (!envAcc) return undefined;
    if (envAcc.accountId === accountId) return envAcc;

    const sub = envAcc.subAccounts?.find((sa) => sa.accountId === accountId);
    if (!sub) return undefined;

    const equity = sub.equity ?? Number((sub.balance + sub.profitLoss).toFixed(2));
    const availableMargin = Number(sub.available.toFixed(2));
    const usedMargin =
      sub.usedMargin ?? Math.max(0, Number((equity - availableMargin).toFixed(2)));
    return {
      ...envAcc,
      accountId: sub.accountId,
      accountName: sub.accountName,
      currency: sub.currency,
      balance: sub.balance,
      equity,
      availableMargin,
      usedMargin,
      unrealizedPnl: sub.profitLoss,
      peakEquity: Math.max(equity, sub.balance),
    };
  }

  /**
   * Startup command recovery for orphaned pre-dispatch or mid-dispatch outbox commands.
   * Marks in-flight commands for reconciliation rather than blind retry.
   */
  public async recoverPendingCommands(): Promise<{ recoveredCount: number }> {
    const nowIso = new Date().toISOString();
    if (!this.store.state.outboxCommands) {
      this.store.state.outboxCommands = [];
    }
    let recoveredCount = 0;

    for (const entry of this.store.state.outboxCommands) {
      if (entry.status === 'PENDING_DISPATCH' || entry.status === 'DISPATCHED') {
        entry.status = 'RECONCILIATION_REQUIRED';
        entry.lastError =
          entry.lastError ?? 'Process restarted while command was in flight; requires reconciliation';
        entry.updatedAt = nowIso;
        const cmd = this.store.state.orders.find((o) => o.commandId === entry.commandId);
        if (
          cmd &&
          (cmd.state === 'SUBMISSION_PENDING' ||
            cmd.state === 'SUBMITTED' ||
            cmd.state === 'CLOSE_PENDING')
        ) {
          cmd.state = 'UNKNOWN';
          cmd.brokerResponseSummary =
            'Recovered in-flight command on startup; awaiting broker reconciliation';
          cmd.updatedAt = nowIso;
        }
        recoveredCount++;
      }
    }

    for (const cmd of this.store.state.orders) {
      if (cmd.state === 'SUBMISSION_PENDING' || cmd.state === 'SUBMITTED') {
        cmd.state = 'UNKNOWN';
        cmd.brokerResponseSummary =
          'Orphaned submission detected on boot; awaiting broker reconciliation';
        cmd.updatedAt = nowIso;
        recoveredCount++;
      }
    }

    if (recoveredCount > 0) {
      this.store.appendAudit({
        actor: 'OMS Startup Recovery',
        domain: 'OMS',
        environment: 'GLOBAL',
        action: 'OUTBOX_RECOVERY_COMPLETED',
        correlationId: `boot-${Date.now()}`,
        summary: `Recovered ${recoveredCount} in-flight outbox/order command(s) into RECONCILIATION_REQUIRED/UNKNOWN without blind retry`,
      });
      this.store.save();
    }

    return { recoveredCount };
  }

  /**
   * Reconciles primary + all associated sub-accounts, open positions,
   * and working orders from Paper or Capital.com adapter for the specified environment.
   */
  public async reconcileBrokerState(
    environment: BrokerEnvironment,
    options?: { fullSubAccountSweep?: boolean; preferredAccountId?: string }
  ): Promise<{ closedPositions: Position[]; changed: boolean }> {
    const adapter = this.getAdapter(environment);
    if (!adapter.hasActiveSession(environment)) {
      return { closedPositions: [], changed: false };
    }

    const nowIso = new Date().toISOString();
    const subAccounts = await adapter.fetchAccounts(environment);
    const targetAcc = this.store.state.accounts.find((a) => a.environment === environment);
    const prevSubMap = new Map(
      (targetAcc?.subAccounts ?? []).map((sa) => [sa.accountId, sa])
    );

    const activeSubId =
      (options?.preferredAccountId &&
      subAccounts.some((s) => s.accountId === options.preferredAccountId)
        ? options.preferredAccountId
        : undefined) ??
      (targetAcc?.accountId && subAccounts.some((s) => s.accountId === targetAcc.accountId)
        ? targetAcc.accountId
        : undefined) ??
      (environment !== 'PAPER' && typeof this.capitalAdapter.getCurrentAccountId === 'function'
        ? this.capitalAdapter.getCurrentAccountId(environment)
        : undefined) ??
      subAccounts.find((s) => s.preferred)?.accountId ??
      subAccounts[0]?.accountId ??
      null;
    const selectedSub =
      subAccounts.find((s) => s.accountId === activeSubId) ?? subAccounts[0];

    const fullSweep = options?.fullSubAccountSweep !== false;
    const exposedSubIds = new Set<string>([
      ...this.store.state.positions
        .filter((p) => p.environment === environment && p.status === 'OPEN')
        .map((p) => p.accountId),
      ...this.store.state.orders
        .filter(
          (o) =>
            o.environment === environment &&
            o.orderType !== 'MARKET' &&
            (o.state === 'CONFIRMED' || o.state === 'SUBMITTED')
        )
        .map((o) => o.accountId),
    ]);

    const subsToQuery =
      fullSweep || subAccounts.length <= 1
        ? subAccounts
        : subAccounts.filter(
            (s) =>
              s.accountId === activeSubId ||
              exposedSubIds.has(s.accountId) ||
              s.balance !== 0 ||
              s.deposit !== 0 ||
              s.profitLoss !== 0 ||
              s.available !== 0
          );

    const liveOpen: Position[] = [];
    const liveWorking: OrderCommand[] = [];
    const activityQuotes: MarketQuote[] = [];
    let queriedSubIds = new Set<string>();

    const adapterAny = adapter as unknown as {
      fetchAllSubAccountsActivity?: (
        env: BrokerEnvironment,
        subs: BrokerSubAccount[],
        restoreId?: string | null
      ) => Promise<{
        positionsByAccount: Map<string, Position[]>;
        ordersByAccount: Map<string, OrderCommand[]>;
        quotes: MarketQuote[];
        queriedAccountIds: string[];
      }>;
    };

    if (
      environment !== 'PAPER' &&
      typeof adapterAny.fetchAllSubAccountsActivity === 'function' &&
      subsToQuery.length > 0
    ) {
      const activity = await adapterAny.fetchAllSubAccountsActivity(
        environment,
        subsToQuery,
        activeSubId
      );
      queriedSubIds = new Set(activity.queriedAccountIds);
      for (const list of activity.positionsByAccount.values()) {
        liveOpen.push(...list);
      }
      for (const list of activity.ordersByAccount.values()) {
        liveWorking.push(...list);
      }
      activityQuotes.push(...activity.quotes);
    } else {
      const accountId =
        selectedSub?.accountId ?? targetAcc?.accountId ?? `${environment.toLowerCase()}-account`;
      const [posRes, woRes] = await Promise.all([
        adapter.fetchPositions(environment, accountId),
        adapter.fetchWorkingOrders(environment, accountId),
      ]);
      queriedSubIds.add(accountId);
      const subName = selectedSub?.accountName ?? targetAcc?.accountName;
      liveOpen.push(...posRes.positions.map((p) => ({ ...p, accountName: subName })));
      liveWorking.push(...woRes.orders.map((o) => ({ ...o, accountName: subName })));
      activityQuotes.push(...posRes.quotes, ...woRes.quotes);
    }

    for (const q of activityQuotes) {
      this.marketFeed.upsertQuote(environment, q);
    }

    let changed = false;
    const envQuotes = this.marketFeed.getAllQuotes(environment);
    const subCurrencyMap = new Map(subAccounts.map((s) => [s.accountId, s.currency]));
    const defaultCurrency = selectedSub?.currency ?? targetAcc?.currency ?? 'USD';

    const prevOpen = this.store.state.positions.filter(
      (p) => p.environment === environment && p.status === 'OPEN'
    );
    const prevByDealId = new Map(prevOpen.map((p) => [p.dealId, p]));

    const liveOpenDealIds = new Set(liveOpen.map((p) => p.dealId));
    for (const lp of liveOpen) {
      const prev = prevByDealId.get(lp.dealId);
      const inst = this.store.state.instruments.find((i) => i.brokerEpic === lp.brokerEpic);
      const acctCurr = subCurrencyMap.get(lp.accountId) ?? defaultCurrency;
      const rate = getQuoteToAccountRate(inst?.quoteCurrency ?? 'USD', acctCurr, envQuotes);
      const marginPct = inst
        ? inst.spec.marginFactorPct / 100
        : lp.marginUsed > 0 && lp.entryPrice * lp.size > 0
        ? lp.marginUsed / (lp.entryPrice * lp.size)
        : 0.005;
      const contractSize = inst?.spec.contractSize ?? 1;
      lp.marginUsed = Number((lp.entryPrice * lp.size * contractSize * rate * marginPct).toFixed(2));
      lp.leverageUsed =
        inst?.spec.leverageMax ?? (marginPct > 0 ? Math.max(1, Math.round(1 / marginPct)) : 200);
      if (prev) {
        lp.initialSize = prev.initialSize ?? prev.size;
        lp.realizedPartialPnl = prev.realizedPartialPnl ?? 0;
        lp.partialCloseCount = prev.partialCloseCount ?? 0;
        lp.lastPartialCloseAt = prev.lastPartialCloseAt ?? null;
        lp.maxFavorablePrice = prev.maxFavorablePrice;
        lp.maxAdversePrice = prev.maxAdversePrice;
        lp.mfeR = prev.mfeR;
        lp.maeR = prev.maeR;
        lp.reconciliationStatus = prev.reconciliationStatus ?? 'CONFIRMED';
        lp.pendingCloseOutboxId = prev.pendingCloseOutboxId ?? null;
        lp.lastManagedAt = prev.lastManagedAt ?? null;
        lp.lastManagementAction = prev.lastManagementAction ?? null;
        if (prev.origin === 'STRATEGY') {
          lp.origin = 'STRATEGY';
          lp.strategyId = prev.strategyId;
        }
      } else {
        lp.initialSize = lp.size;
        lp.realizedPartialPnl = lp.realizedPartialPnl ?? 0;
        lp.partialCloseCount = lp.partialCloseCount ?? 0;
        lp.reconciliationStatus = lp.reconciliationStatus ?? 'CONFIRMED';
        try {
          postOpenMarginEncumbranceBatch(this.store.state, {
            environment,
            accountId: lp.accountId,
            dealId: lp.dealId,
            positionId: lp.positionId,
            brokerEpic: lp.brokerEpic,
            marginUsd: lp.marginUsed,
            commissionUsd: lp.commissionPaid ?? 0,
            currency: acctCurr,
          });
          const hasDossier = this.store.state.tradeDossiers?.some(
            (d) => d.positionId === lp.positionId || d.dealId === lp.dealId
          );
          if (!hasDossier) {
            createTradeDossier(this.store.state, {
              positionId: lp.positionId,
              dealId: lp.dealId,
              environment,
              accountId: lp.accountId,
              brokerEpic: lp.brokerEpic,
              direction: lp.direction,
              origin: lp.origin,
              skillId: lp.strategyId ?? 'manual_or_broker_sync',
              requestedSize: lp.size,
              executedPrice: lp.entryPrice,
              stopLoss: lp.stopLoss,
              takeProfit: lp.takeProfit,
              entrySpreadPips: 0,
              entryRationale: `Position reconciled from ${environment} execution (${lp.origin}).`,
            });
          }
        } catch {
          // Non-fatal if GL batch already recorded
        }
      }
      const markPrice = lp.direction === 'BUY' ? lp.currentBid : lp.currentAsk;
      updatePositionExcursionTelemetry(lp, markPrice);
    }

    const closedByBroker: Position[] = [];
    const preservedUnqueriedOpen: Position[] = [];

    for (const prev of prevOpen) {
      // Only detect broker closure on sub-accounts actually queried in this cycle
      if (!queriedSubIds.has(prev.accountId)) {
        preservedUnqueriedOpen.push(prev);
        continue;
      }
      if (!liveOpenDealIds.has(prev.dealId)) {
        const pendingCloseObx = (this.store.state.outboxCommands ?? []).find(
          (o) =>
            o.environment === environment &&
            (o.operation === 'CLOSE_POSITION' || o.operation === 'PARTIAL_CLOSE_POSITION') &&
            o.status === 'RECONCILIATION_REQUIRED' &&
            String(o.payload?.dealId ?? '') === prev.dealId
        );
        const liveQ = this.marketFeed.getQuote(environment, prev.brokerEpic);
        let closePrice =
          prev.direction === 'BUY'
            ? liveQ?.bid ?? prev.currentBid ?? prev.entryPrice
            : liveQ?.ask ?? prev.currentAsk ?? prev.entryPrice;

        if (pendingCloseObx?.payload?.dealReference) {
          try {
            const confirm = await adapter.getConfirmation(
              environment,
              String(pendingCloseObx.payload.dealReference),
              2
            );
            if (confirm.dealStatus === 'ACCEPTED' && typeof confirm.level === 'number') {
              closePrice = confirm.level;
            }
          } catch {
            // Broker /positions already confirmed deal removal; keep best verified quote
          }
          pendingCloseObx.status = 'CONFIRMED';
          pendingCloseObx.lastError = null;
          pendingCloseObx.updatedAt = nowIso;
        }

        const inst = this.store.state.instruments.find((i) => i.brokerEpic === prev.brokerEpic);
        const contractSize = inst?.spec.contractSize ?? 1;
        const acctCurr = subCurrencyMap.get(prev.accountId) ?? defaultCurrency;
        const rate = getQuoteToAccountRate(inst?.quoteCurrency ?? 'USD', acctCurr, envQuotes);
        const realized =
          (prev.direction === 'BUY'
            ? (closePrice - prev.entryPrice) * prev.size * contractSize
            : (prev.entryPrice - closePrice) * prev.size * contractSize) * rate;
        const realizedRounded = Number((realized + (prev.realizedPartialPnl ?? 0)).toFixed(2));

        const closedRecord: Position = {
          ...prev,
          status: 'CLOSED',
          reconciliationStatus: 'CONFIRMED',
          pendingCloseOutboxId: null,
          closePrice,
          realizedPnl: realizedRounded,
          unrealizedPnl: 0,
          closedAt: nowIso,
          lastReconciledAt: nowIso,
        };
        closedByBroker.push(closedRecord);
        changed = true;
        this.resolveAmbiguousIncident(prev.dealId, nowIso);
        this.resolveAmbiguousIncident(prev.positionId, nowIso);

        try {
          postCloseSettlementBatch(this.store.state, {
            environment,
            accountId: prev.accountId,
            dealId: prev.dealId,
            positionId: prev.positionId,
            brokerEpic: prev.brokerEpic,
            releasedMarginUsd: prev.marginUsed,
            realizedPnlUsd: Number(realized.toFixed(2)),
            swapUsd: prev.financingCost ?? 0,
            commissionUsd: prev.commissionPaid ?? 0,
            currency: acctCurr,
            externalRefSuffix: 'broker-reconcile',
          });
          const closedPips = calculatePipsBetweenPrices(
            prev.brokerEpic,
            prev.entryPrice,
            closePrice,
            prev.direction
          );
          closeTradeDossier(this.store.state, {
            positionId: prev.positionId,
            realizedPnlUsd: realizedRounded,
            realizedPips: closedPips,
            closeReason: pendingCloseObx
              ? 'OMS Reconciled Close'
              : 'Broker Stop/Target Settlement',
          });
        } catch {
          // Non-fatal if already settled
        }

        this.store.appendAudit({
          actor: pendingCloseObx ? 'OMS Reconciler' : 'Capital.com Broker',
          domain: 'OMS',
          environment,
          action: pendingCloseObx ? 'POSITION_CLOSE_RECONCILED' : 'POSITION_CLOSED_BY_BROKER',
          correlationId: prev.dealId,
          summary: `${prev.direction} ${prev.size} ${prev.brokerEpic} (${prev.accountName ?? prev.accountId}) confirmed closed @ ${closePrice} (P&L ${realizedRounded >= 0 ? '+' : ''}$${realizedRounded.toFixed(2)})`,
        });
        this.store.pushNotification({
          category: 'POSITION',
          severity: realizedRounded >= 0 ? 'INFO' : 'WARNING',
          environment,
          title: `Broker Closed Position: ${prev.brokerEpic}`,
          message: `${prev.accountName ?? prev.accountId}: ${prev.direction} ${prev.size} closed @ ${closePrice} · Est. P&L ${realizedRounded >= 0 ? '+' : ''}$${realizedRounded.toFixed(2)}`,
        });
      }
    }

    const allEnvOpen = [...liveOpen, ...preservedUnqueriedOpen];
    if (prevOpen.length !== allEnvOpen.length) {
      changed = true;
    }

    // Reconcile any remaining RECONCILIATION_REQUIRED close/partial-close outbox entries whose deal is still listed OPEN
    for (const lp of allEnvOpen) {
      if (lp.reconciliationStatus !== 'RECONCILIATION_REQUIRED') continue;
      const pendingObx = (this.store.state.outboxCommands ?? []).find(
        (o) =>
          o.environment === environment &&
          (o.operation === 'CLOSE_POSITION' || o.operation === 'PARTIAL_CLOSE_POSITION') &&
          o.status === 'RECONCILIATION_REQUIRED' &&
          String(o.payload?.dealId ?? '') === lp.dealId
      );
      if (pendingObx?.payload?.dealReference) {
        try {
          const confirm = await adapter.getConfirmation(
            environment,
            String(pendingObx.payload.dealReference),
            1
          );
          if (confirm.dealStatus === 'REJECTED') {
            pendingObx.status = 'FAILED';
            pendingObx.lastError = confirm.reason ?? 'Broker rejected close/partial-close';
            pendingObx.updatedAt = nowIso;
            lp.reconciliationStatus = 'CONFIRMED';
            lp.pendingCloseOutboxId = null;
            this.resolveAmbiguousIncident(lp.dealId, nowIso);
            changed = true;
          } else if (
            confirm.dealStatus === 'ACCEPTED' &&
            pendingObx.operation === 'PARTIAL_CLOSE_POSITION'
          ) {
            pendingObx.status = 'CONFIRMED';
            pendingObx.lastError = null;
            pendingObx.updatedAt = nowIso;
            lp.reconciliationStatus = 'CONFIRMED';
            lp.pendingCloseOutboxId = null;
            this.resolveAmbiguousIncident(lp.dealId, nowIso);
            changed = true;
          }
        } catch {
          // Keep RECONCILIATION_REQUIRED while pending broker response
        }
      }
    }

    // Preserve historical CLOSED positions + newly closed-by-broker records alongside live OPEN positions
    const existingOther = this.store.state.positions.filter(
      (p) => p.environment !== environment || p.status === 'CLOSED'
    );
    const mergedClosed = [...closedByBroker, ...existingOther].slice(0, 120);
    this.store.state.positions = [...allEnvOpen, ...mergedClosed];

    const enrichedSubAccounts: BrokerSubAccount[] = subAccounts.map((sa) => {
      const subEquity = Number((sa.balance + sa.profitLoss).toFixed(2));
      const subAvail = Number(sa.available.toFixed(2));
      const subUsedMargin = Math.max(0, Number((subEquity - subAvail).toFixed(2)));
      const openPositionCount = allEnvOpen.filter((p) => p.accountId === sa.accountId).length;
      const workingOrderCount = liveWorking.filter((w) => w.accountId === sa.accountId).length;
      const prevSub = prevSubMap.get(sa.accountId);
      return {
        ...sa,
        equity: subEquity,
        usedMargin: subUsedMargin,
        openPositionCount,
        workingOrderCount,
        lastReconciledAt: queriedSubIds.has(sa.accountId)
          ? nowIso
          : prevSub?.lastReconciledAt ?? nowIso,
      };
    });

    if (targetAcc && selectedSub) {
      const equity = Number((selectedSub.balance + selectedSub.profitLoss).toFixed(2));
      const availableMargin = Number(selectedSub.available.toFixed(2));
      const usedMargin = Math.max(0, Number((equity - availableMargin).toFixed(2)));
      if (
        targetAcc.accountId !== selectedSub.accountId ||
        targetAcc.balance !== selectedSub.balance ||
        targetAcc.equity !== equity ||
        targetAcc.availableMargin !== availableMargin ||
        (targetAcc.subAccounts?.length ?? 0) !== enrichedSubAccounts.length
      ) {
        changed = true;
      }
      targetAcc.accountId = selectedSub.accountId;
      targetAcc.accountName = selectedSub.accountName;
      targetAcc.currency = selectedSub.currency;
      targetAcc.balance = selectedSub.balance;
      targetAcc.equity = equity;
      targetAcc.availableMargin = availableMargin;
      targetAcc.usedMargin = usedMargin;
      targetAcc.unrealizedPnl = selectedSub.profitLoss;
      targetAcc.peakEquity = Math.max(targetAcc.peakEquity || 0, targetAcc.equity);
      targetAcc.connected = true;
      targetAcc.mode =
        environment === 'LIVE'
          ? 'CAPITAL_LIVE'
          : environment === 'PAPER'
          ? 'PAPER_SIM'
          : 'CAPITAL_DEMO';
      targetAcc.lastReconciledAt = nowIso;
      targetAcc.subAccounts = enrichedSubAccounts;
    }

    const liveWorkingDealIds = new Set(
      liveWorking.map((w) => w.dealId).filter((d): d is string => Boolean(d))
    );
    for (const existing of this.store.state.orders) {
      if (
        existing.environment === environment &&
        existing.orderType !== 'MARKET' &&
        existing.state === 'CONFIRMED' &&
        existing.dealId &&
        queriedSubIds.has(existing.accountId) &&
        !liveWorkingDealIds.has(existing.dealId)
      ) {
        existing.state = liveOpenDealIds.has(existing.dealId) ? 'FILLED' : 'CANCELLED';
        existing.brokerResponseSummary =
          existing.state === 'FILLED'
            ? 'Working order filled into open position'
            : 'No longer active in Capital.com working orders';
        existing.updatedAt = nowIso;
        changed = true;
      }
    }

    const existingOrderMap = new Map(
      this.store.state.orders.map((o) => [o.dealId ?? o.commandId, o])
    );
    for (const wo of liveWorking) {
      if (!wo.dealId) continue;
      const existing = existingOrderMap.get(wo.dealId);
      if (!existing) {
        this.store.state.orders.unshift(wo);
        changed = true;
      } else {
        if (
          existing.requestedPrice !== wo.requestedPrice ||
          existing.stopLoss !== wo.stopLoss ||
          existing.takeProfit !== wo.takeProfit ||
          existing.accountName !== wo.accountName
        ) {
          existing.requestedPrice = wo.requestedPrice;
          existing.stopLoss = wo.stopLoss;
          existing.takeProfit = wo.takeProfit;
          existing.accountName = wo.accountName ?? existing.accountName;
          existing.updatedAt = nowIso;
          changed = true;
        }
      }
    }
    if (this.store.state.orders.length > 200) {
      this.store.state.orders.length = 200;
    }

    // Auto-reconcile any UNKNOWN commands against confirmed deals, live open positions, or working orders
    const resolvedAnyUnknown = await this.reconcilePendingUnknownOrders(
      environment,
      allEnvOpen,
      liveWorking
    );
    if (resolvedAnyUnknown) {
      changed = true;
    }

    if (environment !== 'PAPER') {
      const nowMs = Date.now();
      const lastSync = this.lastLedgerSyncMs[environment] ?? 0;
      if (options?.fullSubAccountSweep || nowMs - lastSync >= 30_000) {
        const ledgerRes = await this.syncBrokerLedgerTransactions(
          environment,
          selectedSub?.accountId ?? activeSubId ?? undefined
        ).catch(() => ({ inserted: 0 }));
        if (ledgerRes.inserted > 0) {
          changed = true;
        }
      }
    }

    this.store.save();
    return { closedPositions: closedByBroker, changed };
  }

  public async syncBrokerLedgerTransactions(
    environment: BrokerEnvironment,
    targetAccountId?: string
  ): Promise<{ inserted: number }> {
    if (environment === 'PAPER') {
      return { inserted: 0 };
    }
    if (!this.capitalAdapter.hasActiveSession(environment)) {
      return { inserted: 0 };
    }
    this.lastLedgerSyncMs[environment] = Date.now();
    const envAcc = this.store.state.accounts.find((a) => a.environment === environment);
    const defaultAccountId =
      targetAccountId ??
      this.capitalAdapter.getCurrentAccountId(environment) ??
      envAcc?.accountId ??
      `${environment.toLowerCase()}-account`;
    const defaultCurrency =
      envAcc?.subAccounts?.find((sa) => sa.accountId === defaultAccountId)?.currency ??
      envAcc?.currency ??
      'USD';

    const fromIso = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const rawTxs = await this.capitalAdapter.fetchTransactions(environment, fromIso);
    let inserted = 0;

    for (const tx of rawTxs) {
      const rawType = tx.transactionType.toUpperCase();
      let mappedType: LedgerTransactionType = 'ADJUSTMENT';
      if (rawType.includes('DEPOSIT') || rawType.includes('TRANSFER_IN')) {
        mappedType = 'DEPOSIT';
      } else if (rawType.includes('WITHDRAW') || rawType.includes('TRANSFER_OUT')) {
        mappedType = 'WITHDRAWAL';
      } else if (rawType.includes('SWAP') || rawType.includes('FINANC') || rawType.includes('OVERNIGHT')) {
        mappedType = 'FINANCING';
      } else if (rawType.includes('COMM') || rawType.includes('FEE')) {
        mappedType = 'COMMISSION';
      } else if (rawType.includes('PARTIAL')) {
        mappedType = 'PARTIAL_CLOSE';
      } else if (rawType.includes('TRADE') || rawType.includes('CLOSE') || rawType.includes('PROFIT')) {
        mappedType = 'TRADE_CLOSE';
      }

      if (tx.dealId && (mappedType === 'TRADE_CLOSE' || mappedType === 'PARTIAL_CLOSE')) {
        supersedeProvisionalDealLedger(this.store.state, environment, tx.dealId);
      }

      const extRef = `cap-tx-${environment}-${tx.reference}`;
      const isFinancing = mappedType === 'FINANCING';
      const isComm = mappedType === 'COMMISSION';
      const isCashflow = mappedType === 'DEPOSIT' || mappedType === 'WITHDRAWAL';
      const netSigned =
        mappedType === 'WITHDRAWAL' ? -Math.abs(tx.amount) : mappedType === 'DEPOSIT' ? Math.abs(tx.amount) : tx.amount;

      const res = appendLedgerTransaction(this.store.state, {
        externalRef: extRef,
        environment,
        accountId: defaultAccountId,
        brokerEpic: tx.instrumentName,
        dealId: tx.dealId,
        type: mappedType,
        size: tx.size,
        grossAmount: isFinancing || isComm || isCashflow ? (isCashflow ? netSigned : 0) : netSigned,
        commission: isComm ? Math.abs(netSigned) : 0,
        financing: isFinancing ? netSigned : 0,
        netAmount: netSigned,
        currency: tx.currency || defaultCurrency,
        executedAt: tx.dateUtc,
        source: 'CAPITAL_COM',
        note: tx.note || `${tx.transactionType}${tx.instrumentName ? ` · ${tx.instrumentName}` : ''}`,
      });
      if (res.inserted) inserted++;
    }

    return { inserted };
  }

  private roundToTick(price: number | null | undefined, tickSize?: number): number | null {
    if (price === undefined || price === null || !Number.isFinite(price)) return null;
    if (!tickSize || !Number.isFinite(tickSize) || tickSize <= 0) {
      return Number(price.toFixed(6));
    }
    const tickStr = tickSize.toString();
    const decimals = tickStr.includes('.') ? Math.min(6, tickStr.split('.')[1].length) : 0;
    return Number((Math.round(price / tickSize) * tickSize).toFixed(decimals));
  }

  private resolveAmbiguousIncident(commandId: string, nowIso: string): void {
    for (const inc of this.store.state.incidents) {
      if (
        inc.status === 'OPEN' &&
        inc.title.includes(commandId)
      ) {
        inc.status = 'RESOLVED';
        inc.resolvedAt = nowIso;
      }
    }
  }

  private async reconcilePendingUnknownOrders(
    environment: BrokerEnvironment,
    liveOpen: Position[],
    liveWorking: OrderCommand[]
  ): Promise<boolean> {
    const unknownOrders = this.store.state.orders.filter(
      (o) => o.environment === environment && o.state === 'UNKNOWN'
    );
    if (unknownOrders.length === 0) return false;

    const nowIso = new Date().toISOString();
    const claimedDealIds = new Set(
      this.store.state.orders
        .filter((o) => o.environment === environment && o.state !== 'UNKNOWN' && o.dealId)
        .map((o) => o.dealId as string)
    );
    let anyChanged = false;

    for (const cmd of unknownOrders) {
      const adapter = this.getAdapter(environment);
      if (cmd.dealReference) {
        try {
          const confirm = await adapter.getConfirmation(
            environment,
            cmd.dealReference,
            2
          );
          if (confirm.dealStatus === 'ACCEPTED') {
            const dealId =
              confirm.affectedDeals?.[0]?.dealId ?? confirm.dealId ?? cmd.dealReference;
            cmd.dealId = dealId;
            claimedDealIds.add(dealId);
            cmd.executedPrice = confirm.level ?? cmd.executedPrice ?? cmd.requestedPrice;
            cmd.state = cmd.orderType === 'MARKET' ? 'RECONCILED' : 'CONFIRMED';
            cmd.brokerResponseSummary = `Auto-reconciled via /confirms/${cmd.dealReference} (${dealId})`;
            cmd.updatedAt = nowIso;
            this.markOutboxStatus(cmd.commandId, 'CONFIRMED', null);
            this.resolveAmbiguousIncident(cmd.commandId, nowIso);
            this.store.appendAudit({
              actor: 'OMS Reconciler',
              domain: 'OMS',
              environment,
              action: 'ORDER_RECONCILED_FROM_UNKNOWN',
              correlationId: cmd.correlationId,
              summary: `${cmd.commandId} (${cmd.brokerEpic}) resolved from UNKNOWN -> ${cmd.state} (${dealId})`,
            });
            this.store.pushNotification({
              category: 'ORDER',
              severity: 'INFO',
              environment,
              title: `Order Reconciled: ${cmd.direction} ${cmd.brokerEpic}`,
              message: `${cmd.size} units confirmed on ${environment} @ ${cmd.executedPrice} (${dealId})`,
            });
            anyChanged = true;
            continue;
          }
          if (confirm.dealStatus === 'REJECTED') {
            cmd.state = 'REJECTED';
            cmd.rejectReason = confirm.reason ?? confirm.status ?? 'Rejected by Capital.com';
            cmd.brokerResponseSummary = `Reconciled as REJECTED via /confirms/${cmd.dealReference}`;
            cmd.updatedAt = nowIso;
            this.markOutboxStatus(cmd.commandId, 'FAILED', cmd.rejectReason);
            this.resolveAmbiguousIncident(cmd.commandId, nowIso);
            anyChanged = true;
            continue;
          }
        } catch {
          // Fall through to live /positions and /workingorders matching
        }
      }

      const cmdCreatedMs = Date.parse(cmd.createdAt) || Date.now();
      if (cmd.orderType === 'MARKET') {
        const matchedPos = liveOpen.find((p) => {
          if (claimedDealIds.has(p.dealId)) return false;
          if (p.brokerEpic !== cmd.brokerEpic || p.direction !== cmd.direction) return false;
          if (Math.abs(p.size - cmd.size) > 1e-6) return false;
          const openedMs = Date.parse(p.openedAt) || cmdCreatedMs;
          return openedMs >= cmdCreatedMs - 30_000 && openedMs <= cmdCreatedMs + 180_000;
        });
        if (matchedPos) {
          cmd.dealId = matchedPos.dealId;
          claimedDealIds.add(matchedPos.dealId);
          cmd.executedPrice = matchedPos.entryPrice;
          cmd.state = 'RECONCILED';
          cmd.brokerResponseSummary = `Matched live Capital.com position ${matchedPos.dealId} after transport ambiguity`;
          cmd.updatedAt = nowIso;
          this.resolveAmbiguousIncident(cmd.commandId, nowIso);
          this.store.appendAudit({
            actor: 'OMS Reconciler',
            domain: 'OMS',
            environment,
            action: 'ORDER_RECONCILED_FROM_UNKNOWN',
            correlationId: cmd.correlationId,
            summary: `${cmd.commandId} matched open Capital.com position ${matchedPos.dealId} @ ${matchedPos.entryPrice}`,
          });
          this.store.pushNotification({
            category: 'ORDER',
            severity: 'INFO',
            environment,
            title: `Order Reconciled: ${cmd.direction} ${cmd.brokerEpic}`,
            message: `Broker fill matched (${matchedPos.dealId}) @ ${matchedPos.entryPrice}`,
          });
          anyChanged = true;
        }
      } else {
        const matchedWo = liveWorking.find((w) => {
          if (!w.dealId || claimedDealIds.has(w.dealId)) return false;
          if (w.brokerEpic !== cmd.brokerEpic || w.direction !== cmd.direction) return false;
          return Math.abs(w.size - cmd.size) <= 1e-6;
        });
        if (matchedWo && matchedWo.dealId) {
          cmd.dealId = matchedWo.dealId;
          claimedDealIds.add(matchedWo.dealId);
          cmd.state = 'CONFIRMED';
          cmd.brokerResponseSummary = `Matched live working order ${matchedWo.dealId} after transport ambiguity`;
          cmd.updatedAt = nowIso;
          this.resolveAmbiguousIncident(cmd.commandId, nowIso);
          this.store.appendAudit({
            actor: 'OMS Reconciler',
            domain: 'OMS',
            environment,
            action: 'ORDER_RECONCILED_FROM_UNKNOWN',
            correlationId: cmd.correlationId,
            summary: `${cmd.commandId} matched working order ${matchedWo.dealId}`,
          });
          anyChanged = true;
        }
      }
    }

    return anyChanged;
  }

  public refreshAccountMarkToMarket(): void {
    for (const acc of this.store.state.accounts) {
      if (!acc.connected) continue;
      const quotes = this.marketFeed.getAllQuotes(acc.environment);
      const openPositions = this.store.state.positions.filter(
        (p) => p.environment === acc.environment && p.status === 'OPEN'
      );
      const subMap = new Map((acc.subAccounts ?? []).map((sa) => [sa.accountId, sa]));
      const pnlBySub = new Map<string, number>();

      for (const pos of openPositions) {
        const inst = this.store.state.instruments.find(
          (i) => i.brokerEpic === pos.brokerEpic || i.instrumentId === pos.instrumentId
        );
        const q = quotes[pos.brokerEpic];
        const acctCurr = subMap.get(pos.accountId)?.currency ?? acc.currency;
        if (q) {
          pos.currentBid = q.bid;
          pos.currentAsk = q.ask;
          const markPrice = pos.direction === 'BUY' ? q.bid : q.ask;
          updatePositionExcursionTelemetry(pos, markPrice);
          const contractSize = inst?.spec.contractSize ?? 1;
          const rate = getQuoteToAccountRate(inst?.quoteCurrency ?? 'USD', acctCurr, quotes);
          const pnl =
            (pos.direction === 'BUY'
              ? (markPrice - pos.entryPrice) * pos.size * contractSize
              : (pos.entryPrice - markPrice) * pos.size * contractSize) * rate;
          pos.unrealizedPnl = Number(pnl.toFixed(2));
          updateDossierExcursion(this.store.state, {
            positionId: pos.positionId,
            brokerEpic: pos.brokerEpic,
            direction: pos.direction,
            entryPrice: pos.entryPrice,
            currentPrice: markPrice,
            unrealizedPnlUsd: pos.unrealizedPnl,
          });
        }
        pnlBySub.set(pos.accountId, (pnlBySub.get(pos.accountId) ?? 0) + pos.unrealizedPnl);
      }

      for (const sa of acc.subAccounts ?? []) {
        const subOpen = openPositions.filter((p) => p.accountId === sa.accountId);
        sa.openPositionCount = subOpen.length;
        if (subOpen.length > 0) {
          sa.profitLoss = Number((pnlBySub.get(sa.accountId) ?? 0).toFixed(2));
          sa.equity = Number((sa.balance + sa.profitLoss).toFixed(2));
          sa.usedMargin = Math.max(0, Number((sa.usedMargin ?? 0).toFixed(2)));
          sa.available = Math.max(0, Number((sa.equity - sa.usedMargin).toFixed(2)));
        } else {
          sa.profitLoss = 0;
          sa.equity = Number(sa.balance.toFixed(2));
          sa.usedMargin = Math.max(0, Number((sa.equity - sa.available).toFixed(2)));
        }
      }

      const activeSubPositions =
        (acc.subAccounts?.length ?? 0) > 1
          ? openPositions.filter((p) => p.accountId === acc.accountId)
          : openPositions;
      const activeUnrealized = activeSubPositions.reduce((sum, p) => sum + p.unrealizedPnl, 0);

      if (activeSubPositions.length > 0) {
        acc.unrealizedPnl = Number(activeUnrealized.toFixed(2));
        acc.equity = Number((acc.balance + acc.unrealizedPnl).toFixed(2));
        acc.usedMargin = Math.max(0, Number(acc.usedMargin.toFixed(2)));
        acc.availableMargin = Math.max(0, Number((acc.equity - acc.usedMargin).toFixed(2)));
        acc.peakEquity = Math.max(acc.peakEquity, acc.equity);
      } else {
        acc.unrealizedPnl = 0;
        acc.usedMargin = Math.max(0, Number((acc.equity - acc.availableMargin).toFixed(2)));
      }
    }
  }

  public async evaluatePreflight(req: RiskPreflightRequest): Promise<RiskPreflightResult> {
    this.refreshAccountMarkToMarket();
    const state = this.store.state;
    const checks: RiskCheckItem[] = [];
    const reasons: string[] = [];
    const adapter = this.getAdapter(req.environment);

    const account = this.resolveTargetAccount(req.environment, req.accountId);
    let inst = state.instruments.find((i) => i.instrumentId === req.instrumentId);

    // Refresh authentic dealing rules & live bid/ask from adapter when session active
    if (inst && adapter.hasActiveSession(req.environment)) {
      try {
        const detail = await adapter.fetchMarketDetail(
          req.environment,
          inst.brokerEpic
        );
        inst.marketStatus = detail.instrument.marketStatus;
        inst.accountEligibility = detail.instrument.accountEligibility;
        inst.spec = detail.instrument.spec;
        if (detail.quote) {
          this.marketFeed.upsertQuote(req.environment, detail.quote);
        }
      } catch {
        // Use latest cached broker quote if REST detail temporarily unavailable
      }
    }

    const quote = inst ? this.marketFeed.getQuote(req.environment, inst.brokerEpic) : undefined;
    const policy = state.riskPolicy[req.environment];

    // 0. Automated Trading Policy & Owner Automated Universe check for non-manual origins
    if (req.origin !== 'MANUAL') {
      if (!policy.allowAutomatedTrading) {
        checks.push({
          code: 'AUTOMATED_TRADING_DISABLED',
          label: 'Automated Trading Policy',
          status: 'FAIL',
          detail: `${req.environment} Risk Policy has allowAutomatedTrading disabled`,
        });
        reasons.push(`Automated trading disabled in ${req.environment} policy`);
      }

      const allowedUniverse = state.atieConfig?.automatedEpicsByEnv?.[req.environment] ?? [];
      const epicCode = inst?.brokerEpic?.toUpperCase() ?? '';
      if (allowedUniverse.length === 0) {
        checks.push({
          code: 'AUTOMATED_UNIVERSE_EMPTY',
          label: 'Owner Automated Universe',
          status: 'FAIL',
          detail: `Owner Automated Universe for ${req.environment} is empty — automated new entries are paused until instruments are selected`,
        });
        reasons.push(`Owner Automated Universe for ${req.environment} is empty`);
      } else if (!epicCode || !allowedUniverse.includes(epicCode)) {
        checks.push({
          code: 'AUTOMATED_UNIVERSE_BLOCKED',
          label: 'Owner Automated Universe',
          status: 'FAIL',
          detail: `${epicCode || req.instrumentId} is not in the Owner Automated Universe for ${req.environment}`,
        });
        reasons.push(`${epicCode || req.instrumentId} not in ${req.environment} Automated Universe`);
      } else {
        checks.push({
          code: 'AUTOMATED_UNIVERSE_OK',
          label: 'Owner Automated Universe',
          status: 'PASS',
          detail: `${epicCode} authorized in ${req.environment} Automated Universe`,
        });
      }
    }

    // 1. Execution session & Environment / Live Arming check
    if (!account) {
      checks.push({
        code: 'ENV_ACCOUNT_MISMATCH',
        label: 'Environment & Account Binding',
        status: 'FAIL',
        detail: `Account ${req.accountId} not bound to ${req.environment}`,
      });
      reasons.push('Account/environment mismatch');
    } else if (!adapter.hasActiveSession(req.environment) || !account.connected) {
      checks.push({
        code: 'BROKER_SESSION_REQUIRED',
        label: 'Capital.com Session',
        status: 'FAIL',
        detail: `Authenticate Capital.com ${req.environment} credentials in API Vault before submitting real orders`,
      });
      reasons.push(`${req.environment} session disconnected`);
    } else if (req.environment === 'LIVE' && !account.liveArmed) {
      checks.push({
        code: 'LIVE_DISARMED',
        label: 'Live Execution Arming',
        status: 'FAIL',
        detail: 'Live writer is DISARMED; arm in Environment Selector after verifying readiness checks',
      });
      reasons.push('Live execution disarmed');
    } else {
      checks.push({
        code: 'ENV_ACCOUNT_OK',
        label: 'Execution Session & Binding',
        status: 'PASS',
        detail: `${req.environment} · ${account.accountName} (${account.currency}) ready`,
      });
    }

    // 2. Emergency control & high-impact news blackout check
    const emergency = state.emergency;
    const blockedByEmergency =
      emergency.globalNewEntriesBlocked ||
      (req.environment === 'DEMO' && emergency.demoNewEntriesBlocked) ||
      (req.environment === 'LIVE' && emergency.liveNewEntriesBlocked) ||
      (inst && emergency.blockedEpics.includes(inst.brokerEpic)) ||
      (req.strategyId && emergency.blockedStrategyIds.includes(req.strategyId));

    if (blockedByEmergency) {
      checks.push({
        code: 'EMERGENCY_BLOCK',
        label: 'Emergency Control Plane',
        status: 'FAIL',
        detail: emergency.reason ?? 'New entries blocked by Emergency Controls',
      });
      reasons.push('Blocked by Emergency Controls');
    } else {
      checks.push({
        code: 'EMERGENCY_CLEAR',
        label: 'Emergency Control Plane',
        status: 'PASS',
        detail: 'No active entry halt on environment or instrument',
      });
    }

    if (policy.blockDuringHighImpactNews && inst) {
      const nowMs = Date.now();
      const blackoutMs = 30 * 60_000;
      const blockingEvent = state.economicCalendar.find((ev) => {
        if (ev.impact !== 'HIGH') return false;
        const evMs = Date.parse(ev.scheduledAt);
        if (!Number.isFinite(evMs) || Math.abs(evMs - nowMs) > blackoutMs) return false;
        const matchesEpic = ev.affectedEpics.includes(inst.brokerEpic);
        const matchesCurrency =
          ev.currency === inst.baseCurrency || ev.currency === inst.quoteCurrency;
        return matchesEpic || matchesCurrency;
      });
      if (blockingEvent) {
        checks.push({
          code: 'HIGH_IMPACT_NEWS_BLACKOUT',
          label: 'Economic News Blackout',
          status: 'FAIL',
          detail: `High-impact event "${blockingEvent.title}" (${blockingEvent.currency}) within ±30m blackout window`,
        });
        reasons.push(`High-impact news blackout: ${blockingEvent.title}`);
      }
    }

    // 3. Instrument & Market status
    if (!inst) {
      checks.push({
        code: 'INSTRUMENT_MISSING',
        label: 'Instrument Specification',
        status: 'FAIL',
        detail: 'CFD instrument not found in Capital.com markets',
      });
      reasons.push('Instrument missing');
    } else if (inst.marketStatus !== 'TRADEABLE') {
      checks.push({
        code: 'MARKET_NOT_TRADEABLE',
        label: 'Broker Dealing Status',
        status: 'FAIL',
        detail: `${inst.brokerEpic} status on Capital.com is ${inst.marketStatus}`,
      });
      reasons.push(`Market status ${inst.marketStatus}`);
    } else {
      checks.push({
        code: 'INSTRUMENT_OK',
        label: 'Instrument & Market Status',
        status: 'PASS',
        detail: `${inst.brokerEpic} (${inst.spec.specVersion}) TRADEABLE`,
      });
    }

    // 4. Quote freshness (both local ingestedAt and broker-source timestamp) & side pricing
    const ingestedAgeMs = quote ? Date.now() - Date.parse(quote.ingestedAt) : Infinity;
    const brokerTsMs = quote ? Date.parse(quote.timestamp) : NaN;
    const brokerAgeMs = Number.isFinite(brokerTsMs) ? Date.now() - brokerTsMs : Infinity;
    const quoteAgeMs = Math.max(
      Number.isFinite(ingestedAgeMs) ? ingestedAgeMs : Infinity,
      brokerAgeMs
    );
    const effectiveMaxQuoteAgeMs =
      typeof req.strictMaxQuoteAgeMs === 'number' && req.strictMaxQuoteAgeMs > 0
        ? req.strictMaxQuoteAgeMs
        : req.origin === 'AI_AGENT'
        ? Math.min(policy.maxQuoteAgeMs, 2000)
        : policy.maxQuoteAgeMs;
    if (!quote || quote.quality !== 'VALID' || quoteAgeMs > effectiveMaxQuoteAgeMs) {
      checks.push({
        code: 'QUOTE_STALE_OR_UNKNOWN',
        label: 'Market Data Freshness',
        status: 'FAIL',
        detail: `Capital.com quote ${quote?.quality ?? 'UNAVAILABLE'} (age ${
          Number.isFinite(quoteAgeMs) ? `${quoteAgeMs}ms` : 'N/A'
        } > max ${effectiveMaxQuoteAgeMs}ms)`,
      });
      reasons.push('Stale or unavailable Capital.com quote');
    } else {
      checks.push({
        code: 'QUOTE_VALID',
        label: 'Market Data Freshness',
        status: 'PASS',
        detail: `Bid ${quote.bid} / Ask ${quote.ask} · ${quoteAgeMs}ms old (${quote.source})`,
      });
    }

    const executablePrice =
      req.orderType === 'MARKET'
        ? req.direction === 'BUY'
          ? quote?.ask ?? 0
          : quote?.bid ?? 0
        : req.limitOrStopPrice ?? (req.direction === 'BUY' ? quote?.ask ?? 0 : quote?.bid ?? 0);

    // 5. Size & dealing increment validation
    const size = Number(req.requestedSize);
    if (inst) {
      if (!Number.isFinite(size) || size < inst.spec.minDealSize || size > inst.spec.maxDealSize) {
        checks.push({
          code: 'SIZE_OUT_OF_BOUNDS',
          label: 'Broker Dealing Size Bounds',
          status: 'FAIL',
          detail: `Requested ${size} outside Capital.com [${inst.spec.minDealSize}, ${inst.spec.maxDealSize}]`,
        });
        reasons.push('Order size outside broker bounds');
      } else {
        checks.push({
          code: 'SIZE_BOUNDS_OK',
          label: 'Broker Dealing Size Bounds',
          status: 'PASS',
          detail: `${size} units within [${inst.spec.minDealSize}, ${inst.spec.maxDealSize}]`,
        });
      }
    }

    // 6. Stop-loss requirement & minimum stop distance
    let stopDistance = 0;
    if (
      policy.requireStopLoss &&
      (req.stopLoss === undefined || req.stopLoss === null || !Number.isFinite(req.stopLoss))
    ) {
      checks.push({
        code: 'STOP_LOSS_REQUIRED',
        label: 'Stop-Loss Guardrail',
        status: 'FAIL',
        detail: 'Central Risk Policy requires an explicit stop-loss on every entry',
      });
      reasons.push('Stop-loss required by policy');
    } else if (inst && executablePrice > 0 && req.stopLoss !== undefined && req.stopLoss !== null) {
      const validSide =
        req.direction === 'BUY' ? req.stopLoss < executablePrice : req.stopLoss > executablePrice;
      stopDistance = Math.abs(executablePrice - req.stopLoss);
      const minStopDist = executablePrice * (inst.spec.minStopDistancePct / 100);
      if (!validSide) {
        checks.push({
          code: 'STOP_LOSS_WRONG_SIDE',
          label: 'Stop-Loss Guardrail',
          status: 'FAIL',
          detail: `${req.direction} stop-loss (${req.stopLoss}) must be ${
            req.direction === 'BUY' ? 'below' : 'above'
          } entry (${executablePrice})`,
        });
        reasons.push('Stop-loss on wrong side of entry price');
      } else if (stopDistance < minStopDist) {
        checks.push({
          code: 'STOP_TOO_CLOSE',
          label: 'Stop-Loss Guardrail',
          status: 'FAIL',
          detail: `Stop distance ${stopDistance.toFixed(4)} below broker minimum ${minStopDist.toFixed(4)}`,
        });
        reasons.push('Stop distance below broker minimum');
      } else {
        checks.push({
          code: 'STOP_LOSS_OK',
          label: 'Stop-Loss Guardrail',
          status: 'PASS',
          detail: `Stop at ${req.stopLoss} (distance ${stopDistance.toFixed(4)})`,
        });
      }
    }

    // 7. Financial calculations: strict FX-converted notional, policy/broker leverage cap, margin, worst-case risk
    const contractSize = inst?.spec.contractSize ?? 1;
    const envQuotes = this.marketFeed.getAllQuotes(req.environment);
    const fxResolution = resolveQuoteToAccountRateStrict(
      inst?.quoteCurrency ?? 'USD',
      account?.currency ?? 'USD',
      envQuotes,
      policy.maxQuoteAgeMs
    );
    if (fxResolution.status !== 'AVAILABLE' || fxResolution.rate === null) {
      checks.push({
        code: 'FX_RATE_UNAVAILABLE',
        label: 'FX Currency Conversion',
        status: 'FAIL',
        detail: fxResolution.reason,
      });
      reasons.push(fxResolution.reason);
    } else if ((inst?.quoteCurrency ?? 'USD').toUpperCase() !== (account?.currency ?? 'USD').toUpperCase()) {
      checks.push({
        code: 'FX_RATE_OK',
        label: 'FX Currency Conversion',
        status: 'PASS',
        detail: `${fxResolution.reason} (${fxResolution.rate.toFixed(6)})`,
      });
    }
    const quoteToAccountRate = fxResolution.rate ?? 1;
    const levInfo = inst
      ? resolveInstrumentLeverage(inst, state.leverageMargin)
      : {
          brokerLeverageMax: 200,
          brokerMarginFactor: 0.005,
          policyLeverageCap: Math.max(1, Number(state.leverageMargin?.preferredLeverageCap || 200)),
          effectiveLeverage: Math.max(1, Number(state.leverageMargin?.preferredLeverageCap || 200)),
          effectiveMarginFactor: 1 / Math.max(1, Number(state.leverageMargin?.preferredLeverageCap || 200)),
        };
    const {
      brokerLeverageMax,
      brokerMarginFactor,
      policyLeverageCap,
      effectiveLeverage,
      effectiveMarginFactor,
    } = levInfo;
    const brokerMarginPct = Number((brokerMarginFactor * 100).toFixed(4));

    const estimatedNotional = executablePrice * size * contractSize * quoteToAccountRate;
    const brokerEstimatedMargin = estimatedNotional * brokerMarginFactor;
    const estimatedMargin = estimatedNotional * effectiveMarginFactor;
    const estimatedSpreadCost = (quote?.spread ?? 0) * size * contractSize * quoteToAccountRate;
    // For MARKET orders, executablePrice is already on the entry side (ask for BUY, bid for SELL),
    // so stopDistance = |executablePrice - stopLoss| already embeds the entry-to-exit spread.
    const spreadAllowance =
      req.orderType !== 'MARKET' && state.positionSizing.includeEstimatedCosts
        ? estimatedSpreadCost
        : 0;
    const worstCaseRiskCash =
      stopDistance > 0
        ? stopDistance * size * contractSize * quoteToAccountRate + spreadAllowance
        : estimatedMargin;
    const equity = account && account.equity > 0 ? account.equity : 0;
    const worstCaseRiskPct = equity > 0 ? (worstCaseRiskCash / equity) * 100 : 100;

    if (inst) {
      const effectiveUsedMarginPct = Number((effectiveMarginFactor * 100).toFixed(2));
      if (policyLeverageCap < brokerLeverageMax) {
        checks.push({
          code: 'LEVERAGE_CAP_CHECK',
          label: 'Leverage Cap Policy',
          status: 'PASS',
          detail: `Policy cap ${policyLeverageCap}x tightens broker max ${brokerLeverageMax}x -> ${effectiveUsedMarginPct}% margin ($${estimatedMargin.toFixed(2)} vs broker $${brokerEstimatedMargin.toFixed(2)})`,
        });
      } else if (state.leverageMargin?.respectBrokerMaxLeverage === false && policyLeverageCap > brokerLeverageMax) {
        checks.push({
          code: 'LEVERAGE_CAP_CHECK',
          label: 'Leverage Cap Policy',
          status: 'WARN',
          detail: `Preferred ${policyLeverageCap}x exceeds Capital.com max ${brokerLeverageMax}x; broker margin floor ${brokerMarginPct}% ($${brokerEstimatedMargin.toFixed(2)}) enforced`,
        });
      } else {
        checks.push({
          code: 'LEVERAGE_CAP_CHECK',
          label: 'Leverage Cap Policy',
          status: 'PASS',
          detail: `Effective ${effectiveLeverage}x (Broker max ${brokerLeverageMax}x · Margin ${effectiveUsedMarginPct}%)`,
        });
      }
    }

    // Enforce LIVE safety multiplier on maximum allowed per-trade risk
    const effectiveMaxRiskPerTradePct =
      req.environment === 'LIVE'
        ? Number((policy.maxRiskPerTradePct * Math.min(1, Math.max(0.1, policy.liveSafetyCapMultiplier || 1))).toFixed(3))
        : policy.maxRiskPerTradePct;

    // Pre-compute open portfolio notional & asset-class margin on target account/sub-account
    // so recommendedSize respects ALL deterministic ceilings (per-trade risk, exposure, margin reserve, asset-class budget).
    const envAcc = state.accounts.find((a) => a.environment === req.environment);
    const hasMultiSubs = (envAcc?.subAccounts?.length ?? 0) > 1;
    const openPositionsEnv = account
      ? state.positions.filter(
          (p) =>
            p.environment === req.environment &&
            p.status === 'OPEN' &&
            (!hasMultiSubs || p.accountId === account.accountId)
        )
      : [];
    let existingOpenNotional = 0;
    for (const p of openPositionsEnv) {
      const pInst = state.instruments.find((i) => i.brokerEpic === p.brokerEpic);
      const pRate = getQuoteToAccountRate(pInst?.quoteCurrency ?? 'USD', account?.currency ?? 'USD', envQuotes);
      const pContract = pInst?.spec.contractSize ?? 1;
      existingOpenNotional += (p.currentBid || p.entryPrice) * p.size * pContract * pRate;
    }
    const totalOpenMargin = openPositionsEnv.reduce(
      (acc, p) => acc + Math.max(0, p.marginUsed),
      0
    );
    const classUsedMargin =
      inst && account
        ? openPositionsEnv
            .filter((p) => {
              const pInst = state.instruments.find((i) => i.brokerEpic === p.brokerEpic);
              return (
                pInst &&
                getAssetClassAllocationBucket(pInst.assetClass) ===
                  getAssetClassAllocationBucket(inst.assetClass)
              );
            })
            .reduce((acc, p) => acc + Math.max(0, p.marginUsed), 0)
        : 0;
    const allocCheck = inst
      ? resolveEffectiveAllocationLimit(inst.assetClass, state.capitalAllocation)
      : { mode: 'FLEXIBLE_POOL' as const, limitPct: 100 };
    const existingAllocMargin =
      allocCheck.mode === 'FLEXIBLE_POOL' ? totalOpenMargin : classUsedMargin;
    const budgetPct = allocCheck.limitPct;

    let recommendedSize = size;
    let sizingDiagnostics: RiskSizingDiagnostics | undefined;
    if (inst && account && account.equity > 0 && executablePrice > 0) {
      const sizingResult = computeMaxCompliantOrderSize({
        equity: account.equity,
        availableMargin: account.connected ? account.availableMargin : account.equity,
        usedMargin: account.connected ? Math.max(0, account.usedMargin) : 0,
        executablePrice,
        contractSize,
        quoteToAccountRate,
        stopDistance,
        spreadPerUnit: quote?.spread ?? 0,
        includeSpreadInRisk: req.orderType !== 'MARKET' && state.positionSizing.includeEstimatedCosts,
        effectiveMaxRiskPerTradePct,
        effectiveMarginFactor,
        maxPortfolioExposurePct: policy.maxPortfolioExposurePct,
        marginReserveMinPct: policy.marginReserveMinPct,
        existingOpenNotional,
        assetClassBudgetPct: budgetPct,
        existingClassMargin: existingAllocMargin,
        sizeIncrement: inst.spec.sizeIncrement || inst.spec.minDealSize || 0.01,
        maxDealSize: inst.spec.maxDealSize,
      });
      recommendedSize = sizingResult.recommendedSize;
      sizingDiagnostics = computeSmallAccountSizingDiagnostics({
        equity: account.equity,
        executablePrice,
        contractSize,
        quoteToAccountRate,
        stopDistance,
        spreadPerUnit: quote?.spread ?? 0,
        includeSpreadInRisk: req.orderType !== 'MARKET' && state.positionSizing.includeEstimatedCosts,
        effectiveMaxRiskPerTradePct,
        effectiveMarginFactor,
        maxPortfolioExposurePct: policy.maxPortfolioExposurePct,
        marginReserveMinPct: policy.marginReserveMinPct,
        assetClassBudgetPct: budgetPct,
        minDealSize: inst.spec.minDealSize || 0.01,
        sizeIncrement: inst.spec.sizeIncrement || inst.spec.minDealSize || 0.01,
        sizingResult,
      });
    }

    if (account && account.equity > 0 && worstCaseRiskPct > effectiveMaxRiskPerTradePct) {
      checks.push({
        code: 'PER_TRADE_RISK_EXCEEDED',
        label: 'Per-Trade Risk Cap',
        status: 'FAIL',
        detail: `Estimated risk ${worstCaseRiskPct.toFixed(2)}% ($${worstCaseRiskCash.toFixed(
          2
        )}) exceeds ${effectiveMaxRiskPerTradePct}% cap${req.environment === 'LIVE' ? ` (safety mult ${policy.liveSafetyCapMultiplier}x)` : ''} (max compliant size: ${recommendedSize})`,
      });
      reasons.push(`Risk ${worstCaseRiskPct.toFixed(2)}% exceeds ${effectiveMaxRiskPerTradePct}% cap`);
    } else if (account && account.equity > 0) {
      checks.push({
        code: 'PER_TRADE_RISK_OK',
        label: 'Per-Trade Risk Cap',
        status: 'PASS',
        detail: `${worstCaseRiskPct.toFixed(2)}% ($${worstCaseRiskCash.toFixed(2)}) within ${
          effectiveMaxRiskPerTradePct
        }% cap`,
      });
    }

    // 8. Margin reserve, Portfolio Exposure, Asset-Class Budget, Daily/Weekly Loss Caps, Drawdown & Concurrent positions
    if (account && account.connected) {
      const currentUsedMargin = Math.max(0, account.usedMargin);
      const postUsedMargin = currentUsedMargin + estimatedMargin;
      const postMarginReservePct =
        account.equity > 0 ? ((account.equity - postUsedMargin) / account.equity) * 100 : 0;
      if (
        estimatedMargin > account.availableMargin ||
        postMarginReservePct < policy.marginReserveMinPct
      ) {
        checks.push({
          code: 'MARGIN_RESERVE_BREACH',
          label: 'Margin Reserve & Utilization',
          status: 'FAIL',
          detail:
            estimatedMargin > account.availableMargin
              ? `Est. margin $${estimatedMargin.toFixed(2)} exceeds available margin $${account.availableMargin.toFixed(2)} (max compliant size: ${recommendedSize})`
              : `Post-trade margin reserve ${postMarginReservePct.toFixed(
                  1
                )}% below minimum ${policy.marginReserveMinPct}% (est. margin $${estimatedMargin.toFixed(2)}; max compliant size: ${recommendedSize})`,
        });
        reasons.push('Insufficient margin reserve');
      } else {
        checks.push({
          code: 'MARGIN_RESERVE_OK',
          label: 'Margin Reserve & Utilization',
          status: 'PASS',
          detail: `Est. margin $${estimatedMargin.toFixed(2)} · post-trade reserve ${postMarginReservePct.toFixed(
            1
          )}% (min ${policy.marginReserveMinPct}%)`,
        });
      }

      // 8b. Portfolio Exposure Cap (scoped to target account / sub-account)
      const postNotionalExposurePct =
        account.equity > 0
          ? ((existingOpenNotional + estimatedNotional) / account.equity) * 100
          : 0;
      if (account.equity > 0 && postNotionalExposurePct > policy.maxPortfolioExposurePct) {
        checks.push({
          code: 'PORTFOLIO_EXPOSURE_EXCEEDED',
          label: 'Portfolio Exposure Ceiling',
          status: 'FAIL',
          detail: `Aggregate notional exposure ${postNotionalExposurePct.toFixed(1)}% exceeds ${policy.maxPortfolioExposurePct}% policy cap (max compliant size: ${recommendedSize})`,
        });
        reasons.push('Max portfolio exposure exceeded');
      } else {
        checks.push({
          code: 'PORTFOLIO_EXPOSURE_OK',
          label: 'Portfolio Exposure Ceiling',
          status: 'PASS',
          detail: `Aggregate notional ${postNotionalExposurePct.toFixed(1)}% within ${policy.maxPortfolioExposurePct}% cap`,
        });
      }

      // 8c. Capital Allocation Pool / Asset-Class Budget
      if (inst && account.equity > 0) {
        const postAllocMarginPct = ((existingAllocMargin + estimatedMargin) / account.equity) * 100;
        const isFlexiblePool = allocCheck.mode === 'FLEXIBLE_POOL';
        if (postAllocMarginPct > budgetPct) {
          checks.push({
            code: 'CAPITAL_ALLOCATION_EXCEEDED',
            label: isFlexiblePool ? 'Deployable Capital Pool' : 'Asset-Class Capital Budget',
            status: 'FAIL',
            detail: isFlexiblePool
              ? `Deployed margin ${postAllocMarginPct.toFixed(1)}% exceeds ${budgetPct}% flexible pool (${state.capitalAllocation.reserveCashPct}% reserve cash) (max compliant size: ${recommendedSize})`
              : `${inst.assetClass} margin allocation ${postAllocMarginPct.toFixed(1)}% exceeds ${budgetPct}% Capital Allocation budget (max compliant size: ${recommendedSize})`,
          });
          reasons.push(
            isFlexiblePool
              ? 'Deployable capital pool exceeded'
              : `${inst.assetClass} capital allocation budget exceeded`
          );
        } else {
          checks.push({
            code: 'CAPITAL_ALLOCATION_OK',
            label: isFlexiblePool ? 'Deployable Capital Pool' : 'Asset-Class Capital Budget',
            status: 'PASS',
            detail: isFlexiblePool
              ? `Deployed margin ${postAllocMarginPct.toFixed(1)}% within ${budgetPct}% flexible pool (${state.capitalAllocation.reserveCashPct}% reserve)`
              : `${inst.assetClass} margin ${postAllocMarginPct.toFixed(1)}% within ${budgetPct}% budget`,
          });
        }
      }

      const openCount = openPositionsEnv.length;
      if (openCount >= policy.maxConcurrentPositions) {
        checks.push({
          code: 'MAX_POSITIONS_REACHED',
          label: 'Concurrent Position Limit',
          status: 'FAIL',
          detail: `${openCount}/${policy.maxConcurrentPositions} positions already open`,
        });
        reasons.push('Max concurrent positions reached');
      } else {
        checks.push({
          code: 'MAX_POSITIONS_OK',
          label: 'Concurrent Position Limit',
          status: 'PASS',
          detail: `${openCount}/${policy.maxConcurrentPositions} open positions`,
        });
      }

      // 8d. Daily & Weekly Loss Caps
      const { dailyLossPct, weeklyLossPct } = this.computeRealizedLossPcts(req.environment, account);
      if (dailyLossPct >= policy.dailyLossCapPct) {
        checks.push({
          code: 'DAILY_LOSS_CAP_BREACH',
          label: 'Daily Loss Circuit Breaker',
          status: 'FAIL',
          detail: `Daily loss ${dailyLossPct.toFixed(2)}% reached ${policy.dailyLossCapPct}% policy ceiling`,
        });
        reasons.push('Daily loss cap reached');
      } else {
        checks.push({
          code: 'DAILY_LOSS_OK',
          label: 'Daily Loss Circuit Breaker',
          status: 'PASS',
          detail: `Daily loss ${dailyLossPct.toFixed(2)}% within ${policy.dailyLossCapPct}% ceiling`,
        });
      }

      if (weeklyLossPct >= policy.weeklyLossCapPct) {
        checks.push({
          code: 'WEEKLY_LOSS_CAP_BREACH',
          label: 'Weekly Loss Circuit Breaker',
          status: 'FAIL',
          detail: `Weekly 7-day loss ${weeklyLossPct.toFixed(2)}% reached ${policy.weeklyLossCapPct}% policy ceiling`,
        });
        reasons.push('Weekly loss cap reached');
      } else {
        checks.push({
          code: 'WEEKLY_LOSS_OK',
          label: 'Weekly Loss Circuit Breaker',
          status: 'PASS',
          detail: `Weekly loss ${weeklyLossPct.toFixed(2)}% within ${policy.weeklyLossCapPct}% ceiling`,
        });
      }

      const drawdownPct =
        account.peakEquity > 0
          ? Math.max(0, ((account.peakEquity - account.equity) / account.peakEquity) * 100)
          : 0;
      if (drawdownPct >= policy.maxDrawdownPct) {
        checks.push({
          code: 'DRAWDOWN_CAP',
          label: 'Drawdown Circuit Breaker',
          status: 'FAIL',
          detail: `Drawdown ${drawdownPct.toFixed(2)}% breached ${policy.maxDrawdownPct}% policy cap`,
        });
        reasons.push('Drawdown limit breached');
      } else {
        checks.push({
          code: 'DRAWDOWN_OK',
          label: 'Drawdown Circuit Breaker',
          status: 'PASS',
          detail: `Drawdown ${drawdownPct.toFixed(2)}% within ${policy.maxDrawdownPct}% limit`,
        });
      }
    }

    // 9. Order rate limit
    const oneMinAgo = Date.now() - 60_000;
    this.recentOrderTimestamps = this.recentOrderTimestamps.filter((ts) => ts >= oneMinAgo);
    if (this.recentOrderTimestamps.length >= policy.maxOrdersPerMinute) {
      checks.push({
        code: 'ORDER_RATE_LIMIT',
        label: 'Order Rate Limiter',
        status: 'FAIL',
        detail: `${this.recentOrderTimestamps.length}/${policy.maxOrdersPerMinute} orders in last 60s`,
      });
      reasons.push('Order rate limit exceeded');
    }

    const approved = reasons.length === 0 && Boolean(account && inst && quote);

    return {
      approvalId: null,
      decision: approved ? 'APPROVE' : 'REJECT',
      expiresAt: null,
      environment: req.environment,
      accountId: req.accountId,
      instrumentId: req.instrumentId,
      specVersion: inst?.spec.specVersion ?? 'UNKNOWN',
      quoteId: quote?.quoteId ?? 'UNAVAILABLE',
      quoteAgeMs: Number.isFinite(quoteAgeMs) ? Math.round(quoteAgeMs) : -1,
      executablePrice: Number(
        executablePrice.toFixed(
          Math.abs(executablePrice) < 0.05 ? 7 : Math.abs(executablePrice) < 5 ? 5 : 4
        )
      ),
      estimatedNotional: Number(estimatedNotional.toFixed(2)),
      estimatedMargin: Number(estimatedMargin.toFixed(2)),
      brokerEstimatedMargin: Number(brokerEstimatedMargin.toFixed(2)),
      brokerLeverageMax: Number(brokerLeverageMax.toFixed(2)),
      policyLeverageCap,
      effectiveLeverage: Number(effectiveLeverage.toFixed(2)),
      estimatedSpreadCost: Number(estimatedSpreadCost.toFixed(2)),
      worstCaseRiskCash: Number(worstCaseRiskCash.toFixed(2)),
      worstCaseRiskPct: Number(worstCaseRiskPct.toFixed(2)),
      recommendedSize,
      quoteToAccountRate: Number(quoteToAccountRate.toFixed(6)),
      sizingDiagnostics,
      checks,
      reasons,
    };
  }

  private getAssetClassBudgetPct(cls: AssetClass): number {
    return resolveEffectiveAllocationLimit(cls, this.store.state.capitalAllocation).limitPct;
  }

  private computeRealizedLossPcts(
    environment: BrokerEnvironment,
    account: { accountId: string; equity: number; balance: number; realizedPnlToday: number }
  ): { dailyLossPct: number; weeklyLossPct: number } {
    const baseEq = account.balance > 0 ? account.balance : account.equity;
    if (baseEq <= 0) return { dailyLossPct: 0, weeklyLossPct: 0 };

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const ledgerWindow = computeLedgerTradingPnlInWindow(
      this.store.state,
      environment,
      account.accountId,
      { nowIso }
    );
    if (ledgerWindow.hasLedgerEntries) {
      const effectiveTodayPnl =
        environment === 'PAPER'
          ? ledgerWindow.todayTradingPnl
          : Math.min(account.realizedPnlToday, ledgerWindow.todayTradingPnl);
      return {
        dailyLossPct: Math.max(0, (-effectiveTodayPnl / baseEq) * 100),
        weeklyLossPct: Math.max(
          0,
          (-Math.min(effectiveTodayPnl, ledgerWindow.weeklyTradingPnl) / baseEq) * 100
        ),
      };
    }

    const todayPrefix = nowIso.slice(0, 10);
    const weekCutoffMs = nowMs - 7 * 86_400_000;
    const envAcc = this.store.state.accounts.find((a) => a.environment === environment);
    const hasMultiSubs = (envAcc?.subAccounts?.length ?? 0) > 1;

    const closedEnv = this.store.state.positions.filter(
      (p) =>
        p.environment === environment &&
        p.status === 'CLOSED' &&
        (!hasMultiSubs || p.accountId === account.accountId)
    );
    const closedTodayPnl = closedEnv
      .filter((p) => (p.closedAt ?? '').startsWith(todayPrefix))
      .reduce((a, p) => a + (p.realizedPnl ?? 0), 0);
    const effectiveTodayPnl = Math.min(account.realizedPnlToday, closedTodayPnl);

    const closedWeekPnl = closedEnv
      .filter((p) => {
        const ms = Date.parse(p.closedAt ?? '');
        return Number.isFinite(ms) && ms >= weekCutoffMs;
      })
      .reduce((a, p) => a + (p.realizedPnl ?? 0), 0);

    return {
      dailyLossPct: Math.max(0, (-effectiveTodayPnl / baseEq) * 100),
      weeklyLossPct: Math.max(0, (-Math.min(effectiveTodayPnl, closedWeekPnl) / baseEq) * 100),
    };
  }

  private markOutboxStatus(
    commandId: string,
    status: OutboxCommandRecord['status'],
    lastError: string | null
  ): void {
    const list = this.store.state.outboxCommands ?? [];
    for (const item of list) {
      if (item.commandId === commandId) {
        item.status = status;
        item.lastError = lastError;
        item.updatedAt = new Date().toISOString();
      }
    }
  }

  /**
   * Direct atomic order execution pipeline:
   * 1. Deduplicates via durable idempotency key.
   * 2. Re-evaluates full deterministic risk preflight against live current state.
   * 3. Persists SUBMISSION_PENDING OrderCommand + PENDING_DISPATCH Outbox record before network call.
   * 4. Submits to Paper or Capital.com adapter and tracks confirmation without ever conflating UNKNOWN with REJECTED.
   */
  public async submitDirectOrder(
    req: RiskPreflightRequest,
    actor: string,
    idempotencyKey?: string
  ): Promise<OrderCommand> {
    const state = this.store.state;
    const effIdempotencyKey = idempotencyKey ?? req.idempotencyKey;

    if (effIdempotencyKey) {
      const existingId =
        this.idempotencyRegistry.get(effIdempotencyKey) ??
        state.idempotencyRecords?.[effIdempotencyKey];
      if (existingId) {
        const priorCmd = state.orders.find((o) => o.commandId === existingId);
        if (priorCmd) return priorCmd;
      }
      const inFlight = this.inFlightOrderIdempotency.get(effIdempotencyKey);
      if (inFlight) {
        return await inFlight;
      }
    }

    const executeSubmission = async (): Promise<OrderCommand> => {
      const preflight = await this.evaluatePreflight(req);
      if (preflight.decision !== 'APPROVE') {
        throw new Error(preflight.reasons[0] || 'Central Risk Preflight rejected order');
      }

    const account = this.resolveTargetAccount(req.environment, req.accountId)!;
    const inst = state.instruments.find((i) => i.instrumentId === req.instrumentId)!;
    const policy = state.riskPolicy[req.environment];
    const adapter = this.getAdapter(req.environment);

    this.recentOrderTimestamps.push(Date.now());
    const nowIso = new Date().toISOString();
    const commandId = `cmd-${crypto.randomBytes(4).toString('hex')}`;
    const correlationId = `corr-${crypto.randomBytes(4).toString('hex')}`;
    const finalIdemKey = effIdempotencyKey ?? `idem-${commandId}`;
    this.idempotencyRegistry.set(finalIdemKey, commandId);
    if (!state.idempotencyRecords) state.idempotencyRecords = {};
    state.idempotencyRecords[finalIdemKey] = commandId;

    const roundedLimit = this.roundToTick(req.limitOrStopPrice, inst.spec.tickSize);
    const roundedStop = this.roundToTick(req.stopLoss, inst.spec.tickSize);
    const roundedTarget = this.roundToTick(req.takeProfit, inst.spec.tickSize);

    const command: OrderCommand = {
      commandId,
      correlationId,
      idempotencyKey: finalIdemKey,
      dealReference: null,
      dealId: null,
      environment: req.environment,
      accountId: req.accountId,
      accountName: account.accountName,
      instrumentId: req.instrumentId,
      brokerEpic: inst.brokerEpic,
      specVersion: inst.spec.specVersion,
      origin: req.origin,
      strategyId: req.strategyId ?? null,
      strategyVersion: req.strategyId
        ? state.strategies.find((s) => s.strategyId === req.strategyId)?.version ?? null
        : null,
      direction: req.direction,
      orderType: req.orderType,
      size: req.requestedSize,
      filledSize: 0,
      remainingSize: req.requestedSize,
      requestedPrice: preflight.executablePrice,
      executedPrice: null,
      stopLoss: roundedStop,
      takeProfit: roundedTarget,
      riskApprovalId: null,
      riskPolicyRevision: policy.revision,
      authorizationId: null,
      state: 'SUBMISSION_PENDING',
      rejectReason: null,
      brokerResponseSummary: `Risk preflight passed (${preflight.checks.length} checks); persisted to outbox before ${req.environment} submission`,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const outboxEntry: OutboxCommandRecord = {
      outboxId: `obx-${crypto.randomBytes(4).toString('hex')}`,
      commandId,
      idempotencyKey: finalIdemKey,
      environment: req.environment,
      accountId: req.accountId,
      operation: 'CREATE_ORDER',
      payload: {
        epic: inst.brokerEpic,
        direction: req.direction,
        size: req.requestedSize,
        orderType: req.orderType,
        level: roundedLimit,
        stopLevel: roundedStop,
        profitLevel: roundedTarget,
      },
      status: 'PENDING_DISPATCH',
      attempts: 0,
      lastError: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    state.orders.unshift(command);
    if (!state.outboxCommands) state.outboxCommands = [];
    state.outboxCommands.unshift(outboxEntry);
    if (state.outboxCommands.length > 250) state.outboxCommands.length = 250;
    this.store.save();

    try {
      outboxEntry.attempts += 1;
      outboxEntry.status = 'DISPATCHED';
      outboxEntry.updatedAt = new Date().toISOString();
      command.state = 'SUBMITTED';
      this.store.save();

      const submitRes = await adapter.submitOrder(
        req.environment,
        {
          epic: inst.brokerEpic,
          direction: req.direction,
          size: req.requestedSize,
          orderType: req.orderType,
          level: req.orderType === 'MARKET' ? undefined : roundedLimit ?? undefined,
          stopLevel: roundedStop,
          profitLevel: roundedTarget,
        },
        req.accountId
      );
      command.dealReference = submitRes.dealReference;
      const confirm = await adapter.getConfirmation(
        req.environment,
        submitRes.dealReference,
        4
      );

      if (confirm.dealStatus === 'ACCEPTED') {
        const positionDealId = confirm.affectedDeals?.[0]?.dealId ?? confirm.dealId ?? submitRes.dealReference;
        const confirmedSize = typeof confirm.size === 'number' && confirm.size > 0 ? confirm.size : req.requestedSize;
        command.dealId = positionDealId;
        command.executedPrice = confirm.level ?? preflight.executablePrice;
        if (confirmedSize < req.requestedSize) {
          command.filledSize = confirmedSize;
          command.remainingSize = Number((req.requestedSize - confirmedSize).toFixed(6));
          command.state = 'PARTIALLY_FILLED';
          command.brokerResponseSummary = `${req.environment} partial fill (${confirmedSize}/${req.requestedSize}) (${positionDealId})`;
        } else {
          command.filledSize = req.requestedSize;
          command.remainingSize = 0;
          command.state = req.orderType === 'MARKET' ? 'RECONCILED' : 'CONFIRMED';
          command.brokerResponseSummary = `${req.environment} deal confirmed (${positionDealId})`;
        }
        outboxEntry.status = 'CONFIRMED';
        outboxEntry.updatedAt = new Date().toISOString();
        try {
          await this.reconcileBrokerState(req.environment);
        } catch {
          // Broker deal already ACCEPTED; follow-up reconcile refreshes balances
        }
        const reconciledPos = state.positions.find(
          (p) => p.dealId === positionDealId && p.status === 'OPEN'
        );
        if (reconciledPos) {
          try {
            postOpenMarginEncumbranceBatch(state, {
              environment: req.environment,
              accountId: req.accountId,
              dealId: reconciledPos.dealId,
              positionId: reconciledPos.positionId,
              brokerEpic: inst.brokerEpic,
              marginUsd: reconciledPos.marginUsed,
              commissionUsd: reconciledPos.commissionPaid ?? 0,
              currency: account.currency,
            });
            const hasDossier = state.tradeDossiers?.some(
              (d) => d.positionId === reconciledPos.positionId || d.dealId === reconciledPos.dealId
            );
            if (!hasDossier && req.origin !== 'AI_AGENT') {
              createTradeDossier(state, {
                positionId: reconciledPos.positionId,
                dealId: reconciledPos.dealId,
                environment: req.environment,
                accountId: req.accountId,
                brokerEpic: inst.brokerEpic,
                direction: req.direction,
                origin: req.origin,
                skillId: req.strategyId ?? (req.origin === 'MANUAL' ? 'manual_ticket' : 'strategy'),
                requestedSize: confirmedSize,
                executedPrice: reconciledPos.entryPrice,
                stopLoss: reconciledPos.stopLoss,
                takeProfit: reconciledPos.takeProfit,
                entrySpreadPips: calculatePipsBetweenPrices(
                  inst.brokerEpic,
                  preflight.executablePrice,
                  preflight.executablePrice + (this.marketFeed.getQuote(req.environment, inst.brokerEpic)?.spread ?? 0),
                  'BUY'
                ),
                entryRationale: `${req.origin} execution via RiskWarden (${preflight.checks.length} checks PASS).`,
                riskChecksSummary: preflight.checks.map((c) => ({
                  name: c.label,
                  status: c.status,
                  detail: c.detail,
                })),
              });
            }
          } catch {
            // Non-fatal if GL batch/dossier already present
          }
        }
      } else if (confirm.dealStatus === 'REJECTED') {
        command.state = 'REJECTED';
        command.rejectReason = confirm.reason ?? confirm.status ?? 'Rejected by broker';
        command.brokerResponseSummary = `Broker rejected: ${command.rejectReason}`;
        outboxEntry.status = 'FAILED';
        outboxEntry.lastError = command.rejectReason;
        outboxEntry.updatedAt = new Date().toISOString();
      } else {
        // Pending or ambiguous dealStatus must remain UNKNOWN / RECONCILIATION_REQUIRED
        command.state = 'UNKNOWN';
        command.brokerResponseSummary = `Ambiguous confirmation status (${confirm.dealStatus || 'UNSPECIFIED'}); reconciliation required`;
        outboxEntry.status = 'RECONCILIATION_REQUIRED';
        outboxEntry.lastError = command.brokerResponseSummary;
        outboxEntry.updatedAt = new Date().toISOString();
        state.incidents.unshift({
          incidentId: `INC-${String(state.incidents.length + 1).padStart(3, '0')}`,
          severity: 'HIGH',
          status: 'OPEN',
          environment: req.environment,
          title: `Ambiguous Broker Confirmation (${command.commandId})`,
          summary: `Order ${command.direction} ${command.size} ${command.brokerEpic} returned status "${confirm.dealStatus || 'UNKNOWN'}"; held in UNKNOWN for reconciliation.`,
          blocksNewEntries: false,
          owner: actor,
          createdAt: new Date().toISOString(),
          resolvedAt: null,
        });
      }
    } catch (err) {
      command.state = 'UNKNOWN';
      command.brokerResponseSummary =
        err instanceof Error
          ? `${err.message} (reconcile required before any retry)`
          : 'Broker transport ambiguity; reconcile required';
      outboxEntry.status = 'RECONCILIATION_REQUIRED';
      outboxEntry.lastError = command.brokerResponseSummary;
      outboxEntry.updatedAt = new Date().toISOString();

      state.incidents.unshift({
        incidentId: `INC-${String(state.incidents.length + 1).padStart(3, '0')}`,
        severity: 'HIGH',
        status: 'OPEN',
        environment: req.environment,
        title: `Ambiguous Broker Response (${command.commandId})`,
        summary: `Order ${command.direction} ${command.size} ${command.brokerEpic} entered UNKNOWN; blind retry suppressed pending read-only /confirms reconciliation.`,
        blocksNewEntries: false,
        owner: actor,
        createdAt: new Date().toISOString(),
        resolvedAt: null,
      });

      try {
        await this.reconcileBrokerState(req.environment);
      } catch {
        // Retain UNKNOWN state safely if broker REST is temporarily unreachable
      }
    }

    command.updatedAt = new Date().toISOString();
    this.refreshAccountMarkToMarket();

    this.store.appendAudit({
      actor,
      domain: 'OMS',
      environment: req.environment,
      action: `ORDER_${command.state}`,
      correlationId,
      summary: `${command.direction} ${command.size} ${command.brokerEpic} -> ${command.state} (${
        command.dealId ?? command.dealReference ?? 'N/A'
      })`,
    });

    this.store.pushNotification({
      category: 'ORDER',
      severity:
        command.state === 'UNKNOWN' ? 'CRITICAL' : command.state === 'REJECTED' ? 'WARNING' : 'INFO',
      environment: req.environment,
      title: `Order ${command.state}: ${command.direction} ${command.brokerEpic}`,
      message: `${command.size} units @ ${command.executedPrice ?? command.requestedPrice} (${command.brokerResponseSummary})`,
    });

      this.store.save();
      return command;
    };

    const pending = executeSubmission();
    if (effIdempotencyKey) {
      this.inFlightOrderIdempotency.set(effIdempotencyKey, pending);
    }
    try {
      return await pending;
    } finally {
      if (effIdempotencyKey) {
        this.inFlightOrderIdempotency.delete(effIdempotencyKey);
      }
    }
  }

  public async reconcileUnknownOrder(commandId: string, actor: string): Promise<OrderCommand> {
    const cmd = this.store.state.orders.find((o) => o.commandId === commandId);
    if (!cmd) throw new Error('Order command not found');
    if (cmd.state !== 'UNKNOWN') return cmd;

    const adapter = this.getAdapter(cmd.environment);
    if (!adapter.hasActiveSession(cmd.environment)) {
      throw new Error(`${cmd.environment} session required to reconcile order`);
    }

    await this.reconcileBrokerState(cmd.environment);

    if (cmd.state === 'UNKNOWN' && cmd.dealReference) {
      const nowIso = new Date().toISOString();
      try {
        const confirm = await adapter.getConfirmation(
          cmd.environment,
          cmd.dealReference,
          2
        );
        if (confirm.dealStatus === 'ACCEPTED') {
          cmd.dealId = confirm.affectedDeals?.[0]?.dealId ?? confirm.dealId ?? cmd.dealReference;
          cmd.executedPrice = confirm.level ?? cmd.requestedPrice;
          cmd.state = cmd.orderType === 'MARKET' ? 'RECONCILED' : 'CONFIRMED';
          cmd.brokerResponseSummary = `Reconciled via GET /confirms/${cmd.dealReference}`;
          this.markOutboxStatus(cmd.commandId, 'CONFIRMED', null);
          this.resolveAmbiguousIncident(cmd.commandId, nowIso);
          await this.reconcileBrokerState(cmd.environment);
        } else if (confirm.dealStatus === 'REJECTED') {
          cmd.state = 'REJECTED';
          cmd.rejectReason = confirm.reason ?? 'Confirmed rejected by broker';
          cmd.brokerResponseSummary = `Reconciled as REJECTED via GET /confirms/${cmd.dealReference}`;
          this.markOutboxStatus(cmd.commandId, 'FAILED', cmd.rejectReason);
          this.resolveAmbiguousIncident(cmd.commandId, nowIso);
        } else {
          // Non-terminal / pending status stays UNKNOWN / RECONCILIATION_REQUIRED
          cmd.brokerResponseSummary = `Broker /confirms status remains "${confirm.dealStatus || 'PENDING'}"; awaiting final settlement`;
          this.markOutboxStatus(cmd.commandId, 'RECONCILIATION_REQUIRED', cmd.brokerResponseSummary);
        }
      } catch (err) {
        // Keep UNKNOWN rather than assuming REJECTED on confirmation failure
        cmd.brokerResponseSummary = `Confirmation lookup inconclusive (${
          err instanceof Error ? err.message : 'unavailable'
        }); retained in UNKNOWN for safety`;
        this.markOutboxStatus(cmd.commandId, 'RECONCILIATION_REQUIRED', cmd.brokerResponseSummary);
      }
      cmd.updatedAt = nowIso;
      this.store.appendAudit({
        actor,
        domain: 'OMS',
        environment: cmd.environment,
        action: `ORDER_RECONCILED_${cmd.state}`,
        correlationId: cmd.correlationId,
        summary: `${cmd.commandId} reconciliation status: ${cmd.state}`,
      });
      this.store.save();
    }

    return cmd;
  }

  /**
   * Risk-reducing close operation: precedes entry limits, enforces per-position concurrency locks
   * and durable idempotency, persists CLOSE_PENDING outbox state prior to adapter dispatch, and
   * never fabricates close prices or realized P&L when confirmation is pending/ambiguous/unavailable.
   */
  public async closePosition(
    positionId: string,
    actor: string,
    options?: { idempotencyKey?: string }
  ): Promise<Position> {
    const idempKey = options?.idempotencyKey;
    if (idempKey) {
      const existingRec = this.store.state.positionIdempotencyRecords?.[idempKey];
      if (existingRec) {
        const cachedPos = this.store.state.positions.find(
          (p) => p.positionId === existingRec.positionId
        );
        if (cachedPos) return cachedPos;
      }
      const inFlight = this.inFlightPositionIdempotency.get(idempKey);
      if (inFlight) return (await inFlight) as Position;
    }

    const run = async () =>
      this.withPositionLock(positionId, 'CLOSE_POSITION', () =>
        this.executeClosePositionUnlocked(positionId, actor, idempKey)
      );

    if (idempKey) {
      const p = run();
      this.inFlightPositionIdempotency.set(idempKey, p);
      try {
        return await p;
      } finally {
        this.inFlightPositionIdempotency.delete(idempKey);
      }
    }
    return run();
  }

  private async executeClosePositionUnlocked(
    positionId: string,
    actor: string,
    idempotencyKey?: string
  ): Promise<Position> {
    const pos = this.store.state.positions.find((p) => p.positionId === positionId);
    if (!pos) throw new Error('Position not found');
    if (pos.status === 'CLOSED') return pos;
    if (
      pos.reconciliationStatus === 'RECONCILIATION_REQUIRED' ||
      pos.reconciliationStatus === 'CLOSE_PENDING'
    ) {
      throw new Error(
        `Position ${pos.dealId} already has an unconfirmed close awaiting broker reconciliation`
      );
    }

    const adapter = this.getAdapter(pos.environment);
    if (!adapter.hasActiveSession(pos.environment)) {
      throw new Error(`${pos.environment} session inactive — cannot close position`);
    }

    const nowIso = new Date().toISOString();
    const outboxEntry: OutboxCommandRecord = {
      outboxId: `obx-${crypto.randomBytes(4).toString('hex')}`,
      commandId: `close-${pos.positionId}-${Date.now()}`,
      idempotencyKey: idempotencyKey ?? `close-${pos.positionId}-${pos.dealId}-${Date.now()}`,
      environment: pos.environment,
      accountId: pos.accountId,
      operation: 'CLOSE_POSITION',
      payload: { dealId: pos.dealId, epic: pos.brokerEpic, size: pos.size },
      status: 'PENDING_DISPATCH',
      attempts: 1,
      lastError: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    if (!this.store.state.outboxCommands) this.store.state.outboxCommands = [];
    this.store.state.outboxCommands.unshift(outboxEntry);
    pos.reconciliationStatus = 'CLOSE_PENDING';
    pos.pendingCloseOutboxId = outboxEntry.outboxId;
    this.store.save();

    outboxEntry.status = 'DISPATCHED';
    outboxEntry.updatedAt = new Date().toISOString();

    let dealRef: string | undefined;
    try {
      const res = await adapter.closePosition(pos.environment, pos.dealId, pos.accountId);
      dealRef = res.dealReference;
      if (dealRef) {
        outboxEntry.payload.dealReference = dealRef;
      }
    } catch (err) {
      outboxEntry.status = 'RECONCILIATION_REQUIRED';
      outboxEntry.lastError = err instanceof Error ? err.message : 'Close dispatch error';
      outboxEntry.updatedAt = new Date().toISOString();
      pos.reconciliationStatus = 'RECONCILIATION_REQUIRED';
      this.store.state.incidents.unshift({
        incidentId: `inc-${crypto.randomBytes(4).toString('hex')}`,
        severity: 'HIGH',
        status: 'OPEN',
        environment: pos.environment,
        title: `Close Dispatch Unconfirmed: ${pos.brokerEpic} (${pos.dealId})`,
        summary: `${outboxEntry.lastError}; position retained OPEN as RECONCILIATION_REQUIRED without fabricating close price`,
        blocksNewEntries: false,
        owner: actor,
        createdAt: new Date().toISOString(),
        resolvedAt: null,
      });
      this.store.save();
      throw err;
    }

    if (!dealRef) {
      outboxEntry.status = 'RECONCILIATION_REQUIRED';
      outboxEntry.lastError = 'Broker close response omitted dealReference; reconciliation required';
      outboxEntry.updatedAt = new Date().toISOString();
      pos.reconciliationStatus = 'RECONCILIATION_REQUIRED';
      this.store.state.incidents.unshift({
        incidentId: `inc-${crypto.randomBytes(4).toString('hex')}`,
        severity: 'HIGH',
        status: 'OPEN',
        environment: pos.environment,
        title: `Close Reconciliation Required: ${pos.brokerEpic} (${pos.dealId})`,
        summary: outboxEntry.lastError,
        blocksNewEntries: false,
        owner: actor,
        createdAt: new Date().toISOString(),
        resolvedAt: null,
      });
      this.store.save();
      return pos;
    }

    let confirm: { dealStatus?: string; level?: number; reason?: string; status?: string };
    try {
      confirm = await adapter.getConfirmation(pos.environment, dealRef, 4);
    } catch (err) {
      outboxEntry.status = 'RECONCILIATION_REQUIRED';
      outboxEntry.lastError =
        err instanceof Error ? err.message : 'Close confirmation lookup unavailable';
      outboxEntry.updatedAt = new Date().toISOString();
      pos.reconciliationStatus = 'RECONCILIATION_REQUIRED';
      this.store.state.incidents.unshift({
        incidentId: `inc-${crypto.randomBytes(4).toString('hex')}`,
        severity: 'HIGH',
        status: 'OPEN',
        environment: pos.environment,
        title: `Close Confirmation Pending: ${pos.brokerEpic} (${pos.dealId})`,
        summary: `Confirmation lookup inconclusive (${outboxEntry.lastError}); position preserved OPEN as RECONCILIATION_REQUIRED without fabricated close price`,
        blocksNewEntries: false,
        owner: actor,
        createdAt: new Date().toISOString(),
        resolvedAt: null,
      });
      this.store.appendAudit({
        actor,
        domain: 'OMS',
        environment: pos.environment,
        action: 'POSITION_CLOSE_RECONCILIATION_REQUIRED',
        correlationId: pos.dealId,
        summary: `Close confirmation inconclusive for ${pos.brokerEpic} (${dealRef}): ${outboxEntry.lastError}`,
      });
      this.store.save();
      return pos;
    }

    if (confirm.dealStatus === 'REJECTED') {
      const rejectMsg = confirm.reason ?? confirm.status ?? 'Broker rejected close request';
      outboxEntry.status = 'FAILED';
      outboxEntry.lastError = rejectMsg;
      outboxEntry.updatedAt = new Date().toISOString();
      pos.reconciliationStatus = 'CONFIRMED';
      pos.pendingCloseOutboxId = null;
      this.store.appendAudit({
        actor,
        domain: 'OMS',
        environment: pos.environment,
        action: 'POSITION_CLOSE_REJECTED',
        correlationId: pos.dealId,
        summary: `Close rejected for ${pos.brokerEpic} (${pos.dealId}): ${rejectMsg}`,
      });
      this.store.save();
      throw new Error(rejectMsg);
    }

    if (confirm.dealStatus !== 'ACCEPTED' || typeof confirm.level !== 'number' || !Number.isFinite(confirm.level)) {
      outboxEntry.status = 'RECONCILIATION_REQUIRED';
      outboxEntry.lastError =
        confirm.dealStatus !== 'ACCEPTED'
          ? `Non-terminal broker close confirmation status "${confirm.dealStatus || 'PENDING'}"`
          : 'Broker close ACCEPTED confirmation omitted executed fill level; awaiting reconciliation';
      outboxEntry.updatedAt = new Date().toISOString();
      pos.reconciliationStatus = 'RECONCILIATION_REQUIRED';
      this.store.state.incidents.unshift({
        incidentId: `inc-${crypto.randomBytes(4).toString('hex')}`,
        severity: 'HIGH',
        status: 'OPEN',
        environment: pos.environment,
        title: `Close Confirmation Pending: ${pos.brokerEpic} (${pos.dealId})`,
        summary: `${outboxEntry.lastError}; position retained OPEN until broker account reconciliation confirms settlement`,
        blocksNewEntries: false,
        owner: actor,
        createdAt: new Date().toISOString(),
        resolvedAt: null,
      });
      this.store.appendAudit({
        actor,
        domain: 'OMS',
        environment: pos.environment,
        action: 'POSITION_CLOSE_RECONCILIATION_REQUIRED',
        correlationId: pos.dealId,
        summary: `${pos.brokerEpic} (${pos.dealId}): ${outboxEntry.lastError}`,
      });
      this.store.save();
      return pos;
    }

    const closePrice = confirm.level;
    outboxEntry.status = 'CONFIRMED';
    outboxEntry.lastError = null;
    outboxEntry.updatedAt = new Date().toISOString();

    const inst = this.store.state.instruments.find((i) => i.brokerEpic === pos.brokerEpic);
    const contractSize = inst?.spec.contractSize ?? 1;
    const acc = this.resolveTargetAccount(pos.environment, pos.accountId);
    const envQuotes = this.marketFeed.getAllQuotes(pos.environment);
    const rate = getQuoteToAccountRate(
      inst?.quoteCurrency ?? acc?.currency ?? 'USD',
      acc?.currency ?? 'USD',
      envQuotes
    );
    const realizedLeg =
      (pos.direction === 'BUY'
        ? (closePrice - pos.entryPrice) * pos.size * contractSize
        : (pos.entryPrice - closePrice) * pos.size * contractSize) * rate;
    const totalRealized = Number((realizedLeg + (pos.realizedPartialPnl ?? 0)).toFixed(2));

    updatePositionExcursionTelemetry(pos, closePrice);
    pos.status = 'CLOSED';
    pos.reconciliationStatus = 'CONFIRMED';
    pos.pendingCloseOutboxId = null;
    pos.closePrice = closePrice;
    pos.realizedPnl = totalRealized;
    pos.unrealizedPnl = 0;
    pos.closedAt = new Date().toISOString();
    pos.lastReconciledAt = pos.closedAt;

    if (idempotencyKey) {
      if (!this.store.state.positionIdempotencyRecords) {
        this.store.state.positionIdempotencyRecords = {};
      }
      this.store.state.positionIdempotencyRecords[idempotencyKey] = {
        positionId: pos.positionId,
        operation: 'CLOSE',
        closedSize: pos.size,
        closedFull: true,
        resolvedAt: pos.closedAt,
      };
    }

    if (pos.environment !== 'PAPER') {
      appendLedgerTransaction(this.store.state, {
        externalRef: `oms-close-${pos.dealId}-${pos.closedAt}`,
        environment: pos.environment,
        accountId: pos.accountId,
        brokerEpic: pos.brokerEpic,
        dealId: pos.dealId,
        positionId: pos.positionId,
        type: 'TRADE_CLOSE',
        size: pos.size,
        price: closePrice,
        grossAmount: Number(realizedLeg.toFixed(2)),
        commission: 0,
        financing: 0,
        netAmount: Number(realizedLeg.toFixed(2)),
        currency: acc?.currency ?? 'USD',
        executedAt: pos.closedAt,
        source: 'CAPITAL_COM',
        note: `Provisional close ${pos.direction} ${pos.size} ${pos.brokerEpic} @ ${closePrice}`,
      });
    }

    try {
      postCloseSettlementBatch(this.store.state, {
        environment: pos.environment,
        accountId: pos.accountId,
        dealId: pos.dealId,
        positionId: pos.positionId,
        brokerEpic: pos.brokerEpic,
        releasedMarginUsd: pos.marginUsed,
        realizedPnlUsd: Number(realizedLeg.toFixed(2)),
        swapUsd: pos.financingCost ?? 0,
        commissionUsd: pos.commissionPaid ?? 0,
        currency: acc?.currency ?? 'USD',
        externalRefSuffix: 'oms-close',
      });
      const realizedPips = calculatePipsBetweenPrices(
        pos.brokerEpic,
        pos.entryPrice,
        closePrice,
        pos.direction
      );
      closeTradeDossier(this.store.state, {
        positionId: pos.positionId,
        realizedPnlUsd: totalRealized,
        realizedPips,
        closeReason: `${actor} Direct Close`,
      });
    } catch {
      // Non-fatal if GL batch already recorded
    }

    await this.reconcileBrokerState(pos.environment);

    this.store.appendAudit({
      actor,
      domain: 'OMS',
      environment: pos.environment,
      action: 'POSITION_CLOSED',
      correlationId: pos.dealId,
      summary: `Confirmed close ${pos.direction} ${pos.size} ${pos.brokerEpic} @ ${closePrice} on ${pos.environment} (Realized ${totalRealized >= 0 ? '+' : ''}$${totalRealized.toFixed(2)})`,
    });
    this.store.pushNotification({
      category: 'POSITION',
      severity: 'INFO',
      environment: pos.environment,
      title: `Position Closed: ${pos.brokerEpic}`,
      message: `Confirmed closed @ ${closePrice} on ${pos.environment}`,
    });
    this.store.save();
    return pos;
  }

  /**
   * Risk-reducing partial close operation: precedes new-entry limits, enforces per-position
   * locking & durable idempotency, requires terminal ACCEPTED broker confirmation, verifies
   * post-close netting size reduction (guarding against unintended hedging legs), and refuses
   * opposing market orders when hedgingMode is enabled.
   */
  public async partialClosePosition(
    positionId: string,
    options: {
      closeFraction?: number;
      closeSize?: number;
      allowFullFallback?: boolean;
      idempotencyKey?: string;
    },
    actor: string
  ): Promise<{ position: Position; closedSize: number; closedFull: boolean }> {
    const idempKey = options.idempotencyKey;
    if (idempKey) {
      const existingRec = this.store.state.positionIdempotencyRecords?.[idempKey];
      if (existingRec) {
        const cachedPos = this.store.state.positions.find(
          (p) => p.positionId === existingRec.positionId
        );
        if (cachedPos) {
          return {
            position: cachedPos,
            closedSize: existingRec.closedSize ?? 0,
            closedFull: Boolean(existingRec.closedFull || cachedPos.status === 'CLOSED'),
          };
        }
      }
      const inFlight = this.inFlightPositionIdempotency.get(idempKey);
      if (inFlight) {
        return (await inFlight) as { position: Position; closedSize: number; closedFull: boolean };
      }
    }

    const run = async () =>
      this.withPositionLock(positionId, 'PARTIAL_CLOSE', async () => {
        const pos = this.store.state.positions.find((p) => p.positionId === positionId);
        if (!pos) throw new Error('Position not found');
        if (pos.status === 'CLOSED') {
          return { position: pos, closedSize: 0, closedFull: true };
        }
        if (
          pos.reconciliationStatus === 'RECONCILIATION_REQUIRED' ||
          pos.reconciliationStatus === 'CLOSE_PENDING' ||
          pos.reconciliationStatus === 'PARTIAL_CLOSE_PENDING'
        ) {
          throw new Error(
            `Position ${pos.dealId} is awaiting reconciliation (${pos.reconciliationStatus}); resolve before partial close`
          );
        }

        const adapter = this.getAdapter(pos.environment);
        if (!adapter.hasActiveSession(pos.environment)) {
          throw new Error(`${pos.environment} session inactive — cannot partially close position`);
        }

        const inst = this.store.state.instruments.find(
          (i) => i.instrumentId === pos.instrumentId || i.brokerEpic === pos.brokerEpic
        );
        if (inst && inst.marketStatus !== 'TRADEABLE') {
          throw new Error(
            `${pos.brokerEpic} market status is ${inst.marketStatus}; partial close requires TRADEABLE status`
          );
        }
        const quote = this.marketFeed.getQuote(pos.environment, pos.brokerEpic);
        if (quote && quote.quality !== 'VALID') {
          throw new Error(
            `Quote quality for ${pos.brokerEpic} is ${quote.quality}; partial close blocked on degraded quote`
          );
        }

        const minDealSize = inst?.spec.minDealSize ?? 0.01;
        const sizeIncrement = inst?.spec.sizeIncrement ?? 0.01;
        const rawFraction =
          typeof options.closeSize === 'number' && options.closeSize > 0
            ? options.closeSize / Math.max(pos.size, 1e-8)
            : options.closeFraction ?? 0.5;

        const quant = quantizePartialCloseSize({
          openSize: pos.size,
          closeFraction: rawFraction,
          minDealSize,
          sizeIncrement,
        });

        if (quant.convertedToFullClose) {
          const sizeBefore = pos.size;
          const closedPos = await this.executeClosePositionUnlocked(
            positionId,
            actor,
            idempKey
          );
          return {
            position: closedPos,
            closedSize: closedPos.status === 'CLOSED' ? sizeBefore : 0,
            closedFull: closedPos.status === 'CLOSED',
          };
        }

        let closedSize = quant.closeSize;

        // Capital.com REST API closes positions fully via DELETE /positions/{dealId}; partial reduction
        // works via opposing market order ONLY on netting accounts (hedgingMode === false).
        if (pos.environment !== 'PAPER') {
          let prefs = this.capitalAdapter.getCachedPreferences(pos.environment);
          if (!prefs && typeof this.capitalAdapter.fetchAccountPreferences === 'function') {
            prefs = await this.capitalAdapter.fetchAccountPreferences(pos.environment).catch(() => null);
          }
          if (prefs?.hedgingMode) {
            if (options.allowFullFallback) {
              const sizeBefore = pos.size;
              const closedPos = await this.executeClosePositionUnlocked(
                positionId,
                actor,
                idempKey
              );
              return {
                position: closedPos,
                closedSize: closedPos.status === 'CLOSED' ? sizeBefore : 0,
                closedFull: closedPos.status === 'CLOSED',
              };
            }
            throw new Error(
              'Hedging mode active on broker account; use full Close or Trail SL instead of opposing partial order'
            );
          }
        }

        const sizeBefore = pos.size;
        const nowIso = new Date().toISOString();
        const outboxEntry: OutboxCommandRecord = {
          outboxId: `obx-${crypto.randomBytes(4).toString('hex')}`,
          commandId: `pclose-${pos.positionId}-${Date.now()}`,
          idempotencyKey:
            idempKey ?? `pclose-${pos.positionId}-${pos.dealId}-${closedSize}-${Date.now()}`,
          environment: pos.environment,
          accountId: pos.accountId,
          operation: 'PARTIAL_CLOSE_POSITION',
          payload: {
            dealId: pos.dealId,
            epic: pos.brokerEpic,
            closeSize: closedSize,
            sizeBefore,
            remainingTarget: Number((pos.size - closedSize).toFixed(6)),
          },
          status: 'PENDING_DISPATCH',
          attempts: 1,
          lastError: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        if (!this.store.state.outboxCommands) this.store.state.outboxCommands = [];
        this.store.state.outboxCommands.unshift(outboxEntry);
        pos.reconciliationStatus = 'PARTIAL_CLOSE_PENDING';
        pos.pendingCloseOutboxId = outboxEntry.outboxId;
        this.store.save();

        outboxEntry.status = 'DISPATCHED';
        outboxEntry.updatedAt = new Date().toISOString();

        let closedFull = false;
        let confirmLevel: number | undefined;
        try {
          if (pos.environment === 'PAPER') {
            const res = await this.paperAdapter.partialClosePosition(
              'PAPER',
              pos.dealId,
              closedSize,
              pos.accountId
            );
            closedFull = res.closedFull;
            outboxEntry.payload.dealReference = res.dealReference;
            const pConfirm = await this.paperAdapter.getConfirmation('PAPER', res.dealReference);
            confirmLevel = pConfirm.level;
          } else {
            const oppositeDir = pos.direction === 'BUY' ? 'SELL' : 'BUY';
            const sameEnvOppositeBefore = new Set(
              this.store.state.positions
                .filter(
                  (p) =>
                    p.environment === pos.environment &&
                    p.accountId === pos.accountId &&
                    p.brokerEpic === pos.brokerEpic &&
                    p.direction === oppositeDir &&
                    p.status === 'OPEN'
                )
                .map((p) => p.dealId)
            );

            const submitRes = await adapter.submitOrder(
              pos.environment,
              {
                epic: pos.brokerEpic,
                direction: oppositeDir,
                size: closedSize,
                orderType: 'MARKET',
              },
              pos.accountId
            );
            outboxEntry.payload.dealReference = submitRes.dealReference;

            const confirm = await adapter.getConfirmation(
              pos.environment,
              submitRes.dealReference,
              4
            );
            if (confirm.dealStatus === 'REJECTED') {
              const rejectMsg =
                confirm.reason ?? confirm.status ?? 'Broker rejected partial close order';
              outboxEntry.status = 'FAILED';
              outboxEntry.lastError = rejectMsg;
              outboxEntry.updatedAt = new Date().toISOString();
              pos.reconciliationStatus = 'CONFIRMED';
              pos.pendingCloseOutboxId = null;
              this.store.save();
              throw new Error(rejectMsg);
            }
            if (confirm.dealStatus !== 'ACCEPTED') {
              throw new Error(
                `Partial close confirmation status "${confirm.dealStatus || 'PENDING'}"; awaiting broker reconciliation`
              );
            }
            if (typeof confirm.size === 'number' && Number.isFinite(confirm.size) && confirm.size > 0) {
              closedSize = confirm.size;
            }
            confirmLevel = confirm.level;

            await this.reconcileBrokerState(pos.environment);

            const updatedAfterBroker = this.store.state.positions.find(
              (p) => p.positionId === positionId
            );
            const unexpectedOpposing = this.store.state.positions.find(
              (p) =>
                p.environment === pos.environment &&
                p.accountId === pos.accountId &&
                p.brokerEpic === pos.brokerEpic &&
                p.direction === oppositeDir &&
                p.status === 'OPEN' &&
                !sameEnvOppositeBefore.has(p.dealId)
            );
            const reducedActually =
              !updatedAfterBroker ||
              updatedAfterBroker.status === 'CLOSED' ||
              updatedAfterBroker.size < sizeBefore - 1e-6;
            if (unexpectedOpposing && !reducedActually) {
              outboxEntry.status = 'RECONCILIATION_REQUIRED';
              outboxEntry.lastError = `Netting anomaly: opposing ${oppositeDir} leg (${unexpectedOpposing.dealId}) opened instead of reducing ${pos.dealId}`;
              outboxEntry.updatedAt = new Date().toISOString();
              const currentPos = this.store.state.positions.find((p) => p.positionId === positionId);
              if (currentPos) currentPos.reconciliationStatus = 'RECONCILIATION_REQUIRED';
              pos.reconciliationStatus = 'RECONCILIATION_REQUIRED';
              this.store.state.incidents.unshift({
                incidentId: `inc-${crypto.randomBytes(4).toString('hex')}`,
                severity: 'CRITICAL',
                status: 'OPEN',
                environment: pos.environment,
                title: `Partial Close Netting Anomaly: ${pos.brokerEpic} (${pos.dealId})`,
                summary: outboxEntry.lastError,
                blocksNewEntries: false,
                owner: actor,
                createdAt: new Date().toISOString(),
                resolvedAt: null,
              });
              this.store.save();
              throw new Error(outboxEntry.lastError);
            }
            if (updatedAfterBroker && updatedAfterBroker.status === 'OPEN') {
              const actualReduced = Number(Math.max(0, sizeBefore - updatedAfterBroker.size).toFixed(6));
              if (actualReduced > 0) {
                closedSize = actualReduced;
              }
            } else {
              closedFull = true;
            }
          }
          outboxEntry.status = 'CONFIRMED';
          outboxEntry.lastError = null;
          outboxEntry.updatedAt = new Date().toISOString();
        } catch (err) {
          if (outboxEntry.status !== 'FAILED') {
            const errMsg = err instanceof Error ? err.message : 'Partial close dispatch error';
            const alreadyLoggedAnomaly = outboxEntry.status === 'RECONCILIATION_REQUIRED' && errMsg.startsWith('Netting anomaly');
            outboxEntry.status = 'RECONCILIATION_REQUIRED';
            outboxEntry.lastError = errMsg;
            outboxEntry.updatedAt = new Date().toISOString();
            const currentPos = this.store.state.positions.find((p) => p.positionId === positionId);
            if (currentPos) currentPos.reconciliationStatus = 'RECONCILIATION_REQUIRED';
            pos.reconciliationStatus = 'RECONCILIATION_REQUIRED';
            if (!alreadyLoggedAnomaly) {
              this.store.state.incidents.unshift({
                incidentId: `inc-${crypto.randomBytes(4).toString('hex')}`,
                severity: 'HIGH',
                status: 'OPEN',
                environment: pos.environment,
                title: `Partial Close Reconciliation Required: ${pos.brokerEpic} (${pos.dealId})`,
                summary: outboxEntry.lastError,
                blocksNewEntries: false,
                owner: actor,
                createdAt: new Date().toISOString(),
                resolvedAt: null,
              });
            }
            this.store.save();
          }
          throw err;
        }

        if (pos.environment === 'PAPER') {
          await this.reconcileBrokerState(pos.environment);
          try {
            const pRatio = closedSize / Math.max(sizeBefore, 1e-8);
            const acc = this.resolveTargetAccount(pos.environment, pos.accountId);
            const estMarginReleased = Number((pos.marginUsed * pRatio).toFixed(2));
            const exitP = confirmLevel ?? pos.currentBid ?? pos.entryPrice;
            const rate = getQuoteToAccountRate(
              inst?.quoteCurrency ?? acc?.currency ?? 'USD',
              acc?.currency ?? 'USD',
              this.marketFeed.getAllQuotes('PAPER')
            );
            const legPnl =
              (pos.direction === 'BUY'
                ? (exitP - pos.entryPrice) * closedSize * (inst?.spec.contractSize ?? 1)
                : (pos.entryPrice - exitP) * closedSize * (inst?.spec.contractSize ?? 1)) *
              rate;
            postCloseSettlementBatch(this.store.state, {
              environment: pos.environment,
              accountId: pos.accountId,
              dealId: pos.dealId,
              positionId: pos.positionId,
              brokerEpic: pos.brokerEpic,
              releasedMarginUsd: estMarginReleased,
              realizedPnlUsd: Number(legPnl.toFixed(2)),
              currency: acc?.currency ?? 'USD',
              isPartial: true,
              externalRefSuffix: `paper-${Date.now()}`,
            });
          } catch {
            // Non-fatal
          }
        } else if (typeof confirmLevel === 'number' && Number.isFinite(confirmLevel)) {
          const surviving = this.store.state.positions.find((p) => p.positionId === positionId);
          if (surviving && surviving.status === 'OPEN') {
            const acc = this.resolveTargetAccount(pos.environment, pos.accountId);
            const envQuotes = this.marketFeed.getAllQuotes(pos.environment);
            const rate = getQuoteToAccountRate(
              inst?.quoteCurrency ?? acc?.currency ?? 'USD',
              acc?.currency ?? 'USD',
              envQuotes
            );
            const legPnl =
              (surviving.direction === 'BUY'
                ? (confirmLevel - surviving.entryPrice) * closedSize * (inst?.spec.contractSize ?? 1)
                : (surviving.entryPrice - confirmLevel) * closedSize * (inst?.spec.contractSize ?? 1)) *
              rate;
            surviving.realizedPartialPnl = Number(
              ((surviving.realizedPartialPnl ?? 0) + legPnl).toFixed(2)
            );
            surviving.partialCloseCount = (surviving.partialCloseCount ?? 0) + 1;
            surviving.lastPartialCloseAt = new Date().toISOString();
            appendLedgerTransaction(this.store.state, {
              externalRef: `oms-pclose-${pos.dealId}-${surviving.lastPartialCloseAt}`,
              environment: pos.environment,
              accountId: pos.accountId,
              brokerEpic: pos.brokerEpic,
              dealId: pos.dealId,
              positionId: pos.positionId,
              type: 'PARTIAL_CLOSE',
              size: closedSize,
              price: confirmLevel,
              grossAmount: Number(legPnl.toFixed(2)),
              commission: 0,
              financing: 0,
              netAmount: Number(legPnl.toFixed(2)),
              currency: acc?.currency ?? 'USD',
              executedAt: surviving.lastPartialCloseAt,
              source: 'CAPITAL_COM',
              note: `Provisional partial close ${closedSize} ${pos.brokerEpic} @ ${confirmLevel}`,
            });
            try {
              const pRatio = closedSize / Math.max(sizeBefore, 1e-8);
              postCloseSettlementBatch(this.store.state, {
                environment: pos.environment,
                accountId: pos.accountId,
                dealId: pos.dealId,
                positionId: pos.positionId,
                brokerEpic: pos.brokerEpic,
                releasedMarginUsd: Number((pos.marginUsed * pRatio).toFixed(2)),
                realizedPnlUsd: Number(legPnl.toFixed(2)),
                currency: acc?.currency ?? 'USD',
                isPartial: true,
                externalRefSuffix: surviving.lastPartialCloseAt,
              });
            } catch {
              // Non-fatal
            }
          }
        }

        const updatedPos =
          this.store.state.positions.find((p) => p.positionId === positionId) ?? pos;
        updatedPos.reconciliationStatus = 'CONFIRMED';
        updatedPos.pendingCloseOutboxId = null;

        const resultClosedFull = closedFull || updatedPos.status === 'CLOSED';
        if (idempKey) {
          if (!this.store.state.positionIdempotencyRecords) {
            this.store.state.positionIdempotencyRecords = {};
          }
          this.store.state.positionIdempotencyRecords[idempKey] = {
            positionId: updatedPos.positionId,
            operation: 'PARTIAL_CLOSE',
            closedSize,
            closedFull: resultClosedFull,
            resolvedAt: new Date().toISOString(),
          };
        }

        this.store.appendAudit({
          actor,
          domain: 'OMS',
          environment: pos.environment,
          action: resultClosedFull ? 'POSITION_CLOSED' : 'POSITION_PARTIAL_CLOSED',
          correlationId: pos.dealId,
          summary: `Confirmed partial close ${closedSize} ${pos.brokerEpic} (${pos.direction}); remaining=${updatedPos.status === 'CLOSED' ? 0 : updatedPos.size} on ${pos.environment}`,
        });
        this.store.pushNotification({
          category: 'POSITION',
          severity: 'INFO',
          environment: pos.environment,
          title: `Partial Close: ${pos.brokerEpic}`,
          message: `Closed ${closedSize} units on ${pos.environment} · Remaining ${updatedPos.status === 'CLOSED' ? 0 : updatedPos.size}`,
        });
        this.store.save();
        return {
          position: updatedPos,
          closedSize,
          closedFull: resultClosedFull,
        };
      });

    if (idempKey) {
      const p = run();
      this.inFlightPositionIdempotency.set(idempKey, p);
      try {
        return await p;
      } finally {
        this.inFlightPositionIdempotency.delete(idempKey);
      }
    }
    return run();
  }

  public async amendPosition(
    positionId: string,
    stopLoss: number | null,
    takeProfit: number | null,
    actor: string,
    options?: { preventLoosening?: boolean; idempotencyKey?: string }
  ): Promise<Position> {
    const idempKey = options?.idempotencyKey;
    if (idempKey) {
      const existingRec = this.store.state.positionIdempotencyRecords?.[idempKey];
      if (existingRec) {
        const cachedPos = this.store.state.positions.find(
          (p) => p.positionId === existingRec.positionId
        );
        if (cachedPos) return cachedPos;
      }
      const inFlight = this.inFlightPositionIdempotency.get(idempKey);
      if (inFlight) return (await inFlight) as Position;
    }

    const run = async () =>
      this.withPositionLock(positionId, 'AMEND_POSITION', async () => {
        const pos = this.store.state.positions.find((p) => p.positionId === positionId);
        if (!pos) throw new Error('Position not found');
        if (pos.status !== 'OPEN') {
          throw new Error('Cannot amend a closed position');
        }
        if (
          pos.reconciliationStatus === 'RECONCILIATION_REQUIRED' ||
          pos.reconciliationStatus === 'CLOSE_PENDING'
        ) {
          throw new Error(
            `Cannot amend position ${pos.dealId} while close reconciliation is pending`
          );
        }

        const adapter = this.getAdapter(pos.environment);
        if (!adapter.hasActiveSession(pos.environment)) {
          throw new Error(`${pos.environment} session inactive — cannot amend position`);
        }

        const inst = this.store.state.instruments.find((i) => i.brokerEpic === pos.brokerEpic);
        const quote = this.marketFeed.getQuote(pos.environment, pos.brokerEpic);
        const markPrice =
          pos.direction === 'BUY'
            ? quote?.bid ?? pos.currentBid
            : quote?.ask ?? pos.currentAsk;

        if (stopLoss !== null && Number.isFinite(markPrice) && markPrice > 0) {
          if (pos.direction === 'BUY' && stopLoss >= markPrice) {
            throw new Error(`BUY stopLoss (${stopLoss}) must remain below current bid (${markPrice})`);
          }
          if (pos.direction === 'SELL' && stopLoss <= markPrice) {
            throw new Error(`SELL stopLoss (${stopLoss}) must remain above current ask (${markPrice})`);
          }
        }

        const roundedSl = this.roundToTick(stopLoss, inst?.spec.tickSize);
        const roundedTp = this.roundToTick(takeProfit, inst?.spec.tickSize);

        // Enforce monotonic non-loosening protective stop-loss invariant when requested (always ON for automated engines)
        if (options?.preventLoosening && pos.stopLoss !== null && Number.isFinite(pos.stopLoss)) {
          if (roundedSl === null) {
            throw new Error(
              `Protective SL removal blocked for ${pos.brokerEpic}: existing stopLoss ${pos.stopLoss} cannot be cleared automatically`
            );
          }
          if (pos.direction === 'BUY' && roundedSl < pos.stopLoss - 1e-9) {
            throw new Error(
              `Protective SL loosening blocked for BUY ${pos.brokerEpic}: cannot lower SL from ${pos.stopLoss} to ${roundedSl}`
            );
          }
          if (pos.direction === 'SELL' && roundedSl > pos.stopLoss + 1e-9) {
            throw new Error(
              `Protective SL loosening blocked for SELL ${pos.brokerEpic}: cannot raise SL from ${pos.stopLoss} to ${roundedSl}`
            );
          }
        }

        await adapter.amendPosition(
          pos.environment,
          pos.dealId,
          roundedSl,
          roundedTp,
          pos.accountId
        );
        await this.reconcileBrokerState(pos.environment);

        if (idempKey) {
          if (!this.store.state.positionIdempotencyRecords) {
            this.store.state.positionIdempotencyRecords = {};
          }
          this.store.state.positionIdempotencyRecords[idempKey] = {
            positionId: pos.positionId,
            operation: 'AMEND',
            resolvedAt: new Date().toISOString(),
          };
        }

        this.store.appendAudit({
          actor,
          domain: 'OMS',
          environment: pos.environment,
          action: 'POSITION_AMENDED',
          correlationId: pos.dealId,
          summary: `Amended ${pos.brokerEpic} SL=${roundedSl ?? 'none'} TP=${roundedTp ?? 'none'}`,
        });
        this.store.save();
        return this.store.state.positions.find((p) => p.positionId === positionId) ?? pos;
      });

    if (idempKey) {
      const p = run();
      this.inFlightPositionIdempotency.set(idempKey, p);
      try {
        return await p;
      } finally {
        this.inFlightPositionIdempotency.delete(idempKey);
      }
    }
    return run();
  }

  public async cancelWorkingOrder(commandId: string, actor: string): Promise<OrderCommand> {
    const cmd = this.store.state.orders.find((o) => o.commandId === commandId);
    if (!cmd) throw new Error('Order not found');
    const adapter = this.getAdapter(cmd.environment);
    if (!adapter.hasActiveSession(cmd.environment) || !cmd.dealId) {
      throw new Error(`${cmd.environment} session and dealId required to cancel working order`);
    }

    cmd.state = 'CANCEL_PENDING';
    cmd.updatedAt = new Date().toISOString();
    await adapter.cancelWorkingOrder(cmd.environment, cmd.dealId, cmd.accountId);
    cmd.state = 'CANCELLED';
    cmd.brokerResponseSummary = `Working order cancelled on ${cmd.environment}`;
    cmd.updatedAt = new Date().toISOString();

    await this.reconcileBrokerState(cmd.environment);

    this.store.appendAudit({
      actor,
      domain: 'OMS',
      environment: cmd.environment,
      action: 'WORKING_ORDER_CANCELLED',
      correlationId: cmd.correlationId,
      summary: `Cancelled working order ${cmd.commandId} (${cmd.brokerEpic})`,
    });
    this.store.save();
    return cmd;
  }

  /**
   * Computes deterministic real-time Portfolio Risk, Historical & Parametric VaR (95% / 99%),
   * Expected Shortfall (CVaR 95%), gross/net notional exposure, margin utilization, and drawdown.
   */
  public computePortfolioRiskMetrics(environment: BrokerEnvironment): PortfolioRiskMetrics {
    const nowIso = new Date().toISOString();
    const acc = this.store.state.accounts.find((a) => a.environment === environment);
    const equity = acc?.equity ?? 0;
    const peak = Math.max(acc?.peakEquity ?? 0, equity);
    const currentDrawdownPct =
      peak > 0 ? Number((Math.max(0, (peak - equity) / peak) * 100).toFixed(2)) : 0;
    const marginUtilizationPct =
      equity > 0 && acc ? Number(((acc.usedMargin / equity) * 100).toFixed(2)) : 0;

    const envAcc = acc;
    const hasMultiSubs = (envAcc?.subAccounts?.length ?? 0) > 1;
    const openPositions = this.store.state.positions.filter(
      (p) =>
        p.environment === environment &&
        p.status === 'OPEN' &&
        (!hasMultiSubs || !envAcc || p.accountId === envAcc.accountId)
    );

    if (openPositions.length === 0) {
      return {
        environment,
        computedAt: nowIso,
        equity: Number(equity.toFixed(2)),
        grossNotionalUsd: 0,
        netNotionalUsd: 0,
        grossLeverage: 0,
        marginUtilizationPct,
        currentDrawdownPct,
        historicalVar95Usd: 0,
        historicalVar99Usd: 0,
        parametricVar95Usd: 0,
        parametricVar99Usd: 0,
        expectedShortfall95Usd: 0,
        historicalVar95Pct: 0,
        expectedShortfall95Pct: 0,
        diversificationBenefitPct: 0,
        openPositionCount: 0,
        positions: [],
        dataCoverageNote: 'No open positions in active environment.',
      };
    }

    const quotes = this.marketFeed.getAllQuotes(environment);
    const demoQuotes = environment === 'PAPER' ? this.marketFeed.getAllQuotes('DEMO') : quotes;
    const mergedQuotes = { ...demoQuotes, ...quotes };

    const priorDailyVolByAsset: Record<AssetClass, number> = {
      CURRENCY: 0.0065,
      COMMODITY: 0.0135,
      INDEX: 0.0115,
      CRYPTO: 0.036,
      EQUITY: 0.0185,
      ETF: 0.012,
      BOND: 0.0055,
      INTEREST_RATE: 0.004,
    };

    interface PosSeries {
      pos: Position;
      signedNotional: number;
      absNotional: number;
      dailyVol: number;
      returns: number[];
      returnsByTs: Map<number, number>;
      usedFallbackVol: boolean;
    }

    const posSeriesList: PosSeries[] = [];
    let grossNotionalUsd = 0;
    let netNotionalUsd = 0;
    let fallbackCount = 0;

    for (const pos of openPositions) {
      const inst = this.store.state.instruments.find(
        (i) => i.brokerEpic === pos.brokerEpic || i.instrumentId === pos.instrumentId
      );
      const q = mergedQuotes[pos.brokerEpic];
      const markPrice =
        pos.direction === 'BUY'
          ? q?.bid ?? pos.currentBid ?? pos.entryPrice
          : q?.ask ?? pos.currentAsk ?? pos.entryPrice;
      const contractSize = inst?.spec.contractSize ?? 1;
      const fx = getQuoteToAccountRate(
        inst?.quoteCurrency ?? acc?.currency ?? 'USD',
        acc?.currency ?? 'USD',
        mergedQuotes
      );
      const absNotional = Math.abs(markPrice * pos.size * contractSize * fx);
      const signedNotional = pos.direction === 'BUY' ? absNotional : -absNotional;
      grossNotionalUsd += absNotional;
      netNotionalUsd += signedNotional;

      // Try DAY -> HOUR_4 -> HOUR -> MINUTE_15 candles (allow up to 24h cache age for risk telemetry)
      const candles =
        this.marketFeed.getCandles(environment, pos.brokerEpic, 'DAY', 86_400_000) ??
        this.marketFeed.getCandles(environment, pos.brokerEpic, 'HOUR_4', 86_400_000) ??
        this.marketFeed.getCandles(environment, pos.brokerEpic, 'HOUR', 86_400_000) ??
        this.marketFeed.getCandles(environment, pos.brokerEpic, 'MINUTE_15', 86_400_000) ??
        (environment === 'PAPER'
          ? this.marketFeed.getCandles('DEMO', pos.brokerEpic, 'HOUR', 86_400_000) ??
            this.marketFeed.getCandles('DEMO', pos.brokerEpic, 'MINUTE_15', 86_400_000)
          : null);

      const returns: number[] = [];
      const returnsByTs = new Map<number, number>();
      let dailyVol = priorDailyVolByAsset[inst?.assetClass ?? 'COMMODITY'] ?? 0.014;
      let usedFallbackVol = true;

      if (candles && candles.length >= 20) {
        const sorted = [...candles].sort(
          (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
        );
        for (let i = 1; i < sorted.length; i++) {
          const prev = sorted[i - 1].closeBid;
          const cur = sorted[i].closeBid;
          const tsMs = Date.parse(sorted[i].timestamp);
          if (prev > 0 && cur > 0 && Number.isFinite(tsMs)) {
            const logRet = Math.log(cur / prev);
            returns.push(logRet);
            returnsByTs.set(tsMs, logRet);
          }
        }
        if (returns.length >= 15) {
          const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
          const variance =
            returns.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, returns.length - 1);
          const barStd = Math.sqrt(variance);
          // Scale intraday sample to 1-day equivalent conservatively
          const firstTs = Date.parse(sorted[0].timestamp);
          const lastTs = Date.parse(sorted[sorted.length - 1].timestamp);
          const avgBarMs =
            sorted.length > 1 && Number.isFinite(firstTs) && Number.isFinite(lastTs)
              ? Math.max(60_000, (lastTs - firstTs) / (sorted.length - 1))
              : 900_000;
          const barsPerDay = Math.max(1, 86_400_000 / avgBarMs);
          dailyVol = Math.max(0.001, barStd * Math.sqrt(barsPerDay));
          usedFallbackVol = false;
        }
      }
      if (usedFallbackVol) fallbackCount++;

      posSeriesList.push({
        pos,
        signedNotional,
        absNotional,
        dailyVol,
        returns,
        returnsByTs,
        usedFallbackVol,
      });
    }

    // Standalone VaR95 sum for diversification comparison
    const standaloneVar95Sum = posSeriesList.reduce(
      (s, ps) => s + ps.absNotional * ps.dailyVol * 1.64485,
      0
    );

    // Covariance-based Parametric VaR using strictly timestamp-aligned log returns (fallback 0.35 corr)
    let portfolioVarianceUsd2 = 0;
    let unalignedPairCount = 0;
    for (let i = 0; i < posSeriesList.length; i++) {
      for (let j = 0; j < posSeriesList.length; j++) {
        const a = posSeriesList[i];
        const b = posSeriesList[j];
        let corr = i === j ? 1 : 0.35;
        if (i !== j && a.returnsByTs.size >= 15 && b.returnsByTs.size >= 15) {
          const ra: number[] = [];
          const rb: number[] = [];
          for (const [tsMs, valA] of a.returnsByTs.entries()) {
            const valB = b.returnsByTs.get(tsMs);
            if (typeof valB === 'number') {
              ra.push(valA);
              rb.push(valB);
            }
          }
          if (ra.length >= 15) {
            const n = ra.length;
            const ma = ra.reduce((s, x) => s + x, 0) / n;
            const mb = rb.reduce((s, x) => s + x, 0) / n;
            let cov = 0;
            let va = 0;
            let vb = 0;
            for (let k = 0; k < n; k++) {
              cov += (ra[k] - ma) * (rb[k] - mb);
              va += (ra[k] - ma) ** 2;
              vb += (rb[k] - mb) ** 2;
            }
            if (va > 0 && vb > 0) {
              corr = Math.max(-1, Math.min(1, cov / Math.sqrt(va * vb)));
            }
          } else if (i < j) {
            unalignedPairCount++;
          }
        } else if (i < j) {
          unalignedPairCount++;
        }
        portfolioVarianceUsd2 +=
          a.signedNotional * a.dailyVol * b.signedNotional * b.dailyVol * corr;
      }
    }

    const portfolioDailyStdUsd = Math.sqrt(Math.max(0, portfolioVarianceUsd2));
    const parametricVar95Usd = Number((portfolioDailyStdUsd * 1.64485).toFixed(2));
    const parametricVar99Usd = Number((portfolioDailyStdUsd * 2.32635).toFixed(2));

    // Historical VaR & Expected Shortfall (CVaR 95%) strictly over common aligned timestamps
    let historicalVar95Usd = parametricVar95Usd;
    let historicalVar99Usd = parametricVar99Usd;
    let expectedShortfall95Usd = Number((portfolioDailyStdUsd * 2.0627).toFixed(2));

    const withHistory = posSeriesList.filter((ps) => ps.returnsByTs.size >= 20);
    let alignedCommonCount = 0;
    if (withHistory.length === posSeriesList.length && withHistory.length > 0) {
      const firstKeys = Array.from(withHistory[0].returnsByTs.keys()).sort((a, b) => a - b);
      const commonTs = firstKeys.filter((ts) =>
        withHistory.every((ps) => ps.returnsByTs.has(ts))
      );
      alignedCommonCount = commonTs.length;
      if (commonTs.length >= 20) {
        const pnlSamples: number[] = [];
        const scaleFactors = withHistory.map((ps) => {
          const rms = Math.sqrt(
            ps.returns.reduce((acc, x) => acc + x * x, 0) / Math.max(1, ps.returns.length)
          );
          return ps.dailyVol / Math.max(1e-6, rms);
        });
        for (const ts of commonTs) {
          let dayPnl = 0;
          for (let idx = 0; idx < withHistory.length; idx++) {
            const ps = withHistory[idx];
            const r = ps.returnsByTs.get(ts)!;
            dayPnl += ps.signedNotional * r * scaleFactors[idx];
          }
          pnlSamples.push(dayPnl);
        }
        const losses = pnlSamples.map((p) => -p).sort((a, b) => b - a);
        const idx95 = Math.min(losses.length - 1, Math.max(0, Math.floor(losses.length * 0.05)));
        const idx99 = Math.min(losses.length - 1, Math.max(0, Math.floor(losses.length * 0.01)));
        historicalVar95Usd = Number(Math.max(0, losses[idx95]).toFixed(2));
        historicalVar99Usd = Number(Math.max(historicalVar95Usd, losses[idx99]).toFixed(2));
        const tailSlice = losses.slice(0, Math.max(1, idx95 + 1));
        const cvar = tailSlice.reduce((s, x) => s + x, 0) / tailSlice.length;
        expectedShortfall95Usd = Number(Math.max(historicalVar95Usd, cvar).toFixed(2));
      }
    }

    const breakdown: PositionRiskBreakdown[] = posSeriesList.map((ps) => {
      const standaloneVar = ps.absNotional * ps.dailyVol * 1.64485;
      return {
        positionId: ps.pos.positionId,
        brokerEpic: ps.pos.brokerEpic,
        direction: ps.pos.direction,
        notionalUsd: Number(ps.absNotional.toFixed(2)),
        marginUsed: Number(ps.pos.marginUsed.toFixed(2)),
        annualizedVolPct: Number((ps.dailyVol * Math.sqrt(252) * 100).toFixed(1)),
        var95ContributionUsd: Number(standaloneVar.toFixed(2)),
        weightPct:
          grossNotionalUsd > 0 ? Number(((ps.absNotional / grossNotionalUsd) * 100).toFixed(1)) : 0,
      };
    });

    const diversificationBenefitPct =
      standaloneVar95Sum > 0
        ? Number(
            (Math.max(0, (standaloneVar95Sum - parametricVar95Usd) / standaloneVar95Sum) * 100).toFixed(1)
          )
        : 0;

    return {
      environment,
      computedAt: nowIso,
      equity: Number(equity.toFixed(2)),
      grossNotionalUsd: Number(grossNotionalUsd.toFixed(2)),
      netNotionalUsd: Number(netNotionalUsd.toFixed(2)),
      grossLeverage: equity > 0 ? Number((grossNotionalUsd / equity).toFixed(2)) : 0,
      marginUtilizationPct,
      currentDrawdownPct,
      historicalVar95Usd,
      historicalVar99Usd,
      parametricVar95Usd,
      parametricVar99Usd,
      expectedShortfall95Usd,
      historicalVar95Pct: equity > 0 ? Number(((historicalVar95Usd / equity) * 100).toFixed(2)) : 0,
      expectedShortfall95Pct:
        equity > 0 ? Number(((expectedShortfall95Usd / equity) * 100).toFixed(2)) : 0,
      diversificationBenefitPct,
      openPositionCount: openPositions.length,
      positions: breakdown,
      dataCoverageNote:
        fallbackCount === 0 && unalignedPairCount === 0
          ? `Computed from timestamp-aligned candle returns (${alignedCommonCount} common bars) across ${openPositions.length} open position(s).`
          : `${openPositions.length - fallbackCount}/${openPositions.length} position(s) used live candles (${unalignedPairCount} unaligned pair(s) used 0.35 prior); ${fallbackCount} used asset-class volatility prior until 20+ bars load.`,
    };
  }

  /**
   * Computes deterministic QuickCalc order ticket sizing preview before submitting to RiskWarden.
   */
  public computeQuickCalcPreview(params: {
    environment: BrokerEnvironment;
    accountId: string;
    epic: string;
    direction: OrderDirection;
    entryPrice?: number;
    stopLoss: number;
    takeProfit: number;
    riskMode: 'PCT' | 'CASH';
    riskValue: number;
  }): QuickCalcPreview {
    const inst = this.store.state.instruments.find(
      (i) => i.brokerEpic === params.epic || i.instrumentId === params.epic
    );
    const acc =
      this.resolveTargetAccount(params.environment, params.accountId) ??
      this.store.state.accounts.find((a) => a.environment === params.environment);
    const quote = this.marketFeed.getQuote(params.environment, inst?.brokerEpic ?? params.epic);
    const entryPrice =
      params.entryPrice && params.entryPrice > 0
        ? params.entryPrice
        : params.direction === 'BUY'
        ? quote?.ask ?? quote?.bid ?? 0
        : quote?.bid ?? quote?.ask ?? 0;

    const warnings: string[] = [];
    if (!inst) {
      warnings.push(`Instrument ${params.epic} not loaded in market discovery.`);
    }
    if (!quote || quote.quality !== 'VALID') {
      warnings.push(`Live ${params.environment} quote unavailable or stale.`);
    }

    const equity = Math.max(0, acc?.equity ?? 100_000);
    const riskAmountUsd =
      params.riskMode === 'PCT'
        ? Number(((equity * Math.max(0, params.riskValue)) / 100).toFixed(2))
        : Number(Math.max(0, params.riskValue).toFixed(2));

    const stopDistancePrice = Math.abs(entryPrice - params.stopLoss);
    const tpDistancePrice = Math.abs(params.takeProfit - entryPrice);
    const epicKey = inst?.brokerEpic ?? params.epic;
    const stopDistancePips = calculatePipsBetweenPrices(
      epicKey,
      entryPrice,
      params.stopLoss,
      params.direction === 'BUY' ? 'SELL' : 'BUY'
    );
    const rewardToRisk =
      stopDistancePrice > 0 ? Number((tpDistancePrice / stopDistancePrice).toFixed(2)) : 0;

    const contractSize = inst?.spec.contractSize ?? 1;
    const envQuotes = this.marketFeed.getAllQuotes(params.environment);
    const fx = getQuoteToAccountRate(inst?.quoteCurrency ?? 'USD', acc?.currency ?? 'USD', envQuotes);
    const riskPerUnit = stopDistancePrice * contractSize * fx;
    const minDeal = inst?.spec.minDealSize ?? 0.01;
    const maxDeal = inst?.spec.maxDealSize ?? 500;
    const step = inst?.spec.sizeIncrement || minDeal || 0.01;

    let calculatedSize = 0;
    if (riskPerUnit > 0 && riskAmountUsd > 0) {
      const raw = riskAmountUsd / riskPerUnit;
      const floored = Math.floor(raw / step) * step;
      const decimals = step.toString().includes('.') ? Math.min(6, step.toString().split('.')[1].length) : 0;
      calculatedSize = Number(Math.max(0, Math.min(maxDeal, floored)).toFixed(decimals));
    }

    const withinBrokerBounds =
      calculatedSize >= minDeal && calculatedSize <= maxDeal && stopDistancePrice > 0;
    if (calculatedSize > 0 && calculatedSize < minDeal) {
      warnings.push(
        `Calculated size ${calculatedSize} is below broker minimum ${minDeal}; widen stop or increase risk budget.`
      );
    }
    if (stopDistancePrice <= 0) {
      warnings.push('Stop-loss distance must be strictly greater than zero.');
    }
    if (
      (params.direction === 'BUY' && params.stopLoss >= entryPrice) ||
      (params.direction === 'SELL' && params.stopLoss <= entryPrice)
    ) {
      warnings.push(`Stop-loss (${params.stopLoss}) is on the wrong side of ${params.direction} entry (${entryPrice}).`);
    }

    const lev = inst
      ? resolveInstrumentLeverage(inst, this.store.state.leverageMargin)
      : { effectiveMarginFactor: 0.005 };
    const estimatedMarginUsd = Number(
      (entryPrice * calculatedSize * contractSize * fx * lev.effectiveMarginFactor).toFixed(2)
    );
    const pipUnit = epicKey.includes('JPY') ? 0.01 : epicKey.includes('OIL') ? 0.01 : 0.0001;
    const pipValuePerLotUsd = Number((pipUnit * contractSize * fx).toFixed(4));

    return {
      epic: epicKey,
      environment: params.environment,
      direction: params.direction,
      entryPrice: Number(entryPrice.toFixed(5)),
      stopLoss: params.stopLoss,
      takeProfit: params.takeProfit,
      riskMode: params.riskMode,
      riskValue: params.riskValue,
      riskAmountUsd,
      stopDistancePrice: Number(stopDistancePrice.toFixed(5)),
      stopDistancePips: Number(Math.abs(stopDistancePips).toFixed(1)),
      rewardToRisk,
      calculatedSize,
      estimatedMarginUsd,
      pipValuePerLotUsd,
      withinBrokerBounds,
      warnings,
    };
  }

  /**
   * Executes a balanced Double-Entry Demo/Paper account replenishment batch.
   * Refuses LIVE accounts to protect real capital accounting integrity.
   */
  public postDemoTopUp(params: {
    environment: BrokerEnvironment;
    amountUsd: number;
    actor: string;
    accountId?: string;
    note?: string;
  }): { account: BrokerAccount; batch: GlJournalBatch } {
    if (params.environment === 'LIVE') {
      throw new Error('Demo top-up cannot be applied to LIVE brokerage accounts.');
    }
    if (!Number.isFinite(params.amountUsd) || params.amountUsd <= 0 || params.amountUsd > 10_000_000) {
      throw new Error('Top-up amount must be between $0.01 and $10,000,000.');
    }
    const cleanAmount = Number(params.amountUsd.toFixed(2));

    if (params.environment === 'PAPER') {
      const cashRes = this.paperAdapter.applyCashflow(
        'DEPOSIT',
        cleanAmount,
        params.note ?? `Paper top-up ($${cleanAmount.toFixed(2)}) by ${params.actor}`
      );
      const batch = postDemoTopUpBatch(this.store.state, {
        accountId: cashRes.account.accountId,
        environment: 'PAPER',
        amountUsd: cleanAmount,
        currency: cashRes.account.currency,
        actor: params.actor,
      });
      this.store.appendAudit({
        actor: params.actor,
        domain: 'OMS',
        environment: 'PAPER',
        action: 'DEMO_TOPUP_POSTED',
        correlationId: batch.batchId,
        summary: `Posted balanced Paper Top-Up $${cleanAmount.toFixed(2)} (GL ${batch.batchId})`,
      });
      this.store.save();
      return { account: cashRes.account, batch };
    }

    const demoAcc = this.store.state.accounts.find((a) => a.environment === 'DEMO');
    if (!demoAcc) {
      throw new Error('DEMO account not initialized.');
    }
    const targetSubId = params.accountId ?? demoAcc.accountId;
    demoAcc.balance = Number((demoAcc.balance + cleanAmount).toFixed(2));
    demoAcc.equity = Number((demoAcc.equity + cleanAmount).toFixed(2));
    demoAcc.availableMargin = Number((demoAcc.availableMargin + cleanAmount).toFixed(2));
    demoAcc.peakEquity = Math.max(demoAcc.peakEquity, demoAcc.equity);
    if (demoAcc.subAccounts) {
      const sub = demoAcc.subAccounts.find((s) => s.accountId === targetSubId) ?? demoAcc.subAccounts[0];
      if (sub) {
        sub.balance = Number((sub.balance + cleanAmount).toFixed(2));
        sub.deposit = Number((sub.deposit + cleanAmount).toFixed(2));
        sub.available = Number((sub.available + cleanAmount).toFixed(2));
        sub.equity = Number(((sub.equity ?? sub.balance) + cleanAmount).toFixed(2));
      }
    }

    appendLedgerTransaction(this.store.state, {
      externalRef: `demo-topup-${targetSubId}-${Date.now()}`,
      environment: 'DEMO',
      accountId: targetSubId,
      type: 'DEPOSIT',
      grossAmount: cleanAmount,
      commission: 0,
      financing: 0,
      netAmount: cleanAmount,
      currency: demoAcc.currency,
      executedAt: new Date().toISOString(),
      source: 'OWNER_CASHFLOW',
      note: params.note ?? `Demo Capital Top-Up ($${cleanAmount.toFixed(2)})`,
    });

    const batch = postDemoTopUpBatch(this.store.state, {
      accountId: targetSubId,
      environment: 'DEMO',
      amountUsd: cleanAmount,
      currency: demoAcc.currency,
      actor: params.actor,
    });
    this.store.appendAudit({
      actor: params.actor,
      domain: 'OMS',
      environment: 'DEMO',
      action: 'DEMO_TOPUP_POSTED',
      correlationId: batch.batchId,
      summary: `Posted balanced Demo Top-Up $${cleanAmount.toFixed(2)} (GL ${batch.batchId})`,
    });
    this.store.pushNotification({
      category: 'SYSTEM',
      severity: 'INFO',
      environment: 'DEMO',
      title: 'Demo Capital Replenished',
      message: `Added +$${cleanAmount.toFixed(2)} to ${demoAcc.accountName} (GL Batch ${batch.batchId}).`,
    });
    this.store.save();
    return { account: demoAcc, batch };
  }
}
