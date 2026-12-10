import crypto from 'crypto';
import {
  computeProfitProtectStop,
  evaluateActivePositionDecision,
  runAtieAnalysis,
  type CompetingAlternativeInput,
} from './atieEngine.ts';
import { appendDossierSupervisionEvent } from './doubleEntryLedger.ts';
import type { MarketFeedStore } from './marketFeed.ts';
import type { RiskAndOmsEngine } from './riskAndOms.ts';
import type { StateStore } from './store.ts';
import type {
  ActiveTradeAction,
  ActiveTradeDecision,
  BrokerAccount,
  BrokerEnvironment,
  Candle,
  CandleResolution,
  Position,
  PositionSupervisionConfig,
  PositionSupervisionEvent,
} from './types.ts';

function computeRecentAtr(candles: Candle[] | null | undefined, period = 14): number {
  if (!candles || candles.length < 2) return 0;
  const sorted = [...candles].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  const trs: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const prevClose = sorted[i - 1].closeBid;
    const tr = Math.max(
      cur.highBid - cur.lowBid,
      Math.abs(cur.highBid - prevClose),
      Math.abs(cur.lowBid - prevClose)
    );
    trs.push(tr);
  }
  const slice = trs.slice(-period);
  if (slice.length === 0) return 0;
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

function computeBaselineAtr(candles: Candle[] | null | undefined, period = 14): number {
  if (!candles || candles.length < period * 2) return computeRecentAtr(candles, period);
  const sorted = [...candles].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  const earlier = sorted.slice(Math.max(0, sorted.length - period * 3), sorted.length - period);
  return computeRecentAtr(earlier, period);
}

const EXIT_ACTIONS = new Set<ActiveTradeAction>([
  'EARLY_EXIT',
  'STRUCTURAL_EXIT',
  'OPPORTUNITY_ROTATION',
  'EMERGENCY_EXIT',
]);

/**
 * Continuous Active Position Supervision & Adaptive AI Active Trade Management Engine.
 * Evaluates open positions against market volatility, spread expansion, quote freshness,
 * candlestick buyer-seller microstructure, probabilistic target/stop EV, and opportunity cost.
 * Routes all position modifications, partial closes, and early profit-taking exits through
 * RiskAndOmsEngine without being blocked by new-entry halts (ADR-001).
 */
export class PositionSupervisionEngine {
  private lastTickCheckMs: Map<string, number> = new Map();
  private lastEventDedupeMs: Map<string, number> = new Map();
  private lastPartialCloseAtMs: Map<string, number> = new Map();
  private inFlightPositions: Set<string> = new Set();

  constructor(
    private store: StateStore,
    private marketFeed: MarketFeedStore,
    private riskEngine: RiskAndOmsEngine,
    _deprecatedAuthService?: unknown
  ) {}

  public getConfig(): PositionSupervisionConfig {
    if (!this.store.state.positionSupervisionConfig) {
      this.store.state.positionSupervisionConfig = {
        enabled: true,
        autoAdjustProtection: true,
        breakevenTriggerR: 1.0,
        trailingTriggerR: 1.8,
        trailingDistanceR: 1.0,
        maxSpreadToAtrWarningPct: 35,
        volatilitySpikeMultiplier: 2.2,
      };
    }
    return this.store.state.positionSupervisionConfig;
  }

  public updateConfig(
    next: PositionSupervisionConfig,
    actor: string
  ): PositionSupervisionConfig {
    this.store.state.positionSupervisionConfig = { ...next };
    this.store.appendAudit({
      actor,
      domain: 'POSITION_SUPERVISION',
      environment: 'GLOBAL',
      action: 'SUPERVISION_CONFIG_UPDATED',
      correlationId: `sup-cfg-${Date.now()}`,
      summary: `Enabled=${next.enabled}, AutoSL=${next.autoAdjustProtection}, BE=${next.breakevenTriggerR}R, Trail=${next.trailingTriggerR}R`,
    });
    this.store.save();
    return this.store.state.positionSupervisionConfig;
  }

  private pushEvent(ev: PositionSupervisionEvent): void {
    const dedupeKey = `${ev.positionId}:${ev.action}`;
    const now = Date.now();
    const lastMs = this.lastEventDedupeMs.get(dedupeKey) ?? 0;
    if (!ev.executed && now - lastMs < 5 * 60_000) {
      return;
    }
    this.lastEventDedupeMs.set(dedupeKey, now);
    if (ev.executed) {
      appendDossierSupervisionEvent(this.store.state, {
        positionId: ev.positionId,
        action: ev.action,
        detail: `${ev.rationale} (R=${ev.currentRMultiple})`,
      });
    }

    if (!this.store.state.positionSupervisionEvents) {
      this.store.state.positionSupervisionEvents = [];
    }
    this.store.state.positionSupervisionEvents.unshift(ev);
    if (this.store.state.positionSupervisionEvents.length > 150) {
      this.store.state.positionSupervisionEvents.length = 150;
    }
  }

  private getCandlesForPosition(
    environment: BrokerEnvironment,
    brokerEpic: string,
    resolution: CandleResolution
  ): Candle[] | null {
    const direct =
      this.marketFeed.getCandles(environment, brokerEpic, resolution, 180_000) ??
      (environment === 'PAPER'
        ? this.marketFeed.getCandles('DEMO', brokerEpic, resolution, 180_000)
        : null);
    if (direct && direct.length > 0) return direct;
    const fallbackRes: CandleResolution = resolution === 'MINUTE_15' ? 'HOUR' : 'MINUTE_15';
    return (
      this.marketFeed.getCandles(environment, brokerEpic, fallbackRes, 300_000) ??
      (environment === 'PAPER'
        ? this.marketFeed.getCandles('DEMO', brokerEpic, fallbackRes, 300_000)
        : null)
    );
  }

