import crypto from 'crypto';
import { GeminiApiError } from './aiProvider.ts';
import { ConflictAdjudicator, type CandidateSkillThesis } from './conflictAdjudicator.ts';
import {
  appendDossierSupervisionEvent,
  closeTradeDossier,
  createTradeDossier,
} from './doubleEntryLedger.ts';
import type { ExecutionOrchestrator } from './executionOrchestrator.ts';
import type { MarketFeedStore } from './marketFeed.ts';
import { NewsSentinel } from './newsSentinel.ts';
import { getDateKeyInTimezone } from './performanceLedger.ts';
import type { RiskAndOmsEngine } from './riskAndOms.ts';
import {
  ATIEDeterministicQuant,
  DeterministicSkillBrainAdapter,
  GeminiSkillBrainAdapter,
  LocalAIGatekeeper,
  SkillRepository,
} from './skillRepository.ts';
import {
  calculatePipsBetweenPrices,
  calculateSpreadPips,
  SMCMarketDetector,
} from './smcDetector.ts';
import type { StateStore } from './store.ts';
import type { TelegramNotifier } from './telegramNotifier.ts';
import type {
  BrokerAccount,
  BrokerEnvironment,
  Candle,
  CandleResolution,
  ConflictResolutionPolicy,
  CoPilotProposal,
  Instrument,
  MarketRegime,
  NewsGuardStatus,
  ReferenceFeedQuote,
  SkillAutonomyMode,
  SkillEvaluationDecision,
  SkillExecutionMode,
  SkillProfileSummary,
  SkillRuntimeState,
} from './types.ts';

export class SkillRuntimeEngine {
  private readonly smcDetector = new SMCMarketDetector();
  private readonly newsSentinel = new NewsSentinel();
  private readonly geminiBrain: GeminiSkillBrainAdapter;
  private readonly deterministicBrain = new DeterministicSkillBrainAdapter();
  public readonly aiGatekeeper: LocalAIGatekeeper;
  private readonly breakEvenMarked: Set<string> = new Set();
  private readonly lastTickMonitorMs: Map<string, number> = new Map();
  private readonly inFlightMonitor: Set<string> = new Set();
  private referenceFeedProvider?: () => ReferenceFeedQuote[];

  constructor(
    private readonly store: StateStore,
    private readonly marketFeed: MarketFeedStore,
    private readonly riskEngine: RiskAndOmsEngine,
    private readonly orchestrator: ExecutionOrchestrator,
    public readonly skillRepo: SkillRepository = new SkillRepository(),
    private readonly telegram?: TelegramNotifier,
    aiGatekeeper?: LocalAIGatekeeper
  ) {
    this.geminiBrain = new GeminiSkillBrainAdapter(this.skillRepo);
    this.aiGatekeeper = aiGatekeeper ?? new LocalAIGatekeeper(60, 0.06);
  }

  public setReferenceFeedProvider(fn: () => ReferenceFeedQuote[]): void {
    this.referenceFeedProvider = fn;
  }

  public getRuntimeState(): SkillRuntimeState {
    const tz = this.store.state.preferences?.timezone || 'UTC';
    const todayKey = getDateKeyInTimezone(new Date().toISOString(), tz);
    if (!this.store.state.skillRuntime) {
      this.store.state.skillRuntime = {
        activeSkillId: 'usoil_pingpong',
        targetEpic: 'OIL_CRUDE',
        lotMode: 'FIXED_MIN_LOT',
        isBotActive: false,
        laserFocusActive: false,
        conflictPolicy: 'DOMINANT_CONVICTION_SIZE_HAIRCUT',
        dailyPipsCollected: 0,
        dailyTradesCount: 0,
        consecutiveLosses: 0,
        cooldownUntilMs: 0,
        maxDailyTrades: 50,
        maxSpreadPips: 5.5,
        minMarginLevelPct: 150,
        dailyLossCapPct: 2.5,
        dailyDateKey: todayKey,
        lastAiReasoning:
          'System ready — USOIL Ping-Pong wave skill awaiting evaluation or activation.',
        lastDecisionAction: 'HOLD',
        lastDecisionExecuted: false,
        lastSmcSummary: null,
        lastNewsGuardStatus: null,
        lastAdjudication: null,
        lastEvaluatedAt: null,
      };
    }

    const rt = this.store.state.skillRuntime;
    if (rt.dailyDateKey !== todayKey) {
      rt.dailyDateKey = todayKey;
      rt.dailyPipsCollected = 0;
      rt.dailyTradesCount = 0;
      rt.consecutiveLosses = 0;
      rt.cooldownUntilMs = 0;
      this.store.save();
    }
    return rt;
  }

  public listSkills(): SkillProfileSummary[] {
    return this.skillRepo.listSkills(this.store.state.skillAutonomyOverrides);
  }

  public getSkill(skillId: string): SkillProfileSummary {
    return this.skillRepo.getSkill(
      skillId,
      this.store.state.skillAutonomyOverrides?.[skillId]
    );
  }

  public saveSkill(skillId: string, content: string, actor: string): SkillProfileSummary {
    const saved = this.skillRepo.saveSkill(skillId, content);
    this.store.appendAudit({
      actor,
      domain: 'STRATEGY',
      environment: 'GLOBAL',
      action: 'SKILL_MARKDOWN_UPDATED',
      correlationId: `skill-${skillId}-${Date.now()}`,
      summary: `Updated live skill profile ${skillId}.md (${content.length} chars${
        saved.quarantined ? ' — QUARANTINED by anti-lookahead validator' : ''
      })`,
    });
    this.store.save();
    return this.getSkill(skillId);
  }

