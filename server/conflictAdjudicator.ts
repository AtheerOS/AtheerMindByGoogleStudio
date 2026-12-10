import crypto from 'crypto';
import type {
  BrokerEnvironment,
  ConflictAdjudicationResult,
  ConflictResolutionPolicy,
  MarketRegime,
  OrderDirection,
  ReferenceFeedQuote,
  SkillActionType,
  SkillProfileSummary,
  SuppressedThesis,
} from './types.ts';

export interface CandidateSkillThesis {
  skillId: string;
  agentName: string;
  horizon: 'SCALP' | 'INTRADAY' | 'SWING';
  action: SkillActionType;
  confidenceScore: number; // 0-100
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  rationale: string;
}

function directionOfAction(action: SkillActionType): OrderDirection | null {
  if (action === 'BUY' || action === 'FLIP_TO_BUY') return 'BUY';
  if (action === 'SELL' || action === 'FLIP_TO_SELL') return 'SELL';
  return null;
}

function computeRegimeWeight(
  horizon: 'SCALP' | 'INTRADAY' | 'SWING',
  regime: MarketRegime,
  isTrendExplosion: boolean
): number {
  if (isTrendExplosion && horizon === 'SCALP') return 0.7;
  switch (regime) {
    case 'RANGE_BOUND':
    case 'LOW_VOLATILITY':
      return horizon === 'SCALP' ? 1.25 : horizon === 'INTRADAY' ? 1.0 : 0.85;
    case 'TRENDING_UP':
    case 'TRENDING_DOWN':
    case 'BREAKOUT':
      return horizon === 'SCALP' ? 0.85 : horizon === 'INTRADAY' ? 1.15 : 1.25;
    case 'HIGH_VOLATILITY':
    case 'EVENT_DRIVEN':
      return horizon === 'SCALP' ? 0.65 : 0.9;
    case 'TRANSITIONAL_UNCERTAIN':
    default:
      return 0.85;
  }
}