  private getHigherTfCandlesForPosition(
    environment: BrokerEnvironment,
    brokerEpic: string,
    baseResolution: CandleResolution
  ): Candle[] | undefined {
    const higherMap: Partial<Record<CandleResolution, CandleResolution>> = {
      MINUTE: 'MINUTE_15',
      MINUTE_5: 'MINUTE_15',
      MINUTE_15: 'HOUR',
      HOUR: 'HOUR_4',
      HOUR_4: 'DAY',
    };
    const htfRes = higherMap[baseResolution];
    if (!htfRes) return undefined;
    const candles =
      this.marketFeed.getCandles(environment, brokerEpic, htfRes, 300_000) ??
      (environment === 'PAPER'
        ? this.marketFeed.getCandles('DEMO', brokerEpic, htfRes, 300_000)
        : null);
    return candles && candles.length > 0 ? candles : undefined;
  }

  private resolveAccountForPosition(pos: Position): BrokerAccount | undefined {
    const envAccount = this.store.state.accounts.find((a) => a.environment === pos.environment);
    const matchingSub = envAccount?.subAccounts?.find((sa) => sa.accountId === pos.accountId);
    if (envAccount && envAccount.accountId === pos.accountId) return envAccount;
    if (envAccount && matchingSub) {
      return {
        ...envAccount,
        accountId: matchingSub.accountId,
        accountName: matchingSub.accountName,
        currency: matchingSub.currency,
        balance: matchingSub.balance,
        equity:
          matchingSub.equity ?? Number((matchingSub.balance + matchingSub.profitLoss).toFixed(2)),
        availableMargin: matchingSub.available,
        usedMargin:
          matchingSub.usedMargin ??
          Math.max(
            0,
            Number(
              (matchingSub.balance + matchingSub.profitLoss - matchingSub.available).toFixed(2)
            )
          ),
      };
    }
    return envAccount;
  }

  private resolveMarginContext(pos: Position): {
    marginLevelPct: number | null;
    marginWarningThresholdPct: number;
  } {
    const acc = this.resolveAccountForPosition(pos);
    const marginLevelPct =
      acc && acc.usedMargin > 0 && acc.equity > 0 ? (acc.equity / acc.usedMargin) * 100 : null;
    const marginWarningThresholdPct = this.store.state.leverageMargin?.marginCallWarningPct ?? 120;
    return { marginLevelPct, marginWarningThresholdPct };
  }

  private findBestCompetingAlternative(
    environment: BrokerEnvironment,
    excludeEpics: Set<string>
  ): CompetingAlternativeInput | null {
    const state = this.store.state;
    const cfg = state.atieConfig;
    const feedEnv = environment === 'LIVE' ? 'LIVE' : 'DEMO';
    const account = state.accounts.find((a) => a.environment === environment);
    const resolution = cfg?.resolution ?? 'MINUTE_15';
    const allQuotes = this.marketFeed.getAllQuotes(environment);
    const openPositions = state.positions.filter(
      (p) => p.environment === environment && p.status === 'OPEN'
    );
    const openAssetClasses = new Set(
      openPositions
        .map((p) => state.instruments.find((i) => i.brokerEpic === p.brokerEpic)?.assetClass)
        .filter(Boolean)
    );

    const allowedUniverse = cfg?.automatedEpicsByEnv?.[environment] ?? [];
    const candidateEpics = Array.from(
      new Set(allowedUniverse.map((ep) => String(ep).trim().toUpperCase()).filter(Boolean))
    ).filter((ep) => !excludeEpics.has(ep));

    if (candidateEpics.length === 0) {
      return null;
    }

    let best: CompetingAlternativeInput | null = null;
    for (const epic of candidateEpics) {
      const inst = state.instruments.find((i) => i.brokerEpic === epic);
      const quote = this.marketFeed.getQuote(environment, epic);
      if (!inst || !quote || quote.quality !== 'VALID' || inst.marketStatus !== 'TRADEABLE') {
        continue;
      }
      const candles =
        this.marketFeed.getCandles(feedEnv, epic, resolution, 180_000) ??
        this.marketFeed.getCandles(environment, epic, resolution, 180_000);
      if (!candles || candles.length < 40) continue;

      const analysis = runAtieAnalysis({
        state,
        environment,
        instrument: inst,
        quote,
        allQuotes,
        candles,
        resolution,
        account,
      });
      if (
        analysis.verdict === 'ACTIONABLE_PROPOSAL' &&
        analysis.proposal &&
        analysis.proposal.expectedValueNetCostR > 0
      ) {
        const estMargin =
          (analysis.proposal.suggestedSize *
            analysis.proposal.entryPrice *
            (inst.spec.contractSize || 1)) /
          Math.max(1, inst.spec.leverageMax || 20);
        const feasibleAfterCosts =
          analysis.proposal.suggestedSize >= inst.spec.minDealSize &&
          (!account || account.availableMargin >= estMargin);
        const correlationPenaltyR = openAssetClasses.has(inst.assetClass) ? 0.08 : 0;
        const netExpectedValueAfterSwitchR = Number(
          Math.max(0, analysis.proposal.expectedValueNetCostR - correlationPenaltyR).toFixed(3)
        );
        if (!feasibleAfterCosts) continue;
        if (!best || netExpectedValueAfterSwitchR > (best.netExpectedValueAfterSwitchR ?? best.expectedValueR)) {
          best = {
            epic,
            expectedValueR: analysis.proposal.expectedValueNetCostR,
            netExpectedValueAfterSwitchR,
            feasibleAfterCosts,
            correlationPenaltyR,
          };
        }
      }
    }
    return best;
  }

  private upsertActiveDecision(decision: ActiveTradeDecision): void {
    const list = (this.store.state.activeTradeDecisions ?? []).filter(
      (d) =>
        d.positionId !== decision.positionId &&
        this.store.state.positions.some(
          (p) => p.positionId === d.positionId && p.status === 'OPEN'
        )
    );
    list.unshift(decision);
    if (list.length > 60) list.length = 60;
    this.store.state.activeTradeDecisions = list;
  }