  public setSkillAutonomy(
    skillId: string,
    mode: SkillAutonomyMode,
    actor: string
  ): SkillProfileSummary {
    const profile = this.getSkill(skillId);
    if (profile.quarantined && mode !== 'OFF') {
      throw new Error(
        profile.quarantineReason ??
          `Skill ${skillId} is quarantined due to static anti-lookahead check failure.`
      );
    }
    if (!this.store.state.skillAutonomyOverrides) {
      this.store.state.skillAutonomyOverrides = {};
    }
    this.store.state.skillAutonomyOverrides[skillId] = mode;
    this.store.appendAudit({
      actor,
      domain: 'STRATEGY',
      environment: this.store.state.activeEnvironment,
      action: 'SKILL_AUTONOMY_UPDATED',
      correlationId: `skill-aut-${skillId}-${Date.now()}`,
      summary: `Set ${skillId} autonomy mode to ${mode}`,
    });
    this.store.save();
    return this.getSkill(skillId);
  }

  public setConflictPolicy(
    policy: ConflictResolutionPolicy,
    actor: string
  ): SkillRuntimeState {
    const rt = this.getRuntimeState();
    rt.conflictPolicy = policy;
    this.store.appendAudit({
      actor,
      domain: 'STRATEGY',
      environment: this.store.state.activeEnvironment,
      action: 'CONFLICT_POLICY_UPDATED',
      correlationId: `policy-${Date.now()}`,
      summary: `Updated Cognitive Swarm conflict policy to ${policy}`,
    });
    this.store.save();
    return rt;
  }

  public setLaserFocus(
    enabled: boolean,
    epic: string | undefined,
    actor: string
  ): SkillRuntimeState {
    const rt = this.getRuntimeState();
    rt.laserFocusActive = enabled;
    if (epic) {
      rt.targetEpic = epic.toUpperCase();
    }
    rt.lastAiReasoning = enabled
      ? `Laser Focus locked on ${rt.targetEpic} — STRICT_CONSENSUS_FLAT adjudication override engaged.`
      : `Laser Focus disengaged — multi-asset conflict policy (${
          rt.conflictPolicy ?? 'DOMINANT_CONVICTION_SIZE_HAIRCUT'
        }) restored.`;
    this.store.appendAudit({
      actor,
      domain: 'STRATEGY',
      environment: this.store.state.activeEnvironment,
      action: enabled ? 'LASER_FOCUS_ENABLED' : 'LASER_FOCUS_DISABLED',
      correlationId: `laser-${Date.now()}`,
      summary: `Laser Focus ${enabled ? 'ENGAGED' : 'DISENGAGED'} on ${rt.targetEpic}`,
    });
    this.store.save();
    return rt;
  }

  public selectSkill(
    params: {
      skillId: string;
      targetEpic?: string;
      lotMode?: SkillExecutionMode;
      maxDailyTrades?: number;
      maxSpreadPips?: number;
    },
    actor: string
  ): SkillRuntimeState {
    const profile = this.getSkill(params.skillId);
    const rt = this.getRuntimeState();

    rt.activeSkillId = profile.skillId;
    rt.lotMode = params.lotMode ?? profile.lotMode;
    rt.maxDailyTrades = params.maxDailyTrades ?? profile.maxDailyTrades;

    if (profile.skillId === 'usoil_pingpong') {
      const hasOilCrude = this.store.state.instruments.some(
        (i) => i.brokerEpic === 'OIL_CRUDE'
      );
      const hasUsOil = this.store.state.instruments.some((i) => i.brokerEpic === 'USOIL');
      rt.targetEpic =
        params.targetEpic?.toUpperCase() ??
        (hasOilCrude ? 'OIL_CRUDE' : hasUsOil ? 'USOIL' : 'OIL_CRUDE');
      rt.maxSpreadPips = params.maxSpreadPips ?? profile.parameters.maxSpreadPips ?? 5.5;
    } else {
      rt.targetEpic =
        params.targetEpic?.toUpperCase() ??
        (profile.skillId === 'multi_sniper' ? 'GOLD' : rt.targetEpic || 'GOLD');
      rt.maxSpreadPips = params.maxSpreadPips ?? profile.parameters.maxSpreadPips ?? 6.0;
    }

    rt.lastAiReasoning = `Activated skill "${profile.title}" on ${rt.targetEpic} (${
      rt.lotMode === 'FIXED_MIN_LOT' ? 'Fixed Min Lot' : 'Protected Step-Compounding'
    }, mode=${profile.autonomyMode}).`;

    this.store.appendAudit({
      actor,
      domain: 'STRATEGY',
      environment: this.store.state.activeEnvironment,
      action: 'SKILL_SELECTED',
      correlationId: `skill-sel-${Date.now()}`,
      summary: `Switched active skill to ${rt.activeSkillId} (${rt.targetEpic}, ${rt.lotMode}, maxTrades=${rt.maxDailyTrades})`,
    });
    this.store.save();
    return rt;
  }

