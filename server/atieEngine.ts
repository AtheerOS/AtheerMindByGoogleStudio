import crypto from 'crypto';
import { defaultAiRegistry } from './aiProvider.ts';
import {
  computeMaxCompliantOrderSize,
  getAssetClassAllocationBucket,
  getQuoteToAccountRate,
  resolveEffectiveAllocationLimit,
  resolveInstrumentLeverage,
} from './sizingAndFx.ts';
import type { PersistedState } from './store.ts';
import {
  classifyRegimeAtIndex,
  computeATR,
  computeEMA,
  computeRSI,
  computeSMA,
  computeStdDev,
  priceDecimals,
} from './strategies.ts';
import type {
  AtieAgentReport,
  AtieAnalysisSnapshot,
  AtieOpportunityCheck,
  BrokerAccount,
  BrokerEnvironment,
  Candle,
  CandleResolution,
  ChiefIntelligenceCycle,
  GeminiExecutiveBrief,
  Instrument,
  IntelligenceSkillId,
  MarketQuote,
  OrderDirection,
  SkillRunRecord,
  StrategyHealthRecord,
} from './types.ts';

export type { GeminiExecutiveBrief };

/**
 * Evaluates rolling strategy execution health and drift from real OMS/broker records.
 * Never fabricates trade history when no live trades have closed.
 */
export function computeStrategyHealth(state: PersistedState): StrategyHealthRecord[] {
  const nowIso = new Date().toISOString();
  const env = state.activeEnvironment;

  return state.strategies.map((strat) => {
    const stratClosed = state.positions.filter(
      (p) => p.environment === env && p.status === 'CLOSED' && p.strategyId === strat.strategyId
    );
    const stratOrders = state.orders.filter(
      (o) => o.environment === env && o.strategyId === strat.strategyId
    );

    if (stratClosed.length === 0) {
      const blockedSignals = state.signals.filter(
        (s) => s.strategyId === strat.strategyId && s.status === 'RISK_BLOCKED'
      ).length;
      return {
        strategyId: strat.strategyId,
        rollingWinRatePct: 0,
        rollingExpectancyR: 0,
        consecutiveLosses: 0,
        driftStatus: strat.requiresMultiVenue
          ? 'PAUSED'
          : blockedSignals >= 3
          ? 'WARNING'
          : 'NOMINAL',
        note: strat.requiresMultiVenue
          ? 'Gated on single-broker Capital.com feed (requires dual venue)'
          : stratOrders.length === 0
          ? 'No closed live trades yet in current environment; baseline nominal'
          : `${stratOrders.length} live order(s) tracked; awaiting closed trade sample`,
        updatedAt: nowIso,
      };
    }

    const recent = stratClosed.slice(0, 20);
    const wins = recent.filter((p) => (p.realizedPnl ?? 0) > 0);
    const winRate = (wins.length / recent.length) * 100;
    const totalPnl = recent.reduce((a, p) => a + (p.realizedPnl ?? 0), 0);
    const avgRiskUnit =
      recent.reduce((a, p) => {
        const stopDist = p.stopLoss ? Math.abs(p.entryPrice - p.stopLoss) : p.entryPrice * 0.006;
        return a + Math.max(1, stopDist * p.size);
      }, 0) / recent.length;
    const expectancyR = avgRiskUnit > 0 ? totalPnl / recent.length / avgRiskUnit : 0;

    let consecutiveLosses = 0;
    for (const p of recent) {
      if ((p.realizedPnl ?? 0) <= 0) consecutiveLosses++;
      else break;
    }

    let driftStatus: StrategyHealthRecord['driftStatus'] = 'NOMINAL';
    let note = `${recent.length} closed trades · Win rate ${winRate.toFixed(1)}% · Expectancy ${expectancyR.toFixed(2)}R`;
    if (consecutiveLosses >= 5 || expectancyR < -0.5) {
      driftStatus = 'PAUSED';
      note = `Drift alert: ${consecutiveLosses} consecutive losses / negative expectancy (${expectancyR.toFixed(2)}R) — pause & re-certify recommended`;
    } else if (consecutiveLosses >= 3 || (recent.length >= 6 && winRate < 35)) {
      driftStatus = 'THROTTLED';
      note = `Drawdown throttle: ${consecutiveLosses} consecutive losses — reduce risk sizing by 50%`;
    } else if (expectancyR < 0) {
      driftStatus = 'WARNING';
      note = `Mild negative rolling expectancy (${expectancyR.toFixed(2)}R) — monitor regime alignment`;
    }

    return {
      strategyId: strat.strategyId,
      rollingWinRatePct: Number(winRate.toFixed(1)),
      rollingExpectancyR: Number(expectancyR.toFixed(2)),
      consecutiveLosses,
      driftStatus,
      note,
      updatedAt: nowIso,
    };
  });
}

/**
 * Atheer AI Adaptive Trading Intelligence Engine (ATIE)
 * Distributed multi-agent analysis pipeline strictly grounded in authentic Capital.com data.
 * Never submits orders directly; outputs must route through RiskAndOmsEngine.evaluatePreflight.
 */