  public async evaluatePositionTick(
    environment: BrokerEnvironment,
    brokerEpic: string
  ): Promise<PositionSupervisionEvent[]> {
    const cfg = this.getConfig();
    if (!cfg.enabled) return [];

    const throttleKey = `${environment}:${brokerEpic}`;
    const now = Date.now();
    if (now - (this.lastTickCheckMs.get(throttleKey) ?? 0) < 3_000) {
      return [];
    }
    this.lastTickCheckMs.set(throttleKey, now);

    const openForEpic = this.store.state.positions.filter(
      (p) => p.environment === environment && p.status === 'OPEN' && p.brokerEpic === brokerEpic
    );
    if (openForEpic.length === 0) return [];

    const events: PositionSupervisionEvent[] = [];
    for (const pos of openForEpic) {
      const ev = await this.evaluateSinglePosition(pos, false, null);
      if (ev) events.push(ev);
    }
    return events;
  }

  public async evaluateActivePortfolio(
    environment: BrokerEnvironment,
    manualTrigger = false
  ): Promise<ActiveTradeDecision[]> {
    const openPositions = this.store.state.positions.filter(
      (p) => p.environment === environment && p.status === 'OPEN'
    );
    if (openPositions.length === 0) {
      this.store.state.activeTradeDecisions = [];
      return [];
    }

    const openEpics = new Set(openPositions.map((p) => p.brokerEpic));
    const bestAlt = this.findBestCompetingAlternative(environment, openEpics);
    const decisions: ActiveTradeDecision[] = [];

    for (const pos of openPositions) {
      const decision = await this.evaluateActiveForPosition(pos, bestAlt, manualTrigger);
      if (decision) decisions.push(decision);
    }

    // Prune closed position decisions
    const openIds = new Set(openPositions.map((p) => p.positionId));
    this.store.state.activeTradeDecisions = (this.store.state.activeTradeDecisions ?? []).filter(
      (d) => openIds.has(d.positionId)
    );
    return decisions;
  }

  public async runSupervisionSweep(
    environment?: BrokerEnvironment,
    manualTrigger = false
  ): Promise<PositionSupervisionEvent[]> {
    const cfg = this.getConfig();
    if (!cfg.enabled && !manualTrigger) return [];

    const openPositions = this.store.state.positions.filter(
      (p) => p.status === 'OPEN' && (!environment || p.environment === environment)
    );
    const activeEnv = environment ?? this.store.state.activeEnvironment;
    const openEpics = new Set(openPositions.map((p) => p.brokerEpic));
    const bestAlt = openPositions.length > 0 ? this.findBestCompetingAlternative(activeEnv, openEpics) : null;

    const events: PositionSupervisionEvent[] = [];
    for (const pos of openPositions) {
      const ev = await this.evaluateSinglePosition(pos, manualTrigger, bestAlt);
      if (ev) events.push(ev);
    }
    return events;
  }

