import crypto from 'crypto';
import {
  evaluateActivePositionDecision,
  runAtieAnalysis,
} from './atieEngine.ts';
import type { MarketFeedStore } from './marketFeed.ts';
import type { RiskAndOmsEngine } from './riskAndOms.ts';
import type { StateStore } from './store.ts';
import type {
  ActiveTradeAction,
  ActiveTradeDecision,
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

  private findBestCompetingAlternative(
    environment: BrokerEnvironment,
    excludeEpics: Set<string>
  ): { epic: string; expectedValueR: number } | null {
    const state = this.store.state;
    const cfg = state.atieConfig;
    const feedEnv = environment === 'LIVE' ? 'LIVE' : 'DEMO';
    const account = state.accounts.find((a) => a.environment === environment);
    const resolution = cfg?.resolution ?? 'MINUTE_15';
    const allQuotes = this.marketFeed.getAllQuotes(environment);

    const candidateEpics = Array.from(
      new Set([
        ...(cfg?.monitoredEpics ?? []),
        ...state.instruments.filter((i) => i.inWatchlist).map((i) => i.brokerEpic),
        'GOLD',
        'BTCUSD',
        'EURUSD',
        'US500',
        'OIL_CRUDE',
      ])
    ).filter((ep) => !excludeEpics.has(ep));

    let best: { epic: string; expectedValueR: number } | null = null;
    for (const epic of candidateEpics.slice(0, 8)) {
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
        if (!best || analysis.proposal.expectedValueNetCostR > best.expectedValueR) {
          best = {
            epic,
            expectedValueR: analysis.proposal.expectedValueNetCostR,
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
    const openEpics = new Set(
      this.store.state.positions
        .filter((p) => p.environment === pos.environment && p.status === 'OPEN')
        .map((p) => p.brokerEpic)
    );
    const bestAlt = this.findBestCompetingAlternative(pos.environment, openEpics);

    const decision =
      candles.length >= 20
        ? evaluateActivePositionDecision({
            position: pos,
            instrument: inst,
            quote,
            candles,
            bestAlternative: bestAlt,
            partialAlreadyTaken: false,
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
            unrealizedR: 0,
            holdingBars: 1,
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
    if (requestedAction === 'TRAIL_STOP') {
      const targetSl = decision.suggestedStopLevel;
      if (targetSl === null) {
        throw new Error('No tighter ATR trailing stop improvement is available right now');
      }
      updatedPos = await this.riskEngine.amendPosition(
        pos.positionId,
        targetSl,
        pos.takeProfit,
        actor
      );
    } else if (requestedAction === 'PARTIAL_CLOSE') {
      const fraction = decision.suggestedCloseFraction > 0 && decision.suggestedCloseFraction < 1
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
        await this.riskEngine
          .amendPosition(pos.positionId, decision.suggestedStopLevel, updatedPos.takeProfit, actor)
          .catch(() => {});
      }
    } else {
      updatedPos = await this.riskEngine.closePosition(pos.positionId, actor);
    }

    const executedDecision: ActiveTradeDecision = {
      ...decision,
      action: requestedAction,
      executed: true,
      rationale: `${decision.rationale} · Executed (${requestedAction})`,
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
    bestAlt: { epic: string; expectedValueR: number } | null,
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

      const lastPartialMs = this.lastPartialCloseAtMs.get(pos.positionId) ?? 0;
      const partialCooldownActive = Date.now() - lastPartialMs < 10 * 60_000;

      const decision = evaluateActivePositionDecision({
        position: pos,
        instrument: inst,
        quote,
        candles,
        bestAlternative: bestAlt,
        partialAlreadyTaken: partialCooldownActive,
      });

      const canAutoExecute =
        activeMgmtOn &&
        cfg.autoAdjustProtection &&
        quote?.quality === 'VALID' &&
        inst.marketStatus === 'TRADEABLE';

      let executed = false;
      if (canAutoExecute && decision.action !== 'HOLD') {
        try {
          if (decision.action === 'TRAIL_STOP' && decision.suggestedStopLevel !== null) {
            await this.riskEngine.amendPosition(
              pos.positionId,
              decision.suggestedStopLevel,
              pos.takeProfit,
              'ATHEER Active AI Manager'
            );
            executed = true;
            this.pushEvent({
              eventId: `sup-${crypto.randomBytes(4).toString('hex')}`,
              timestamp: decision.evaluatedAt,
              environment: pos.environment,
              positionId: pos.positionId,
              dealId: pos.dealId,
              brokerEpic: pos.brokerEpic,
              action: 'TRAIL_STOP_LOSS',
              executed: true,
              previousStopLoss: pos.stopLoss,
              newStopLoss: decision.suggestedStopLevel,
              currentRMultiple: decision.unrealizedR,
              spreadToAtrPct: 0,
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
            executed = true;
            this.lastPartialCloseAtMs.set(pos.positionId, Date.now());
            if (!partialRes.closedFull && decision.suggestedStopLevel !== null) {
              await this.riskEngine
                .amendPosition(
                  pos.positionId,
                  decision.suggestedStopLevel,
                  partialRes.position.takeProfit,
                  'ATHEER Active AI Manager'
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
              executed: true,
              previousStopLoss: pos.stopLoss,
              newStopLoss: decision.suggestedStopLevel,
              currentRMultiple: decision.unrealizedR,
              spreadToAtrPct: 0,
              volatilityRatio: 1,
              rationale: decision.rationale,
            });
          } else if (
            decision.action === 'TAKE_PROFIT_NOW' ||
            decision.action === 'EXIT_FLAT'
          ) {
            await this.riskEngine.closePosition(
              pos.positionId,
              'ATHEER Active AI Manager'
            );
            executed = true;
            this.pushEvent({
              eventId: `sup-${crypto.randomBytes(4).toString('hex')}`,
              timestamp: decision.evaluatedAt,
              environment: pos.environment,
              positionId: pos.positionId,
              dealId: pos.dealId,
              brokerEpic: pos.brokerEpic,
              action: decision.action,
              executed: true,
              previousStopLoss: pos.stopLoss,
              newStopLoss: pos.stopLoss,
              currentRMultiple: decision.unrealizedR,
              spreadToAtrPct: 0,
              volatilityRatio: 1,
              rationale: decision.rationale,
            });
          }
        } catch (err) {
          decision.rationale += ` (Execution deferred: ${err instanceof Error ? err.message : 'unavailable'})`;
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
    bestAlt: { epic: string; expectedValueR: number } | null
  ): Promise<PositionSupervisionEvent | null> {
    if (this.inFlightPositions.has(pos.positionId)) return null;
    this.inFlightPositions.add(pos.positionId);

    try {
      const cfg = this.getConfig();
      const state = this.store.state;
      const nowIso = new Date().toISOString();
      const inst = state.instruments.find((i) => i.brokerEpic === pos.brokerEpic);
      const quote = this.marketFeed.getQuote(pos.environment, pos.brokerEpic);
      const envAccount = state.accounts.find((a) => a.environment === pos.environment);
      const matchingSub = envAccount?.subAccounts?.find((sa) => sa.accountId === pos.accountId);
      const account =
        envAccount && envAccount.accountId === pos.accountId
          ? envAccount
          : envAccount && matchingSub
          ? {
              ...envAccount,
              accountId: matchingSub.accountId,
              accountName: matchingSub.accountName,
              currency: matchingSub.currency,
              balance: matchingSub.balance,
              equity: matchingSub.equity ?? Number((matchingSub.balance + matchingSub.profitLoss).toFixed(2)),
              availableMargin: matchingSub.available,
              usedMargin:
                matchingSub.usedMargin ??
                Math.max(0, Number((matchingSub.balance + matchingSub.profitLoss - matchingSub.available).toFixed(2))),
            }
          : envAccount;
      const policy = state.riskPolicy[pos.environment];

      const markPrice =
        pos.direction === 'BUY'
          ? quote?.bid ?? pos.currentBid
          : quote?.ask ?? pos.currentAsk;

      const resolution =
        state.strategies.find((s) => s.strategyId === pos.strategyId)?.resolution ?? 'MINUTE_15';
      const candles = this.getCandlesForPosition(pos.environment, pos.brokerEpic, resolution);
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

      // Priority 2: Margin Pressure Check
      if (account && account.equity > 0) {
        const marginLevelPct =
          account.usedMargin > 0 ? (account.equity / account.usedMargin) * 100 : 999;
        const marginWarningThreshold = state.leverageMargin?.marginCallWarningPct ?? 120;
        if (marginLevelPct < marginWarningThreshold) {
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
      }

      // Priority 3: Spread Expansion / Volatility Spike Alerts
      if (spreadToAtrPct > cfg.maxSpreadToAtrWarningPct) {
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

      if (volatilityRatio >= cfg.volatilitySpikeMultiplier) {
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
      if (pos.strategyId) {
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
      const activeMgmtOn = state.atieConfig?.activeTradeManagementEnabled !== false;
      if (inst && candles && candles.length >= 20) {
        const lastPartialMs = this.lastPartialCloseAtMs.get(pos.positionId) ?? 0;
        const partialCooldownActive = Date.now() - lastPartialMs < 10 * 60_000;
        const decision = evaluateActivePositionDecision({
          position: pos,
          instrument: inst,
          quote,
          candles,
          bestAlternative: bestAlt,
          partialAlreadyTaken: partialCooldownActive,
        });

        let executed = false;
        if (activeMgmtOn && cfg.autoAdjustProtection && decision.action !== 'HOLD') {
          try {
            if (decision.action === 'TRAIL_STOP' && decision.suggestedStopLevel !== null) {
              await this.riskEngine.amendPosition(
                pos.positionId,
                decision.suggestedStopLevel,
                pos.takeProfit,
                'ATHEER Active AI Manager'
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
              executed = true;
              this.lastPartialCloseAtMs.set(pos.positionId, Date.now());
              if (!pRes.closedFull && decision.suggestedStopLevel !== null) {
                await this.riskEngine
                  .amendPosition(
                    pos.positionId,
                    decision.suggestedStopLevel,
                    pRes.position.takeProfit,
                    'ATHEER Active AI Manager'
                  )
                  .catch(() => {});
              }
            } else if (
              decision.action === 'TAKE_PROFIT_NOW' ||
              decision.action === 'EXIT_FLAT'
            ) {
              await this.riskEngine.closePosition(
                pos.positionId,
                'ATHEER Active AI Manager'
              );
              executed = true;
            }
          } catch (err) {
            decision.rationale += ` (Deferred: ${err instanceof Error ? err.message : 'unavailable'})`;
          }
        }
        decision.executed = executed;
        this.upsertActiveDecision(decision);

        if (decision.action !== 'HOLD' || manualTrigger) {
          const mappedAction: PositionSupervisionEvent['action'] =
            decision.action === 'TRAIL_STOP'
              ? 'TRAIL_STOP_LOSS'
              : decision.action;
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
              'ATHEER Position Supervision'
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