export function runAtieAnalysis(params: {
  state: PersistedState;
  environment: BrokerEnvironment;
  instrument: Instrument;
  quote: MarketQuote | undefined;
  allQuotes?: Record<string, MarketQuote>;
  candles: Candle[];
  higherTfCandles?: Candle[];
  resolution: CandleResolution;
  account: BrokerAccount | undefined;
}): AtieAnalysisSnapshot {
  const { state, environment, instrument, quote, allQuotes, candles, higherTfCandles, resolution, account } =
    params;
  const nowIso = new Date().toISOString();
  const sorted = [...candles].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  const completedIdx = Math.max(0, sorted.length - 2);
  const closes = sorted.map((c) => c.closeBid);

  const emaFast = computeEMA(closes, 12);
  const emaSlow = computeEMA(closes, 36);
  const atr = computeATR(sorted, 14);
  const sma = computeSMA(closes, 20);
  const std = computeStdDev(closes, 20);
  const rsi = computeRSI(closes, 14);

  const reg = classifyRegimeAtIndex(sorted, emaFast, emaSlow, atr, sma, std, completedIdx);
  const completedBar = sorted[completedIdx];
  const curAtr = atr[completedIdx] ?? (completedBar ? completedBar.closeBid * 0.005 : 1);
  const ef = emaFast[completedIdx];
  const es = emaSlow[completedIdx];
  const curRsi = rsi[completedIdx] ?? 50;
  const mean = sma[completedIdx] ?? (completedBar?.closeBid ?? 0);
  const sd = std[completedIdx] ?? curAtr;

  const entryBid = quote?.bid ?? completedBar?.closeBid ?? 0;
  const entryAsk = quote?.ask ?? completedBar?.closeAsk ?? entryBid;
  const spread = quote?.spread ?? Math.max(0, entryAsk - entryBid);
  const midPrice = (entryBid + entryAsk) / 2 || 1;
  const atrPct = Number(((curAtr / midPrice) * 100).toFixed(3));
  const spreadToAtrPct = curAtr > 0 ? Number(((spread / curAtr) * 100).toFixed(2)) : 100;

  let higherTfTrend: 'UP' | 'DOWN' | 'FLAT' | 'UNAVAILABLE' = 'UNAVAILABLE';
  if (higherTfCandles && higherTfCandles.length >= 30) {
    const hSorted = [...higherTfCandles].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    const hCloses = hSorted.map((c) => c.closeBid);
    const hFast = computeEMA(hCloses, 12);
    const hSlow = computeEMA(hCloses, 36);
    const hAtr = computeATR(hSorted, 14);
    const hIdx = hSorted.length - 2;
    const hf = hFast[hIdx];
    const hs = hSlow[hIdx];
    const ha = hAtr[hIdx] ?? 1;
    if (hf !== null && hs !== null && ha > 0) {
      const diff = (hf - hs) / ha;
      higherTfTrend = diff > 0.35 ? 'UP' : diff < -0.35 ? 'DOWN' : 'FLAT';
    }
  }

  let primaryBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';
  if (ef !== null && es !== null && curAtr > 0) {
    const sep = (ef - es) / curAtr;
    if (sep > 0.25 && curRsi >= 50) primaryBias = 'BULLISH';
    else if (sep < -0.25 && curRsi <= 50) primaryBias = 'BEARISH';
  }

  const uncertaintyNotes: string[] = [];
  if (sorted.length < 80) {
    uncertaintyNotes.push(`Sample history limited (${sorted.length} bars); regime estimates carry wider confidence intervals.`);
  }
  if (quote?.volumeSemantics === 'VOLUME_UNCLASSIFIED') {
    uncertaintyNotes.push('Capital.com CFD tick volume is VOLUME_UNCLASSIFIED (not centralized Level II order book depth).');
  }
  if (higherTfTrend === 'UNAVAILABLE') {
    uncertaintyNotes.push('Higher-timeframe confirmation candles were unavailable; relying on single-horizon structure.');
  } else if (
    (primaryBias === 'BULLISH' && higherTfTrend === 'DOWN') ||
    (primaryBias === 'BEARISH' && higherTfTrend === 'UP')
  ) {
    uncertaintyNotes.push(`Timeframe conflict: ${resolution} bias is ${primaryBias} while higher timeframe is ${higherTfTrend}.`);
  }
  if (reg.regime === 'TRANSITIONAL_UNCERTAIN') {
    uncertaintyNotes.push('Market sits in a transitional regime with elevated whipsaw risk.');
  }

  // Quantitative directional setup scoring across active market regimes
  let direction: OrderDirection | null = null;
  let score = 0;
  const zScore = sd > 0 && completedBar ? (completedBar.closeBid - mean) / sd : 0;
  const slopeDelta = ef !== null && es !== null && curAtr > 0 ? (ef - es) / curAtr : 0;

  if (reg.regime === 'TRENDING_UP' || (reg.regime === 'BREAKOUT' && primaryBias === 'BULLISH')) {
    if (curRsi >= 42 && curRsi <= 75 && higherTfTrend !== 'DOWN') {
      direction = 'BUY';
      score = curRsi >= 48 ? 76 : 70;
    }
  } else if (reg.regime === 'TRENDING_DOWN' || (reg.regime === 'BREAKOUT' && primaryBias === 'BEARISH')) {
    if (curRsi <= 58 && curRsi >= 25 && higherTfTrend !== 'UP') {
      direction = 'SELL';
      score = curRsi <= 52 ? 76 : 70;
    }
  } else if (reg.regime === 'HIGH_VOLATILITY') {
    if (slopeDelta > 0.35 && curRsi >= 51 && curRsi <= 76 && higherTfTrend !== 'DOWN') {
      direction = 'BUY';
      score = 71;
    } else if (slopeDelta < -0.35 && curRsi <= 49 && curRsi >= 24 && higherTfTrend !== 'UP') {
      direction = 'SELL';
      score = 71;
    }
  } else if (reg.regime === 'RANGE_BOUND' || reg.regime === 'LOW_VOLATILITY') {
    if (zScore <= -1.35 && curRsi <= 45) {
      direction = 'BUY';
      score = 69;
    } else if (zScore >= 1.35 && curRsi >= 55) {
      direction = 'SELL';
      score = 69;
    } else if (reg.regime === 'LOW_VOLATILITY' && slopeDelta > 0.5 && curRsi >= 53 && higherTfTrend !== 'DOWN') {
      direction = 'BUY';
      score = 66;
    } else if (reg.regime === 'LOW_VOLATILITY' && slopeDelta < -0.5 && curRsi <= 47 && higherTfTrend !== 'UP') {
      direction = 'SELL';
      score = 66;
    }
  } else if (reg.regime === 'TRANSITIONAL_UNCERTAIN') {
    if (slopeDelta > 0.55 && curRsi >= 54 && curRsi <= 72 && higherTfTrend !== 'DOWN') {
      direction = 'BUY';
      score = 67;
    } else if (slopeDelta < -0.55 && curRsi <= 46 && curRsi >= 28 && higherTfTrend !== 'UP') {
      direction = 'SELL';
      score = 67;
    }
  }

  // Candidate Entry, SL, TP, R:R, and Cost-Adjusted Expected Value
  const dec = priceDecimals(midPrice);
  const stopMult = reg.regime === 'HIGH_VOLATILITY' ? 2.2 : 1.7;
  const tpRMult = reg.regime === 'RANGE_BOUND' ? 1.9 : 2.2;
  const stopDist = Math.max(curAtr * stopMult, midPrice * (instrument.spec.minStopDistancePct / 100));

  let candidateEntry = direction === 'SELL' ? entryBid : entryAsk;
  let candidateSl =
    direction === 'SELL' ? candidateEntry + stopDist : candidateEntry - stopDist;
  let candidateTp =
    direction === 'SELL'
      ? candidateEntry - stopDist * tpRMult
      : candidateEntry + stopDist * tpRMult;
  candidateEntry = Number(candidateEntry.toFixed(dec));
  candidateSl = Number(candidateSl.toFixed(dec));
  candidateTp = Number(candidateTp.toFixed(dec));

  const rrRatio = stopDist > 0 ? Number(((Math.abs(candidateTp - candidateEntry)) / stopDist).toFixed(2)) : 0;
  // Conservative estimated probability of reaching TP vs SL based on regime & trend alignment
  const estWinProb =
    direction && reg.regime !== 'TRANSITIONAL_UNCERTAIN'
      ? Math.min(0.56, 0.43 + (reg.confidencePct - 50) * 0.002)
      : direction
      ? 0.43
      : 0.35;
  const spreadDragR = stopDist > 0 ? spread / stopDist : 0.5;
  const slippageDragR = 0.08;
  const evNetCostR = Number(
    (estWinProb * rrRatio - (1 - estWinProb) * 1.0 - spreadDragR - slippageDragR).toFixed(2)
  );

  // Portfolio & Risk Analysis (aligned with Central Risk Authority ceilings)
  const policy = state.riskPolicy[environment];
  const equity = account?.equity ?? 0;
  const envAcc = state.accounts.find((a) => a.environment === environment);
  const hasMultiSubs = (envAcc?.subAccounts?.length ?? 0) > 1;
  const openOnEnv = state.positions.filter(
    (p) =>
      p.environment === environment &&
      p.status === 'OPEN' &&
      (!hasMultiSubs || !account || p.accountId === account.accountId)
  );
  const openSameEpic = openOnEnv.filter((p) => p.brokerEpic === instrument.brokerEpic);
  const marginReservePct =
    equity > 0 && account ? ((account.availableMargin / equity) * 100) : 0;
  const levInfo = resolveInstrumentLeverage(instrument, state.leverageMargin);
  const {
    brokerLeverageMax: brokerLevMax,
    policyLeverageCap: policyLevCap,
    effectiveLeverage: effectiveLev,
    effectiveMarginFactor,
  } = levInfo;

  const quoteMap = allQuotes ?? (quote ? { [instrument.brokerEpic]: quote } : {});
  const fxRate = getQuoteToAccountRate(instrument.quoteCurrency, account?.currency ?? 'USD', quoteMap);
  const effectiveMaxRiskPct =
    environment === 'LIVE'
      ? Number((policy.maxRiskPerTradePct * Math.min(1, Math.max(0.1, policy.liveSafetyCapMultiplier || 1))).toFixed(3))
      : policy.maxRiskPerTradePct;

  let existingOpenNotional = 0;
  for (const p of openOnEnv) {
    const pInst = state.instruments.find((i) => i.brokerEpic === p.brokerEpic);
    const pRate = getQuoteToAccountRate(pInst?.quoteCurrency ?? 'USD', account?.currency ?? 'USD', quoteMap);
    const pContract = pInst?.spec.contractSize ?? 1;
    existingOpenNotional += (p.currentBid || p.entryPrice) * p.size * pContract * pRate;
  }
  const totalOpenMargin = openOnEnv.reduce((acc, p) => acc + Math.max(0, p.marginUsed), 0);
  const existingClassMargin = openOnEnv
    .filter((p) => {
      const pInst = state.instruments.find((i) => i.brokerEpic === p.brokerEpic);
      return (
        pInst &&
        getAssetClassAllocationBucket(pInst.assetClass) ===
          getAssetClassAllocationBucket(instrument.assetClass)
      );
    })
    .reduce((acc, p) => acc + Math.max(0, p.marginUsed), 0);
  const allocLimit = resolveEffectiveAllocationLimit(
    instrument.assetClass,
    state.capitalAllocation
  );
  const existingAllocMargin =
    allocLimit.mode === 'FLEXIBLE_POOL' ? totalOpenMargin : existingClassMargin;
  const assetClassBudgetPct = allocLimit.limitPct;

  const sizingResult = computeMaxCompliantOrderSize({
    equity,
    availableMargin: account?.connected ? account.availableMargin : equity,
    usedMargin: account?.connected ? Math.max(0, account.usedMargin) : 0,
    executablePrice: candidateEntry,
    contractSize: instrument.spec.contractSize,
    quoteToAccountRate: fxRate,
    stopDistance: stopDist,
    spreadPerUnit: spread,
    includeSpreadInRisk: false,
    effectiveMaxRiskPerTradePct: effectiveMaxRiskPct,
    effectiveMarginFactor,
    maxPortfolioExposurePct: policy.maxPortfolioExposurePct,
    marginReserveMinPct: policy.marginReserveMinPct,
    existingOpenNotional,
    assetClassBudgetPct,
    existingClassMargin: existingAllocMargin,
    sizeIncrement: instrument.spec.sizeIncrement || instrument.spec.minDealSize || 0.01,
    maxDealSize: instrument.spec.maxDealSize,
  });
  const suggestedSize = sizingResult.recommendedSize;
  const meetsMinDealSize = suggestedSize >= instrument.spec.minDealSize;
  const estNotionalCash = candidateEntry * suggestedSize * instrument.spec.contractSize * fxRate;
  const estMarginCash = estNotionalCash * effectiveMarginFactor;
  const currentUsedMargin = Math.max(0, account?.usedMargin ?? 0);
  const postReservePct =
    equity > 0 ? (((equity - (currentUsedMargin + estMarginCash)) / equity) * 100) : 0;
  const postExposurePct =
    equity > 0 ? (((existingOpenNotional + estNotionalCash) / equity) * 100) : 0;
  const postClassMarginPct =
    equity > 0 ? (((existingAllocMargin + estMarginCash) / equity) * 100) : 0;
  const currentExposurePct = equity > 0 ? (existingOpenNotional / equity) * 100 : 0;

  // 12-Point Opportunity Evaluation Checklist
  const quoteAgeMs = quote ? Date.now() - Date.parse(quote.ingestedAt) : Infinity;
  const checklist: AtieOpportunityCheck[] = [
    {
      step: 1,
      name: 'Broker Data & Quote Integrity',
      status: quote && quote.quality === 'VALID' && quoteAgeMs <= policy.maxQuoteAgeMs && sorted.length >= 60 ? 'PASS' : 'FAIL',
      detail: quote ? `${quote.source} · ${sorted.length} bars · age ${Math.round(quoteAgeMs)}ms` : 'Live broker quote missing',
    },
    {
      step: 2,
      name: 'Market Dealing Status',
      status: instrument.marketStatus === 'TRADEABLE' ? 'PASS' : 'FAIL',
      detail: `${instrument.brokerEpic} status: ${instrument.marketStatus}`,
    },
    {
      step: 3,
      name: 'Market Regime Clarity',
      status:
        reg.regime === 'TRANSITIONAL_UNCERTAIN'
          ? direction
            ? 'WARN'
            : 'FAIL'
          : reg.confidencePct >= 60
          ? 'PASS'
          : 'WARN',
      detail: `${reg.regime} (${reg.confidencePct}% confidence)`,
    },
    {
      step: 4,
      name: 'Higher-Timeframe Alignment',
      status:
        higherTfTrend === 'UNAVAILABLE'
          ? 'WARN'
          : (direction === 'BUY' && higherTfTrend === 'DOWN') ||
            (direction === 'SELL' && higherTfTrend === 'UP')
          ? 'FAIL'
          : 'PASS',
      detail: `Primary ${primaryBias} vs Higher-TF ${higherTfTrend}`,
    },
    {
      step: 5,
      name: 'Spread-to-ATR Cost Efficiency',
      status: spreadToAtrPct <= 22 ? 'PASS' : spreadToAtrPct <= 35 ? 'WARN' : 'FAIL',
      detail: `Spread is ${spreadToAtrPct}% of 14-bar ATR (threshold <= 35%)`,
    },
    {
      step: 6,
      name: 'Directional Setup Signal',
      status: direction ? 'PASS' : 'FAIL',
      detail: direction ? `${direction} setup identified (Z=${zScore.toFixed(2)}, RSI=${curRsi.toFixed(1)})` : 'No asymmetric directional edge at current completed bar',
    },
    {
      step: 7,
      name: 'Asymmetric Reward-to-Risk (>= 1.5R)',
      status: direction && rrRatio >= 1.5 ? 'PASS' : 'FAIL',
      detail: direction ? `${rrRatio}R target (${candidateSl} SL / ${candidateTp} TP)` : 'No active proposal',
    },
    {
      step: 8,
      name: 'Net Expected Value After Friction',
      status: direction && evNetCostR > 0.02 ? 'PASS' : 'FAIL',
      detail: `Est. net EV ${evNetCostR >= 0 ? '+' : ''}${evNetCostR}R (spread drag ${spreadDragR.toFixed(2)}R)`,
    },
    {
      step: 9,
      name: 'Portfolio Exposure & Position Limits',
      status:
        openOnEnv.length >= policy.maxConcurrentPositions ||
        currentExposurePct >= policy.maxPortfolioExposurePct
          ? 'FAIL'
          : openSameEpic.length > 0
          ? 'WARN'
          : 'PASS',
      detail:
        openOnEnv.length >= policy.maxConcurrentPositions
          ? `Concurrent limit reached (${openOnEnv.length}/${policy.maxConcurrentPositions} open)`
          : currentExposurePct >= policy.maxPortfolioExposurePct
          ? `Portfolio exposure ${currentExposurePct.toFixed(1)}% already at ${policy.maxPortfolioExposurePct}% policy cap`
          : openSameEpic.length > 0
          ? `${openSameEpic.length} existing open position(s) on ${instrument.brokerEpic}`
          : `Exposure ${postExposurePct.toFixed(1)}%/${policy.maxPortfolioExposurePct}% · Positions ${openOnEnv.length}/${policy.maxConcurrentPositions}`,
    },
    {
      step: 10,
      name: 'Margin Reserve, Sizing & Leverage Cap',
      status:
        !account?.connected
          ? 'FAIL'
          : meetsMinDealSize &&
            estMarginCash <= account.availableMargin &&
            postReservePct >= policy.marginReserveMinPct &&
            postExposurePct <= policy.maxPortfolioExposurePct &&
            postClassMarginPct <= assetClassBudgetPct
          ? 'PASS'
          : 'FAIL',
      detail: !account?.connected
        ? `${environment} account disconnected`
        : !meetsMinDealSize
        ? `Max compliant size (${suggestedSize}) below broker min deal size (${instrument.spec.minDealSize}) — bound by ${sizingResult.bindingConstraint}`
        : `Size ${suggestedSize} (${sizingResult.bindingConstraint}) · Eff. ${effectiveLev}x · Reserve ${postReservePct.toFixed(1)}% vs ${policy.marginReserveMinPct}% · ${allocLimit.mode === 'FLEXIBLE_POOL' ? 'Pool' : 'Budget'} ${postClassMarginPct.toFixed(1)}%/${assetClassBudgetPct}%`,
    },
    {
      step: 11,
      name: 'Emergency Control & Live Arming Gate',
      status:
        state.emergency.globalNewEntriesBlocked || (environment === 'LIVE' && !account?.liveArmed)
          ? 'FAIL'
          : 'PASS',
      detail: state.emergency.globalNewEntriesBlocked
        ? 'Emergency entry halt active'
        : environment === 'LIVE' && !account?.liveArmed
        ? 'Live execution disarmed (owner arming required)'
        : `${environment} execution channel open`,
    },
    {
      step: 12,
      name: 'Critical Review Stress Check',
      status: uncertaintyNotes.length <= 2 ? 'PASS' : 'WARN',
      detail:
        uncertaintyNotes.length > 0
          ? uncertaintyNotes[0]
          : 'No unmitigated structural contradiction detected',
    },
  ];

  const anyFail = checklist.some((c) => c.status === 'FAIL');
  const verdict: AtieAnalysisSnapshot['verdict'] =
    !anyFail && direction ? 'ACTIONABLE_PROPOSAL' : 'NO_TRADE_WAIT';

  const failingReasons = checklist.filter((c) => c.status === 'FAIL').map((c) => c.detail);
  const verdictReason =
    verdict === 'ACTIONABLE_PROPOSAL'
      ? `All hard gates satisfied for ${direction} ${suggestedSize} ${instrument.brokerEpic} (${rrRatio}R, est. +${evNetCostR}R net EV, ${postExposurePct.toFixed(1)}%/${policy.maxPortfolioExposurePct}% exposure).`
      : `Capital preservation active — NO_TRADE / WAIT: ${
          failingReasons.join('; ') || 'Edge below threshold.'
        }`;

  const matchingStrategies = state.strategies.filter(
    (s) =>
      !s.requiresMultiVenue &&
      s.compatibility.supportedAssetClasses.includes(instrument.assetClass) &&
      (!s.supportedRegimes || s.supportedRegimes.includes(reg.regime))
  );
  const strategyHealth = computeStrategyHealth(state);
  const throttled = strategyHealth.filter((h) => h.driftStatus === 'THROTTLED' || h.driftStatus === 'PAUSED');

  const agentReports: AtieAgentReport[] = [
    {
      agent: 'MarketAnalysis',
      status: reg.regime === 'TRANSITIONAL_UNCERTAIN' ? 'CAUTION' : 'READY',
      confidencePct: reg.confidencePct,
      headline: `Regime: ${reg.regime} · Bias: ${primaryBias}`,
      findings: [
        reg.rationale,
        `14-bar ATR ${curAtr.toFixed(dec)} (${atrPct}% of price) · ADX proxy ${reg.adxProxy}`,
        `Higher timeframe (${higherTfTrend}) · RSI(14) ${curRsi.toFixed(1)}`,
      ],
      dataSources: [`Capital.com ${environment} /prices (${resolution})`],
    },
    {
      agent: 'QuantResearch',
      status: direction ? 'READY' : 'CAUTION',
      confidencePct: direction ? score : 45,
      headline: direction
        ? `Quantitative ${direction} edge detected (${evNetCostR >= 0 ? '+' : ''}${evNetCostR}R net EV)`
        : 'No statistically significant directional edge on completed bar',
      findings: [
        `Mean Z-score ${zScore.toFixed(2)} SD · Spread drag ${spreadDragR.toFixed(2)}R`,
        `Estimated reward/risk ratio: ${rrRatio}R`,
      ],
      dataSources: ['Completed-bar OHLC indicator vectors'],
    },
    {
      agent: 'StrategyEvaluation',
      status: matchingStrategies.length > 0 ? 'READY' : 'CAUTION',
      confidencePct: matchingStrategies.length > 0 ? 78 : 50,
      headline: `${matchingStrategies.length} strategy profile(s) aligned with ${reg.regime} on ${instrument.assetClass}`,
      findings:
        matchingStrategies.length > 0
          ? matchingStrategies.slice(0, 3).map((s) => `${s.name} (${s.strategyId} v${s.version})`)
          : [`No active strategy specializes in ${reg.regime} for ${instrument.assetClass}`],
      dataSources: ['ATHEER Strategy Registry'],
    },
    {
      agent: 'TradingDecisionSupport',
      status: verdict === 'ACTIONABLE_PROPOSAL' ? 'READY' : 'VETO',
      confidencePct: verdict === 'ACTIONABLE_PROPOSAL' ? reg.confidencePct : 85,
      headline: verdict === 'ACTIONABLE_PROPOSAL' ? `Proposal: ${direction} @ ${candidateEntry}` : 'Verdict: NO_TRADE / WAIT',
      findings: [verdictReason],
      dataSources: ['12-Point ATIE Opportunity Checklist'],
    },
    {
      agent: 'PortfolioAnalysis',
      status: openSameEpic.length > 0 ? 'CAUTION' : 'READY',
      confidencePct: 90,
      headline: `${openOnEnv.length} open position(s) · Free margin ${marginReservePct.toFixed(1)}%`,
      findings: [
        openSameEpic.length > 0
          ? `Concentration notice: ${openSameEpic.length} position already open on ${instrument.brokerEpic}`
          : `Zero duplicate exposure on ${instrument.brokerEpic}`,
        `Reserve target floor: ${policy.marginReserveMinPct}%`,
      ],
      dataSources: ['Capital.com /accounts & /positions'],
    },
    {
      agent: 'RiskAnalysis',
      status:
        !account?.connected ||
        !meetsMinDealSize ||
        postReservePct < policy.marginReserveMinPct ||
        postExposurePct > policy.maxPortfolioExposurePct ||
        postClassMarginPct > assetClassBudgetPct ||
        state.emergency.globalNewEntriesBlocked
          ? 'VETO'
          : 'READY',
      confidencePct: 98,
      headline: `Independent Risk Authority · Max ${effectiveMaxRiskPct}%/trade · Eff. ${effectiveLev}x`,
      findings: [
        `Policy leverage cap ${policyLevCap}x vs Broker max ${brokerLevMax}x -> Effective ${effectiveLev}x`,
        `Risk- & exposure-compliant size: ${suggestedSize} units (bound by ${sizingResult.bindingConstraint} · Est. margin $${estMarginCash.toFixed(2)} · Exposure ${postExposurePct.toFixed(1)}%/${policy.maxPortfolioExposurePct}%)`,
      ],
      dataSources: ['Central Risk Policy', 'Capital.com Dealing Rules'],
    },
    {
      agent: 'ExecutionAnalysis',
      status:
        instrument.marketStatus !== 'TRADEABLE' || spreadToAtrPct > 35
          ? 'VETO'
          : spreadToAtrPct > 22
          ? 'CAUTION'
          : 'READY',
      confidencePct: 92,
      headline: `Spread ${spread} (${spreadToAtrPct}% of ATR) · Status ${instrument.marketStatus}`,
      findings: [
        `Contract type ${instrument.contractType} · Min stop distance ${instrument.spec.minStopDistancePct}%`,
        `Order routing strictly via RiskPreflight -> OMS Gateway (duplicate-submit protected)`,
      ],
      dataSources: [`Capital.com /markets/${instrument.brokerEpic}`],
    },
    {
      agent: 'ModelMonitoring',
      status: throttled.length > 0 ? 'CAUTION' : 'READY',
      confidencePct: 86,
      headline:
        throttled.length > 0
          ? `${throttled.length} strategy flagged for drift/throttle`
          : 'All monitored strategies operating within expected parameters',
      findings: strategyHealth.slice(0, 3).map((h) => `${h.strategyId}: ${h.driftStatus} — ${h.note}`),
      dataSources: ['OMS Realized Trade Ledger'],
    },
    {
      agent: 'CriticalReview',
      status: uncertaintyNotes.length > 1 ? 'CAUTION' : 'READY',
      confidencePct: 84,
      headline: `Adversarial Audit · ${uncertaintyNotes.length} uncertainty factor(s) surfaced`,
      findings:
        uncertaintyNotes.length > 0
          ? uncertaintyNotes
          : ['No hidden assumptions detected; stop-loss and cost friction explicitly accounted for.'],
      dataSources: ['Data Provenance & Assumption Audit'],
    },
  ];

  const invalidationConditions = direction
    ? [
        `Hard stop-loss breach at ${candidateSl} (${stopMult}x ATR)`,
        `Regime flip to TRANSITIONAL_UNCERTAIN or opposing EMA crossover`,
        `Bid/Ask spread widens beyond 35% of 14-bar ATR`,
      ]
    : [];

  return {
    analysisId: `atie-${crypto.randomBytes(4).toString('hex')}`,
    generatedAt: nowIso,
    environment,
    epic: instrument.brokerEpic,
    instrumentId: instrument.instrumentId,
    resolution,
    regime: reg.regime,
    regimeConfidencePct: reg.confidencePct,
    regimeRationale: reg.rationale,
    uncertaintyNotes,
    multiTimeframeSummary: {
      primaryBias,
      higherTfTrend,
      atrPct,
      rsi: Number(curRsi.toFixed(1)),
      spreadToAtrPct,
      adxProxy: reg.adxProxy,
    },
    verdict,
    verdictReason,
    proposal:
      direction && verdict === 'ACTIONABLE_PROPOSAL'
        ? {
            direction,
            orderType: 'MARKET',
            entryPrice: candidateEntry,
            stopLoss: candidateSl,
            takeProfit: candidateTp,
            rewardRiskRatio: rrRatio,
            expectedValueNetCostR: evNetCostR,
            suggestedSize,
            invalidationConditions,
          }
        : null,
    twelvePointChecklist: checklist,
    agentReports,
    strategyHealth,
    dataProvenance: [
      `Market Data: Capital.com ${environment} authentic Bid/Ask & historical bars (${sorted.length} candles)`,
      `Volume Classification: ${quote?.volumeSemantics ?? 'VOLUME_UNCLASSIFIED'}`,
      'Statistical Regime & EV Models: Deterministic quantitative computation (estimates carry uncertainty)',
    ],
  };
}