  public setBotActive(isBotActive: boolean, actor: string): SkillRuntimeState {
    const rt = this.getRuntimeState();
    rt.isBotActive = isBotActive;
    if (isBotActive && rt.targetEpic) {
      const env = this.store.state.activeEnvironment;
      const cfg = this.store.state.atieConfig;
      if (cfg) {
        if (!cfg.automatedEpicsByEnv) {
          cfg.automatedEpicsByEnv = { PAPER: [], DEMO: [], LIVE: [] };
        }
        const current = cfg.automatedEpicsByEnv[env] ?? [];
        const upper = rt.targetEpic.toUpperCase();
        if (!current.includes(upper)) {
          cfg.automatedEpicsByEnv[env] = [...current, upper];
          cfg.monitoredEpics = [...cfg.automatedEpicsByEnv[env]];
        }
      }
    }
    rt.lastAiReasoning = isBotActive
      ? `Started automated ${rt.activeSkillId} loop on ${rt.targetEpic} — monitoring live SMC wave liquidity.`
      : 'Paused automated skill loop — manual supervision mode active.';
    this.store.appendAudit({
      actor,
      domain: 'STRATEGY',
      environment: this.store.state.activeEnvironment,
      action: isBotActive ? 'SKILL_BOT_STARTED' : 'SKILL_BOT_STOPPED',
      correlationId: `skill-bot-${Date.now()}`,
      summary: `${rt.activeSkillId} automated loop ${isBotActive ? 'ENABLED' : 'PAUSED'} (${rt.targetEpic})`,
    });
    this.store.save();
    return rt;
  }

  public recordClosedTradeOutcome(params: {
    epic: string;
    pipsEarned: number;
    realizedPnl: number;
    reason: string;
    positionId?: string;
  }): void {
    const rt = this.getRuntimeState();
    rt.dailyPipsCollected = Number((rt.dailyPipsCollected + params.pipsEarned).toFixed(1));
    rt.dailyTradesCount += 1;
    if (params.realizedPnl < 0) {
      rt.consecutiveLosses += 1;
      if (rt.consecutiveLosses >= 2) {
        rt.cooldownUntilMs = Date.now() + 60 * 60_000;
        rt.lastAiReasoning =
          'Circuit Breaker Engaged: 60-minute cooldown activated after 2 consecutive losses to protect capital.';
        if (this.telegram?.isEnabled()) {
          void this.telegram.notifyRiskBreaker(
            '2-Loss Circuit Breaker',
            `2 consecutive losses on ${params.epic}. Trading paused for 60m cooldown.`
          );
        }
      }
    } else {
      rt.consecutiveLosses = 0;
    }

    if (params.positionId) {
      closeTradeDossier(this.store.state, {
        positionId: params.positionId,
        realizedPnlUsd: params.realizedPnl,
        realizedPips: params.pipsEarned,
        closeReason: params.reason,
      });
    }

    if (this.telegram?.isEnabled()) {
      void this.telegram.notifyTradeClosed(
        params.epic,
        params.pipsEarned,
        rt.dailyPipsCollected,
        params.reason
      );
    }
    this.store.save();
  }

  public async resolveCoPilotProposal(
    proposalId: string,
    decision: 'APPROVE' | 'APPROVE_HALF' | 'DISMISS',
    actor: string
  ): Promise<{ proposal: CoPilotProposal; executed: boolean; error: string | null }> {
    const proposals = this.store.state.coPilotProposals ?? [];
    const proposal = proposals.find((p) => p.proposalId === proposalId);
    if (!proposal) {
      throw new Error(`Co-Pilot proposal ${proposalId} not found.`);
    }
    if (proposal.status !== 'PENDING') {
      return { proposal, executed: false, error: `Proposal already ${proposal.status}.` };
    }

    if (decision === 'DISMISS') {
      proposal.status = 'DISMISSED';
      proposal.resolvedAt = new Date().toISOString();
      this.store.save();
      return { proposal, executed: false, error: null };
    }

    const inst = this.store.state.instruments.find((i) => i.brokerEpic === proposal.epic);
    if (!inst) {
      throw new Error(`Instrument ${proposal.epic} unavailable for Co-Pilot execution.`);
    }
    const minDeal = Math.max(0.001, inst.spec.minDealSize || 0.01);
    const step = Math.max(0.001, inst.spec.sizeIncrement || minDeal);
    const rawSize =
      decision === 'APPROVE_HALF' ? proposal.recommendedSize * 0.5 : proposal.recommendedSize;
    const size = Math.max(
      minDeal,
      Number((Math.floor(rawSize / step) * step).toFixed(4))
    );

    const outcome = await this.orchestrator.submitIntent({
      environment: proposal.environment,
      accountId: proposal.accountId,
      instrumentId: inst.instrumentId,
      origin: 'AI_AGENT',
      strategyId: `COPILOT:${proposal.skillId}`,
      direction: proposal.direction,
      orderType: 'MARKET',
      requestedSize: size,
      stopLoss: proposal.stopLoss > 0 ? proposal.stopLoss : undefined,
      takeProfit: proposal.takeProfit > 0 ? proposal.takeProfit : undefined,
      idempotencyKey: `copilot-${proposal.proposalId}`,
      actor,
    });

    if (outcome.approved && outcome.command?.state === 'RECONCILED') {
      proposal.status = decision === 'APPROVE_HALF' ? 'APPROVED_HALF' : 'APPROVED';
      proposal.resolvedAt = new Date().toISOString();
      const pos = this.store.state.positions.find(
        (p) => p.dealId === outcome.command?.dealId && p.status === 'OPEN'
      );
      if (pos) {
        createTradeDossier(this.store.state, {
          positionId: pos.positionId,
          dealId: pos.dealId,
          environment: pos.environment,
          accountId: pos.accountId,
          brokerEpic: pos.brokerEpic,
          direction: pos.direction,
          origin: 'AI_AGENT',
          skillId: proposal.skillId,
          conflictPolicy:
            this.getRuntimeState().conflictPolicy ?? 'DOMINANT_CONVICTION_SIZE_HAIRCUT',
          sizeMultiplier: decision === 'APPROVE_HALF' ? 0.5 : 1,
          requestedSize: size,
          executedPrice: pos.entryPrice,
          stopLoss: pos.stopLoss,
          takeProfit: pos.takeProfit,
          entryRationale: `[CO-PILOT ${decision}] ${proposal.rationale}`,
          riskChecksSummary: outcome.preflight.checks.map((c) => ({
            name: c.label,
            status: c.status,
            detail: c.detail,
          })),
        });
      }
      this.store.save();
      return { proposal, executed: true, error: null };
    }

    const err = outcome.rejectedReasons.join(' | ') || 'Rejected by RiskWarden preflight';
    this.store.save();
    return { proposal, executed: false, error: err };
  }