  public async executeActiveAction(
    positionId: string,
    requestedAction: Exclude<ActiveTradeAction, 'HOLD'>,
    actor: string
  ): Promise<{ decision: ActiveTradeDecision; position: Position }> {
    const pos = this.store.state.positions.find((p) => p.positionId === positionId);
    if (!pos) throw new Error('Position not found');
    if (pos.status !== 'OPEN') throw new Error('Position is already closed');
    if (
      pos.reconciliationStatus === 'RECONCILIATION_REQUIRED' ||
      pos.reconciliationStatus === 'CLOSE_PENDING'
    ) {
      throw new Error(`Position ${pos.dealId} is already awaiting broker close reconciliation`);
    }

    const inst = this.store.state.instruments.find(
      (i) => i.instrumentId === pos.instrumentId || i.brokerEpic === pos.brokerEpic
    );
    if (!inst) throw new Error(`Instrument metadata missing for ${pos.brokerEpic}`);

    const resolution: CandleResolution =
      this.store.state.strategies.find((s) => s.strategyId === pos.strategyId)?.resolution ??
      this.store.state.atieConfig?.resolution ??
      'MINUTE_15';
    const quote = this.marketFeed.getQuote(pos.environment, pos.brokerEpic);
    const candles = this.getCandlesForPosition(pos.environment, pos.brokerEpic, resolution) ?? [];
    const higherTfCandles = this.getHigherTfCandlesForPosition(pos.environment, pos.brokerEpic, resolution);
    const { marginLevelPct, marginWarningThresholdPct } = this.resolveMarginContext(pos);
    const openEpics = new Set(
      this.store.state.positions
        .filter((p) => p.environment === pos.environment && p.status === 'OPEN')
        .map((p) => p.brokerEpic)
    );
    const bestAlt = this.findBestCompetingAlternative(pos.environment, openEpics);

    const decision: ActiveTradeDecision =
      candles.length >= 20
        ? evaluateActivePositionDecision({
            position: pos,
            instrument: inst,
            quote,
            candles,
            higherTfCandles,
            bestAlternative: bestAlt,
            partialAlreadyTaken: false,
            marginLevelPct,
            marginWarningThresholdPct,
          })
        : {
            decisionId: `atd-${crypto.randomBytes(4).toString('hex')}`,
            positionId: pos.positionId,
            dealId: pos.dealId,
            environment: pos.environment,
            brokerEpic: pos.brokerEpic,
            assetClass: inst.assetClass,
            direction: pos.direction,
            action: requestedAction,
            executed: false,
            probTargetHit: 0.5,
            probStopHit: 0.35,
            estimateBasis: 'HEURISTIC_ESTIMATE',
            calibrationNote:
              'P(TP)/P(SL) and EV_hold are uncalibrated heuristic microstructure estimates, not empirically calibrated probabilities.',
            unrealizedR: 0,
            mfeR: pos.mfeR ?? 0,
            maeR: pos.maeR ?? 0,
            remainingTargetR: 1.5,
            downsideRiskR: 1.0,
            remainingCostR: 0.05,
            realizedPartialPnl: pos.realizedPartialPnl ?? 0,
            marginUsed: pos.marginUsed,
            holdingBars: 1,
            timeInPositionMinutes: 1,
            spreadToAtrPct: 0,
            higherTfTrend: 'UNAVAILABLE',
            expectedValueHoldR: 0,
            bestAlternativeEpic: bestAlt?.epic ?? null,
            bestAlternativeEvR: bestAlt?.expectedValueR ?? 0,
            opportunityCostR: bestAlt?.expectedValueR ?? 0,
            suggestedStopLevel: pos.stopLoss,
            suggestedCloseFraction: requestedAction === 'PARTIAL_CLOSE' ? 0.5 : 1,
            suggestedCloseSize: requestedAction === 'PARTIAL_CLOSE' ? pos.size * 0.5 : pos.size,
            microstructureVerdict: 'BALANCED_CONTEST' as const,
            rationale: `Manual operator trigger for ${requestedAction}`,
            evaluatedAt: new Date().toISOString(),
          };

    let updatedPos = pos;
    let executed = false;
    let noteSuffix = ` · Executed (${requestedAction})`;

    if (requestedAction === 'TRAIL_STOP' || requestedAction === 'PROTECT_PROFIT') {
      let targetSl = decision.suggestedStopLevel;
      if (targetSl === null || targetSl === pos.stopLoss) {
        const markPrice =
          pos.direction === 'BUY' ? quote?.bid ?? pos.currentBid : quote?.ask ?? pos.currentAsk;
        const spread = quote?.spread ?? Math.max(0, pos.currentAsk - pos.currentBid);
        const riskUnit =
          pos.stopLoss !== null
            ? Math.abs(pos.entryPrice - pos.stopLoss)
            : Math.max(spread * 3, pos.entryPrice * 0.005);
        const unrealizedR =
          riskUnit > 0
            ? (pos.direction === 'BUY' ? markPrice - pos.entryPrice : pos.entryPrice - markPrice) /
              riskUnit
            : 0;
        const protectCalc = computeProfitProtectStop({
          direction: pos.direction,
          entryPrice: pos.entryPrice,
          markPrice,
          spread,
          unrealizedR,
          riskUnit,
          currentStopLoss: pos.stopLoss,
          tickSize: inst.spec.tickSize,
          minStopDistancePct: inst.spec.minStopDistancePct,
        });
        if (protectCalc.tightened && protectCalc.suggestedStop !== null) {
          targetSl = protectCalc.suggestedStop;
        }
      }
      if (targetSl === null || targetSl === pos.stopLoss) {
        throw new Error(
          requestedAction === 'PROTECT_PROFIT'
            ? 'Position is not yet sufficiently in profit to tighten stop-loss safely'
            : 'No tighter ATR trailing stop improvement is available right now'
        );
      }
      updatedPos = await this.riskEngine.amendPosition(
        pos.positionId,
        targetSl,
        pos.takeProfit,
        actor,
        { preventLoosening: true }
      );
      executed = true;
    } else if (requestedAction === 'PARTIAL_CLOSE') {
      const fraction =
        decision.suggestedCloseFraction > 0 && decision.suggestedCloseFraction < 1
          ? decision.suggestedCloseFraction
          : 0.5;
      const res = await this.riskEngine.partialClosePosition(
        pos.positionId,
        { closeFraction: fraction, allowFullFallback: false },
        actor
      );
      updatedPos = res.position;
      this.lastPartialCloseAtMs.set(pos.positionId, Date.now());
      if (
        !res.closedFull &&
        decision.suggestedStopLevel !== null &&
        decision.suggestedStopLevel !== updatedPos.stopLoss
      ) {
        updatedPos = await this.riskEngine
          .amendPosition(
            pos.positionId,
            decision.suggestedStopLevel,
            updatedPos.takeProfit,
            actor,
            { preventLoosening: true }
          )
          .catch(() => updatedPos);
      }
      executed = res.position.reconciliationStatus !== 'RECONCILIATION_REQUIRED';
      if (!executed) {
        noteSuffix = ' · Partial close dispatched; awaiting broker confirmation reconciliation';
      }
    } else {
      updatedPos = await this.riskEngine.closePosition(pos.positionId, actor);
      executed = updatedPos.status === 'CLOSED';
      if (!executed) {
        noteSuffix = ' · Close dispatched; awaiting broker confirmation reconciliation';
      }
    }

    if (executed) {
      updatedPos.lastManagedAt = decision.evaluatedAt;
      updatedPos.lastManagementAction = requestedAction;
      appendDossierSupervisionEvent(this.store.state, {
        positionId: updatedPos.positionId,
        action: requestedAction,
        detail: `${decision.rationale}${noteSuffix}`,
      });
    }

    const executedDecision: ActiveTradeDecision = {
      ...decision,
      action: requestedAction,
      executed,
      rationale: `${decision.rationale}${noteSuffix}`,
    };
    this.upsertActiveDecision(executedDecision);
    this.store.save();
    return { decision: executedDecision, position: updatedPos };
  }

  private roundPrice(value: number, tickSize?: number): number {
    if (!tickSize || tickSize <= 0) {
      return Number(value.toFixed(value < 5 ? 5 : 4));
    }
    const tickStr = tickSize.toString();
    const decimals = tickStr.includes('.') ? Math.min(6, tickStr.split('.')[1].length) : 0;
    return Number((Math.round(value / tickSize) * tickSize).toFixed(decimals));
  }