export class ConflictAdjudicator {
  public static adjudicate(params: {
    environment: BrokerEnvironment;
    epic: string;
    regime: MarketRegime;
    isNewsWindow: boolean;
    isTrendExplosion: boolean;
    laserFocusActive: boolean;
    requestedPolicy: ConflictResolutionPolicy;
    candidates: CandidateSkillThesis[];
    skillsMetadata?: SkillProfileSummary[];
    synthCvd?: number;
    referenceFeeds?: ReferenceFeedQuote[];
  }): ConflictAdjudicationResult {
    const nowIso = new Date().toISOString();
    const adjudicationId = `adj-${crypto.randomBytes(4).toString('hex')}`;

    const isHighVolNewsShock =
      params.isNewsWindow ||
      params.regime === 'EVENT_DRIVEN' ||
      (params.regime === 'HIGH_VOLATILITY' && params.isTrendExplosion);

    let policyApplied: ConflictResolutionPolicy = params.requestedPolicy;
    let policyOverriddenReason: string | null = null;

    if (params.requestedPolicy === 'DOMINANT_CONVICTION_SIZE_HAIRCUT') {
      if (isHighVolNewsShock) {
        policyApplied = 'STRICT_CONSENSUS_FLAT';
        policyOverriddenReason =
          'Automatic STRICT_CONSENSUS_FLAT override during HIGH_VOL_NEWS_SHOCK regime.';
      } else if (params.laserFocusActive) {
        policyApplied = 'STRICT_CONSENSUS_FLAT';
        policyOverriddenReason =
          'Automatic STRICT_CONSENSUS_FLAT override under Single-Asset Laser Focus mode.';
      }
    }

    // Filter out HOLD theses & quarantined skills
    const quarantinedSet = new Set(
      (params.skillsMetadata ?? []).filter((s) => s.quarantined).map((s) => s.skillId)
    );
    const activeCandidates = params.candidates.filter(
      (c) => directionOfAction(c.action) !== null && !quarantinedSet.has(c.skillId)
    );

    if (activeCandidates.length === 0) {
      return {
        adjudicationId,
        epic: params.epic,
        environment: params.environment,
        policyApplied,
        policyOverriddenReason,
        regime: params.regime,
        winningAction: 'HOLD',
        winningSkillId: null,
        dominantScore: 0,
        opposingScore: 0,
        sizeMultiplier: 0,
        deadbandBlocked: false,
        stageNotes: {
          stage1HorizonTriage: 'No active directional skill theses queued for adjudication.',
          stage2RegimeWeighting: `Regime ${params.regime} evaluated across active horizons.`,
          stage3CrossAssetCritique: 'No directional proposals required cross-asset critique.',
          stage4PolicyResolution: 'Consensus HOLD — capital remains uncommitted.',
        },
        suppressedTheses: [],
        decidedAt: nowIso,
      };
    }

    // Stage 1 & 2: Horizon Triage + Regime-Gated MoE Weighting
    const refMatch = (params.referenceFeeds ?? []).find(
      (r) => r.mappedEpic.toUpperCase() === params.epic.toUpperCase() && r.status === 'LIVE'
    );

    interface ScoredCandidate {
      candidate: CandidateSkillThesis;
      dir: OrderDirection;
      weightedScore: number;
      critiqueNote: string;
    }

    const scored: ScoredCandidate[] = activeCandidates.map((c) => {
      const dir = directionOfAction(c.action)!;
      const regimeWeight = computeRegimeWeight(c.horizon, params.regime, params.isTrendExplosion);
      let score = c.confidenceScore * regimeWeight;
      const notes: string[] = [];

      // Stage 3: Cross-Asset & OTC Synthetic CVD Critique
      if (typeof params.synthCvd === 'number' && Math.abs(params.synthCvd) > 0.25) {
        const cvdAligned =
          (dir === 'BUY' && params.synthCvd > 0) || (dir === 'SELL' && params.synthCvd < 0);
        score *= cvdAligned ? 1.08 : 0.9;
        notes.push(cvdAligned ? 'OTC synthCvd aligned (+8%)' : 'OTC synthCvd divergent (-10%)');
      }

      if (refMatch && Math.abs(refMatch.orderFlowImbalance) >= 0.15) {
        const refAligned =
          (dir === 'BUY' && refMatch.orderFlowImbalance > 0) ||
          (dir === 'SELL' && refMatch.orderFlowImbalance < 0);
        score *= refAligned ? 1.1 : 0.88;
        notes.push(
          refAligned
            ? `${refMatch.source} flow aligned (+10%)`
            : `${refMatch.source} flow counter (-12%)`
        );
      }

      return {
        candidate: c,
        dir,
        weightedScore: Number(score.toFixed(2)),
        critiqueNote: notes.join('; ') || 'Baseline regime-weighted score',
      };
    });

    let buyScore = 0;
    let sellScore = 0;
    for (const s of scored) {
      if (s.dir === 'BUY') buyScore += s.weightedScore;
      else sellScore += s.weightedScore;
    }

    const dominantDir: OrderDirection = buyScore >= sellScore ? 'BUY' : 'SELL';
    const dominantScore = Number(Math.max(buyScore, sellScore).toFixed(2));
    const opposingScore = Number(Math.min(buyScore, sellScore).toFixed(2));

    const dominantCandidates = scored
      .filter((s) => s.dir === dominantDir)
      .sort((a, b) => b.weightedScore - a.weightedScore);
    const opposingCandidates = scored
      .filter((s) => s.dir !== dominantDir)
      .sort((a, b) => b.weightedScore - a.weightedScore);

    const topWinner = dominantCandidates[0];
    let winningAction: SkillActionType = topWinner.candidate.action;
    let winningSkillId: string | null = topWinner.candidate.skillId;
    let sizeMultiplier = 1.0;
    let deadbandBlocked = false;
    let stage4Note = '';

    if (policyApplied === 'STRICT_CONSENSUS_FLAT') {
      if (opposingScore > 0) {
        winningAction = 'HOLD';
        winningSkillId = null;
        sizeMultiplier = 0;
        deadbandBlocked = true;
        stage4Note = `STRICT_CONSENSUS_FLAT vetoed ${dominantDir} (${dominantScore}) due to opposing score ${opposingScore}.`;
      } else {
        stage4Note = `STRICT_CONSENSUS_FLAT unanimous ${dominantDir} conviction (${dominantScore}) approved at 1.00x size.`;
      }
    } else if (policyApplied === 'HEDGED_SUBACCOUNT_ISOLATION') {
      sizeMultiplier = 1.0;
      stage4Note =
        opposingScore > 0
          ? `HEDGED_SUBACCOUNT_ISOLATION isolated ${dominantDir} (${dominantScore}) at 1.00x; ${opposingCandidates.length} counter-thesis ghosted.`
          : `HEDGED_SUBACCOUNT_ISOLATION approved ${dominantDir} (${dominantScore}) at 1.00x.`;
    } else {
      // DOMINANT_CONVICTION_SIZE_HAIRCUT
      const oppositionRatio = dominantScore > 0 ? opposingScore / dominantScore : 1;
      if (opposingScore > 0 && oppositionRatio >= 0.85) {
        // Inside +-15% deadband -> stand down flat
        winningAction = 'HOLD';
        winningSkillId = null;
        sizeMultiplier = 0;
        deadbandBlocked = true;
        stage4Note = `Deadband stand-down: opposing score (${opposingScore}) within ±15% of dominant (${dominantScore}).`;
      } else if (opposingScore > 0) {
        sizeMultiplier = Number(Math.max(0.25, Math.min(1, 1 - oppositionRatio)).toFixed(2));
        stage4Note = `DOMINANT_CONVICTION_SIZE_HAIRCUT approved ${dominantDir} with ${(
          sizeMultiplier * 100
        ).toFixed(0)}% size haircut (${dominantScore} vs opposing ${opposingScore}).`;
      } else {
        sizeMultiplier = 1.0;
        stage4Note = `Uncontested ${dominantDir} conviction (${dominantScore}) approved at 100% size.`;
      }
    }

    const suppressedTheses: SuppressedThesis[] = [
      ...opposingCandidates.map((o) => ({
        thesisId: `sup-${crypto.randomBytes(3).toString('hex')}`,
        skillId: o.candidate.skillId,
        agentName: o.candidate.agentName,
        direction: o.dir,
        rawConfidence: o.candidate.confidenceScore,
        regimeWeightedScore: o.weightedScore,
        entryPrice: o.candidate.entryPrice,
        stopLoss: o.candidate.stopLoss,
        takeProfit: o.candidate.takeProfit,
        suppressionReason: deadbandBlocked
          ? `Blocked inside adjudication deadband (${o.critiqueNote})`
          : `Outvoted by ${dominantDir} swarm consensus (${o.critiqueNote})`,
        createdAt: nowIso,
      })),
      ...(deadbandBlocked
        ? dominantCandidates.map((d) => ({
            thesisId: `sup-${crypto.randomBytes(3).toString('hex')}`,
            skillId: d.candidate.skillId,
            agentName: d.candidate.agentName,
            direction: d.dir,
            rawConfidence: d.candidate.confidenceScore,
            regimeWeightedScore: d.weightedScore,
            entryPrice: d.candidate.entryPrice,
            stopLoss: d.candidate.stopLoss,
            takeProfit: d.candidate.takeProfit,
            suppressionReason: stage4Note,
            createdAt: nowIso,
          }))
        : []),
    ];

    return {
      adjudicationId,
      epic: params.epic,
      environment: params.environment,
      policyApplied,
      policyOverriddenReason,
      regime: params.regime,
      winningAction,
      winningSkillId,
      dominantScore,
      opposingScore,
      sizeMultiplier,
      deadbandBlocked,
      stageNotes: {
        stage1HorizonTriage: `Triaged ${activeCandidates.length} thesis(es) across ${
          params.laserFocusActive ? 'Laser Focus' : 'multi-horizon'
        } pool.`,
        stage2RegimeWeighting: `Regime ${params.regime} weighted BUY=${buyScore.toFixed(
          1
        )} vs SELL=${sellScore.toFixed(1)}.`,
        stage3CrossAssetCritique: scored.map((s) => `${s.candidate.skillId}: ${s.critiqueNote}`).join(' | '),
        stage4PolicyResolution: stage4Note,
      },
      suppressedTheses,
      decidedAt: nowIso,
    };
  }
}