  /**
   * Hard-Coded Risk Firewall independent of AI output.
   */
  public validateSkillFirewall(params: {
    decision: SkillEvaluationDecision;
    account?: BrokerAccount;
    instrument?: Instrument;
    spreadPips: number;
    newsStatus: NewsGuardStatus;
    sizeMultiplier?: number;
    nowMs?: number;
  }): { allowed: boolean; reason: string; approvedSize: number } {
    const rt = this.getRuntimeState();
    const nowMs = params.nowMs ?? Date.now();
    const { decision, account, instrument, spreadPips, newsStatus } = params;

    if (decision.action === 'HOLD') {
      return {
        allowed: false,
        reason: 'Cognitive decision is HOLD — standing down.',
        approvedSize: 0,
      };
    }

    if (!instrument) {
      return {
        allowed: false,
        reason: `Instrument ${decision.symbol} is not synced or unavailable in Capital.com discovery.`,
        approvedSize: 0,
      };
    }

    if (
      rt.activeSkillId === 'usoil_pingpong' &&
      !['OIL_CRUDE', 'USOIL', 'OIL_BRENT'].includes(instrument.brokerEpic.toUpperCase())
    ) {
      return {
        allowed: false,
        reason: `USOIL Ping-Pong skill is restricted to Crude Oil epics (blocked ${instrument.brokerEpic}).`,
        approvedSize: 0,
      };
    }

    if (newsStatus.isBlocked) {
      return {
        allowed: false,
        reason: newsStatus.reason ?? 'Blocked: high-impact economic news blackout window active.',
        approvedSize: 0,
      };
    }

    if (nowMs < rt.cooldownUntilMs) {
      const remMin = Math.max(1, Math.ceil((rt.cooldownUntilMs - nowMs) / 60_000));
      return {
        allowed: false,
        reason: `Blocked: 2-loss cooldown firewall active (${remMin}m remaining).`,
        approvedSize: 0,
      };
    }

    if (rt.dailyTradesCount >= rt.maxDailyTrades) {
      return {
        allowed: false,
        reason: `Blocked: maximum daily trade quota reached (${rt.maxDailyTrades}).`,
        approvedSize: 0,
      };
    }

    if (account && account.usedMargin > 0 && account.equity > 0) {
      const marginLevelPct = (account.equity / account.usedMargin) * 100;
      if (marginLevelPct < rt.minMarginLevelPct) {
        return {
          allowed: false,
          reason: `Blocked: margin level (${marginLevelPct.toFixed(1)}%) below safe floor (${rt.minMarginLevelPct}%).`,
          approvedSize: 0,
        };
      }
    }

    if (spreadPips > rt.maxSpreadPips) {
      return {
        allowed: false,
        reason: `Blocked: live spread (${spreadPips.toFixed(1)} Pips) exceeds max ceiling (${rt.maxSpreadPips} Pips).`,
        approvedSize: 0,
      };
    }

    if (
      decision.filtersStatus.isTrendExplosion &&
      (decision.action === 'FLIP_TO_BUY' || decision.action === 'FLIP_TO_SELL')
    ) {
      return {
        allowed: false,
        reason:
          'Blocked: Trend Explosion detector locked counter-trend flip to protect capital.',
        approvedSize: 0,
      };
    }

    const minDeal = Math.max(0.001, instrument.spec.minDealSize || 0.01);
    let approvedSize = minDeal;

    if (rt.lotMode === 'COMPOUNDING' && account && account.equity > 0) {
      const slDist = Math.abs(decision.levels.entryPrice - decision.levels.stopLoss);
      if (slDist > 0) {
        const riskCash = account.equity * 0.01;
        const contractSize = Math.max(1, instrument.spec.contractSize || 1);
        const raw = riskCash / (slDist * contractSize);
        const step = Math.max(0.001, instrument.spec.sizeIncrement || minDeal);
        const floored = Math.floor(raw / step) * step;
        approvedSize = Math.max(
          minDeal,
          Math.min(instrument.spec.maxDealSize || 100, Number(floored.toFixed(4)))
        );
      }
    }

    const mult = params.sizeMultiplier ?? 1;
    if (mult > 0 && mult < 1) {
      const step = Math.max(0.001, instrument.spec.sizeIncrement || minDeal);
      const scaled = Math.floor((approvedSize * mult) / step) * step;
      approvedSize = Math.max(minDeal, Number(scaled.toFixed(4)));
    }

    return {
      allowed: true,
      reason: 'All RiskWarden & Skill Firewall checks passed.',
      approvedSize,
    };
  }