  private async evaluateActiveForPosition(
    pos: Position,
    bestAlt: CompetingAlternativeInput | null,
    _manualTrigger: boolean
  ): Promise<ActiveTradeDecision | null> {
    if (this.inFlightPositions.has(pos.positionId)) return null;
    this.inFlightPositions.add(pos.positionId);
    try {
      const state = this.store.state;
      const cfg = this.getConfig();
      const activeMgmtOn = state.atieConfig?.activeTradeManagementEnabled !== false;
      const inst = state.instruments.find(
        (i) => i.instrumentId === pos.instrumentId || i.brokerEpic === pos.brokerEpic
      );
      if (!inst) return null;

      const quote = this.marketFeed.getQuote(pos.environment, pos.brokerEpic);
      const resolution: CandleResolution =
        state.strategies.find((s) => s.strategyId === pos.strategyId)?.resolution ??
        state.atieConfig?.resolution ??
        'MINUTE_15';
      const candles = this.getCandlesForPosition(pos.environment, pos.brokerEpic, resolution);
      if (!candles || candles.length < 20) return null;

      const higherTfCandles = this.getHigherTfCandlesForPosition(
        pos.environment,
        pos.brokerEpic,
        resolution
      );
      const { marginLevelPct, marginWarningThresholdPct } = this.resolveMarginContext(pos);

      const lastPartialMs = this.lastPartialCloseAtMs.get(pos.positionId) ?? 0;
      const partialCooldownActive = Date.now() - lastPartialMs < 10 * 60_000;

      const decision = evaluateActivePositionDecision({
        position: pos,
        instrument: inst,
        quote,
        candles,
        higherTfCandles,
        bestAlternative: bestAlt,
        partialAlreadyTaken: partialCooldownActive,
        marginLevelPct,
        marginWarningThresholdPct,
      });

      const pendingReconciliation =
        pos.reconciliationStatus === 'RECONCILIATION_REQUIRED' ||
        pos.reconciliationStatus === 'CLOSE_PENDING' ||
        pos.reconciliationStatus === 'PARTIAL_CLOSE_PENDING';

      const canAutoExecute =
        !pendingReconciliation &&
        activeMgmtOn &&
        cfg.autoAdjustProtection &&
        quote?.quality === 'VALID' &&
        inst.marketStatus === 'TRADEABLE';

      let executed = false;
      if (canAutoExecute && decision.action !== 'HOLD') {
        try {
          if (
            (decision.action === 'TRAIL_STOP' || decision.action === 'PROTECT_PROFIT') &&
            decision.suggestedStopLevel !== null
          ) {
            await this.riskEngine.amendPosition(
              pos.positionId,
              decision.suggestedStopLevel,
              pos.takeProfit,
              'ATHEER Active AI Manager',
              { preventLoosening: true }
            );
            executed = true;
            this.pushEvent({
              eventId: `sup-${crypto.randomBytes(4).toString('hex')}`,
              timestamp: decision.evaluatedAt,
              environment: pos.environment,
              positionId: pos.positionId,
              dealId: pos.dealId,
              brokerEpic: pos.brokerEpic,
              action: decision.action === 'PROTECT_PROFIT' ? 'PROTECT_PROFIT' : 'TRAIL_STOP_LOSS',
              executed: true,
              previousStopLoss: pos.stopLoss,
              newStopLoss: decision.suggestedStopLevel,
              currentRMultiple: decision.unrealizedR,
              spreadToAtrPct: decision.spreadToAtrPct ?? 0,
              volatilityRatio: 1,
              rationale: decision.rationale,
            });
          } else if (
            decision.action === 'PARTIAL_CLOSE' &&
            !partialCooldownActive &&
            decision.suggestedCloseFraction > 0
          ) {
            const partialRes = await this.riskEngine.partialClosePosition(
              pos.positionId,
              { closeFraction: decision.suggestedCloseFraction, allowFullFallback: false },
              'ATHEER Active AI Manager'
            );
            executed = partialRes.position.reconciliationStatus !== 'RECONCILIATION_REQUIRED';
            if (executed) {
              this.lastPartialCloseAtMs.set(pos.positionId, Date.now());
            }
            if (!partialRes.closedFull && executed && decision.suggestedStopLevel !== null) {
              await this.riskEngine
                .amendPosition(
                  pos.positionId,
                  decision.suggestedStopLevel,
                  partialRes.position.takeProfit,
                  'ATHEER Active AI Manager',
                  { preventLoosening: true }
                )
                .catch(() => {});
            }
            this.pushEvent({
              eventId: `sup-${crypto.randomBytes(4).toString('hex')}`,
              timestamp: decision.evaluatedAt,
              environment: pos.environment,
              positionId: pos.positionId,
              dealId: pos.dealId,
              brokerEpic: pos.brokerEpic,
              action: 'PARTIAL_CLOSE',
              executed,
              previousStopLoss: pos.stopLoss,
              newStopLoss: decision.suggestedStopLevel,
              currentRMultiple: decision.unrealizedR,
              spreadToAtrPct: decision.spreadToAtrPct ?? 0,
              volatilityRatio: 1,
              rationale: decision.rationale,
            });
          } else if (EXIT_ACTIONS.has(decision.action)) {
            const closedPos = await this.riskEngine.closePosition(
              pos.positionId,
              'ATHEER Active AI Manager'
            );
            executed = closedPos.status === 'CLOSED';
            if (!executed) {
              decision.rationale += ' (Awaiting broker close confirmation reconciliation)';
            }
            this.pushEvent({
              eventId: `sup-${crypto.randomBytes(4).toString('hex')}`,
              timestamp: decision.evaluatedAt,
              environment: pos.environment,
              positionId: pos.positionId,
              dealId: pos.dealId,
              brokerEpic: pos.brokerEpic,
              action: decision.action as Exclude<ActiveTradeAction, 'TRAIL_STOP' | 'HOLD'>,
              executed,
              previousStopLoss: pos.stopLoss,
              newStopLoss: pos.stopLoss,
              currentRMultiple: decision.unrealizedR,
              spreadToAtrPct: decision.spreadToAtrPct ?? 0,
              volatilityRatio: 1,
              rationale: decision.rationale,
            });
          }
        } catch (err) {
          decision.rationale += ` (Execution deferred: ${err instanceof Error ? err.message : 'unavailable'})`;
        }
      } else if (pendingReconciliation) {
        decision.rationale = `Awaiting broker reconciliation (${pos.reconciliationStatus}); duplicate automated orders paused. ${decision.rationale}`;
      }

      if (executed) {
        const livePos = this.store.state.positions.find((p) => p.positionId === pos.positionId);
        if (livePos) {
          livePos.lastManagedAt = decision.evaluatedAt;
          livePos.lastManagementAction = decision.action;
        }
      }

      decision.executed = executed;
      this.upsertActiveDecision(decision);
      return decision;
    } finally {
      this.inFlightPositions.delete(pos.positionId);
    }
  }