export interface IntelligenceSkillContext {
  state: PersistedState;
  environment: BrokerEnvironment;
  instrument: Instrument;
  quote: MarketQuote | undefined;
  analysis: AtieAnalysisSnapshot;
}

export interface IntelligenceSkillDefinition {
  skillId: IntelligenceSkillId;
  name: string;
  run(ctx: IntelligenceSkillContext): SkillRunRecord;
}

export const INTELLIGENCE_SKILL_REGISTRY: IntelligenceSkillDefinition[] = [
  {
    skillId: 'MARKET_REGIME_SKILL',
    name: 'Market Regime & Multi-Timeframe Alignment',
    run: ({ analysis }) => {
      const aligned =
        analysis.multiTimeframeSummary.higherTfTrend === 'UNAVAILABLE' ||
        analysis.multiTimeframeSummary.primaryBias === 'NEUTRAL' ||
        (analysis.multiTimeframeSummary.primaryBias === 'BULLISH' &&
          analysis.multiTimeframeSummary.higherTfTrend === 'UP') ||
        (analysis.multiTimeframeSummary.primaryBias === 'BEARISH' &&
          analysis.multiTimeframeSummary.higherTfTrend === 'DOWN');
      const status =
        analysis.regime === 'TRANSITIONAL_UNCERTAIN'
          ? 'WARN'
          : aligned && analysis.regimeConfidencePct >= 60
          ? 'PASS'
          : 'WARN';
      return {
        skillId: 'MARKET_REGIME_SKILL',
        name: 'Market Regime & Multi-Timeframe Alignment',
        status,
        score: analysis.regimeConfidencePct,
        summary: `${analysis.regime} (${analysis.regimeConfidencePct}% conf) · HTF ${analysis.multiTimeframeSummary.higherTfTrend}`,
        metrics: {
          regime: analysis.regime,
          confidencePct: analysis.regimeConfidencePct,
          primaryBias: analysis.multiTimeframeSummary.primaryBias,
          higherTfTrend: analysis.multiTimeframeSummary.higherTfTrend,
          adxProxy: analysis.multiTimeframeSummary.adxProxy,
        },
        ranAt: new Date().toISOString(),
      };
    },
  },
  {
    skillId: 'CORRELATION_EXPOSURE_SKILL',
    name: 'Portfolio Concentration & Correlation Audit',
    run: ({ state, environment, instrument }) => {
      const openPositions = state.positions.filter(
        (p) => p.environment === environment && p.status === 'OPEN'
      );
      const sameEpic = openPositions.filter((p) => p.brokerEpic === instrument.brokerEpic).length;
      const sameClass = openPositions.filter((p) => {
        const inst = state.instruments.find((i) => i.brokerEpic === p.brokerEpic);
        return inst?.assetClass === instrument.assetClass;
      }).length;
      const status = sameEpic > 0 ? 'WARN' : sameClass >= 3 ? 'WARN' : 'PASS';
      const score = Math.max(20, 100 - sameEpic * 25 - sameClass * 12);
      return {
        skillId: 'CORRELATION_EXPOSURE_SKILL',
        name: 'Portfolio Concentration & Correlation Audit',
        status,
        score,
        summary: `${openPositions.length} open positions (${sameEpic} on ${instrument.brokerEpic}, ${sameClass} in ${instrument.assetClass})`,
        metrics: {
          openCount: openPositions.length,
          sameEpicCount: sameEpic,
          sameAssetClassCount: sameClass,
        },
        ranAt: new Date().toISOString(),
      };
    },
  },
  {
    skillId: 'EXECUTION_COST_SKILL',
    name: 'Spread-to-ATR & Liquidity Friction Diagnostic',
    run: ({ analysis, instrument, quote }) => {
      const spreadPct = analysis.multiTimeframeSummary.spreadToAtrPct;
      const tradeable = instrument.marketStatus === 'TRADEABLE' && quote?.quality === 'VALID';
      const status = !tradeable || spreadPct > 35 ? 'BLOCK' : spreadPct > 22 ? 'WARN' : 'PASS';
      const score = !tradeable ? 0 : Math.max(10, Math.round(100 - spreadPct * 2));
      return {
        skillId: 'EXECUTION_COST_SKILL',
        name: 'Spread-to-ATR & Liquidity Friction Diagnostic',
        status,
        score,
        summary: `Spread/ATR ${spreadPct}% · Market ${instrument.marketStatus} · Quote ${quote?.quality ?? 'MISSING'}`,
        metrics: {
          spreadToAtrPct: spreadPct,
          marketStatus: instrument.marketStatus,
          quoteQuality: quote?.quality ?? 'MISSING',
        },
        ranAt: new Date().toISOString(),
      };
    },
  },
  {
    skillId: 'EVENT_RISK_SKILL',
    name: 'Macro Calendar & Volatility Shock Guard',
    run: ({ state, instrument, analysis }) => {
      const nowMs = Date.now();
      const upcomingHigh = state.economicCalendar.filter((ev) => {
        if (ev.impact !== 'HIGH' || ev.status !== 'SCHEDULED') return false;
        const evMs = Date.parse(ev.scheduledAt);
        const within90m = Number.isFinite(evMs) && Math.abs(evMs - nowMs) <= 90 * 60_000;
        const affects =
          ev.affectedEpics.includes(instrument.brokerEpic) ||
          ev.currency === instrument.baseCurrency ||
          ev.currency === instrument.quoteCurrency;
        return within90m && affects;
      });
      const isShock = analysis.regime === 'HIGH_VOLATILITY' || analysis.regime === 'EVENT_DRIVEN';
      const status = upcomingHigh.length > 0 ? 'BLOCK' : isShock ? 'WARN' : 'PASS';
      const score = upcomingHigh.length > 0 ? 25 : isShock ? 60 : 92;
      return {
        skillId: 'EVENT_RISK_SKILL',
        name: 'Macro Calendar & Volatility Shock Guard',
        status,
        score,
        summary:
          upcomingHigh.length > 0
            ? `${upcomingHigh.length} high-impact event(s) within 90m window`
            : isShock
              ? 'Elevated realized volatility regime detected'
              : 'No imminent high-impact macro conflicts tracked',
        metrics: {
          upcomingHighEvents: upcomingHigh.length,
          atrPct: analysis.multiTimeframeSummary.atrPct,
        },
        ranAt: new Date().toISOString(),
      };
    },
  },
  {
    skillId: 'SIGNAL_QUALITY_SKILL',
    name: 'Strategy Health & Signal Drift Monitor',
    run: ({ state, environment, analysis }) => {
      const activeCount = state.strategies.filter(
        (s) =>
          s.armedEnvironments.includes(environment) &&
          s.runtimeActivation !== 'PAUSED' &&
          !s.requiresMultiVenue
      ).length;
      const drifted = analysis.strategyHealth.filter(
        (h) => h.driftStatus === 'PAUSED' || h.driftStatus === 'THROTTLED'
      ).length;
      const status = drifted > 0 ? 'WARN' : activeCount === 0 ? 'WARN' : 'PASS';
      const score = Math.max(30, 95 - drifted * 20 - (activeCount === 0 ? 15 : 0));
      return {
        skillId: 'SIGNAL_QUALITY_SKILL',
        name: 'Strategy Health & Signal Drift Monitor',
        status,
        score,
        summary: `${activeCount} strategy/strategies armed in ${environment} · ${drifted} drift alert(s)`,
        metrics: {
          armedCount: activeCount,
          driftAlertCount: drifted,
        },
        ranAt: new Date().toISOString(),
      };
    },
  },
];