  public async evaluateCycle(params: {
    environment: BrokerEnvironment;
    epic?: string;
    resolution?: CandleResolution;
    executeSignal?: boolean;
    preferGemini?: boolean;
    candlesOverride?: Candle[];
    actor: string;
  }): Promise<{
    decision: SkillEvaluationDecision;
    firewall: { allowed: boolean; reason: string; approvedSize: number };
    executed: boolean;
    executionError: string | null;
    runtime: SkillRuntimeState;
  }> {
    const rt = this.getRuntimeState();
    const targetEpic = (params.epic ?? rt.targetEpic ?? 'OIL_CRUDE').toUpperCase();
    const resolution: CandleResolution =
      params.resolution ?? (rt.activeSkillId === 'usoil_pingpong' ? 'MINUTE' : 'MINUTE_15');

    const inst =
      this.store.state.instruments.find((i) => i.brokerEpic === targetEpic) ??
      (targetEpic === 'OIL_CRUDE'
        ? this.store.state.instruments.find((i) => i.brokerEpic === 'USOIL')
        : undefined);
    const resolvedEpic = inst?.brokerEpic ?? targetEpic;
    const quote =
      this.marketFeed.getQuote(params.environment, resolvedEpic) ??
      (params.environment === 'PAPER' ? this.marketFeed.getQuote('DEMO', resolvedEpic) : undefined);

    const candles =
      params.candlesOverride ??
      this.marketFeed.getCandles(params.environment, resolvedEpic, resolution, 300_000) ??
      (params.environment === 'PAPER'
        ? this.marketFeed.getCandles('DEMO', resolvedEpic, resolution, 300_000)
        : null) ??
      this.marketFeed.getCandles(params.environment, resolvedEpic, 'MINUTE_15', 300_000) ??
      [];

    const account = this.store.state.accounts.find((a) => a.environment === params.environment);
    const openPos = this.store.state.positions.find(
      (p) =>
        p.environment === params.environment &&
        p.status === 'OPEN' &&
        p.brokerEpic === resolvedEpic
    );

    const smc = this.smcDetector.analyze({
      epic: resolvedEpic,
      candles,
      quote,
      instrument: inst,
    });
    const newsStatus = this.newsSentinel.checkNewsGuard({
      epic: resolvedEpic,
      economicCalendar: this.store.state.economicCalendar,
    });

    const bid = quote?.bid ?? smc.currentPrice;
    const ask = quote?.ask ?? (bid > 0 ? bid : smc.currentPrice);
    const spreadPips = calculateSpreadPips(resolvedEpic, Math.max(0, ask - bid));
    const marginLevelPct =
      account && account.usedMargin > 0 && account.equity > 0
        ? Number(((account.equity / account.usedMargin) * 100).toFixed(1))
        : null;

    const currentPips = openPos
      ? calculatePipsBetweenPrices(
          resolvedEpic,
          openPos.entryPrice,
          openPos.direction === 'BUY' ? bid : ask,
          openPos.direction
        )
      : 0;

    const brainContext = {
      skillId: rt.activeSkillId,
      epic: resolvedEpic,
      lotMode: rt.lotMode,
      bid,
      ask,
      spreadPips,
      maxSpreadPips: rt.maxSpreadPips,
      smc,
      account: {
        equity: account?.equity ?? 0,
        availableMargin: account?.availableMargin ?? 0,
        usedMargin: account?.usedMargin ?? 0,
        marginLevelPct,
      },
      openPosition: openPos
        ? {
            direction: openPos.direction,
            entryPrice: openPos.entryPrice,
            currentPips,
            stopLoss: openPos.stopLoss,
            takeProfit: openPos.takeProfit,
          }
        : null,
      isNewsWindow: newsStatus.isBlocked,
    };

    const useGemini = params.preferGemini === true && this.geminiBrain.isConfigured();
    let decision: SkillEvaluationDecision;

    if (useGemini) {
      if (this.aiGatekeeper.isFallbackActive()) {
        rt.aiGatekeeperMode = 'FALLBACK_QUANT';
        rt.aiFallbackUntilMs = this.aiGatekeeper.getFallbackUntilMs();
        decision = ATIEDeterministicQuant.evaluate(brainContext, {
          providerTag: 'ATIE_DETERMINISTIC_QUANT (FALLBACK_1H)',
          reasonPrefix: '[Auto-Fallback — Local ATIE Quant] ',
        });
      } else {
        const gate = this.aiGatekeeper.shouldCallAi(brainContext, rt.maxSpreadPips);
        if (!gate.allowed) {
          rt.aiGatekeeperMode = 'LOCAL_PREFILTER';
          rt.aiFallbackUntilMs = this.aiGatekeeper.getFallbackUntilMs();
          decision = {
            skillId: brainContext.skillId,
            symbol: brainContext.epic,
            waveDirection: 'WAIT',
            action: 'HOLD',
            lotMode: brainContext.lotMode,
            confidenceScore: 0,
            levels: { entryPrice: 0, stopLoss: 0, takeProfit: 0, expectedPips: 0, slPips: 0 },
            filtersStatus: {
              spreadPips,
              isSpreadValid: spreadPips <= rt.maxSpreadPips,
              isTrendExplosion: smc.pivots.isTrendExplosion,
              isNewsWindow: newsStatus.isBlocked,
              marginLevelPct,
            },
            rationale: gate.reason,
            providerUsed: 'LOCAL_AI_GATEKEEPER',
            evaluatedAt: new Date().toISOString(),
          };
        } else {
          try {
            decision = await this.geminiBrain.evaluateMarket(brainContext);
            rt.aiGatekeeperMode = 'GEMINI_ARMED';
            rt.aiFallbackUntilMs = this.aiGatekeeper.getFallbackUntilMs();
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err ?? '');
            const isQuota429 =
              (err instanceof GeminiApiError && err.httpStatus === 429) ||
              msg.includes('429') ||
              msg.toUpperCase().includes('RESOURCE_EXHAUSTED');
            if (isQuota429) {
              const untilMs = this.aiGatekeeper.triggerFallback(3600);
              rt.aiGatekeeperMode = 'FALLBACK_QUANT';
              rt.aiFallbackUntilMs = untilMs;
              this.store.appendAudit({
                actor: params.actor,
                domain: 'STRATEGY',
                environment: params.environment,
                action: 'AI_429_AUTO_FALLBACK',
                correlationId: `ai-fallback-${Date.now()}`,
                summary: `Gemini 429 RESOURCE_EXHAUSTED detected — activated ATIEDeterministicQuant fallback for 60 minutes until ${new Date(
                  untilMs
                ).toISOString()}`,
              });
              decision = ATIEDeterministicQuant.evaluate(brainContext, {
                providerTag: 'ATIE_DETERMINISTIC_QUANT (429_AUTO_FALLBACK)',
                reasonPrefix: '[Auto-Fallback 429 -> ATIE Quant 1h] ',
              });
            } else {
              throw err;
            }
          }
        }
      }
    } else {
      rt.aiGatekeeperMode = this.aiGatekeeper.isFallbackActive()
        ? 'FALLBACK_QUANT'
        : 'LOCAL_PREFILTER';
      rt.aiFallbackUntilMs = this.aiGatekeeper.getFallbackUntilMs();
      decision = await this.deterministicBrain.evaluateMarket(brainContext);
    }