  private async evaluateSinglePosition(
    pos: Position,
    manualTrigger: boolean,
    bestAlt: CompetingAlternativeInput | null
  ): Promise<PositionSupervisionEvent | null> {
    if (this.inFlightPositions.has(pos.positionId)) return null;
    this.inFlightPositions.add(pos.positionId);

    try {
      const cfg = this.getConfig();
      const state = this.store.state;
      const nowIso = new Date().toISOString();
      const inst = state.instruments.find((i) => i.brokerEpic === pos.brokerEpic);
      const quote = this.marketFeed.getQuote(pos.environment, pos.brokerEpic);
      const account = this.resolveAccountForPosition(pos);
      const policy = state.riskPolicy[pos.environment];

      const markPrice =
        pos.direction === 'BUY'
          ? quote?.bid ?? pos.currentBid
          : quote?.ask ?? pos.currentAsk;

      const resolution =
        state.strategies.find((s) => s.strategyId === pos.strategyId)?.resolution ?? 'MINUTE_15';
      const candles = this.getCandlesForPosition(pos.environment, pos.brokerEpic, resolution);
      const higherTfCandles = this.getHigherTfCandlesForPosition(
        pos.environment,
        pos.brokerEpic,
        resolution
      );
      const recentAtr = computeRecentAtr(candles, 14);
      const baselineAtr = computeBaselineAtr(candles, 14);
      const volatilityRatio =
        baselineAtr > 0 ? Number((recentAtr / baselineAtr).toFixed(2)) : 1.0;

      const spread = quote?.spread ?? Math.max(0, pos.currentAsk - pos.currentBid);
      const fallbackAtr = recentAtr > 0 ? recentAtr : markPrice * 0.005;
      const spreadToAtrPct =
        fallbackAtr > 0 ? Number(((spread / fallbackAtr) * 100).toFixed(1)) : 0;

      const stopRiskDist =
        pos.stopLoss !== null && Number.isFinite(pos.stopLoss)
          ? Math.abs(pos.entryPrice - pos.stopLoss)
          : fallbackAtr * 1.5;
      const directionalProfit =
        pos.direction === 'BUY' ? markPrice - pos.entryPrice : pos.entryPrice - markPrice;
      const currentRMultiple =
        stopRiskDist > 0 ? Number((directionalProfit / stopRiskDist).toFixed(2)) : 0;

      const pendingReconciliation =
        pos.reconciliationStatus === 'RECONCILIATION_REQUIRED' ||
        pos.reconciliationStatus === 'CLOSE_PENDING' ||
        pos.reconciliationStatus === 'PARTIAL_CLOSE_PENDING';

      if (pendingReconciliation) {
        if (manualTrigger) {
          const ev: PositionSupervisionEvent = {
            eventId: `sup-${crypto.randomBytes(4).toString('hex')}`,
            timestamp: nowIso,
            environment: pos.environment,
            positionId: pos.positionId,
            dealId: pos.dealId,
            brokerEpic: pos.brokerEpic,
            action: 'HOLD',
            executed: false,
            previousStopLoss: pos.stopLoss,
            newStopLoss: pos.stopLoss,
            currentRMultiple,
            spreadToAtrPct,
            volatilityRatio,
            rationale: `Position awaiting broker reconciliation (${pos.reconciliationStatus}); duplicate close/amend actions suppressed`,
          };
          this.pushEvent(ev);
          return ev;
        }
        return null;
      }

      const quoteAgeMs = quote ? Date.now() - Date.parse(quote.ingestedAt) : Infinity;

      // Priority 1: Stale Quote or Market Feed Degradation
      if (!quote || quote.quality !== 'VALID' || quoteAgeMs > policy.maxQuoteAgeMs * 2) {
        const ev: PositionSupervisionEvent = {
          eventId: `sup-${crypto.randomBytes(4).toString('hex')}`,
          timestamp: nowIso,
          environment: pos.environment,
          positionId: pos.positionId,
          dealId: pos.dealId,
          brokerEpic: pos.brokerEpic,
          action: 'ALERT_STALE_QUOTE',
          executed: false,
          previousStopLoss: pos.stopLoss,
          newStopLoss: pos.stopLoss,
          currentRMultiple,
          spreadToAtrPct,
          volatilityRatio,
          rationale: `Quote freshness degraded (${Number.isFinite(quoteAgeMs) ? `${Math.round(quoteAgeMs)}ms` : 'MISSING'}); preserving broker SL/TP`,
        };
        this.pushEvent(ev);
        return ev;
      }

      // Priority 2: Margin Pressure Check (mild warning returns alert; critical breach escalates to EMERGENCY_EXIT)
      const marginLevelPct =
        account && account.equity > 0 && account.usedMargin > 0
          ? (account.equity / account.usedMargin) * 100
          : null;
      const marginWarningThreshold = state.leverageMargin?.marginCallWarningPct ?? 120;
      const criticalMarginThreshold = Math.max(85, marginWarningThreshold * 0.8);
      const isCriticalMarginBreach =
        marginLevelPct !== null && marginLevelPct < criticalMarginThreshold;

      if (marginLevelPct !== null && marginLevelPct < marginWarningThreshold && !isCriticalMarginBreach) {
        const ev: PositionSupervisionEvent = {
          eventId: `sup-${crypto.randomBytes(4).toString('hex')}`,
          timestamp: nowIso,
          environment: pos.environment,
          positionId: pos.positionId,
          dealId: pos.dealId,
          brokerEpic: pos.brokerEpic,
          action: 'ALERT_MARGIN_PRESSURE',
          executed: false,
          previousStopLoss: pos.stopLoss,
          newStopLoss: pos.stopLoss,
          currentRMultiple,
          spreadToAtrPct,
          volatilityRatio,
          rationale: `Margin level ${marginLevelPct.toFixed(1)}% below warning threshold ${marginWarningThreshold}%`,
        };
        this.pushEvent(ev);
        return ev;
      }

      // Priority 3: Spread Expansion / Volatility Spike Alerts (unless emergency margin/spread close applies)
      const activeMgmtOn = state.atieConfig?.activeTradeManagementEnabled !== false;
      if (!isCriticalMarginBreach && spreadToAtrPct > cfg.maxSpreadToAtrWarningPct && spreadToAtrPct < 55) {
        const ev: PositionSupervisionEvent = {
          eventId: `sup-${crypto.randomBytes(4).toString('hex')}`,
          timestamp: nowIso,
          environment: pos.environment,
          positionId: pos.positionId,
          dealId: pos.dealId,
          brokerEpic: pos.brokerEpic,
          action: 'ALERT_SPREAD_EXPANSION',
          executed: false,
          previousStopLoss: pos.stopLoss,
          newStopLoss: pos.stopLoss,
          currentRMultiple,
          spreadToAtrPct,
          volatilityRatio,
          rationale: `Spread-to-ATR expanded to ${spreadToAtrPct}% (limit ${cfg.maxSpreadToAtrWarningPct}%); widening risk monitored`,
        };
        this.pushEvent(ev);
        return ev;
      }

      if (!isCriticalMarginBreach && volatilityRatio >= cfg.volatilitySpikeMultiplier) {
        const ev: PositionSupervisionEvent = {
          eventId: `sup-${crypto.randomBytes(4).toString('hex')}`,
          timestamp: nowIso,
          environment: pos.environment,
          positionId: pos.positionId,
          dealId: pos.dealId,
          brokerEpic: pos.brokerEpic,
          action: 'ALERT_VOLATILITY_SPIKE',
          executed: false,
          previousStopLoss: pos.stopLoss,
          newStopLoss: pos.stopLoss,
          currentRMultiple,
          spreadToAtrPct,
          volatilityRatio,
          rationale: `ATR volatility spiked ${volatilityRatio}x above baseline (${cfg.volatilitySpikeMultiplier}x threshold)`,
        };
        this.pushEvent(ev);
        return ev;
      }

      // Priority 4: Strategy Drift Warning
      if (!isCriticalMarginBreach && pos.strategyId) {
        const recentCmds = state.orders
          .filter((o) => o.strategyId === pos.strategyId && o.state === 'REJECTED')
          .slice(0, 5);
        if (recentCmds.length >= 4) {
          const ev: PositionSupervisionEvent = {
            eventId: `sup-${crypto.randomBytes(4).toString('hex')}`,
            timestamp: nowIso,
            environment: pos.environment,
            positionId: pos.positionId,
            dealId: pos.dealId,
            brokerEpic: pos.brokerEpic,
            action: 'ALERT_STRATEGY_DRIFT',
            executed: false,
            previousStopLoss: pos.stopLoss,
            newStopLoss: pos.stopLoss,
            currentRMultiple,
            spreadToAtrPct,
            volatilityRatio,
            rationale: `Origin strategy ${pos.strategyId} has elevated rejections; position protection tightened on alert`,
          };
          this.pushEvent(ev);
          return ev;
        }
      }

      // Priority 5: Adaptive Candlestick Microstructure & EV Decision when >=20 bars available
      if (inst && candles && candles.length >= 20) {
        const lastPartialMs = this.lastPartialCloseAtMs.get(pos.positionId) ?? 0;
        const partialCooldownActive = Date.now() - lastPartialMs < 10 * 60_000;
        const decision = evaluateActivePositionDecision({
          position: pos,
          instrument: inst,
          quote,
          candles,
          higherTfCandles,
          bestAlternative: bestAlt,
          partialAlreadyTaken: partialCooldownActive,
          marginLevelPct,
          marginWarningThresholdPct: marginWarningThreshold,
        });

        let executed = false;
        if (activeMgmtOn && cfg.autoAdjustProtection && decision.action !== 'HOLD') {
          try {
            if (
              (decision.action === 'TRAIL_STOP' || decision.action === 'PROTECT_PROFIT') &&
              decision.suggestedStopLevel !== null
            ) {
              await this.riskEngine.amendPosition(
                pos.positionId,
                decision.suggestedStopLevel,
                pos.takeProfit,
                'ATHEER Active AI Manager',
                { preventLoosening: true }
              );
              executed = true;
            } else if (
              decision.action === 'PARTIAL_CLOSE' &&
              !partialCooldownActive &&
              decision.suggestedCloseFraction > 0
            ) {
              const pRes = await this.riskEngine.partialClosePosition(
                pos.positionId,
                { closeFraction: decision.suggestedCloseFraction, allowFullFallback: false },
                'ATHEER Active AI Manager'
              );
              executed = pRes.position.reconciliationStatus !== 'RECONCILIATION_REQUIRED';
              if (executed) {
                this.lastPartialCloseAtMs.set(pos.positionId, Date.now());
              }
              if (!pRes.closedFull && executed && decision.suggestedStopLevel !== null) {
                await this.riskEngine
                  .amendPosition(
                    pos.positionId,
                    decision.suggestedStopLevel,
                    pRes.position.takeProfit,
                    'ATHEER Active AI Manager',
                    { preventLoosening: true }
                  )
                  .catch(() => {});
              }
            } else if (EXIT_ACTIONS.has(decision.action)) {
              const closedPos = await this.riskEngine.closePosition(
                pos.positionId,
                'ATHEER Active AI Manager'
              );
              executed = closedPos.status === 'CLOSED';
              if (!executed) {
                decision.rationale += ' (Awaiting broker close confirmation reconciliation)';
              }
            }
          } catch (err) {
            decision.rationale += ` (Deferred: ${err instanceof Error ? err.message : 'unavailable'})`;
          }
        }

        if (executed) {
          const livePos = this.store.state.positions.find((p) => p.positionId === pos.positionId);
          if (livePos) {
            livePos.lastManagedAt = decision.evaluatedAt;
            livePos.lastManagementAction = decision.action;
          }
        }

        decision.executed = executed;
        this.upsertActiveDecision(decision);

        if (decision.action !== 'HOLD' || manualTrigger) {
          const mappedAction: PositionSupervisionEvent['action'] =
            decision.action === 'TRAIL_STOP'
              ? 'TRAIL_STOP_LOSS'
              : (decision.action as Exclude<ActiveTradeAction, 'TRAIL_STOP'>);
          const ev: PositionSupervisionEvent = {
            eventId: `sup-${crypto.randomBytes(4).toString('hex')}`,
            timestamp: nowIso,
            environment: pos.environment,
            positionId: pos.positionId,
            dealId: pos.dealId,
            brokerEpic: pos.brokerEpic,
            action: mappedAction,
            executed,
            previousStopLoss: pos.stopLoss,
            newStopLoss: decision.suggestedStopLevel,
            currentRMultiple,
            spreadToAtrPct,
            volatilityRatio,
            rationale: decision.rationale,
          };
          this.pushEvent(ev);
          if (executed) this.store.save();
          return ev;
        }
        return null;
      }

      // Priority 6: Fallback Protective Stop-Loss Tightening when insufficient bars are cached
      const minStopDist = markPrice * ((inst?.spec.minStopDistancePct ?? 0.05) / 100);
      let candidateSl: number | null = null;
      let actionType: 'MOVE_SL_BREAKEVEN' | 'TRAIL_STOP_LOSS' | 'HOLD' = 'HOLD';
      let rationale = `Position nominal at ${currentRMultiple}R · Spread/ATR ${spreadToAtrPct}% · Vol ${volatilityRatio}x`;

      if (currentRMultiple >= cfg.trailingTriggerR && stopRiskDist > 0) {
        const rawTrail =
          pos.direction === 'BUY'
            ? markPrice - stopRiskDist * cfg.trailingDistanceR
            : markPrice + stopRiskDist * cfg.trailingDistanceR;
        const rounded = this.roundPrice(rawTrail, inst?.spec.tickSize);
        const strictlyTighter =
          pos.stopLoss === null ||
          (pos.direction === 'BUY' ? rounded > pos.stopLoss : rounded < pos.stopLoss);
        const validBrokerDist =
          pos.direction === 'BUY'
            ? markPrice - rounded >= minStopDist
            : rounded - markPrice >= minStopDist;
        if (strictlyTighter && validBrokerDist) {
          candidateSl = rounded;
          actionType = 'TRAIL_STOP_LOSS';
          rationale = `Trailing SL advanced to ${rounded} at +${currentRMultiple}R profit (trail ${cfg.trailingDistanceR}R)`;
        }
      } else if (currentRMultiple >= cfg.breakevenTriggerR) {
        const beOffset = Math.max(spread * 0.25, markPrice * 0.0001);
        const rawBe = pos.direction === 'BUY' ? pos.entryPrice + beOffset : pos.entryPrice - beOffset;
        const rounded = this.roundPrice(rawBe, inst?.spec.tickSize);
        const notAlreadyAtBe =
          pos.stopLoss === null ||
          (pos.direction === 'BUY' ? rounded > pos.stopLoss : rounded < pos.stopLoss);
        const validBrokerDist =
          pos.direction === 'BUY'
            ? markPrice - rounded >= minStopDist
            : rounded - markPrice >= minStopDist;
        if (notAlreadyAtBe && validBrokerDist) {
          candidateSl = rounded;
          actionType = 'MOVE_SL_BREAKEVEN';
          rationale = `Moved SL to breakeven+buffer (${rounded}) after reaching +${currentRMultiple}R`;
        }
      }

      if (candidateSl !== null && actionType !== 'HOLD') {
        let executed = false;

        if (cfg.autoAdjustProtection) {
          try {
            await this.riskEngine.amendPosition(
              pos.positionId,
              candidateSl,
              pos.takeProfit,
              'ATHEER Position Supervision',
              { preventLoosening: true }
            );
            executed = true;
          } catch (err) {
            rationale += ` (Broker amend skipped: ${err instanceof Error ? err.message : 'session inactive'})`;
          }
        } else {
          rationale += ' (Auto-adjust disabled; advisory recommendation only)';
        }

        const ev: PositionSupervisionEvent = {
          eventId: `sup-${crypto.randomBytes(4).toString('hex')}`,
          timestamp: nowIso,
          environment: pos.environment,
          positionId: pos.positionId,
          dealId: pos.dealId,
          brokerEpic: pos.brokerEpic,
          action: actionType,
          executed,
          previousStopLoss: pos.stopLoss,
          newStopLoss: candidateSl,
          currentRMultiple,
          spreadToAtrPct,
          volatilityRatio,
          rationale,
        };
        this.pushEvent(ev);
        if (executed) {
          this.store.appendAudit({
            actor: 'ATHEER Position Supervision',
            domain: 'POSITION_SUPERVISION',
            environment: pos.environment,
            action: actionType,
            correlationId: pos.dealId,
            summary: `${pos.brokerEpic}: ${rationale}`,
          });
          this.store.save();
        }
        return ev;
      }

      if (manualTrigger) {
        const holdEv: PositionSupervisionEvent = {
          eventId: `sup-${crypto.randomBytes(4).toString('hex')}`,
          timestamp: nowIso,
          environment: pos.environment,
          positionId: pos.positionId,
          dealId: pos.dealId,
          brokerEpic: pos.brokerEpic,
          action: 'HOLD',
          executed: false,
          previousStopLoss: pos.stopLoss,
          newStopLoss: pos.stopLoss,
          currentRMultiple,
          spreadToAtrPct,
          volatilityRatio,
          rationale,
        };
        this.pushEvent(holdEv);
        return holdEv;
      }

      return null;
    } finally {
      this.inFlightPositions.delete(pos.positionId);
    }
  }
}