export async function runChiefIntelligenceCycle(params: {
  state: PersistedState;
  environment: BrokerEnvironment;
  instrument: Instrument;
  quote: MarketQuote | undefined;
  allQuotes?: Record<string, MarketQuote>;
  candles: Candle[];
  higherTfCandles?: Candle[];
  resolution: CandleResolution;
  account: BrokerAccount | undefined;
  includeExecutiveBrief?: boolean;
}): Promise<ChiefIntelligenceCycle> {
  const analysis = runAtieAnalysis(params);
  const skillRuns = INTELLIGENCE_SKILL_REGISTRY.map((skill) =>
    skill.run({
      state: params.state,
      environment: params.environment,
      instrument: params.instrument,
      quote: params.quote,
      analysis,
    })
  );

  const hasBlock = skillRuns.some((s) => s.status === 'BLOCK');
  const warnCount = skillRuns.filter((s) => s.status === 'WARN').length;
  const overallPosture: ChiefIntelligenceCycle['overallPosture'] =
    hasBlock || analysis.verdict === 'NO_TRADE_WAIT'
      ? hasBlock
        ? 'DEFENSIVE'
        : 'SELECTIVE'
      : warnCount > 1
        ? 'SELECTIVE'
        : 'FAVORABLE';

  const avgSkillScore = Math.round(
    skillRuns.reduce((sum, s) => sum + s.score, 0) / Math.max(1, skillRuns.length)
  );

  let executiveBrief: GeminiExecutiveBrief | null = null;
  if (params.includeExecutiveBrief !== false) {
    try {
      executiveBrief = await defaultAiRegistry.generateBrief(analysis);
    } catch {
      executiveBrief = await defaultAiRegistry.generateBrief(analysis, 'DETERMINISTIC_QUANT');
    }
  }

  return {
    cycleId: `cyc-${crypto.randomBytes(4).toString('hex')}`,
    generatedAt: new Date().toISOString(),
    environment: params.environment,
    epic: params.instrument.brokerEpic,
    resolution: params.resolution,
    overallPosture,
    confidencePct: Math.round((avgSkillScore + analysis.regimeConfidencePct) / 2),
    skillRuns,
    analysis,
    executiveBrief,
    activeStrategyCount: params.state.strategies.filter((s) =>
      s.armedEnvironments.includes(params.environment)
    ).length,
  };
}

export async function generateGeminiAiBrief(
  analysis: AtieAnalysisSnapshot
): Promise<GeminiExecutiveBrief> {
  return defaultAiRegistry.generateBrief(analysis, 'GEMINI_SDK');
}