    // Run 4-Stage Cognitive Swarm Conflict Adjudicator
    const allSkills = this.listSkills();
    const activeSkillMeta = allSkills.find((s) => s.skillId === rt.activeSkillId);
    const candidates: CandidateSkillThesis[] = [
      {
        skillId: rt.activeSkillId,
        agentName: decision.providerUsed,
        horizon: activeSkillMeta?.horizon ?? 'SCALP',
        action: decision.action,
        confidenceScore: decision.confidenceScore,
        entryPrice: decision.levels.entryPrice,
        stopLoss: decision.levels.stopLoss,
        takeProfit: decision.levels.takeProfit,
        rationale: decision.rationale,
      },
    ];

    // Add active peer skill evaluations when not in Laser Focus single-skill mode
    if (!rt.laserFocusActive) {
      for (const peer of allSkills) {
        if (peer.skillId === rt.activeSkillId || peer.autonomyMode === 'OFF' || peer.quarantined) {
          continue;
        }
        const peerEval = ATIEDeterministicQuant.evaluate({
          ...brainContext,
          skillId: peer.skillId,
          lotMode: peer.lotMode,
          maxSpreadPips: peer.parameters.maxSpreadPips,
        });
        if (peerEval.action !== 'HOLD') {
          candidates.push({
            skillId: peer.skillId,
            agentName: `PeerSkill:${peer.skillId}`,
            horizon: peer.horizon,
            action: peerEval.action,
            confidenceScore: peerEval.confidenceScore,
            entryPrice: peerEval.levels.entryPrice,
            stopLoss: peerEval.levels.stopLoss,
            takeProfit: peerEval.levels.takeProfit,
            rationale: peerEval.rationale,
          });
        }
      }
    }

    const derivedRegime: MarketRegime = newsStatus.isBlocked
      ? 'EVENT_DRIVEN'
      : smc.pivots.isTrendExplosion
      ? 'HIGH_VOLATILITY'
      : smc.pivots.consecutiveDirection === 'BULL'
      ? 'TRENDING_UP'
      : smc.pivots.consecutiveDirection === 'BEAR'
      ? 'TRENDING_DOWN'
      : 'RANGE_BOUND';

    const synthFlow = this.marketFeed.getSyntheticFlow?.(params.environment, resolvedEpic);
    const adjudication = ConflictAdjudicator.adjudicate({
      environment: params.environment,
      epic: resolvedEpic,
      regime: derivedRegime,
      isNewsWindow: newsStatus.isBlocked,
      isTrendExplosion: smc.pivots.isTrendExplosion,
      laserFocusActive: Boolean(rt.laserFocusActive),
      requestedPolicy: rt.conflictPolicy ?? 'DOMINANT_CONVICTION_SIZE_HAIRCUT',
      candidates,
      skillsMetadata: allSkills,
      synthCvd: synthFlow?.synthCvd,
      referenceFeeds: this.referenceFeedProvider ? this.referenceFeedProvider() : [],
    });
    rt.lastAdjudication = adjudication;

    if (adjudication.deadbandBlocked && decision.action !== 'HOLD') {
      decision = {
        ...decision,
        action: 'HOLD',
        waveDirection: 'WAIT',
        rationale: `${decision.rationale} | Adjudicator stand-down: ${adjudication.stageNotes.stage4PolicyResolution}`,
      };
    }

    const firewall = this.validateSkillFirewall({
      decision,
      account,
      instrument: inst,
      spreadPips,
      newsStatus,
      sizeMultiplier: adjudication.sizeMultiplier || 1,
    });

    let executed = false;
    let executionError: string | null = null;
    const autonomyMode = activeSkillMeta?.autonomyMode ?? 'AUTO';

    if (params.executeSignal && firewall.allowed && inst && account) {
      if (autonomyMode === 'OFF') {
        executionError = `Skill ${rt.activeSkillId} autonomy mode is OFF — execution skipped.`;
      } else if (autonomyMode === 'SHADOW') {
        executionError = `Skill ${rt.activeSkillId} in SHADOW mode — thesis logged without broker submission.`;
      } else if (autonomyMode === 'CO_PILOT') {
        const dir =
          decision.action === 'BUY' || decision.action === 'FLIP_TO_BUY' ? 'BUY' : 'SELL';
        if (!this.store.state.coPilotProposals) this.store.state.coPilotProposals = [];
        const proposal: CoPilotProposal = {
          proposalId: `cp-${crypto.randomBytes(4).toString('hex')}`,
          environment: params.environment,
          accountId: account.accountId,
          epic: resolvedEpic,
          skillId: rt.activeSkillId,
          direction: dir,
          recommendedSize: firewall.approvedSize,
          entryPrice: decision.levels.entryPrice,
          stopLoss: decision.levels.stopLoss,
          takeProfit: decision.levels.takeProfit,
          confidenceScore: decision.confidenceScore,
          rationale: decision.rationale,
          status: 'PENDING',
          createdAt: new Date().toISOString(),
        };
        this.store.state.coPilotProposals.unshift(proposal);
        if (this.store.state.coPilotProposals.length > 50) {
          this.store.state.coPilotProposals.length = 50;
        }
        if (this.telegram?.isEnabled()) {
          void this.telegram.notifyCoPilotProposal(proposal);
        }
        executionError = `CO-PILOT approval required (Proposal ${proposal.proposalId} queued).`;
      } else {
        try {
          if (
            (decision.action === 'FLIP_TO_BUY' || decision.action === 'FLIP_TO_SELL') &&
            openPos
          ) {
            const closedPos = await this.riskEngine.closePosition(
              openPos.positionId,
              `ATHEER Skill (${rt.activeSkillId})`
            );
            if (closedPos.status !== 'CLOSED') {
              throw new Error('Existing position close pending reconciliation before flip leg');
            }
            const flipExitPrice = openPos.direction === 'BUY' ? bid : ask;
            const legPips = calculatePipsBetweenPrices(
              resolvedEpic,
              openPos.entryPrice,
              flipExitPrice,
              openPos.direction
            );
            this.recordClosedTradeOutcome({
              epic: resolvedEpic,
              pipsEarned: legPips,
              realizedPnl: closedPos.realizedPnl ?? legPips,
              reason: 'Atomic Ping-Pong Flip',
              positionId: openPos.positionId,
            });
          }

          const dir =
            decision.action === 'BUY' || decision.action === 'FLIP_TO_BUY' ? 'BUY' : 'SELL';
          const outcome = await this.orchestrator.submitIntent({
            environment: params.environment,
            accountId: account.accountId,
            instrumentId: inst.instrumentId,
            origin: 'AI_AGENT',
            strategyId: `SKILL:${rt.activeSkillId}`,
            direction: dir,
            orderType: 'MARKET',
            requestedSize: firewall.approvedSize,
            stopLoss: decision.levels.stopLoss > 0 ? decision.levels.stopLoss : undefined,
            takeProfit: decision.levels.takeProfit > 0 ? decision.levels.takeProfit : undefined,
            autoResizeToRecommended: rt.lotMode === 'COMPOUNDING',
            idempotencyKey: `skill-${rt.activeSkillId}-${resolvedEpic}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
            actor: params.actor,
          });

          if (outcome.approved && outcome.command?.state === 'RECONCILED') {
            executed = true;
            const openedPos = this.store.state.positions.find(
              (p) => p.dealId === outcome.command?.dealId && p.status === 'OPEN'
            );
            if (openedPos) {
              createTradeDossier(this.store.state, {
                positionId: openedPos.positionId,
                dealId: openedPos.dealId,
                environment: openedPos.environment,
                accountId: openedPos.accountId,
                brokerEpic: openedPos.brokerEpic,
                direction: openedPos.direction,
                origin: 'AI_AGENT',
                skillId: rt.activeSkillId,
                conflictPolicy: adjudication.policyApplied,
                sizeMultiplier: adjudication.sizeMultiplier,
                requestedSize: outcome.finalSize,
                executedPrice: openedPos.entryPrice,
                stopLoss: openedPos.stopLoss,
                takeProfit: openedPos.takeProfit,
                entrySpreadPips: spreadPips,
                entryRationale: decision.rationale,
                adjudicationSnapshot: adjudication,
                suppressedTheses: adjudication.suppressedTheses,
                riskChecksSummary: outcome.preflight.checks.map((c) => ({
                  name: c.label,
                  status: c.status,
                  detail: c.detail,
                })),
              });
            }
            if (this.telegram?.isEnabled()) {
              void this.telegram.notifyTradeOpened({
                symbol: resolvedEpic,
                direction: dir,
                entryPrice: decision.levels.entryPrice,
                stopLoss: decision.levels.stopLoss || null,
                takeProfit: decision.levels.takeProfit || null,
                size: outcome.finalSize,
                isFlip: decision.action === 'FLIP_TO_BUY' || decision.action === 'FLIP_TO_SELL',
              });
            }
          } else {
            executionError =
              outcome.rejectedReasons.join(' | ') || 'Rejected by Central Risk Policy';
          }
        } catch (err) {
          executionError = err instanceof Error ? err.message : 'Skill order execution failed';
        }
      }
    }

    rt.lastAiReasoning = executionError
      ? `${decision.rationale} (${executionError})`
      : firewall.allowed
      ? decision.rationale
      : `${decision.rationale} — ${firewall.reason}`;
    rt.lastDecisionAction = decision.action;
    rt.lastDecisionExecuted = executed;
    rt.lastSmcSummary = smc;
    rt.lastNewsGuardStatus = newsStatus;
    rt.lastEvaluatedAt = decision.evaluatedAt;
    rt.lastProviderUsed = decision.providerUsed;
    this.store.save();

    return {
      decision,
      firewall,
      executed,
      executionError,
      runtime: rt,
    };
  }

  /**
   * Monitors open positions on live market ticks for Ping-Pong Quick Break-Even (+10 Pips)
   * and 20-minute flat scalp Time-Based Exit.
   */
  public async monitorPingPongTick(
    environment: BrokerEnvironment,
    epic: string
  ): Promise<void> {
    const rt = this.getRuntimeState();
    const isPingPong = rt.activeSkillId === 'usoil_pingpong';
    const throttleKey = `${environment}:${epic}`;
    const nowMs = Date.now();
    if (nowMs - (this.lastTickMonitorMs.get(throttleKey) ?? 0) < 3_000) return;
    this.lastTickMonitorMs.set(throttleKey, nowMs);

    const openForEpic = this.store.state.positions.filter(
      (p) => p.environment === environment && p.status === 'OPEN' && p.brokerEpic === epic
    );
    if (openForEpic.length === 0) return;

    const quote = this.marketFeed.getQuote(environment, epic);
    if (!quote || quote.quality !== 'VALID') return;
    const spreadRaw = Math.max(0, quote.ask - quote.bid);

    for (const pos of openForEpic) {
      if (this.inFlightMonitor.has(pos.positionId)) continue;
      this.inFlightMonitor.add(pos.positionId);
      try {
        const currentPrice = pos.direction === 'BUY' ? quote.bid : quote.ask;
        const currentPips = calculatePipsBetweenPrices(
          epic,
          pos.entryPrice,
          currentPrice,
          pos.direction
        );
        const openedMs = Date.parse(pos.openedAt) || nowMs;
        const elapsedMinutes = (nowMs - openedMs) / 60_000;

        // 1. Quick Break-Even: +10 Pips for Ping-Pong Scalp, +20 Pips for Swing
        const beTriggerPips = isPingPong ? 10.0 : 20.0;
        if (!this.breakEvenMarked.has(pos.positionId) && currentPips >= beTriggerPips) {
          const beSl = Number(
            (pos.direction === 'BUY'
              ? pos.entryPrice + spreadRaw
              : pos.entryPrice - spreadRaw
            ).toFixed(4)
          );
          const strictlyTighter =
            pos.stopLoss === null ||
            (pos.direction === 'BUY' ? beSl > pos.stopLoss : beSl < pos.stopLoss);
          if (strictlyTighter) {
            try {
              await this.riskEngine.amendPosition(
                pos.positionId,
                beSl,
                pos.takeProfit,
                `ATHEER Skill Break-Even (${rt.activeSkillId})`,
                { preventLoosening: true }
              );
              this.breakEvenMarked.add(pos.positionId);
              rt.lastAiReasoning = `Break-Even Secured: moved ${epic} stop-loss to entry + spread (${beSl}) after +${currentPips} Pips.`;
              appendDossierSupervisionEvent(this.store.state, {
                positionId: pos.positionId,
                action: 'BREAK_EVEN_SECURED',
                detail: `Moved SL to ${beSl} after +${currentPips} Pips`,
              });
              if (this.telegram?.isEnabled()) {
                void this.telegram.notifyBreakEven(epic, beSl, currentPips);
              }
              this.store.save();
            } catch {
              // Preserve position if broker rejects tighten distance
            }
          }
        }

        // 2. Time-Based Exit for stalled Ping-Pong scalps (>= 20 min with < 5 pips movement)
        if (
          isPingPong &&
          rt.isBotActive &&
          elapsedMinutes >= 20.0 &&
          Math.abs(currentPips) < 5.0
        ) {
          try {
            const closed = await this.riskEngine.closePosition(
              pos.positionId,
              'ATHEER Skill Time-Based Exit (20m stalled)'
            );
            if (closed.status === 'CLOSED') {
              this.recordClosedTradeOutcome({
                epic,
                pipsEarned: currentPips,
                realizedPnl: closed.realizedPnl ?? currentPips,
                reason: 'Time-Based Exit (20m stalled < 5 pips)',
                positionId: pos.positionId,
              });
              rt.lastAiReasoning = `Time-Based Exit: closed stalled ${epic} scalp after 20m to release margin (${
                currentPips >= 0 ? '+' : ''
              }${currentPips} Pips).`;
              this.store.save();
            }
          } catch {
            // Skip if broker unavailable
          }
        }
      } finally {
        this.inFlightMonitor.delete(pos.positionId);
      }
    }
  }
}
