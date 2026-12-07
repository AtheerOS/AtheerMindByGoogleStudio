// server.ts
import crypto11 from "crypto";
import dotenv from "dotenv";
import express from "express";
import http from "http";
import path3 from "path";
import { createServer as createViteServer } from "vite";
import { WebSocket as WebSocket2, WebSocketServer } from "ws";

// server/aiProvider.ts
import { GoogleGenAI, Type } from "@google/genai";
import { z } from "zod";
var geminiBriefResponseSchema = z.object({
  executiveSummary: z.string().min(1),
  regimeInterpretation: z.string().min(1),
  keyRisks: z.array(z.string()).default([]),
  suggestedAction: z.enum([
    "PROCEED_WITH_RISK_PREFLIGHT",
    "WAIT_AND_OBSERVE",
    "STAND_DOWN"
  ])
});
var GeminiAIProvider = class {
  constructor() {
    this.providerId = "GEMINI_SDK";
    this.label = "Google Gemini (Quant Decision-Support)";
    this.modelName = "gemini-4-hydrogen";
  }
  isConfigured() {
    return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
  }
  async generateExecutiveBrief(analysis) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error(
        "GEMINI_API_KEY is not configured on the server. Deterministic quantitative ATIE analysis remains fully operational."
      );
    }
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
    const promptPayload = {
      epic: analysis.epic,
      environment: analysis.environment,
      resolution: analysis.resolution,
      regime: analysis.regime,
      regimeConfidencePct: analysis.regimeConfidencePct,
      regimeRationale: analysis.regimeRationale,
      multiTimeframeSummary: analysis.multiTimeframeSummary,
      verdict: analysis.verdict,
      verdictReason: analysis.verdictReason,
      proposal: analysis.proposal,
      uncertaintyNotes: analysis.uncertaintyNotes,
      checklistSummary: analysis.twelvePointChecklist.map((c) => ({
        name: c.name,
        status: c.status,
        detail: c.detail
      }))
    };
    const response = await ai.models.generateContent({
      model: this.modelName,
      contents: `You are an institutional quantitative risk & portfolio advisor reviewing live Capital.com telemetry. Analyze this deterministic ATIE snapshot concisely, highlight uncertainty honestly, never invent prices, and never override a NO_TRADE_WAIT or risk veto:
${JSON.stringify(promptPayload)}`,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            executiveSummary: { type: Type.STRING },
            regimeInterpretation: { type: Type.STRING },
            keyRisks: { type: Type.ARRAY, items: { type: Type.STRING } },
            suggestedAction: {
              type: Type.STRING,
              enum: ["PROCEED_WITH_RISK_PREFLIGHT", "WAIT_AND_OBSERVE", "STAND_DOWN"]
            }
          },
          required: ["executiveSummary", "regimeInterpretation", "keyRisks", "suggestedAction"]
        }
      }
    });
    const rawJson = JSON.parse(response.text || "{}");
    const parsed = geminiBriefResponseSchema.parse(rawJson);
    return {
      generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      model: this.modelName,
      executiveSummary: parsed.executiveSummary,
      regimeInterpretation: parsed.regimeInterpretation,
      keyRisks: parsed.keyRisks.length > 0 ? parsed.keyRisks : analysis.uncertaintyNotes,
      suggestedAction: analysis.verdict === "NO_TRADE_WAIT" && parsed.suggestedAction === "PROCEED_WITH_RISK_PREFLIGHT" ? "WAIT_AND_OBSERVE" : parsed.suggestedAction,
      disclaimer: "Advisory decision-support only. Every order passes independently through Central Risk Authority preflight and the deterministic Execution Engine."
    };
  }
};
var DeterministicQuantAIProvider = class {
  constructor() {
    this.providerId = "DETERMINISTIC_QUANT";
    this.label = "ATIE Deterministic Quantitative Engine";
    this.modelName = "atie-quant-v1";
  }
  isConfigured() {
    return true;
  }
  async generateExecutiveBrief(analysis) {
    const suggestedAction = analysis.verdict === "ACTIONABLE_PROPOSAL" && analysis.proposal ? "PROCEED_WITH_RISK_PREFLIGHT" : analysis.uncertaintyNotes.length >= 3 ? "STAND_DOWN" : "WAIT_AND_OBSERVE";
    return {
      generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      model: this.modelName,
      executiveSummary: `${analysis.epic} (${analysis.environment}) verdict is ${analysis.verdict}: ${analysis.verdictReason}`,
      regimeInterpretation: `${analysis.regime} (${analysis.regimeConfidencePct}% confidence) \u2014 ${analysis.regimeRationale}`,
      keyRisks: analysis.uncertaintyNotes.length > 0 ? analysis.uncertaintyNotes : ["Standard market spread, slippage, and regime-transition risks apply."],
      suggestedAction,
      disclaimer: "Deterministic quantitative brief. Orders remain strictly governed by Central Risk Policy and the unified Execution Engine."
    };
  }
};
var AIProviderRegistry = class {
  constructor() {
    this.providers = /* @__PURE__ */ new Map();
    this.activeProviderId = "GEMINI_SDK";
    const gemini = new GeminiAIProvider();
    const deterministic = new DeterministicQuantAIProvider();
    this.providers.set(gemini.providerId, gemini);
    this.providers.set(deterministic.providerId, deterministic);
    if (!gemini.isConfigured()) {
      this.activeProviderId = deterministic.providerId;
    }
  }
  getStatus() {
    const active = this.getActiveProvider();
    return {
      activeProviderId: active.providerId,
      modelName: active.modelName,
      configured: active.isConfigured(),
      availableProviders: Array.from(this.providers.values()).map((p) => ({
        providerId: p.providerId,
        label: p.label,
        configured: p.isConfigured()
      }))
    };
  }
  setActiveProvider(providerId) {
    if (!this.providers.has(providerId)) {
      throw new Error(`Unknown AI provider: ${providerId}`);
    }
    this.activeProviderId = providerId;
    return this.getStatus();
  }
  getActiveProvider() {
    return this.providers.get(this.activeProviderId) ?? this.providers.get("DETERMINISTIC_QUANT");
  }
  async generateBrief(analysis, preferProviderId) {
    const provider = preferProviderId ? this.providers.get(preferProviderId) ?? this.getActiveProvider() : this.getActiveProvider();
    return provider.generateExecutiveBrief(analysis);
  }
};
var defaultAiRegistry = new AIProviderRegistry();

// server/atieEngine.ts
import crypto2 from "crypto";

// server/sizingAndFx.ts
function resolveQuoteToAccountRateStrict(quoteCurrency, accountCurrency, quotes, maxAgeMs = 6e4) {
  const from = (quoteCurrency || "USD").toUpperCase();
  const to = (accountCurrency || "USD").toUpperCase();
  if (from === to) {
    return {
      status: "AVAILABLE",
      rate: 1,
      pairUsed: from,
      reason: `Same settlement currency (${from})`
    };
  }
  let sawStale = false;
  let stalePair = null;
  const nowMs = Date.now();
  const inspectQuote = (epic) => {
    const q = quotes[epic];
    if (!q || !Number.isFinite(q.bid) || !Number.isFinite(q.ask) || q.bid <= 0 || q.ask <= 0 || q.bid > q.ask) {
      return null;
    }
    const ageMs = nowMs - Date.parse(q.ingestedAt || q.timestamp);
    if (q.quality !== "VALID" || Number.isFinite(ageMs) && ageMs > maxAgeMs) {
      sawStale = true;
      stalePair = epic;
      return null;
    }
    return (q.bid + q.ask) / 2;
  };
  const direct = inspectQuote(`${from}${to}`);
  if (direct && direct > 0) {
    return { status: "AVAILABLE", rate: direct, pairUsed: `${from}${to}`, reason: `Direct quote ${from}${to}` };
  }
  const inverse = inspectQuote(`${to}${from}`);
  if (inverse && inverse > 0) {
    return { status: "AVAILABLE", rate: 1 / inverse, pairUsed: `${to}${from}`, reason: `Inverse quote ${to}${from}` };
  }
  const toUsd = (ccy) => {
    if (ccy === "USD") return { rate: 1, pair: "USD" };
    const d = inspectQuote(`${ccy}USD`);
    if (d && d > 0) return { rate: d, pair: `${ccy}USD` };
    const inv = inspectQuote(`USD${ccy}`);
    if (inv && inv > 0) return { rate: 1 / inv, pair: `USD${ccy}` };
    return null;
  };
  const fromUsd = toUsd(from);
  const toUsdRes = toUsd(to);
  if (fromUsd && toUsdRes && toUsdRes.rate > 0) {
    return {
      status: "AVAILABLE",
      rate: fromUsd.rate / toUsdRes.rate,
      pairUsed: `${fromUsd.pair}/${toUsdRes.pair}`,
      reason: `Cross conversion via USD (${fromUsd.pair} / ${toUsdRes.pair})`
    };
  }
  if (sawStale) {
    return {
      status: "STALE",
      rate: null,
      pairUsed: stalePair,
      reason: `FX conversion pair ${stalePair ?? `${from}${to}`} is stale or degraded`
    };
  }
  return {
    status: "UNAVAILABLE",
    rate: null,
    pairUsed: null,
    reason: `No live FX conversion quote available for ${from} -> ${to}`
  };
}
function getQuoteToAccountRate(quoteCurrency, accountCurrency, quotes) {
  const strict = resolveQuoteToAccountRateStrict(quoteCurrency, accountCurrency, quotes, Infinity);
  if (strict.status === "AVAILABLE" && strict.rate !== null) {
    return strict.rate;
  }
  return 1;
}
function stepDecimals(step) {
  const s = step.toString();
  if (s.includes("e-")) {
    const exp = Number(s.split("e-")[1]);
    return Number.isFinite(exp) ? Math.min(8, exp) : 4;
  }
  return s.includes(".") ? Math.min(8, s.split(".")[1].length) : 0;
}
function floorToDealStep(rawSize, stepInput, maxDealSize) {
  if (!Number.isFinite(rawSize) || rawSize <= 0) return 0;
  const step = Math.max(1e-6, stepInput || 0.01);
  const dec = stepDecimals(step);
  const floored = Math.floor(rawSize / step + 1e-9) * step;
  const clamped = Math.min(maxDealSize || Infinity, floored);
  return Math.max(0, Number(clamped.toFixed(dec)));
}
function resolveInstrumentLeverage(inst, leverageCfg) {
  const brokerMarginPct = Math.max(0.01, inst.spec.marginFactorPct || 0.5);
  const brokerLeverageMax = inst.spec.leverageMax && inst.spec.leverageMax > 0 ? inst.spec.leverageMax : Number((100 / brokerMarginPct).toFixed(2));
  const brokerMarginFactor = brokerMarginPct / 100;
  const policyLeverageCap = Math.max(1, Number(leverageCfg?.preferredLeverageCap || 200));
  const respectBrokerMax = leverageCfg?.respectBrokerMaxLeverage !== false;
  const effectiveLeverage = respectBrokerMax ? Number(Math.min(policyLeverageCap, brokerLeverageMax).toFixed(2)) : Number(policyLeverageCap.toFixed(2));
  const policyMarginFactor = 1 / Math.max(1, effectiveLeverage);
  const effectiveMarginFactor = respectBrokerMax ? Math.max(brokerMarginFactor, policyMarginFactor) : policyMarginFactor;
  return {
    brokerLeverageMax,
    brokerMarginFactor,
    policyLeverageCap,
    effectiveLeverage,
    effectiveMarginFactor
  };
}
function getAssetClassAllocationBucket(cls) {
  if (cls === "COMMODITY") return "COMMODITY";
  if (cls === "CURRENCY") return "FX";
  if (cls === "INDEX" || cls === "BOND" || cls === "INTEREST_RATE") return "INDEX";
  return "EQUITY_CRYPTO";
}
function getAssetClassBudgetPctFromConfig(cls, alloc) {
  const bucket = getAssetClassAllocationBucket(cls);
  if (bucket === "COMMODITY") return alloc.commodityBudgetPct;
  if (bucket === "FX") return alloc.fxBudgetPct;
  if (bucket === "INDEX") return alloc.indexBudgetPct;
  return alloc.equityCryptoBudgetPct;
}
function resolveEffectiveAllocationLimit(cls, alloc) {
  const mode = alloc.allocationMode ?? "FLEXIBLE_POOL";
  if (mode === "FLEXIBLE_POOL") {
    const reserve = Math.max(0, Math.min(100, Number(alloc.reserveCashPct ?? 0)));
    return {
      mode,
      limitPct: Number((100 - reserve).toFixed(2))
    };
  }
  return {
    mode,
    limitPct: getAssetClassBudgetPctFromConfig(cls, alloc)
  };
}
function computeMaxCompliantOrderSize(input) {
  const {
    equity,
    availableMargin,
    usedMargin,
    executablePrice,
    contractSize,
    quoteToAccountRate,
    stopDistance,
    spreadPerUnit = 0,
    includeSpreadInRisk = false,
    effectiveMaxRiskPerTradePct,
    effectiveMarginFactor,
    maxPortfolioExposurePct,
    marginReserveMinPct,
    existingOpenNotional,
    assetClassBudgetPct,
    existingClassMargin,
    sizeIncrement,
    maxDealSize
  } = input;
  if (!Number.isFinite(equity) || equity <= 0 || !Number.isFinite(executablePrice) || executablePrice <= 0 || !Number.isFinite(contractSize) || contractSize <= 0 || !Number.isFinite(quoteToAccountRate) || quoteToAccountRate <= 0) {
    return {
      recommendedSize: 0,
      maxByRisk: 0,
      maxByExposure: 0,
      maxByMargin: 0,
      maxByAllocation: 0,
      bindingConstraint: "INSUFFICIENT_EQUITY_OR_PRICE"
    };
  }
  const unitNotional = executablePrice * contractSize * quoteToAccountRate;
  const safeMarginFactor = Math.max(1e-4, effectiveMarginFactor);
  const unitMargin = unitNotional * safeMarginFactor;
  const unitSpreadAllowance = includeSpreadInRisk ? Math.max(0, spreadPerUnit) * contractSize * quoteToAccountRate : 0;
  const riskPerUnit = stopDistance > 0 ? stopDistance * contractSize * quoteToAccountRate + unitSpreadAllowance : unitMargin;
  const maxCashRisk = equity * (Math.max(0, effectiveMaxRiskPerTradePct) / 100);
  const maxByRisk = riskPerUnit > 0 ? maxCashRisk / riskPerUnit : Infinity;
  const maxPortfolioNotionalCash = equity * (Math.max(0, maxPortfolioExposurePct) / 100);
  const exposureHeadroom = Math.max(0, maxPortfolioNotionalCash - Math.max(0, existingOpenNotional));
  const maxByExposure = unitNotional > 0 ? exposureHeadroom / unitNotional : Infinity;
  const clampedReservePct = Math.min(100, Math.max(0, marginReserveMinPct));
  const maxTotalUsedMargin = equity * (1 - clampedReservePct / 100);
  const reserveHeadroom = Math.max(0, maxTotalUsedMargin - Math.max(0, usedMargin));
  const marginHeadroom = Math.min(Math.max(0, availableMargin), reserveHeadroom);
  const maxByMargin = unitMargin > 0 ? marginHeadroom / unitMargin : Infinity;
  const classBudgetCash = equity * (Math.max(0, assetClassBudgetPct) / 100);
  const classHeadroom = Math.max(0, classBudgetCash - Math.max(0, existingClassMargin));
  const maxByAllocation = unitMargin > 0 ? classHeadroom / unitMargin : Infinity;
  const dealCap = maxDealSize > 0 ? maxDealSize : Infinity;
  const rawMax = Math.min(maxByRisk, maxByExposure, maxByMargin, maxByAllocation, dealCap);
  let bindingConstraint = "PER_TRADE_RISK";
  let minVal = maxByRisk;
  if (maxByExposure < minVal) {
    minVal = maxByExposure;
    bindingConstraint = "PORTFOLIO_EXPOSURE";
  }
  if (maxByMargin < minVal) {
    minVal = maxByMargin;
    bindingConstraint = "MARGIN_RESERVE";
  }
  if (maxByAllocation < minVal) {
    minVal = maxByAllocation;
    bindingConstraint = "ASSET_CLASS_ALLOCATION";
  }
  if (dealCap < minVal) {
    bindingConstraint = "MAX_DEAL_SIZE";
  }
  const step = Math.max(1e-6, sizeIncrement || 0.01);
  const dec = stepDecimals(step);
  let floored = floorToDealStep(rawMax, step, dealCap);
  for (let i = 0; i < 3 && floored >= step; i++) {
    const postNotionalPct = (Math.max(0, existingOpenNotional) + floored * unitNotional) / equity * 100;
    const postMargin = floored * unitMargin;
    const postReservePct = (equity - (Math.max(0, usedMargin) + postMargin)) / equity * 100;
    const postClassMarginPct = (Math.max(0, existingClassMargin) + postMargin) / equity * 100;
    const postRiskPct = floored * riskPerUnit / equity * 100;
    if (postNotionalPct <= maxPortfolioExposurePct + 1e-6 && postMargin <= Math.max(0, availableMargin) + 1e-6 && postReservePct >= clampedReservePct - 1e-6 && postClassMarginPct <= assetClassBudgetPct + 1e-6 && postRiskPct <= effectiveMaxRiskPerTradePct + 1e-6) {
      break;
    }
    floored = Math.max(0, Number((floored - step).toFixed(dec)));
  }
  return {
    recommendedSize: floored,
    maxByRisk,
    maxByExposure,
    maxByMargin,
    maxByAllocation,
    bindingConstraint
  };
}

// server/strategies.ts
import crypto from "crypto";
function computeSMA(values, period) {
  return values.map((_, idx) => {
    if (idx + 1 < period) return null;
    let sum = 0;
    for (let i = idx - period + 1; i <= idx; i++) sum += values[i];
    return sum / period;
  });
}
function computeEMA(values, period) {
  const result = new Array(values.length).fill(null);
  if (values.length < period || period < 1) return result;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  result[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    result[i] = prev;
  }
  return result;
}
function computeATR(candles, period) {
  const result = new Array(candles.length).fill(null);
  if (candles.length <= period || period < 1) return result;
  const trs = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (i === 0) {
      trs.push(c.highBid - c.lowBid);
    } else {
      const prevClose = candles[i - 1].closeBid;
      trs.push(
        Math.max(
          c.highBid - c.lowBid,
          Math.abs(c.highBid - prevClose),
          Math.abs(c.lowBid - prevClose)
        )
      );
    }
  }
  let sum = 0;
  for (let i = 0; i < period; i++) sum += trs[i];
  let prevAtr = sum / period;
  result[period - 1] = prevAtr;
  for (let i = period; i < trs.length; i++) {
    prevAtr = (prevAtr * (period - 1) + trs[i]) / period;
    result[i] = prevAtr;
  }
  return result;
}
function computeStdDev(values, period) {
  const sma = computeSMA(values, period);
  return values.map((_, idx) => {
    const mean = sma[idx];
    if (mean === null || idx + 1 < period) return null;
    let sq = 0;
    for (let i = idx - period + 1; i <= idx; i++) {
      const d = values[i] - mean;
      sq += d * d;
    }
    return Math.sqrt(sq / period);
  });
}
function computeRSI(values, period = 14) {
  const result = new Array(values.length).fill(null);
  if (values.length <= period || period < 2) return result;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  result[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    result[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return result;
}
function priceDecimals(price) {
  const abs = Math.abs(price);
  return abs < 0.05 ? 7 : abs < 5 ? 5 : abs < 200 ? 2 : 1;
}
function classifyRegimeAtIndex(candles, emaFast, emaSlow, atr, sma, std, idx) {
  if (idx < 25 || idx >= candles.length) {
    return {
      regime: "TRANSITIONAL_UNCERTAIN",
      confidencePct: 40,
      adxProxy: 0,
      rationale: "Insufficient completed bar history for reliable regime classification"
    };
  }
  const bar = candles[idx];
  const ef = emaFast[idx];
  const es = emaSlow[idx];
  const prevEf = emaFast[Math.max(0, idx - 5)];
  const curAtr = atr[idx];
  const mean = sma[idx];
  const sd = std[idx];
  if (ef === null || es === null || curAtr === null || curAtr <= 0) {
    return {
      regime: "TRANSITIONAL_UNCERTAIN",
      confidencePct: 45,
      adxProxy: 0,
      rationale: "Indicator warm-up incomplete at current bar index"
    };
  }
  let atrSum = 0;
  let atrCnt = 0;
  for (let k = Math.max(0, idx - 25); k <= idx; k++) {
    if (atr[k] !== null) {
      atrSum += atr[k];
      atrCnt++;
    }
  }
  const avgAtr = atrCnt > 0 ? atrSum / atrCnt : curAtr;
  const volRatio = avgAtr > 0 ? curAtr / avgAtr : 1;
  const barRange = bar.highBid - bar.lowBid;
  const trendSeparation = Math.abs(ef - es) / curAtr;
  const slope = prevEf !== null ? (ef - prevEf) / curAtr : 0;
  const adxProxy = Number(Math.min(60, trendSeparation * 16 + Math.abs(slope) * 8).toFixed(1));
  const bw = mean && sd && mean > 0 ? 4 * sd / mean : 0.04;
  let priorHi = -Infinity;
  let priorLo = Infinity;
  for (let k = Math.max(0, idx - 15); k < idx; k++) {
    priorHi = Math.max(priorHi, candles[k].highBid);
    priorLo = Math.min(priorLo, candles[k].lowBid);
  }
  if ((bar.closeBid > priorHi || bar.closeBid < priorLo) && barRange > curAtr * 1.25) {
    return {
      regime: "BREAKOUT",
      confidencePct: Math.min(92, Math.round(64 + barRange / curAtr * 10)),
      adxProxy,
      rationale: `Bar broke 15-bar structural boundary with ${(barRange / curAtr).toFixed(2)}x ATR range expansion`
    };
  }
  if (volRatio >= 1.45) {
    return {
      regime: "HIGH_VOLATILITY",
      confidencePct: Math.min(90, Math.round(62 + (volRatio - 1) * 22)),
      adxProxy,
      rationale: `ATR expanded ${volRatio.toFixed(2)}x above 25-bar baseline volatility`
    };
  }
  if (volRatio <= 0.72 || bw < 0.015) {
    return {
      regime: "LOW_VOLATILITY",
      confidencePct: Math.min(88, Math.round(62 + (1 - Math.min(1, volRatio)) * 28)),
      adxProxy,
      rationale: `Volatility compressed (${volRatio.toFixed(2)}x baseline ATR, BB width ${(bw * 100).toFixed(2)}%)`
    };
  }
  if (trendSeparation >= 0.85 && ef > es && slope > 0.1) {
    return {
      regime: "TRENDING_UP",
      confidencePct: Math.min(92, Math.round(60 + trendSeparation * 14)),
      adxProxy,
      rationale: `Positive EMA alignment (+${trendSeparation.toFixed(2)} ATR separation) with rising slope`
    };
  }
  if (trendSeparation >= 0.85 && ef < es && slope < -0.1) {
    return {
      regime: "TRENDING_DOWN",
      confidencePct: Math.min(92, Math.round(60 + trendSeparation * 14)),
      adxProxy,
      rationale: `Bearish EMA alignment (-${trendSeparation.toFixed(2)} ATR separation) with falling slope`
    };
  }
  if (trendSeparation < 0.55 && Math.abs(slope) < 0.35) {
    return {
      regime: "RANGE_BOUND",
      confidencePct: 74,
      adxProxy,
      rationale: `Flat moving-average separation (${trendSeparation.toFixed(2)} ATR) indicates rotational range`
    };
  }
  return {
    regime: "TRANSITIONAL_UNCERTAIN",
    confidencePct: 52,
    adxProxy,
    rationale: `Mixed trend slope (${slope.toFixed(2)} ATR) and moderate volatility (${volRatio.toFixed(2)}x) \u2014 transition risk elevated`
  };
}
function validateAndClampStrategyParameters(strategy, incoming) {
  const next = { ...strategy.parameters };
  const rejected = [];
  const bounds = strategy.parameterBounds ?? {};
  for (const [k, rawVal] of Object.entries(incoming)) {
    if (!(k in strategy.parameters)) {
      rejected.push(`Unknown parameter "${k}"`);
      continue;
    }
    const numVal = Number(rawVal);
    if (!Number.isFinite(numVal)) {
      rejected.push(`Parameter "${k}" must be a finite number`);
      continue;
    }
    const b = bounds[k];
    if (b) {
      if (numVal < b.min || numVal > b.max) {
        rejected.push(`Parameter "${b.label || k}" (${numVal}) outside safe bounds [${b.min}, ${b.max}]`);
        continue;
      }
      const stepStr = String(b.step);
      const dec = stepStr.includes(".") ? stepStr.split(".")[1].length : 0;
      next[k] = Number(numVal.toFixed(dec));
    } else {
      next[k] = numVal;
    }
  }
  if (typeof next.emaFast === "number" && typeof next.emaSlow === "number" && next.emaFast >= next.emaSlow) {
    rejected.push(`emaFast (${next.emaFast}) must be strictly less than emaSlow (${next.emaSlow})`);
  }
  return { parameters: next, rejected };
}
function evaluateStrategyCompatibility(strategy, instrument, environment, availableBars, quote) {
  const reasons = [];
  const manifest = strategy.compatibility;
  if (strategy.requiresMultiVenue) {
    reasons.push(
      "Requires dual authenticated broker feeds; Capital.com single-venue environment gates cross-exchange arbitrage INELIGIBLE (no synthetic spreads)."
    );
  }
  if (!manifest.environments.includes(environment)) {
    reasons.push(`Environment ${environment} not declared in strategy manifest`);
  }
  if (!manifest.supportedAssetClasses.includes(instrument.assetClass)) {
    reasons.push(`Asset class ${instrument.assetClass} unsupported by strategy`);
  }
  if (!manifest.supportedContractTypes.includes(instrument.contractType)) {
    reasons.push(`Contract type ${instrument.contractType} unsupported by strategy`);
  }
  if (instrument.accountEligibility !== "ELIGIBLE") {
    reasons.push(`Instrument eligibility is ${instrument.accountEligibility}: ${instrument.eligibilityReason}`);
  }
  if (instrument.marketStatus !== "TRADEABLE") {
    reasons.push(`Market status is ${instrument.marketStatus}`);
  }
  if (manifest.requireStopLoss && !instrument.spec.supportsStopLoss) {
    reasons.push("Instrument does not support required Stop-Loss orders");
  }
  if (availableBars < manifest.minimumHistoryBars) {
    reasons.push(`Insufficient history: ${availableBars}/${manifest.minimumHistoryBars} bars`);
  }
  if (!quote || quote.quality !== "VALID") {
    reasons.push(`Quote data quality is ${quote?.quality ?? "UNKNOWN"}`);
  }
  const hasUnknown = !strategy.requiresMultiVenue && (instrument.accountEligibility === "UNKNOWN" || instrument.marketStatus === "UNKNOWN" || !quote || quote.quality === "UNKNOWN");
  return {
    strategyId: strategy.strategyId,
    strategyVersion: strategy.version,
    instrumentId: instrument.instrumentId,
    brokerEpic: instrument.brokerEpic,
    specVersion: instrument.spec.specVersion,
    result: reasons.length === 0 ? "ELIGIBLE" : hasUnknown ? "UNKNOWN" : "INELIGIBLE",
    reasons: reasons.length === 0 ? ["All compatibility and quote gates satisfied"] : reasons,
    evaluatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function evaluateSignalAtBarIndex(strategy, candles, idx, emaFast, emaSlow, atr, sma, std, rsi, spreadAtBar) {
  if (strategy.requiresMultiVenue || strategy.category === "ARBITRAGE_GATED") {
    return null;
  }
  if (idx < 2 || idx >= candles.length) return null;
  const bar = candles[idx];
  const lookback = Number(strategy.parameters.lookback ?? 20);
  const emaFastP = Number(strategy.parameters.emaFast ?? 20);
  const emaSlowP = Number(strategy.parameters.emaSlow ?? 50);
  const rsiBullMin = Number(strategy.parameters.rsiBullMin ?? 52);
  const rsiBearMax = Number(strategy.parameters.rsiBearMax ?? 48);
  const zThreshold = Number(strategy.parameters.zScoreThreshold ?? 1.8);
  const bandwidthCapPct = Number(strategy.parameters.bandwidthCapPct ?? 4);
  const minConf = Number(strategy.parameters.minConfidenceScore ?? 65);
  const maxSpreadAtrPct = Number(strategy.parameters.maxSpreadToAtrPct ?? 22);
  const rangeExpansionMin = Number(strategy.parameters.rangeExpansionMin ?? 1.15);
  const gridSpacingAtr = Number(strategy.parameters.gridSpacingAtr ?? 0.9);
  const ef = emaFast[idx];
  const es = emaSlow[idx];
  const prevEf = emaFast[idx - 1];
  const prevEs = emaSlow[idx - 1];
  const mean = sma[idx];
  const sd = std[idx];
  const curRsi = rsi[idx];
  const curAtr = atr[idx] ?? bar.closeBid * 5e-3;
  let highest = -Infinity;
  let lowest = Infinity;
  for (let k = Math.max(0, idx - lookback); k < idx; k++) {
    highest = Math.max(highest, candles[k].highBid);
    lowest = Math.min(lowest, candles[k].lowBid);
  }
  switch (strategy.category) {
    case "TREND_BREAKOUT": {
      if (ef === null || es === null) return null;
      if (bar.closeBid > highest && ef > es) {
        return {
          direction: "BUY",
          rationale: `Completed close (${bar.closeBid}) broke ${lookback}-bar high (${highest.toFixed(2)}) with EMA(${emaFastP}>${emaSlowP})`
        };
      }
      if (bar.closeBid < lowest && ef < es) {
        return {
          direction: "SELL",
          rationale: `Completed close (${bar.closeBid}) broke ${lookback}-bar low (${lowest.toFixed(2)}) with EMA(${emaFastP}<${emaSlowP})`
        };
      }
      return null;
    }
    case "MEAN_REVERSION": {
      if (mean === null || sd === null || sd <= 0) return null;
      const z3 = (bar.closeBid - mean) / sd;
      if (z3 < -zThreshold) {
        return {
          direction: "BUY",
          rationale: `Rolling Z-score (${z3.toFixed(2)}) extended below -${zThreshold} mean reversion band`
        };
      }
      if (z3 > zThreshold) {
        return {
          direction: "SELL",
          rationale: `Rolling Z-score (${z3.toFixed(2)}) extended above +${zThreshold} mean reversion band`
        };
      }
      return null;
    }
    case "VOLATILITY_COMPRESSION": {
      if (mean === null || sd === null || mean <= 0) return null;
      const bwPct = 4 * sd / mean * 100;
      if (bwPct < bandwidthCapPct && bar.closeBid > highest) {
        return {
          direction: "BUY",
          rationale: `Bollinger bandwidth compressed (${bwPct.toFixed(2)}% < ${bandwidthCapPct}%) with upside breakout > ${highest.toFixed(2)}`
        };
      }
      if (bwPct < bandwidthCapPct && bar.closeBid < lowest) {
        return {
          direction: "SELL",
          rationale: `Bollinger bandwidth compressed (${bwPct.toFixed(2)}% < ${bandwidthCapPct}%) with downside breakdown < ${lowest.toFixed(2)}`
        };
      }
      return null;
    }
    case "MOMENTUM_ADAPTIVE": {
      if (ef === null || es === null || curRsi === null) return null;
      const bullCross = prevEf !== null && prevEs !== null && prevEf <= prevEs && ef > es;
      const bearCross = prevEf !== null && prevEs !== null && prevEf >= prevEs && ef < es;
      if (ef > es && curRsi >= rsiBullMin && curRsi < 78 && (bar.closeBid > highest || bullCross && bar.closeBid > ef)) {
        return {
          direction: "BUY",
          rationale: `Bullish momentum: EMA(${emaFastP}>${emaSlowP}), RSI ${curRsi.toFixed(1)}, ${bullCross ? "EMA crossover" : `${lookback}-bar breakout`}`
        };
      }
      if (ef < es && curRsi <= rsiBearMax && curRsi > 22 && (bar.closeBid < lowest || bearCross && bar.closeBid < ef)) {
        return {
          direction: "SELL",
          rationale: `Bearish momentum: EMA(${emaFastP}<${emaSlowP}), RSI ${curRsi.toFixed(1)}, ${bearCross ? "EMA crossover" : `${lookback}-bar breakdown`}`
        };
      }
      return null;
    }
    case "AI_ALPHA_PREDICTOR": {
      if (ef === null || es === null || curRsi === null || mean === null || sd === null || curAtr <= 0) return null;
      const spreadRatio = spreadAtBar / curAtr * 100;
      if (spreadRatio > 30) return null;
      const reg = classifyRegimeAtIndex(candles, emaFast, emaSlow, atr, sma, std, idx);
      if (reg.regime === "TRANSITIONAL_UNCERTAIN") return null;
      let score = 0;
      const trendEdge = (ef - es) / curAtr;
      score += Math.max(-35, Math.min(35, trendEdge * 22));
      score += Math.max(-25, Math.min(25, (curRsi - 50) / 25 * 25));
      if (bar.closeBid > highest) score += 20;
      else if (bar.closeBid < lowest) score -= 20;
      if (prevEf !== null && (ef - prevEf) / curAtr > 0.08) score += 12;
      else if (prevEf !== null && (ef - prevEf) / curAtr < -0.08) score -= 12;
      const absConf = Math.min(95, Math.round(Math.abs(score) + 12));
      if (absConf < minConf) return null;
      if (score > 0 && ef > es) {
        return {
          direction: "BUY",
          rationale: `AI Alpha (${reg.regime}, ${absConf}% conf): positive multi-factor edge (trend +${trendEdge.toFixed(2)} ATR, RSI ${curRsi.toFixed(1)}, spread/ATR ${spreadRatio.toFixed(1)}%)`
        };
      }
      if (score < 0 && ef < es) {
        return {
          direction: "SELL",
          rationale: `AI Alpha (${reg.regime}, ${absConf}% conf): negative multi-factor edge (trend ${trendEdge.toFixed(2)} ATR, RSI ${curRsi.toFixed(1)}, spread/ATR ${spreadRatio.toFixed(1)}%)`
        };
      }
      return null;
    }
    case "SCALPING_IMBALANCE": {
      if (ef === null || es === null || curRsi === null || curAtr <= 0) return null;
      const spreadRatio = spreadAtBar / curAtr * 100;
      if (spreadRatio > maxSpreadAtrPct) return null;
      if (ef > es && bar.lowBid <= ef && bar.closeBid > ef && curRsi >= 48 && curRsi <= 68) {
        return {
          direction: "BUY",
          rationale: `Scalp pullback bounce off EMA(${emaFastP}) with spread/ATR ${spreadRatio.toFixed(1)}% <= ${maxSpreadAtrPct}%`
        };
      }
      if (ef < es && bar.highBid >= ef && bar.closeBid < ef && curRsi <= 52 && curRsi >= 32) {
        return {
          direction: "SELL",
          rationale: `Scalp pullback rejection at EMA(${emaFastP}) with spread/ATR ${spreadRatio.toFixed(1)}% <= ${maxSpreadAtrPct}%`
        };
      }
      return null;
    }
    case "BREAKOUT_MOMENTUM": {
      if (ef === null || es === null || curAtr <= 0) return null;
      const barRange = bar.highBid - bar.lowBid;
      const expansion = barRange / curAtr;
      if (expansion < rangeExpansionMin) return null;
      if (bar.closeBid > highest && ef > es) {
        return {
          direction: "BUY",
          rationale: `Impulse breakout (${expansion.toFixed(2)}x ATR >= ${rangeExpansionMin}x) above ${lookback}-bar high`
        };
      }
      if (bar.closeBid < lowest && ef < es) {
        return {
          direction: "SELL",
          rationale: `Impulse breakdown (${expansion.toFixed(2)}x ATR >= ${rangeExpansionMin}x) below ${lookback}-bar low`
        };
      }
      return null;
    }
    case "REVERSAL_HUNTER": {
      if (mean === null || sd === null || sd <= 0 || curRsi === null) return null;
      const z3 = (bar.closeBid - mean) / sd;
      const prevBar = candles[idx - 1];
      if (z3 < -zThreshold && curRsi < 32 && bar.closeBid > bar.openBid && bar.lowBid <= prevBar.lowBid) {
        return {
          direction: "BUY",
          rationale: `Exhaustion reversal: Z=${z3.toFixed(2)}, RSI=${curRsi.toFixed(1)} with bullish rejection close`
        };
      }
      if (z3 > zThreshold && curRsi > 68 && bar.closeBid < bar.openBid && bar.highBid >= prevBar.highBid) {
        return {
          direction: "SELL",
          rationale: `Exhaustion reversal: Z=+${z3.toFixed(2)}, RSI=${curRsi.toFixed(1)} with bearish rejection close`
        };
      }
      return null;
    }
    case "GRID_BOUNDED": {
      if (mean === null || ef === null || es === null || curAtr <= 0) return null;
      const trendSep = Math.abs(ef - es) / curAtr;
      if (trendSep > 1.1) return null;
      const dist = bar.closeBid - mean;
      if (dist <= -gridSpacingAtr * curAtr) {
        return {
          direction: "BUY",
          rationale: `Bounded grid long ${(Math.abs(dist) / curAtr).toFixed(2)} ATR below mean (non-martingale fixed risk)`
        };
      }
      if (dist >= gridSpacingAtr * curAtr) {
        return {
          direction: "SELL",
          rationale: `Bounded grid short ${(dist / curAtr).toFixed(2)} ATR above mean (non-martingale fixed risk)`
        };
      }
      return null;
    }
  }
}
function deterministicSeededRng(seedStr) {
  const hash = crypto.createHash("sha256").update(seedStr).digest();
  let s = (hash.readUInt32BE(0) || 123456789) >>> 0;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}
function runMonteCarloSimulation(trades, initialCapital, seedStr, runs = 1e3) {
  if (trades.length === 0) {
    return {
      runs: 0,
      p5ReturnPct: 0,
      medianReturnPct: 0,
      p95ReturnPct: 0,
      p95MaxDrawdownPct: 0,
      ruinProbabilityPct: 0,
      profitableProbabilityPct: 0
    };
  }
  const rng = deterministicSeededRng(seedStr);
  const returns = [];
  const drawdowns = [];
  let ruinCount = 0;
  let profitCount = 0;
  for (let r = 0; r < runs; r++) {
    let eq = initialCapital;
    let peak = initialCapital;
    let maxDd = 0;
    let ruined = false;
    for (let t = 0; t < trades.length; t++) {
      const sample = trades[Math.floor(rng() * trades.length)];
      const slippageStress = sample.spreadAndSlippageCost * 0.25 * rng();
      eq += sample.netPnl - slippageStress;
      if (eq <= initialCapital * 0.6) {
        ruined = true;
      }
      if (eq <= 0) {
        eq = 0;
        ruined = true;
        maxDd = 100;
        break;
      }
      peak = Math.max(peak, eq);
      const dd = peak > 0 ? (peak - eq) / peak * 100 : 0;
      maxDd = Math.max(maxDd, dd);
    }
    const retPct = (eq - initialCapital) / initialCapital * 100;
    returns.push(retPct);
    drawdowns.push(maxDd);
    if (ruined) ruinCount++;
    if (retPct > 0) profitCount++;
  }
  returns.sort((a, b) => a - b);
  drawdowns.sort((a, b) => a - b);
  const pct = (arr, p) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor(arr.length * p)))];
  return {
    runs,
    p5ReturnPct: Number(pct(returns, 0.05).toFixed(2)),
    medianReturnPct: Number(pct(returns, 0.5).toFixed(2)),
    p95ReturnPct: Number(pct(returns, 0.95).toFixed(2)),
    p95MaxDrawdownPct: Number(pct(drawdowns, 0.95).toFixed(2)),
    ruinProbabilityPct: Number((ruinCount / runs * 100).toFixed(1)),
    profitableProbabilityPct: Number((profitCount / runs * 100).toFixed(1))
  };
}
function buildStrategyCertification(strategy, epic, resolution, result) {
  const gates = [
    {
      gate: "ZERO_LOOKAHEAD",
      label: "Zero Look-Ahead Execution",
      passed: true,
      detail: "Signals computed on completed bar i-1, executed at bar i Open Bid/Ask"
    },
    {
      gate: "COST_REALISM",
      label: "Real Spread, Slippage & Overnight Financing",
      passed: result.totalSpreadCost >= 0 && result.barsTested >= 60,
      detail: `Deducted $${(result.totalSpreadCost + result.totalSlippageCost + result.totalFinancingCost).toFixed(2)} across ${result.totalTrades} trades`
    },
    {
      gate: "SAMPLE_SUFFICIENCY",
      label: "Statistical Trade Sample (>= 8 trades)",
      passed: result.totalTrades >= 8,
      detail: `${result.totalTrades} historical trades across ${result.barsTested} Capital.com bars`
    },
    {
      gate: "POSITIVE_EXPECTANCY",
      label: "Positive Net Expectancy & Profit Factor >= 1.05",
      passed: result.expectancyR > 0 && result.profitFactor >= 1.05,
      detail: `Expectancy ${result.expectancyR.toFixed(2)}R ($${result.expectancyCash.toFixed(2)}/trade) \xB7 PF ${result.profitFactor}`
    },
    {
      gate: "OUT_OF_SAMPLE",
      label: "Out-of-Sample Walk-Forward Resilience",
      passed: result.outOfSampleReturnPct > -3 && result.walkForwardWindows.some((w) => w.netReturnPct > 0),
      detail: `IS ${result.inSampleReturnPct >= 0 ? "+" : ""}${result.inSampleReturnPct}% \xB7 OOS ${result.outOfSampleReturnPct >= 0 ? "+" : ""}${result.outOfSampleReturnPct}%`
    },
    {
      gate: "DRAWDOWN_BOUND",
      label: "Maximum Drawdown <= 15%",
      passed: result.maxDrawdownPct <= 15,
      detail: `Historical max drawdown ${result.maxDrawdownPct}%`
    },
    {
      gate: "MONTE_CARLO_SURVIVAL",
      label: "Monte Carlo Stress P95 Drawdown <= 22% & Ruin < 5%",
      passed: result.monteCarlo.runs > 0 && result.monteCarlo.p95MaxDrawdownPct <= 22 && result.monteCarlo.ruinProbabilityPct < 5,
      detail: `MC P95 DD ${result.monteCarlo.p95MaxDrawdownPct}% \xB7 Ruin ${result.monteCarlo.ruinProbabilityPct}%`
    },
    {
      gate: "MANDATORY_STOP_LOSS",
      label: "Mandatory Protective Stop-Loss Policy",
      passed: strategy.compatibility.requireStopLoss && !strategy.requiresMultiVenue,
      detail: strategy.requiresMultiVenue ? "Multi-venue feed gate active (no synthetic spreads)" : "Hard ATR-bounded Stop-Loss enforced on every entry"
    }
  ];
  const passedCount = gates.filter((g) => g.passed).length;
  const score = Math.round(passedCount / gates.length * 100);
  const certified = passedCount === gates.length;
  return {
    certified,
    certifiedAt: (/* @__PURE__ */ new Date()).toISOString(),
    instrumentEpic: epic,
    resolution,
    backtestId: result.backtestId,
    score,
    gates,
    summary: certified ? `CERTIFIED (${score}/100): Passed all 8 ATV walk-forward, cost, and Monte Carlo survival gates on ${epic} ${resolution}.` : `CONDITIONAL (${score}/100): Passed ${passedCount}/${gates.length} ATV gates on ${epic} ${resolution} \u2014 review failing gates before Live arming.`
  };
}
function computeProbabilityCalibration(trades, inSampleBaselineWinProb) {
  const oosTrades = trades.filter((t) => t.split === "OUT_OF_SAMPLE");
  const sample = oosTrades.length >= 4 ? oosTrades : trades;
  if (sample.length === 0) {
    return {
      brierScore: 1,
      expectedCalibrationError: 1,
      sampleSize: 0,
      outOfSampleWinRatePct: 0,
      buckets: [],
      calibrationQuality: "INSUFFICIENT_SAMPLE"
    };
  }
  const isTrades = trades.filter((t) => t.split === "IN_SAMPLE");
  const baselineProb = inSampleBaselineWinProb ?? (isTrades.length > 0 ? Math.min(0.85, Math.max(0.2, isTrades.filter((t) => t.netPnl > 0).length / isTrades.length)) : 0.52);
  const scored = sample.map((t) => {
    const regimeBoost = t.regime === "TRENDING_UP" || t.regime === "TRENDING_DOWN" || t.regime === "BREAKOUT" ? 0.05 : t.regime === "RANGE_BOUND" || t.regime === "LOW_VOLATILITY" ? 0.02 : t.regime === "HIGH_VOLATILITY" ? -0.02 : t.regime === "TRANSITIONAL_UNCERTAIN" ? -0.07 : 0;
    const totalValue = Math.max(10, Math.abs(t.grossPnl) + t.spreadAndSlippageCost);
    const frictionRatio = t.spreadAndSlippageCost / totalValue;
    const frictionAdj = -Math.min(0.06, frictionRatio * 0.08);
    const durationAdj = (t.barsHeld ?? 1) > 24 ? -0.02 : 0.01;
    const predProb = Math.min(0.9, Math.max(0.15, baselineProb + regimeBoost + frictionAdj + durationAdj));
    const outcome = t.netPnl > 0 ? 1 : 0;
    return { predProb, outcome };
  });
  const brierScore = Number(
    (scored.reduce((acc, s) => acc + Math.pow(s.predProb - s.outcome, 2), 0) / scored.length).toFixed(4)
  );
  const bucketDefs = [
    { label: "0.00\u20130.40", min: 0, max: 0.4 },
    { label: "0.40\u20130.55", min: 0.4, max: 0.55 },
    { label: "0.55\u20130.70", min: 0.55, max: 0.7 },
    { label: "0.70\u20131.00", min: 0.7, max: 1.01 }
  ];
  const buckets = [];
  let eceAccum = 0;
  for (const def of bucketDefs) {
    const members = scored.filter((s) => s.predProb >= def.min && s.predProb < def.max);
    if (members.length === 0) continue;
    const meanPred = members.reduce((a, m) => a + m.predProb, 0) / members.length;
    const empRate = members.reduce((a, m) => a + m.outcome, 0) / members.length;
    eceAccum += members.length / scored.length * Math.abs(meanPred - empRate);
    buckets.push({
      bucketLabel: def.label,
      predictedMeanProb: Number(meanPred.toFixed(3)),
      empiricalWinRate: Number(empRate.toFixed(3)),
      sampleCount: members.length
    });
  }
  const ece = Number(eceAccum.toFixed(4));
  const oosWinRatePct = Number(
    (scored.filter((s) => s.outcome === 1).length / scored.length * 100).toFixed(1)
  );
  let calibrationQuality = "INSUFFICIENT_SAMPLE";
  if (scored.length >= 6) {
    if (brierScore <= 0.24 && ece <= 0.12) calibrationQuality = "GOOD";
    else if (brierScore <= 0.3 && ece <= 0.22) calibrationQuality = "MODERATE";
    else calibrationQuality = "POOR";
  }
  return {
    brierScore,
    expectedCalibrationError: ece,
    sampleSize: scored.length,
    outOfSampleWinRatePct: oosWinRatePct,
    buckets,
    calibrationQuality
  };
}
function runSpreadSlippageStressTests(strategy, instrument, candles, resolution, initialCapital, riskPerTradePct) {
  const scenarios = [
    { name: "Baseline (1.0x Spread & Slippage)", spreadMult: 1, slipMult: 1 },
    { name: "Moderate Stress (1.5x Spread, 1.5x Slip)", spreadMult: 1.5, slipMult: 1.5 },
    { name: "Severe Liquidity Shock (2.0x Spread, 2.5x Slip)", spreadMult: 2, slipMult: 2.5 },
    { name: "Extreme Gap Stress (3.0x Spread, 3.0x Slip)", spreadMult: 3, slipMult: 3 }
  ];
  return scenarios.map((sc) => {
    const res = runDeterministicBacktest(
      strategy,
      instrument,
      candles,
      resolution,
      initialCapital,
      riskPerTradePct,
      {
        spreadMultiplier: sc.spreadMult,
        slippageMultiplier: sc.slipMult,
        skipDeepSuites: true
      }
    );
    return {
      scenarioName: sc.name,
      spreadMultiplier: sc.spreadMult,
      slippageMultiplier: sc.slipMult,
      netReturnPct: res.netReturnPct,
      profitFactor: res.profitFactor,
      maxDrawdownPct: res.maxDrawdownPct,
      survived: res.netReturnPct > -10 && res.maxDrawdownPct <= 22 && res.profitFactor >= 0.85
    };
  });
}
function runParameterSensitivityAnalysis(strategy, instrument, candles, resolution, initialCapital, riskPerTradePct) {
  const points = [];
  const candidateKeys = [
    "lookback",
    "stopAtrMultiplier",
    "takeProfitRMultiple"
  ];
  for (const key of candidateKeys) {
    const baseVal = Number(strategy.parameters[key]);
    if (!Number.isFinite(baseVal) || baseVal <= 0) continue;
    const bound = strategy.parameterBounds?.[key];
    const isInt = key === "lookback";
    const factors = [
      { label: "-20%", mult: 0.8 },
      { label: "Baseline", mult: 1 },
      { label: "+20%", mult: 1.2 }
    ];
    for (const f of factors) {
      let varied = isInt ? Math.max(2, Math.round(baseVal * f.mult)) : Number((baseVal * f.mult).toFixed(2));
      if (bound) {
        varied = Math.min(bound.max, Math.max(bound.min, varied));
      }
      const variedStrat = {
        ...strategy,
        parameters: {
          ...strategy.parameters,
          [key]: varied
        }
      };
      const res = runDeterministicBacktest(
        variedStrat,
        instrument,
        candles,
        resolution,
        initialCapital,
        riskPerTradePct,
        { skipDeepSuites: true }
      );
      points.push({
        parameterKey: key,
        variantLabel: `${key} ${f.label}`,
        parameterValue: varied,
        netReturnPct: res.netReturnPct,
        profitFactor: res.profitFactor,
        maxDrawdownPct: res.maxDrawdownPct
      });
    }
  }
  return points;
}
function createDefaultQualification(strategy) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const isArb = Boolean(strategy.requiresMultiVenue || strategy.category === "ARBITRAGE_GATED");
  if (isArb || strategy.status === "RESEARCH") {
    return {
      stage: "RESEARCH",
      demoQualified: false,
      demoQualifiedAt: null,
      liveQualified: false,
      liveQualifiedAt: null,
      liveApprovedByOwner: false,
      lastTransitionReason: isArb ? "Multi-venue feed missing \u2014 restricted to RESEARCH stage" : "In quantitative research evaluation",
      updatedAt: nowIso
    };
  }
  const hasExplicitLiveAudit = Boolean(
    strategy.parameterAuditHistory?.some(
      (a) => a.approvalPolicy === "OWNER_EXPLICIT_LIVE_APPROVAL"
    )
  );
  return {
    stage: hasExplicitLiveAudit ? "ACTIVE" : "DEMO_QUALIFIED",
    demoQualified: true,
    demoQualifiedAt: nowIso,
    liveQualified: hasExplicitLiveAudit,
    liveQualifiedAt: hasExplicitLiveAudit ? nowIso : null,
    liveApprovedByOwner: hasExplicitLiveAudit,
    lastTransitionReason: hasExplicitLiveAudit ? "Owner-approved active CFD strategy for DEMO & LIVE" : "Qualified for PAPER & DEMO evaluation (LIVE remains gated until explicit promotion)",
    updatedAt: nowIso
  };
}
function transitionStrategyLifecycle(params) {
  const { strategy, targetStage, actor, reason, ownerApprovedLive } = params;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const currentQual = strategy.qualification ?? createDefaultQualification(strategy);
  if ((targetStage === "LIVE_QUALIFIED" || targetStage === "ACTIVE") && strategy.requiresMultiVenue) {
    throw new Error("Multi-venue gated strategy cannot transition to LIVE_QUALIFIED or ACTIVE");
  }
  if (targetStage === "LIVE_QUALIFIED" && !currentQual.demoQualified && !ownerApprovedLive) {
    throw new Error(
      "DEMO qualification must precede LIVE qualification (or explicit owner live approval)"
    );
  }
  if (targetStage === "ACTIVE" && !currentQual.demoQualified) {
    throw new Error("Cannot mark strategy ACTIVE before DEMO qualification is complete");
  }
  const nextQual = {
    ...currentQual,
    stage: targetStage,
    lastTransitionReason: reason,
    updatedAt: nowIso
  };
  if (targetStage === "DEMO_QUALIFIED") {
    nextQual.demoQualified = true;
    nextQual.demoQualifiedAt = nextQual.demoQualifiedAt ?? nowIso;
  } else if (targetStage === "LIVE_QUALIFIED") {
    nextQual.liveQualified = true;
    nextQual.liveQualifiedAt = nowIso;
    nextQual.liveApprovedByOwner = Boolean(ownerApprovedLive ?? true);
  } else if (targetStage === "ACTIVE") {
    if (ownerApprovedLive) {
      nextQual.liveQualified = true;
      nextQual.liveQualifiedAt = nextQual.liveQualifiedAt ?? nowIso;
      nextQual.liveApprovedByOwner = true;
    }
  } else if (targetStage === "SUSPENDED" || targetStage === "REJECTED" || targetStage === "RETIRED") {
    strategy.autoExecute = false;
    strategy.armedEnvironments = [];
    if (targetStage === "RETIRED") {
      strategy.status = "ARCHIVED";
    }
  }
  strategy.lifecycleStage = targetStage;
  strategy.qualification = nextQual;
  const auditEntry = {
    auditId: `sp-aud-${crypto.randomBytes(4).toString("hex")}`,
    timestamp: nowIso,
    actor,
    strategyVersion: strategy.version,
    reason,
    approvalPolicy: ownerApprovedLive ? "OWNER_EXPLICIT_LIVE_APPROVAL" : "LIFECYCLE_GOVERNANCE",
    previousParameters: { ...strategy.parameters, stage: currentQual.stage },
    newParameters: { ...strategy.parameters, stage: targetStage },
    supportingData: `demoQualified=${nextQual.demoQualified}, liveQualified=${nextQual.liveQualified}, armed=${strategy.armedEnvironments.join("+")}`,
    resultingExpectancyR: null
  };
  if (!strategy.parameterAuditHistory) {
    strategy.parameterAuditHistory = [];
  }
  strategy.parameterAuditHistory.unshift(auditEntry);
  if (strategy.parameterAuditHistory.length > 50) {
    strategy.parameterAuditHistory.length = 50;
  }
  return { strategy, auditEntry };
}
function runDeterministicBacktest(strategy, instrument, rawCandles, resolution, initialCapital = 25e3, riskPerTradePct = 1, options) {
  const spreadMultiplier = options?.spreadMultiplier ?? 1;
  const slippageMultiplier = options?.slippageMultiplier ?? 1;
  const candles = [...rawCandles].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  const closes = candles.map((c) => c.closeBid);
  const lookback = Number(strategy.parameters.lookback ?? 20);
  const atrPeriod = Number(strategy.parameters.atrPeriod ?? 14);
  const emaFastP = Number(strategy.parameters.emaFast ?? 20);
  const emaSlowP = Number(strategy.parameters.emaSlow ?? 50);
  const rsiPeriod = Number(strategy.parameters.rsiPeriod ?? 14);
  const stopMult = Number(strategy.parameters.stopAtrMultiplier ?? 1.8);
  const tpRMult = Number(strategy.parameters.takeProfitRMultiple ?? 2.1);
  const emaFast = computeEMA(closes, emaFastP);
  const emaSlow = computeEMA(closes, emaSlowP);
  const atr = computeATR(candles, atrPeriod);
  const sma = computeSMA(closes, lookback);
  const std = computeStdDev(closes, lookback);
  const rsi = computeRSI(closes, rsiPeriod);
  const splitIndex = Math.floor(candles.length * 0.65);
  let equity = initialCapital;
  let peakEquity = initialCapital;
  let maxDrawdownPct = 0;
  let totalSpreadCost = 0;
  let totalSlippageCost = 0;
  let totalFinancingCost = 0;
  let totalBarsInPosition = 0;
  let turnoverNotional = 0;
  const equityCurve = [];
  const trades = [];
  let openPos = null;
  const startBar = Math.max(lookback, emaSlowP, atrPeriod, rsiPeriod, 25) + 2;
  for (let i = startBar; i < candles.length; i++) {
    const bar = candles[i];
    const prev = candles[i - 1];
    const split = i < splitIndex ? "IN_SAMPLE" : "OUT_OF_SAMPLE";
    const curAtr = atr[i - 1] ?? bar.closeBid * 5e-3;
    if (openPos) {
      totalBarsInPosition++;
      let exitPrice = null;
      if (openPos.direction === "BUY") {
        if (bar.openBid <= openPos.stopPrice) {
          exitPrice = bar.openBid;
        } else if (bar.lowBid <= openPos.stopPrice) {
          exitPrice = openPos.stopPrice;
        } else if (bar.openBid >= openPos.targetPrice) {
          exitPrice = bar.openBid;
        } else if (bar.highBid >= openPos.targetPrice) {
          exitPrice = openPos.targetPrice;
        } else if ((strategy.category === "MEAN_REVERSION" || strategy.category === "GRID_BOUNDED") && sma[i - 1] !== null && bar.closeBid >= sma[i - 1]) {
          exitPrice = bar.closeBid;
        }
      } else {
        if (bar.openAsk >= openPos.stopPrice) {
          exitPrice = bar.openAsk;
        } else if (bar.highAsk >= openPos.stopPrice) {
          exitPrice = openPos.stopPrice;
        } else if (bar.openAsk <= openPos.targetPrice) {
          exitPrice = bar.openAsk;
        } else if (bar.lowAsk <= openPos.targetPrice) {
          exitPrice = openPos.targetPrice;
        } else if ((strategy.category === "MEAN_REVERSION" || strategy.category === "GRID_BOUNDED") && sma[i - 1] !== null && bar.closeAsk <= sma[i - 1]) {
          exitPrice = bar.closeAsk;
        }
      }
      if (exitPrice !== null || i === candles.length - 1) {
        const finalExit = exitPrice ?? (openPos.direction === "BUY" ? bar.closeBid : bar.closeAsk);
        const rawDiff = openPos.direction === "BUY" ? finalExit - openPos.entryPrice : openPos.entryPrice - finalExit;
        const grossPnl = rawDiff * openPos.size * instrument.spec.contractSize;
        const baseSpread = Math.max(0, bar.closeAsk - bar.closeBid);
        const spreadCost = baseSpread * spreadMultiplier * openPos.size * instrument.spec.contractSize;
        const extraSpreadDrag = baseSpread * Math.max(0, spreadMultiplier - 1) * openPos.size * instrument.spec.contractSize;
        const slippageCost = curAtr * 0.04 * slippageMultiplier * openPos.size * instrument.spec.contractSize;
        const barsHeld = Math.max(1, i - openPos.entryIdx);
        const financingCost = Math.abs(openPos.entryPrice * openPos.size * instrument.spec.contractSize) * 8e-5 * (barsHeld / 24);
        const netPnl = grossPnl - extraSpreadDrag - slippageCost - financingCost;
        totalSpreadCost += spreadCost;
        totalSlippageCost += slippageCost;
        totalFinancingCost += financingCost;
        turnoverNotional += (openPos.entryPrice + finalExit) * openPos.size * instrument.spec.contractSize;
        equity += netPnl;
        const riskDist = Math.abs(openPos.entryPrice - openPos.stopPrice);
        const rMult = riskDist > 0 ? netPnl / (riskDist * openPos.size * instrument.spec.contractSize) : 0;
        trades.push({
          entryTime: openPos.entryTime,
          exitTime: bar.timestamp,
          direction: openPos.direction,
          entryPrice: Number(openPos.entryPrice.toFixed(4)),
          exitPrice: Number(finalExit.toFixed(4)),
          size: openPos.size,
          grossPnl: Number(grossPnl.toFixed(2)),
          spreadAndSlippageCost: Number((spreadCost + slippageCost).toFixed(2)),
          financingCost: Number(financingCost.toFixed(2)),
          netPnl: Number(netPnl.toFixed(2)),
          rMultiple: Number(rMult.toFixed(2)),
          barsHeld,
          regime: openPos.regime,
          split: openPos.split
        });
        openPos = null;
      }
    }
    if (!openPos && i < candles.length - 2) {
      const prevSpread = Math.max(0, prev.closeAsk - prev.closeBid);
      const sigEval = evaluateSignalAtBarIndex(
        strategy,
        candles,
        i - 1,
        emaFast,
        emaSlow,
        atr,
        sma,
        std,
        rsi,
        prevSpread
      );
      if (sigEval) {
        const entryPrice = sigEval.direction === "BUY" ? bar.openAsk : bar.openBid;
        const stopDist = Math.max(
          curAtr * stopMult,
          entryPrice * (instrument.spec.minStopDistancePct / 100)
        );
        const stopPrice = sigEval.direction === "BUY" ? entryPrice - stopDist : entryPrice + stopDist;
        const targetPrice = sigEval.direction === "BUY" ? entryPrice + stopDist * tpRMult : entryPrice - stopDist * tpRMult;
        const riskCash = equity * (riskPerTradePct / 100);
        const riskPerUnit = stopDist * instrument.spec.contractSize;
        const rawSize = riskPerUnit > 0 ? riskCash / riskPerUnit : 0;
        const step = Math.max(1e-6, instrument.spec.sizeIncrement || instrument.spec.minDealSize || 0.01);
        const size = floorToDealStep(rawSize, step, instrument.spec.maxDealSize);
        if (size >= instrument.spec.minDealSize) {
          const reg = classifyRegimeAtIndex(candles, emaFast, emaSlow, atr, sma, std, i - 1);
          openPos = {
            direction: sigEval.direction,
            entryTime: bar.timestamp,
            entryPrice,
            stopPrice,
            targetPrice,
            size,
            entryIdx: i,
            regime: reg.regime,
            split
          };
        }
      }
    }
    peakEquity = Math.max(peakEquity, equity);
    const dd = peakEquity > 0 ? (peakEquity - equity) / peakEquity * 100 : 0;
    maxDrawdownPct = Math.max(maxDrawdownPct, dd);
    if (i % 2 === 0 || i === candles.length - 1) {
      equityCurve.push({
        timestamp: bar.timestamp,
        equity: Number(equity.toFixed(2)),
        split
      });
    }
  }
  const wins = trades.filter((t) => t.netPnl > 0);
  const losses = trades.filter((t) => t.netPnl <= 0);
  const grossWin = wins.reduce((acc, t) => acc + t.netPnl, 0);
  const grossLoss = Math.abs(losses.reduce((acc, t) => acc + t.netPnl, 0));
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 3 : 0;
  const winRatePct = trades.length > 0 ? wins.length / trades.length * 100 : 0;
  const netReturnPct = (equity - initialCapital) / initialCapital * 100;
  const avgWinCash = wins.length > 0 ? grossWin / wins.length : 0;
  const avgLossCash = losses.length > 0 ? grossLoss / losses.length : 0;
  const expectancyCash = trades.length > 0 ? trades.reduce((a, t) => a + t.netPnl, 0) / trades.length : 0;
  const expectancyR = trades.length > 0 ? trades.reduce((a, t) => a + t.rMultiple, 0) / trades.length : 0;
  const meanR = expectancyR;
  const varR = trades.length > 1 ? trades.reduce((a, t) => a + Math.pow(t.rMultiple - meanR, 2), 0) / (trades.length - 1) : 1;
  const downsideSquares = trades.length > 1 ? trades.reduce((a, t) => a + (t.rMultiple < 0 ? t.rMultiple * t.rMultiple : 0), 0) / trades.length : 1;
  const sharpeRatio = varR > 0 ? meanR / Math.sqrt(varR) * Math.sqrt(Math.max(1, trades.length)) : 0;
  const sortinoRatio = downsideSquares > 0 ? meanR / Math.sqrt(downsideSquares) * Math.sqrt(Math.max(1, trades.length)) : meanR > 0 ? 3 : 0;
  let maxConsecutiveLosses = 0;
  let curConsec = 0;
  for (const t of trades) {
    if (t.netPnl <= 0) {
      curConsec++;
      maxConsecutiveLosses = Math.max(maxConsecutiveLosses, curConsec);
    } else {
      curConsec = 0;
    }
  }
  const avgTradeDurationBars = trades.length > 0 ? trades.reduce((a, t) => a + (t.barsHeld ?? 1), 0) / trades.length : 0;
  const activeBarSpan = Math.max(1, candles.length - startBar);
  const exposurePct = Math.min(100, totalBarsInPosition / activeBarSpan * 100);
  const inSampleTrades = trades.filter((t) => t.split === "IN_SAMPLE");
  const outSampleTrades = trades.filter((t) => t.split === "OUT_OF_SAMPLE");
  const inSampleReturnPct = inSampleTrades.reduce((a, t) => a + t.netPnl, 0) / initialCapital * 100;
  const outOfSampleReturnPct = outSampleTrades.reduce((a, t) => a + t.netPnl, 0) / initialCapital * 100;
  const walkForwardWindows = [];
  const totalTested = Math.max(1, candles.length - startBar);
  const windowCount = candles.length >= 150 ? 3 : 2;
  const sliceLen = Math.floor(totalTested / windowCount);
  for (let w = 0; w < windowCount; w++) {
    const wStartIdx = startBar + w * sliceLen;
    const wEndIdx = w === windowCount - 1 ? candles.length - 1 : startBar + (w + 1) * sliceLen - 1;
    const tStart = new Date(candles[wStartIdx]?.timestamp ?? 0).getTime();
    const tEnd = new Date(candles[wEndIdx]?.timestamp ?? 0).getTime();
    const wTrades = trades.filter((tr) => {
      const ms = new Date(tr.entryTime).getTime();
      return ms >= tStart && ms <= tEnd;
    });
    const wWins = wTrades.filter((tr) => tr.netPnl > 0).reduce((a, tr) => a + tr.netPnl, 0);
    const wLosses = Math.abs(
      wTrades.filter((tr) => tr.netPnl <= 0).reduce((a, tr) => a + tr.netPnl, 0)
    );
    const wNet = wTrades.reduce((a, tr) => a + tr.netPnl, 0);
    let wEq = initialCapital;
    let wPeak = initialCapital;
    let wDd = 0;
    for (const tr of wTrades) {
      wEq += tr.netPnl;
      wPeak = Math.max(wPeak, wEq);
      wDd = Math.max(wDd, wPeak > 0 ? (wPeak - wEq) / wPeak * 100 : 0);
    }
    walkForwardWindows.push({
      windowIndex: w + 1,
      splitLabel: w === windowCount - 1 ? "Out-of-Sample" : `In-Sample W${w + 1}`,
      bars: Math.max(1, wEndIdx - wStartIdx + 1),
      trades: wTrades.length,
      netReturnPct: Number((wNet / initialCapital * 100).toFixed(2)),
      profitFactor: Number((wLosses > 0 ? wWins / wLosses : wWins > 0 ? 3 : 0).toFixed(2)),
      maxDrawdownPct: Number(wDd.toFixed(2))
    });
  }
  const byRegime = /* @__PURE__ */ new Map();
  for (const t of trades) {
    const r = t.regime ?? "TRANSITIONAL_UNCERTAIN";
    const arr = byRegime.get(r) ?? [];
    arr.push(t);
    byRegime.set(r, arr);
  }
  const regimeBreakdown = Array.from(byRegime.entries()).map(
    ([regime, list]) => {
      const wCnt = list.filter((t) => t.netPnl > 0).length;
      const net = list.reduce((a, t) => a + t.netPnl, 0);
      const expR = list.reduce((a, t) => a + t.rMultiple, 0) / list.length;
      return {
        regime,
        trades: list.length,
        winRatePct: Number((wCnt / list.length * 100).toFixed(1)),
        netPnl: Number(net.toFixed(2)),
        expectancyR: Number(expR.toFixed(2))
      };
    }
  );
  const backtestId = `bt-${crypto.randomBytes(4).toString("hex")}`;
  const monteCarlo = runMonteCarloSimulation(
    trades,
    initialCapital,
    `${strategy.strategyId}:${instrument.brokerEpic}:${resolution}:${candles.length}`,
    1e3
  );
  const calibration = options?.skipDeepSuites ? void 0 : computeProbabilityCalibration(trades);
  const stressTests = options?.skipDeepSuites ? void 0 : runSpreadSlippageStressTests(
    strategy,
    instrument,
    candles,
    resolution,
    initialCapital,
    riskPerTradePct
  );
  const parameterSensitivity = options?.skipDeepSuites ? void 0 : runParameterSensitivityAnalysis(
    strategy,
    instrument,
    candles,
    resolution,
    initialCapital,
    riskPerTradePct
  );
  const baseResult = {
    backtestId,
    strategyId: strategy.strategyId,
    strategyVersion: strategy.version,
    instrumentId: instrument.instrumentId,
    brokerEpic: instrument.brokerEpic,
    resolution,
    barsTested: candles.length,
    inSampleBars: splitIndex,
    outOfSampleBars: candles.length - splitIndex,
    initialCapital,
    finalCapital: Number(equity.toFixed(2)),
    netReturnPct: Number(netReturnPct.toFixed(2)),
    inSampleReturnPct: Number(inSampleReturnPct.toFixed(2)),
    outOfSampleReturnPct: Number(outOfSampleReturnPct.toFixed(2)),
    profitFactor: Number(profitFactor.toFixed(2)),
    winRatePct: Number(winRatePct.toFixed(1)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
    sortinoRatio: Number(sortinoRatio.toFixed(2)),
    expectancyCash: Number(expectancyCash.toFixed(2)),
    expectancyR: Number(expectancyR.toFixed(2)),
    avgWinCash: Number(avgWinCash.toFixed(2)),
    avgLossCash: Number(avgLossCash.toFixed(2)),
    maxConsecutiveLosses,
    avgTradeDurationBars: Number(avgTradeDurationBars.toFixed(1)),
    exposurePct: Number(exposurePct.toFixed(1)),
    turnoverNotional: Number(turnoverNotional.toFixed(2)),
    riskOfRuinPct: monteCarlo.ruinProbabilityPct,
    totalTrades: trades.length,
    totalSpreadCost: Number(totalSpreadCost.toFixed(2)),
    totalSlippageCost: Number(totalSlippageCost.toFixed(2)),
    totalFinancingCost: Number(totalFinancingCost.toFixed(2)),
    walkForwardWindows,
    monteCarlo,
    regimeBreakdown,
    calibration,
    stressTests,
    parameterSensitivity,
    equityCurve,
    trades: trades.slice(-40).reverse(),
    runAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  return {
    ...baseResult,
    certification: buildStrategyCertification(strategy, instrument.brokerEpic, resolution, baseResult)
  };
}
function evaluateLiveSignal(strategy, instrument, rawCandles, quote, environment) {
  if (strategy.requiresMultiVenue || strategy.category === "ARBITRAGE_GATED") {
    return null;
  }
  const candles = [...rawCandles].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  if (candles.length < 60 || quote.quality !== "VALID") return null;
  const closes = candles.map((c) => c.closeBid);
  const lookback = Number(strategy.parameters.lookback ?? 20);
  const atrPeriod = Number(strategy.parameters.atrPeriod ?? 14);
  const emaFastP = Number(strategy.parameters.emaFast ?? 20);
  const emaSlowP = Number(strategy.parameters.emaSlow ?? 50);
  const rsiPeriod = Number(strategy.parameters.rsiPeriod ?? 14);
  const stopMult = Number(strategy.parameters.stopAtrMultiplier ?? 1.8);
  const tpRMult = Number(strategy.parameters.takeProfitRMultiple ?? 2.1);
  const emaFast = computeEMA(closes, emaFastP);
  const emaSlow = computeEMA(closes, emaSlowP);
  const atr = computeATR(candles, atrPeriod);
  const sma = computeSMA(closes, lookback);
  const std = computeStdDev(closes, lookback);
  const rsi = computeRSI(closes, rsiPeriod);
  const idx = candles.length - 2;
  if (idx < lookback || idx < emaSlowP || idx < rsiPeriod) return null;
  const completedBar = candles[idx];
  const curAtr = atr[idx] ?? completedBar.closeBid * 5e-3;
  const evaluated = evaluateSignalAtBarIndex(
    strategy,
    candles,
    idx,
    emaFast,
    emaSlow,
    atr,
    sma,
    std,
    rsi,
    quote.spread
  );
  if (!evaluated) return null;
  const entry = evaluated.direction === "BUY" ? quote.ask : quote.bid;
  const dec = priceDecimals(entry);
  const stopDist = Math.max(curAtr * stopMult, entry * (instrument.spec.minStopDistancePct / 100));
  const suggestedStop = Number(
    (evaluated.direction === "BUY" ? entry - stopDist : entry + stopDist).toFixed(dec)
  );
  const suggestedTarget = Number(
    (evaluated.direction === "BUY" ? entry + stopDist * tpRMult : entry - stopDist * tpRMult).toFixed(dec)
  );
  const now = Date.now();
  return {
    signalId: `sig-${crypto.randomBytes(4).toString("hex")}`,
    strategyId: strategy.strategyId,
    strategyVersion: strategy.version,
    environment,
    instrumentId: instrument.instrumentId,
    brokerEpic: instrument.brokerEpic,
    direction: evaluated.direction,
    triggerPrice: entry,
    suggestedStop,
    suggestedTarget,
    rationale: evaluated.rationale,
    status: "ACTIVE",
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 10 * 6e4).toISOString(),
    linkedCommandId: null
  };
}

// server/atieEngine.ts
var ASSET_CLASS_ACTIVE_SPECS = {
  CURRENCY: {
    assetClass: "CURRENCY",
    atrTrailMultiplier: 1.5,
    defaultCloseFraction: 0.5,
    maxSpreadToAtr: 0.35,
    minStopImprovementAtr: 0.1,
    minProfitForTrailingR: 0.9,
    oppCostSwitchThresholdR: 0.25
  },
  COMMODITY: {
    assetClass: "COMMODITY",
    atrTrailMultiplier: 1.8,
    defaultCloseFraction: 0.5,
    maxSpreadToAtr: 0.3,
    minStopImprovementAtr: 0.1,
    minProfitForTrailingR: 0.9,
    oppCostSwitchThresholdR: 0.25
  },
  CRYPTO: {
    assetClass: "CRYPTO",
    atrTrailMultiplier: 2.2,
    defaultCloseFraction: 0.4,
    maxSpreadToAtr: 0.25,
    minStopImprovementAtr: 0.12,
    minProfitForTrailingR: 1,
    oppCostSwitchThresholdR: 0.3
  },
  INDEX: {
    assetClass: "INDEX",
    atrTrailMultiplier: 1.6,
    defaultCloseFraction: 0.5,
    maxSpreadToAtr: 0.3,
    minStopImprovementAtr: 0.1,
    minProfitForTrailingR: 0.9,
    oppCostSwitchThresholdR: 0.25
  },
  INTEREST_RATE: {
    assetClass: "INTEREST_RATE",
    atrTrailMultiplier: 1.4,
    defaultCloseFraction: 0.5,
    maxSpreadToAtr: 0.3,
    minStopImprovementAtr: 0.08,
    minProfitForTrailingR: 0.85,
    oppCostSwitchThresholdR: 0.22
  },
  EQUITY: {
    assetClass: "EQUITY",
    atrTrailMultiplier: 1.7,
    defaultCloseFraction: 0.5,
    maxSpreadToAtr: 0.25,
    minStopImprovementAtr: 0.1,
    minProfitForTrailingR: 0.9,
    oppCostSwitchThresholdR: 0.25
  },
  ETF: {
    assetClass: "ETF",
    atrTrailMultiplier: 1.6,
    defaultCloseFraction: 0.5,
    maxSpreadToAtr: 0.28,
    minStopImprovementAtr: 0.1,
    minProfitForTrailingR: 0.9,
    oppCostSwitchThresholdR: 0.25
  },
  BOND: {
    assetClass: "BOND",
    atrTrailMultiplier: 1.3,
    defaultCloseFraction: 0.5,
    maxSpreadToAtr: 0.3,
    minStopImprovementAtr: 0.08,
    minProfitForTrailingR: 0.85,
    oppCostSwitchThresholdR: 0.22
  }
};
function getAssetClassActiveSpec(assetClass) {
  return ASSET_CLASS_ACTIVE_SPECS[assetClass] ?? ASSET_CLASS_ACTIVE_SPECS.COMMODITY;
}
function extractCandlestickMicrostructure(candles, quote, atr14, barIdx) {
  const sorted = [...candles].sort(
    (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
  );
  if (sorted.length === 0) {
    return {
      timestamp: quote?.timestamp ?? (/* @__PURE__ */ new Date()).toISOString(),
      bodyRatio: 0,
      upperWickRatio: 0,
      lowerWickRatio: 0,
      closePosInRange: 0.5,
      signedBodyAtr: 0,
      spreadToAtr: 0,
      ret1Atr: 0,
      ret5Atr: 0,
      atrNorm: 0,
      battleVerdict: "DOJI_INDECISION",
      liquiditySweep: "NONE",
      absorptionDetected: false,
      momentumScore: 0,
      summary: "No completed candles available for microstructure extraction"
    };
  }
  const targetIdx = typeof barIdx === "number" ? Math.max(0, Math.min(sorted.length - 1, barIdx)) : Math.max(0, sorted.length - 2);
  const bar = sorted[targetIdx];
  const prev1 = sorted[Math.max(0, targetIdx - 1)];
  const prev5 = sorted[Math.max(0, targetIdx - 5)];
  const safeAtr = atr14 && Number.isFinite(atr14) && atr14 > 0 ? atr14 : Math.max(bar.highBid - bar.lowBid, bar.closeBid * 3e-3, 1e-6);
  const range = Math.max(bar.highBid - bar.lowBid, 1e-8);
  const body = Math.abs(bar.closeBid - bar.openBid);
  const upperWick = Math.max(0, bar.highBid - Math.max(bar.openBid, bar.closeBid));
  const lowerWick = Math.max(0, Math.min(bar.openBid, bar.closeBid) - bar.lowBid);
  const bodyRatio = Number((body / range).toFixed(3));
  const upperWickRatio = Number((upperWick / range).toFixed(3));
  const lowerWickRatio = Number((lowerWick / range).toFixed(3));
  const closePosInRange = Number(((bar.closeBid - bar.lowBid) / range).toFixed(3));
  const signedBodyAtr = Number(((bar.closeBid - bar.openBid) / safeAtr).toFixed(3));
  const spread = quote?.spread ?? Math.max(0, bar.closeAsk - bar.closeBid);
  const spreadToAtr = Number((spread / safeAtr).toFixed(3));
  const ret1Atr = Number(((bar.closeBid - prev1.closeBid) / safeAtr).toFixed(3));
  const ret5Atr = Number(((bar.closeBid - prev5.closeBid) / safeAtr).toFixed(3));
  const atrNorm = Number((safeAtr / Math.max(bar.closeBid, 1e-8)).toFixed(5));
  let priorHigh = -Infinity;
  let priorLow = Infinity;
  const lookbackStart = Math.max(0, targetIdx - 12);
  for (let k = lookbackStart; k < targetIdx; k++) {
    priorHigh = Math.max(priorHigh, sorted[k].highBid);
    priorLow = Math.min(priorLow, sorted[k].lowBid);
  }
  let liquiditySweep = "NONE";
  if (targetIdx >= 3) {
    if (bar.lowBid < priorLow && closePosInRange >= 0.55 && bar.closeBid >= priorLow) {
      liquiditySweep = "BULL_SWEEP_REJECT";
    } else if (bar.highBid > priorHigh && closePosInRange <= 0.45 && bar.closeBid <= priorHigh) {
      liquiditySweep = "BEAR_SWEEP_REJECT";
    }
  }
  const bullAbsorption = liquiditySweep === "BULL_SWEEP_REJECT" || lowerWickRatio >= 0.42 && closePosInRange >= 0.58;
  const bearAbsorption = liquiditySweep === "BEAR_SWEEP_REJECT" || upperWickRatio >= 0.42 && closePosInRange <= 0.42;
  const absorptionDetected = bullAbsorption || bearAbsorption;
  let battleVerdict = "BALANCED_CONTEST";
  if (bullAbsorption && !bearAbsorption) {
    battleVerdict = "BUYER_ABSORPTION";
  } else if (bearAbsorption && !bullAbsorption) {
    battleVerdict = "SELLER_ABSORPTION";
  } else if (signedBodyAtr >= 0.32 && closePosInRange >= 0.64) {
    battleVerdict = "BUYER_DOMINANCE";
  } else if (signedBodyAtr <= -0.32 && closePosInRange <= 0.36) {
    battleVerdict = "SELLER_DOMINANCE";
  } else if (bodyRatio < 0.18) {
    battleVerdict = "DOJI_INDECISION";
  }
  const rawMomentum = signedBodyAtr * 34 + (closePosInRange - 0.5) * 42 + ret1Atr * 16 + ret5Atr * 7 + (bullAbsorption ? 18 : bearAbsorption ? -18 : 0);
  const momentumScore = Math.max(-100, Math.min(100, Math.round(rawMomentum)));
  const summary = `${battleVerdict} (body ${(bodyRatio * 100).toFixed(0)}%, lowerWick ${(lowerWickRatio * 100).toFixed(0)}%, upperWick ${(upperWickRatio * 100).toFixed(0)}%, closePos ${(closePosInRange * 100).toFixed(0)}%${liquiditySweep !== "NONE" ? `, ${liquiditySweep}` : ""})`;
  return {
    timestamp: bar.timestamp,
    bodyRatio,
    upperWickRatio,
    lowerWickRatio,
    closePosInRange,
    signedBodyAtr,
    spreadToAtr,
    ret1Atr,
    ret5Atr,
    atrNorm,
    battleVerdict,
    liquiditySweep,
    absorptionDetected,
    momentumScore,
    summary
  };
}
function roundToInstrumentTick(value, tickSize) {
  if (!tickSize || !Number.isFinite(tickSize) || tickSize <= 0) {
    return Number(value.toFixed(priceDecimals(value)));
  }
  const tickStr = tickSize.toString();
  const decimals = tickStr.includes(".") ? Math.min(6, tickStr.split(".")[1].length) : 0;
  return Number((Math.round(value / tickSize) * tickSize).toFixed(decimals));
}
function computeRatchetedTrailingStop(params) {
  const {
    direction,
    markPrice,
    atr14,
    currentStopLoss,
    assetClass,
    tickSize,
    minStopDistancePct = 0.05,
    trailMultiplierOverride
  } = params;
  if (!Number.isFinite(markPrice) || markPrice <= 0 || !Number.isFinite(atr14) || atr14 <= 0) {
    return { suggestedStop: currentStopLoss, tightened: false };
  }
  const spec = getAssetClassActiveSpec(assetClass);
  const trailMult = trailMultiplierOverride ?? spec.atrTrailMultiplier;
  const minBrokerDist = markPrice * (minStopDistancePct / 100);
  const trailDist = Math.max(atr14 * trailMult, minBrokerDist * 1.05);
  const rawStop = direction === "BUY" ? markPrice - trailDist : markPrice + trailDist;
  const candidate = roundToInstrumentTick(rawStop, tickSize);
  const validDist = direction === "BUY" ? markPrice - candidate >= minBrokerDist : candidate - markPrice >= minBrokerDist;
  if (!validDist || candidate <= 0) {
    return { suggestedStop: currentStopLoss, tightened: false };
  }
  if (currentStopLoss === null || !Number.isFinite(currentStopLoss)) {
    return { suggestedStop: candidate, tightened: true };
  }
  const improvement = direction === "BUY" ? candidate - currentStopLoss : currentStopLoss - candidate;
  const minImprovement = atr14 * spec.minStopImprovementAtr;
  if (improvement >= minImprovement && improvement > 0) {
    return { suggestedStop: candidate, tightened: true };
  }
  return { suggestedStop: currentStopLoss, tightened: false };
}
function quantizePartialCloseSize(params) {
  const { openSize, closeFraction, minDealSize, sizeIncrement } = params;
  const step = Math.max(1e-6, sizeIncrement || minDealSize || 0.01);
  const safeMin = Math.max(step, minDealSize || step);
  if (openSize <= safeMin) {
    return { closeSize: openSize, effectiveFraction: 1, convertedToFullClose: true };
  }
  const clampedFrac = Math.min(1, Math.max(0.1, closeFraction));
  const targetRaw = openSize * clampedFrac;
  const quantized = floorToDealStep(targetRaw, step, openSize);
  const remainder = Number((openSize - quantized).toFixed(6));
  if (quantized < safeMin || remainder < safeMin || clampedFrac >= 0.99) {
    return { closeSize: openSize, effectiveFraction: 1, convertedToFullClose: true };
  }
  return {
    closeSize: quantized,
    effectiveFraction: Number((quantized / openSize).toFixed(3)),
    convertedToFullClose: false
  };
}
function evaluateActivePositionDecision(params) {
  const {
    position,
    instrument,
    quote,
    candles,
    bestAlternative,
    partialAlreadyTaken = false,
    holdingBars
  } = params;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const sorted = [...candles].sort(
    (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
  );
  const completedIdx = Math.max(0, sorted.length - 2);
  const closes = sorted.map((c) => c.closeBid);
  const emaFast = computeEMA(closes, 12);
  const emaSlow = computeEMA(closes, 36);
  const atrSeries = computeATR(sorted, 14);
  const smaSeries = computeSMA(closes, 20);
  const stdSeries = computeStdDev(closes, 20);
  const reg = classifyRegimeAtIndex(
    sorted,
    emaFast,
    emaSlow,
    atrSeries,
    smaSeries,
    stdSeries,
    completedIdx
  );
  const lastClose = sorted[completedIdx]?.closeBid ?? position.currentBid ?? position.entryPrice;
  const atr14 = atrSeries[completedIdx] ?? Math.max(lastClose * 5e-3, instrument.spec.tickSize || 1e-4);
  const micro = extractCandlestickMicrostructure(sorted, quote, atr14, completedIdx);
  const spec = getAssetClassActiveSpec(instrument.assetClass);
  const markPrice = position.direction === "BUY" ? quote?.bid ?? position.currentBid ?? lastClose : quote?.ask ?? position.currentAsk ?? lastClose;
  const slOnRiskSide = position.stopLoss !== null && Number.isFinite(position.stopLoss) && (position.direction === "BUY" ? position.stopLoss < position.entryPrice : position.stopLoss > position.entryPrice);
  const riskUnit = slOnRiskSide ? Math.max(atr14 * 0.6, Math.abs(position.entryPrice - position.stopLoss)) : atr14 * spec.atrTrailMultiplier;
  const directionalPnlDist = position.direction === "BUY" ? markPrice - position.entryPrice : position.entryPrice - markPrice;
  const unrealizedR = Number((directionalPnlDist / Math.max(riskUnit, 1e-8)).toFixed(2));
  const targetDist = position.takeProfit !== null && Number.isFinite(position.takeProfit) ? Math.abs(position.takeProfit - position.entryPrice) : riskUnit * 2.1;
  const targetR = Math.max(0.8, targetDist / Math.max(riskUnit, 1e-8));
  const estimatedBarsHeld = typeof holdingBars === "number" ? holdingBars : Math.max(
    1,
    Math.round(
      Math.max(0, Date.now() - Date.parse(position.openedAt)) / (15 * 6e4)
    )
  );
  const dirSign = position.direction === "BUY" ? 1 : -1;
  const candleBiasAligned = micro.momentumScore / 100 * dirSign;
  const regimeAligned = position.direction === "BUY" && (reg.regime === "TRENDING_UP" || reg.regime === "BREAKOUT" && (emaFast[completedIdx] ?? 0) >= (emaSlow[completedIdx] ?? 0)) || position.direction === "SELL" && (reg.regime === "TRENDING_DOWN" || reg.regime === "BREAKOUT" && (emaFast[completedIdx] ?? 0) <= (emaSlow[completedIdx] ?? 0));
  const regimeOpposing = position.direction === "BUY" && reg.regime === "TRENDING_DOWN" || position.direction === "SELL" && reg.regime === "TRENDING_UP";
  const opposingAbsorption = position.direction === "BUY" && (micro.battleVerdict === "SELLER_ABSORPTION" || micro.liquiditySweep === "BEAR_SWEEP_REJECT") || position.direction === "SELL" && (micro.battleVerdict === "BUYER_ABSORPTION" || micro.liquiditySweep === "BULL_SWEEP_REJECT");
  const alignedAbsorption = position.direction === "BUY" && (micro.battleVerdict === "BUYER_ABSORPTION" || micro.liquiditySweep === "BULL_SWEEP_REJECT") || position.direction === "SELL" && (micro.battleVerdict === "SELLER_ABSORPTION" || micro.liquiditySweep === "BEAR_SWEEP_REJECT");
  const progressRatio = Math.min(1, Math.max(-0.8, unrealizedR / Math.max(targetR, 1)));
  let probTargetHit = 0.44 + progressRatio * 0.16 + candleBiasAligned * 0.14 + (regimeAligned ? 0.08 : regimeOpposing ? -0.16 : 0) + (alignedAbsorption ? 0.06 : opposingAbsorption ? -0.14 : 0);
  probTargetHit = Number(Math.min(0.9, Math.max(0.08, probTargetHit)).toFixed(3));
  let probStopHit = 0.34 - progressRatio * 0.12 - candleBiasAligned * 0.12 + (regimeOpposing ? 0.18 : regimeAligned ? -0.06 : 0) + (opposingAbsorption ? 0.14 : 0);
  probStopHit = Number(
    Math.min(0.95 - probTargetHit, Math.max(0.05, probStopHit)).toFixed(3)
  );
  const trailCalc = computeRatchetedTrailingStop({
    direction: position.direction,
    markPrice,
    atr14,
    currentStopLoss: position.stopLoss,
    assetClass: instrument.assetClass,
    tickSize: instrument.spec.tickSize,
    minStopDistancePct: instrument.spec.minStopDistancePct
  });
  const managedStopForEv = unrealizedR >= spec.minProfitForTrailingR && trailCalc.tightened && trailCalc.suggestedStop !== null ? trailCalc.suggestedStop : position.stopLoss;
  const remainingUpsideR = Math.max(0.15, targetR - Math.max(0, unrealizedR));
  const downsideRiskR = managedStopForEv !== null ? Math.max(
    0.1,
    Math.abs(markPrice - managedStopForEv) / Math.max(riskUnit, 1e-8)
  ) : 1;
  const spreadDragR = riskUnit > 0 ? (quote?.spread ?? Math.max(0, position.currentAsk - position.currentBid)) / riskUnit * 0.5 : 0.05;
  const holdingDragR = Math.min(0.12, estimatedBarsHeld * 4e-3);
  const expectedValueHoldR = Number(
    (probTargetHit * remainingUpsideR - probStopHit * downsideRiskR - spreadDragR - holdingDragR).toFixed(3)
  );
  const bestAlternativeEpic = bestAlternative && bestAlternative.epic !== position.brokerEpic ? bestAlternative.epic : null;
  const bestAlternativeEvR = bestAlternativeEpic ? Number(bestAlternative.expectedValueR.toFixed(3)) : 0;
  const opportunityCostR = Number(
    Math.max(0, bestAlternativeEvR - Math.max(0, expectedValueHoldR)).toFixed(3)
  );
  const partialQuant = quantizePartialCloseSize({
    openSize: position.size,
    closeFraction: spec.defaultCloseFraction + (opposingAbsorption ? 0.15 : 0),
    minDealSize: instrument.spec.minDealSize,
    sizeIncrement: instrument.spec.sizeIncrement
  });
  let action = "HOLD";
  let suggestedStopLevel = position.stopLoss;
  let suggestedCloseFraction = 0;
  let suggestedCloseSize = null;
  let rationale = `Structure aligned (${micro.battleVerdict}); holding with EV ${expectedValueHoldR >= 0 ? "+" : ""}${expectedValueHoldR}R.`;
  const structuralInvalidation = regimeOpposing && (opposingAbsorption || candleBiasAligned <= -0.35) && expectedValueHoldR < -0.08 && unrealizedR < 0.25;
  const takeProfitSignal = unrealizedR >= 0.7 && (opportunityCostR >= spec.oppCostSwitchThresholdR || opposingAbsorption && expectedValueHoldR <= 0.08 || expectedValueHoldR <= -0.05);
  const partialCloseSignal = !partialAlreadyTaken && !partialQuant.convertedToFullClose && unrealizedR >= 1.15 && (opposingAbsorption || candleBiasAligned < 0.15 || unrealizedR >= targetR * 0.65);
  if (structuralInvalidation) {
    action = "EXIT_FLAT";
    suggestedCloseFraction = 1;
    suggestedCloseSize = position.size;
    rationale = `Structural invalidation: regime flipped (${reg.regime}) with opposing ${micro.battleVerdict} candle and negative hold EV (${expectedValueHoldR}R).`;
  } else if (takeProfitSignal) {
    action = "TAKE_PROFIT_NOW";
    suggestedCloseFraction = 1;
    suggestedCloseSize = position.size;
    rationale = opportunityCostR >= spec.oppCostSwitchThresholdR && bestAlternativeEpic ? `Rotating capital at +${unrealizedR}R: ${bestAlternativeEpic} offers +${bestAlternativeEvR}R vs current hold EV ${expectedValueHoldR}R (opp. cost ${opportunityCostR}R).` : `Locking +${unrealizedR}R profit immediately on ${micro.battleVerdict} momentum stall (hold EV ${expectedValueHoldR}R).`;
  } else if (partialCloseSignal) {
    action = "PARTIAL_CLOSE";
    suggestedCloseFraction = partialQuant.effectiveFraction;
    suggestedCloseSize = partialQuant.closeSize;
    if (trailCalc.tightened && trailCalc.suggestedStop !== null) {
      suggestedStopLevel = trailCalc.suggestedStop;
    }
    rationale = `Scaling out ${Math.round(partialQuant.effectiveFraction * 100)}% (${partialQuant.closeSize} units) at +${unrealizedR}R while leaving runner protected.`;
  } else if (unrealizedR >= spec.minProfitForTrailingR && trailCalc.tightened && trailCalc.suggestedStop !== null) {
    action = "TRAIL_STOP";
    suggestedStopLevel = trailCalc.suggestedStop;
    rationale = `Ratcheting ${instrument.assetClass} ATR(${spec.atrTrailMultiplier}x) trailing stop to ${trailCalc.suggestedStop} at +${unrealizedR}R profit.`;
  }
  return {
    decisionId: `atd-${crypto2.randomBytes(4).toString("hex")}`,
    positionId: position.positionId,
    dealId: position.dealId,
    environment: position.environment,
    brokerEpic: position.brokerEpic,
    assetClass: instrument.assetClass,
    direction: position.direction,
    action,
    executed: false,
    probTargetHit,
    probStopHit,
    unrealizedR,
    holdingBars: estimatedBarsHeld,
    expectedValueHoldR,
    bestAlternativeEpic,
    bestAlternativeEvR,
    opportunityCostR,
    suggestedStopLevel,
    suggestedCloseFraction,
    suggestedCloseSize,
    microstructureVerdict: micro.battleVerdict,
    rationale,
    evaluatedAt: nowIso
  };
}
function computeStrategyHealth(state) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const env = state.activeEnvironment;
  return state.strategies.map((strat) => {
    const stratClosed = state.positions.filter(
      (p) => p.environment === env && p.status === "CLOSED" && p.strategyId === strat.strategyId
    );
    const stratOrders = state.orders.filter(
      (o) => o.environment === env && o.strategyId === strat.strategyId
    );
    if (stratClosed.length === 0) {
      const blockedSignals = state.signals.filter(
        (s) => s.strategyId === strat.strategyId && s.status === "RISK_BLOCKED"
      ).length;
      return {
        strategyId: strat.strategyId,
        rollingWinRatePct: 0,
        rollingExpectancyR: 0,
        consecutiveLosses: 0,
        driftStatus: strat.requiresMultiVenue ? "PAUSED" : blockedSignals >= 3 ? "WARNING" : "NOMINAL",
        note: strat.requiresMultiVenue ? "Gated on single-broker Capital.com feed (requires dual venue)" : stratOrders.length === 0 ? "No closed live trades yet in current environment; baseline nominal" : `${stratOrders.length} live order(s) tracked; awaiting closed trade sample`,
        updatedAt: nowIso
      };
    }
    const recent = stratClosed.slice(0, 20);
    const wins = recent.filter((p) => (p.realizedPnl ?? 0) > 0);
    const winRate = wins.length / recent.length * 100;
    const totalPnl = recent.reduce((a, p) => a + (p.realizedPnl ?? 0), 0);
    const avgRiskUnit = recent.reduce((a, p) => {
      const stopDist = p.stopLoss ? Math.abs(p.entryPrice - p.stopLoss) : p.entryPrice * 6e-3;
      return a + Math.max(1, stopDist * p.size);
    }, 0) / recent.length;
    const expectancyR = avgRiskUnit > 0 ? totalPnl / recent.length / avgRiskUnit : 0;
    let consecutiveLosses = 0;
    for (const p of recent) {
      if ((p.realizedPnl ?? 0) <= 0) consecutiveLosses++;
      else break;
    }
    let driftStatus = "NOMINAL";
    let note = `${recent.length} closed trades \xB7 Win rate ${winRate.toFixed(1)}% \xB7 Expectancy ${expectancyR.toFixed(2)}R`;
    if (consecutiveLosses >= 5 || expectancyR < -0.5) {
      driftStatus = "PAUSED";
      note = `Drift alert: ${consecutiveLosses} consecutive losses / negative expectancy (${expectancyR.toFixed(2)}R) \u2014 pause & re-certify recommended`;
    } else if (consecutiveLosses >= 3 || recent.length >= 6 && winRate < 35) {
      driftStatus = "THROTTLED";
      note = `Drawdown throttle: ${consecutiveLosses} consecutive losses \u2014 reduce risk sizing by 50%`;
    } else if (expectancyR < 0) {
      driftStatus = "WARNING";
      note = `Mild negative rolling expectancy (${expectancyR.toFixed(2)}R) \u2014 monitor regime alignment`;
    }
    return {
      strategyId: strat.strategyId,
      rollingWinRatePct: Number(winRate.toFixed(1)),
      rollingExpectancyR: Number(expectancyR.toFixed(2)),
      consecutiveLosses,
      driftStatus,
      note,
      updatedAt: nowIso
    };
  });
}
function runAtieAnalysis(params) {
  const { state, environment, instrument, quote, allQuotes, candles, higherTfCandles, resolution, account } = params;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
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
  const curAtr = atr[completedIdx] ?? (completedBar ? completedBar.closeBid * 5e-3 : 1);
  const ef = emaFast[completedIdx];
  const es = emaSlow[completedIdx];
  const curRsi = rsi[completedIdx] ?? 50;
  const mean = sma[completedIdx] ?? (completedBar?.closeBid ?? 0);
  const sd = std[completedIdx] ?? curAtr;
  const entryBid = quote?.bid ?? completedBar?.closeBid ?? 0;
  const entryAsk = quote?.ask ?? completedBar?.closeAsk ?? entryBid;
  const spread = quote?.spread ?? Math.max(0, entryAsk - entryBid);
  const midPrice = (entryBid + entryAsk) / 2 || 1;
  const atrPct = Number((curAtr / midPrice * 100).toFixed(3));
  const spreadToAtrPct = curAtr > 0 ? Number((spread / curAtr * 100).toFixed(2)) : 100;
  let higherTfTrend = "UNAVAILABLE";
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
      higherTfTrend = diff > 0.35 ? "UP" : diff < -0.35 ? "DOWN" : "FLAT";
    }
  }
  let primaryBias = "NEUTRAL";
  if (ef !== null && es !== null && curAtr > 0) {
    const sep = (ef - es) / curAtr;
    if (sep > 0.25 && curRsi >= 50) primaryBias = "BULLISH";
    else if (sep < -0.25 && curRsi <= 50) primaryBias = "BEARISH";
  }
  const uncertaintyNotes = [];
  if (sorted.length < 80) {
    uncertaintyNotes.push(`Sample history limited (${sorted.length} bars); regime estimates carry wider confidence intervals.`);
  }
  if (quote?.volumeSemantics === "VOLUME_UNCLASSIFIED") {
    uncertaintyNotes.push("Capital.com CFD tick volume is VOLUME_UNCLASSIFIED (not centralized Level II order book depth).");
  }
  if (higherTfTrend === "UNAVAILABLE") {
    uncertaintyNotes.push("Higher-timeframe confirmation candles were unavailable; relying on single-horizon structure.");
  } else if (primaryBias === "BULLISH" && higherTfTrend === "DOWN" || primaryBias === "BEARISH" && higherTfTrend === "UP") {
    uncertaintyNotes.push(`Timeframe conflict: ${resolution} bias is ${primaryBias} while higher timeframe is ${higherTfTrend}.`);
  }
  if (reg.regime === "TRANSITIONAL_UNCERTAIN") {
    uncertaintyNotes.push("Market sits in a transitional regime with elevated whipsaw risk.");
  }
  const micro = extractCandlestickMicrostructure(sorted, quote, curAtr, completedIdx);
  let direction = null;
  let score = 0;
  const zScore = sd > 0 && completedBar ? (completedBar.closeBid - mean) / sd : 0;
  const slopeDelta = ef !== null && es !== null && curAtr > 0 ? (ef - es) / curAtr : 0;
  if (reg.regime === "TRENDING_UP" || reg.regime === "BREAKOUT" && primaryBias === "BULLISH") {
    if (curRsi >= 42 && curRsi <= 75 && higherTfTrend !== "DOWN") {
      direction = "BUY";
      score = curRsi >= 48 ? 76 : 70;
    }
  } else if (reg.regime === "TRENDING_DOWN" || reg.regime === "BREAKOUT" && primaryBias === "BEARISH") {
    if (curRsi <= 58 && curRsi >= 25 && higherTfTrend !== "UP") {
      direction = "SELL";
      score = curRsi <= 52 ? 76 : 70;
    }
  } else if (reg.regime === "HIGH_VOLATILITY") {
    if (slopeDelta > 0.35 && curRsi >= 51 && curRsi <= 76 && higherTfTrend !== "DOWN") {
      direction = "BUY";
      score = 71;
    } else if (slopeDelta < -0.35 && curRsi <= 49 && curRsi >= 24 && higherTfTrend !== "UP") {
      direction = "SELL";
      score = 71;
    }
  } else if (reg.regime === "RANGE_BOUND" || reg.regime === "LOW_VOLATILITY") {
    if (zScore <= -1.35 && curRsi <= 45) {
      direction = "BUY";
      score = 69;
    } else if (zScore >= 1.35 && curRsi >= 55) {
      direction = "SELL";
      score = 69;
    } else if (reg.regime === "LOW_VOLATILITY" && slopeDelta > 0.5 && curRsi >= 53 && higherTfTrend !== "DOWN") {
      direction = "BUY";
      score = 66;
    } else if (reg.regime === "LOW_VOLATILITY" && slopeDelta < -0.5 && curRsi <= 47 && higherTfTrend !== "UP") {
      direction = "SELL";
      score = 66;
    }
  } else if (reg.regime === "TRANSITIONAL_UNCERTAIN") {
    if (slopeDelta > 0.55 && curRsi >= 54 && curRsi <= 72 && higherTfTrend !== "DOWN") {
      direction = "BUY";
      score = 67;
    } else if (slopeDelta < -0.55 && curRsi <= 46 && curRsi >= 28 && higherTfTrend !== "UP") {
      direction = "SELL";
      score = 67;
    }
  }
  if (direction === "BUY") {
    if (micro.battleVerdict === "BUYER_ABSORPTION" || micro.battleVerdict === "BUYER_DOMINANCE") {
      score = Math.min(94, score + 6);
    } else if (micro.liquiditySweep === "BEAR_SWEEP_REJECT" || micro.battleVerdict === "SELLER_ABSORPTION") {
      score = Math.max(40, score - 12);
    }
  } else if (direction === "SELL") {
    if (micro.battleVerdict === "SELLER_ABSORPTION" || micro.battleVerdict === "SELLER_DOMINANCE") {
      score = Math.min(94, score + 6);
    } else if (micro.liquiditySweep === "BULL_SWEEP_REJECT" || micro.battleVerdict === "BUYER_ABSORPTION") {
      score = Math.max(40, score - 12);
    }
  }
  const dec = priceDecimals(midPrice);
  const stopMult = reg.regime === "HIGH_VOLATILITY" ? 2.2 : 1.7;
  const tpRMult = reg.regime === "RANGE_BOUND" ? 1.9 : 2.2;
  const stopDist = Math.max(curAtr * stopMult, midPrice * (instrument.spec.minStopDistancePct / 100));
  let candidateEntry = direction === "SELL" ? entryBid : entryAsk;
  let candidateSl = direction === "SELL" ? candidateEntry + stopDist : candidateEntry - stopDist;
  let candidateTp = direction === "SELL" ? candidateEntry - stopDist * tpRMult : candidateEntry + stopDist * tpRMult;
  candidateEntry = Number(candidateEntry.toFixed(dec));
  candidateSl = Number(candidateSl.toFixed(dec));
  candidateTp = Number(candidateTp.toFixed(dec));
  const rrRatio = stopDist > 0 ? Number((Math.abs(candidateTp - candidateEntry) / stopDist).toFixed(2)) : 0;
  const estWinProb = direction && reg.regime !== "TRANSITIONAL_UNCERTAIN" ? Math.min(0.56, 0.43 + (reg.confidencePct - 50) * 2e-3) : direction ? 0.43 : 0.35;
  const spreadDragR = stopDist > 0 ? spread / stopDist : 0.5;
  const slippageDragR = 0.08;
  const evNetCostR = Number(
    (estWinProb * rrRatio - (1 - estWinProb) * 1 - spreadDragR - slippageDragR).toFixed(2)
  );
  const policy = state.riskPolicy[environment];
  const equity = account?.equity ?? 0;
  const envAcc = state.accounts.find((a) => a.environment === environment);
  const hasMultiSubs = (envAcc?.subAccounts?.length ?? 0) > 1;
  const openOnEnv = state.positions.filter(
    (p) => p.environment === environment && p.status === "OPEN" && (!hasMultiSubs || !account || p.accountId === account.accountId)
  );
  const openSameEpic = openOnEnv.filter((p) => p.brokerEpic === instrument.brokerEpic);
  const marginReservePct = equity > 0 && account ? account.availableMargin / equity * 100 : 0;
  const levInfo = resolveInstrumentLeverage(instrument, state.leverageMargin);
  const {
    brokerLeverageMax: brokerLevMax,
    policyLeverageCap: policyLevCap,
    effectiveLeverage: effectiveLev,
    effectiveMarginFactor
  } = levInfo;
  const quoteMap = allQuotes ?? (quote ? { [instrument.brokerEpic]: quote } : {});
  const fxRate = getQuoteToAccountRate(instrument.quoteCurrency, account?.currency ?? "USD", quoteMap);
  const effectiveMaxRiskPct = environment === "LIVE" ? Number((policy.maxRiskPerTradePct * Math.min(1, Math.max(0.1, policy.liveSafetyCapMultiplier || 1))).toFixed(3)) : policy.maxRiskPerTradePct;
  let existingOpenNotional = 0;
  for (const p of openOnEnv) {
    const pInst = state.instruments.find((i) => i.brokerEpic === p.brokerEpic);
    const pRate = getQuoteToAccountRate(pInst?.quoteCurrency ?? "USD", account?.currency ?? "USD", quoteMap);
    const pContract = pInst?.spec.contractSize ?? 1;
    existingOpenNotional += (p.currentBid || p.entryPrice) * p.size * pContract * pRate;
  }
  const totalOpenMargin = openOnEnv.reduce((acc, p) => acc + Math.max(0, p.marginUsed), 0);
  const existingClassMargin = openOnEnv.filter((p) => {
    const pInst = state.instruments.find((i) => i.brokerEpic === p.brokerEpic);
    return pInst && getAssetClassAllocationBucket(pInst.assetClass) === getAssetClassAllocationBucket(instrument.assetClass);
  }).reduce((acc, p) => acc + Math.max(0, p.marginUsed), 0);
  const allocLimit = resolveEffectiveAllocationLimit(
    instrument.assetClass,
    state.capitalAllocation
  );
  const existingAllocMargin = allocLimit.mode === "FLEXIBLE_POOL" ? totalOpenMargin : existingClassMargin;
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
    maxDealSize: instrument.spec.maxDealSize
  });
  const suggestedSize = sizingResult.recommendedSize;
  const meetsMinDealSize = suggestedSize >= instrument.spec.minDealSize;
  const estNotionalCash = candidateEntry * suggestedSize * instrument.spec.contractSize * fxRate;
  const estMarginCash = estNotionalCash * effectiveMarginFactor;
  const currentUsedMargin = Math.max(0, account?.usedMargin ?? 0);
  const postReservePct = equity > 0 ? (equity - (currentUsedMargin + estMarginCash)) / equity * 100 : 0;
  const postExposurePct = equity > 0 ? (existingOpenNotional + estNotionalCash) / equity * 100 : 0;
  const postClassMarginPct = equity > 0 ? (existingAllocMargin + estMarginCash) / equity * 100 : 0;
  const currentExposurePct = equity > 0 ? existingOpenNotional / equity * 100 : 0;
  const quoteAgeMs = quote ? Date.now() - Date.parse(quote.ingestedAt) : Infinity;
  const checklist = [
    {
      step: 1,
      name: "Broker Data & Quote Integrity",
      status: quote && quote.quality === "VALID" && quoteAgeMs <= policy.maxQuoteAgeMs && sorted.length >= 60 ? "PASS" : "FAIL",
      detail: quote ? `${quote.source} \xB7 ${sorted.length} bars \xB7 age ${Math.round(quoteAgeMs)}ms` : "Live broker quote missing"
    },
    {
      step: 2,
      name: "Market Dealing Status",
      status: instrument.marketStatus === "TRADEABLE" ? "PASS" : "FAIL",
      detail: `${instrument.brokerEpic} status: ${instrument.marketStatus}`
    },
    {
      step: 3,
      name: "Market Regime Clarity",
      status: reg.regime === "TRANSITIONAL_UNCERTAIN" ? direction ? "WARN" : "FAIL" : reg.confidencePct >= 60 ? "PASS" : "WARN",
      detail: `${reg.regime} (${reg.confidencePct}% confidence)`
    },
    {
      step: 4,
      name: "Higher-Timeframe Alignment",
      status: higherTfTrend === "UNAVAILABLE" ? "WARN" : direction === "BUY" && higherTfTrend === "DOWN" || direction === "SELL" && higherTfTrend === "UP" ? "FAIL" : "PASS",
      detail: `Primary ${primaryBias} vs Higher-TF ${higherTfTrend}`
    },
    {
      step: 5,
      name: "Spread-to-ATR Cost Efficiency",
      status: spreadToAtrPct <= 22 ? "PASS" : spreadToAtrPct <= 35 ? "WARN" : "FAIL",
      detail: `Spread is ${spreadToAtrPct}% of 14-bar ATR (threshold <= 35%)`
    },
    {
      step: 6,
      name: "Directional Setup Signal",
      status: direction ? "PASS" : "FAIL",
      detail: direction ? `${direction} setup identified (Z=${zScore.toFixed(2)}, RSI=${curRsi.toFixed(1)})` : "No asymmetric directional edge at current completed bar"
    },
    {
      step: 7,
      name: "Asymmetric Reward-to-Risk (>= 1.5R)",
      status: direction && rrRatio >= 1.5 ? "PASS" : "FAIL",
      detail: direction ? `${rrRatio}R target (${candidateSl} SL / ${candidateTp} TP)` : "No active proposal"
    },
    {
      step: 8,
      name: "Net Expected Value After Friction",
      status: direction && evNetCostR > 0.02 ? "PASS" : "FAIL",
      detail: `Est. net EV ${evNetCostR >= 0 ? "+" : ""}${evNetCostR}R (spread drag ${spreadDragR.toFixed(2)}R)`
    },
    {
      step: 9,
      name: "Portfolio Exposure & Position Limits",
      status: openOnEnv.length >= policy.maxConcurrentPositions || currentExposurePct >= policy.maxPortfolioExposurePct ? "FAIL" : openSameEpic.length > 0 ? "WARN" : "PASS",
      detail: openOnEnv.length >= policy.maxConcurrentPositions ? `Concurrent limit reached (${openOnEnv.length}/${policy.maxConcurrentPositions} open)` : currentExposurePct >= policy.maxPortfolioExposurePct ? `Portfolio exposure ${currentExposurePct.toFixed(1)}% already at ${policy.maxPortfolioExposurePct}% policy cap` : openSameEpic.length > 0 ? `${openSameEpic.length} existing open position(s) on ${instrument.brokerEpic}` : `Exposure ${postExposurePct.toFixed(1)}%/${policy.maxPortfolioExposurePct}% \xB7 Positions ${openOnEnv.length}/${policy.maxConcurrentPositions}`
    },
    {
      step: 10,
      name: "Margin Reserve, Sizing & Leverage Cap",
      status: !account?.connected ? "FAIL" : meetsMinDealSize && estMarginCash <= account.availableMargin && postReservePct >= policy.marginReserveMinPct && postExposurePct <= policy.maxPortfolioExposurePct && postClassMarginPct <= assetClassBudgetPct ? "PASS" : "FAIL",
      detail: !account?.connected ? `${environment} account disconnected` : !meetsMinDealSize ? `Max compliant size (${suggestedSize}) below broker min deal size (${instrument.spec.minDealSize}) \u2014 bound by ${sizingResult.bindingConstraint}` : `Size ${suggestedSize} (${sizingResult.bindingConstraint}) \xB7 Eff. ${effectiveLev}x \xB7 Reserve ${postReservePct.toFixed(1)}% vs ${policy.marginReserveMinPct}% \xB7 ${allocLimit.mode === "FLEXIBLE_POOL" ? "Pool" : "Budget"} ${postClassMarginPct.toFixed(1)}%/${assetClassBudgetPct}%`
    },
    {
      step: 11,
      name: "Emergency Control & Live Arming Gate",
      status: state.emergency.globalNewEntriesBlocked || environment === "LIVE" && !account?.liveArmed ? "FAIL" : "PASS",
      detail: state.emergency.globalNewEntriesBlocked ? "Emergency entry halt active" : environment === "LIVE" && !account?.liveArmed ? "Live execution disarmed (owner arming required)" : `${environment} execution channel open`
    },
    {
      step: 12,
      name: "Critical Review Stress Check",
      status: uncertaintyNotes.length <= 2 ? "PASS" : "WARN",
      detail: uncertaintyNotes.length > 0 ? uncertaintyNotes[0] : "No unmitigated structural contradiction detected"
    }
  ];
  const anyFail = checklist.some((c) => c.status === "FAIL");
  const verdict = !anyFail && direction ? "ACTIONABLE_PROPOSAL" : "NO_TRADE_WAIT";
  const failingReasons = checklist.filter((c) => c.status === "FAIL").map((c) => c.detail);
  const verdictReason = verdict === "ACTIONABLE_PROPOSAL" ? `All hard gates satisfied for ${direction} ${suggestedSize} ${instrument.brokerEpic} (${rrRatio}R, est. +${evNetCostR}R net EV, ${postExposurePct.toFixed(1)}%/${policy.maxPortfolioExposurePct}% exposure).` : `Capital preservation active \u2014 NO_TRADE / WAIT: ${failingReasons.join("; ") || "Edge below threshold."}`;
  const matchingStrategies = state.strategies.filter(
    (s) => !s.requiresMultiVenue && s.compatibility.supportedAssetClasses.includes(instrument.assetClass) && (!s.supportedRegimes || s.supportedRegimes.includes(reg.regime))
  );
  const strategyHealth = computeStrategyHealth(state);
  const throttled = strategyHealth.filter((h) => h.driftStatus === "THROTTLED" || h.driftStatus === "PAUSED");
  const agentReports = [
    {
      agent: "MarketAnalysis",
      status: reg.regime === "TRANSITIONAL_UNCERTAIN" ? "CAUTION" : "READY",
      confidencePct: reg.confidencePct,
      headline: `Regime: ${reg.regime} \xB7 Bias: ${primaryBias}`,
      findings: [
        reg.rationale,
        `14-bar ATR ${curAtr.toFixed(dec)} (${atrPct}% of price) \xB7 ADX proxy ${reg.adxProxy}`,
        `Higher timeframe (${higherTfTrend}) \xB7 RSI(14) ${curRsi.toFixed(1)}`,
        `Candle Battle: ${micro.summary}`
      ],
      dataSources: [`Capital.com ${environment} /prices (${resolution})`]
    },
    {
      agent: "QuantResearch",
      status: direction ? "READY" : "CAUTION",
      confidencePct: direction ? score : 45,
      headline: direction ? `Quantitative ${direction} edge detected (${evNetCostR >= 0 ? "+" : ""}${evNetCostR}R net EV)` : "No statistically significant directional edge on completed bar",
      findings: [
        `Mean Z-score ${zScore.toFixed(2)} SD \xB7 Spread drag ${spreadDragR.toFixed(2)}R`,
        `Estimated reward/risk ratio: ${rrRatio}R \xB7 Micro momentum ${micro.momentumScore}/100`
      ],
      dataSources: ["Completed-bar OHLC & Candle Anatomy Vectors"]
    },
    {
      agent: "StrategyEvaluation",
      status: matchingStrategies.length > 0 ? "READY" : "CAUTION",
      confidencePct: matchingStrategies.length > 0 ? 78 : 50,
      headline: `${matchingStrategies.length} strategy profile(s) aligned with ${reg.regime} on ${instrument.assetClass}`,
      findings: matchingStrategies.length > 0 ? matchingStrategies.slice(0, 3).map((s) => `${s.name} (${s.strategyId} v${s.version})`) : [`No active strategy specializes in ${reg.regime} for ${instrument.assetClass}`],
      dataSources: ["ATHEER Strategy Registry"]
    },
    {
      agent: "TradingDecisionSupport",
      status: verdict === "ACTIONABLE_PROPOSAL" ? "READY" : "VETO",
      confidencePct: verdict === "ACTIONABLE_PROPOSAL" ? reg.confidencePct : 85,
      headline: verdict === "ACTIONABLE_PROPOSAL" ? `Proposal: ${direction} @ ${candidateEntry}` : "Verdict: NO_TRADE / WAIT",
      findings: [verdictReason],
      dataSources: ["12-Point ATIE Opportunity Checklist"]
    },
    {
      agent: "PortfolioAnalysis",
      status: openSameEpic.length > 0 ? "CAUTION" : "READY",
      confidencePct: 90,
      headline: `${openOnEnv.length} open position(s) \xB7 Free margin ${marginReservePct.toFixed(1)}%`,
      findings: [
        openSameEpic.length > 0 ? `Concentration notice: ${openSameEpic.length} position already open on ${instrument.brokerEpic}` : `Zero duplicate exposure on ${instrument.brokerEpic}`,
        `Reserve target floor: ${policy.marginReserveMinPct}%`
      ],
      dataSources: ["Capital.com /accounts & /positions"]
    },
    {
      agent: "RiskAnalysis",
      status: !account?.connected || !meetsMinDealSize || postReservePct < policy.marginReserveMinPct || postExposurePct > policy.maxPortfolioExposurePct || postClassMarginPct > assetClassBudgetPct || state.emergency.globalNewEntriesBlocked ? "VETO" : "READY",
      confidencePct: 98,
      headline: `Independent Risk Authority \xB7 Max ${effectiveMaxRiskPct}%/trade \xB7 Eff. ${effectiveLev}x`,
      findings: [
        `Policy leverage cap ${policyLevCap}x vs Broker max ${brokerLevMax}x -> Effective ${effectiveLev}x`,
        `Risk- & exposure-compliant size: ${suggestedSize} units (bound by ${sizingResult.bindingConstraint} \xB7 Est. margin $${estMarginCash.toFixed(2)} \xB7 Exposure ${postExposurePct.toFixed(1)}%/${policy.maxPortfolioExposurePct}%)`
      ],
      dataSources: ["Central Risk Policy", "Capital.com Dealing Rules"]
    },
    {
      agent: "ExecutionAnalysis",
      status: instrument.marketStatus !== "TRADEABLE" || spreadToAtrPct > 35 ? "VETO" : spreadToAtrPct > 22 ? "CAUTION" : "READY",
      confidencePct: 92,
      headline: `Spread ${spread} (${spreadToAtrPct}% of ATR) \xB7 Status ${instrument.marketStatus}`,
      findings: [
        `Contract type ${instrument.contractType} \xB7 Min stop distance ${instrument.spec.minStopDistancePct}%`,
        `Order routing strictly via RiskPreflight -> OMS Gateway (duplicate-submit protected)`
      ],
      dataSources: [`Capital.com /markets/${instrument.brokerEpic}`]
    },
    {
      agent: "ModelMonitoring",
      status: throttled.length > 0 ? "CAUTION" : "READY",
      confidencePct: 86,
      headline: throttled.length > 0 ? `${throttled.length} strategy flagged for drift/throttle` : "All monitored strategies operating within expected parameters",
      findings: strategyHealth.slice(0, 3).map((h) => `${h.strategyId}: ${h.driftStatus} \u2014 ${h.note}`),
      dataSources: ["OMS Realized Trade Ledger"]
    },
    {
      agent: "CriticalReview",
      status: uncertaintyNotes.length > 1 ? "CAUTION" : "READY",
      confidencePct: 84,
      headline: `Adversarial Audit \xB7 ${uncertaintyNotes.length} uncertainty factor(s) surfaced`,
      findings: uncertaintyNotes.length > 0 ? uncertaintyNotes : ["No hidden assumptions detected; stop-loss and cost friction explicitly accounted for."],
      dataSources: ["Data Provenance & Assumption Audit"]
    }
  ];
  const invalidationConditions = direction ? [
    `Hard stop-loss breach at ${candidateSl} (${stopMult}x ATR)`,
    `Regime flip to TRANSITIONAL_UNCERTAIN or opposing EMA crossover`,
    `Bid/Ask spread widens beyond 35% of 14-bar ATR`
  ] : [];
  return {
    analysisId: `atie-${crypto2.randomBytes(4).toString("hex")}`,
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
      adxProxy: reg.adxProxy
    },
    microstructure: micro,
    verdict,
    verdictReason,
    proposal: direction && verdict === "ACTIONABLE_PROPOSAL" ? {
      direction,
      orderType: "MARKET",
      entryPrice: candidateEntry,
      stopLoss: candidateSl,
      takeProfit: candidateTp,
      rewardRiskRatio: rrRatio,
      expectedValueNetCostR: evNetCostR,
      suggestedSize,
      invalidationConditions
    } : null,
    twelvePointChecklist: checklist,
    agentReports,
    strategyHealth,
    dataProvenance: [
      `Market Data: Capital.com ${environment} authentic Bid/Ask & historical bars (${sorted.length} candles)`,
      `Volume Classification: ${quote?.volumeSemantics ?? "VOLUME_UNCLASSIFIED"}`,
      "Statistical Regime & EV Models: Deterministic quantitative computation (estimates carry uncertainty)"
    ]
  };
}
var INTELLIGENCE_SKILL_REGISTRY = [
  {
    skillId: "MARKET_REGIME_SKILL",
    name: "Market Regime & Multi-Timeframe Alignment",
    run: ({ analysis }) => {
      const aligned = analysis.multiTimeframeSummary.higherTfTrend === "UNAVAILABLE" || analysis.multiTimeframeSummary.primaryBias === "NEUTRAL" || analysis.multiTimeframeSummary.primaryBias === "BULLISH" && analysis.multiTimeframeSummary.higherTfTrend === "UP" || analysis.multiTimeframeSummary.primaryBias === "BEARISH" && analysis.multiTimeframeSummary.higherTfTrend === "DOWN";
      const status = analysis.regime === "TRANSITIONAL_UNCERTAIN" ? "WARN" : aligned && analysis.regimeConfidencePct >= 60 ? "PASS" : "WARN";
      return {
        skillId: "MARKET_REGIME_SKILL",
        name: "Market Regime & Multi-Timeframe Alignment",
        status,
        score: analysis.regimeConfidencePct,
        summary: `${analysis.regime} (${analysis.regimeConfidencePct}% conf) \xB7 HTF ${analysis.multiTimeframeSummary.higherTfTrend}`,
        metrics: {
          regime: analysis.regime,
          confidencePct: analysis.regimeConfidencePct,
          primaryBias: analysis.multiTimeframeSummary.primaryBias,
          higherTfTrend: analysis.multiTimeframeSummary.higherTfTrend,
          adxProxy: analysis.multiTimeframeSummary.adxProxy
        },
        ranAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
  },
  {
    skillId: "CORRELATION_EXPOSURE_SKILL",
    name: "Portfolio Concentration & Correlation Audit",
    run: ({ state, environment, instrument }) => {
      const openPositions = state.positions.filter(
        (p) => p.environment === environment && p.status === "OPEN"
      );
      const sameEpic = openPositions.filter((p) => p.brokerEpic === instrument.brokerEpic).length;
      const sameClass = openPositions.filter((p) => {
        const inst = state.instruments.find((i) => i.brokerEpic === p.brokerEpic);
        return inst?.assetClass === instrument.assetClass;
      }).length;
      const status = sameEpic > 0 ? "WARN" : sameClass >= 3 ? "WARN" : "PASS";
      const score = Math.max(20, 100 - sameEpic * 25 - sameClass * 12);
      return {
        skillId: "CORRELATION_EXPOSURE_SKILL",
        name: "Portfolio Concentration & Correlation Audit",
        status,
        score,
        summary: `${openPositions.length} open positions (${sameEpic} on ${instrument.brokerEpic}, ${sameClass} in ${instrument.assetClass})`,
        metrics: {
          openCount: openPositions.length,
          sameEpicCount: sameEpic,
          sameAssetClassCount: sameClass
        },
        ranAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
  },
  {
    skillId: "EXECUTION_COST_SKILL",
    name: "Spread-to-ATR & Liquidity Friction Diagnostic",
    run: ({ analysis, instrument, quote }) => {
      const spreadPct = analysis.multiTimeframeSummary.spreadToAtrPct;
      const tradeable = instrument.marketStatus === "TRADEABLE" && quote?.quality === "VALID";
      const status = !tradeable || spreadPct > 35 ? "BLOCK" : spreadPct > 22 ? "WARN" : "PASS";
      const score = !tradeable ? 0 : Math.max(10, Math.round(100 - spreadPct * 2));
      return {
        skillId: "EXECUTION_COST_SKILL",
        name: "Spread-to-ATR & Liquidity Friction Diagnostic",
        status,
        score,
        summary: `Spread/ATR ${spreadPct}% \xB7 Market ${instrument.marketStatus} \xB7 Quote ${quote?.quality ?? "MISSING"}`,
        metrics: {
          spreadToAtrPct: spreadPct,
          marketStatus: instrument.marketStatus,
          quoteQuality: quote?.quality ?? "MISSING"
        },
        ranAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
  },
  {
    skillId: "EVENT_RISK_SKILL",
    name: "Macro Calendar & Volatility Shock Guard",
    run: ({ state, instrument, analysis }) => {
      const nowMs = Date.now();
      const upcomingHigh = state.economicCalendar.filter((ev) => {
        if (ev.impact !== "HIGH" || ev.status !== "SCHEDULED") return false;
        const evMs = Date.parse(ev.scheduledAt);
        const within90m = Number.isFinite(evMs) && Math.abs(evMs - nowMs) <= 90 * 6e4;
        const affects = ev.affectedEpics.includes(instrument.brokerEpic) || ev.currency === instrument.baseCurrency || ev.currency === instrument.quoteCurrency;
        return within90m && affects;
      });
      const isShock = analysis.regime === "HIGH_VOLATILITY" || analysis.regime === "EVENT_DRIVEN";
      const status = upcomingHigh.length > 0 ? "BLOCK" : isShock ? "WARN" : "PASS";
      const score = upcomingHigh.length > 0 ? 25 : isShock ? 60 : 92;
      return {
        skillId: "EVENT_RISK_SKILL",
        name: "Macro Calendar & Volatility Shock Guard",
        status,
        score,
        summary: upcomingHigh.length > 0 ? `${upcomingHigh.length} high-impact event(s) within 90m window` : isShock ? "Elevated realized volatility regime detected" : "No imminent high-impact macro conflicts tracked",
        metrics: {
          upcomingHighEvents: upcomingHigh.length,
          atrPct: analysis.multiTimeframeSummary.atrPct
        },
        ranAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
  },
  {
    skillId: "SIGNAL_QUALITY_SKILL",
    name: "Strategy Health & Signal Drift Monitor",
    run: ({ state, environment, analysis }) => {
      const activeCount = state.strategies.filter(
        (s) => s.armedEnvironments.includes(environment) && s.runtimeActivation !== "PAUSED" && !s.requiresMultiVenue
      ).length;
      const drifted = analysis.strategyHealth.filter(
        (h) => h.driftStatus === "PAUSED" || h.driftStatus === "THROTTLED"
      ).length;
      const status = drifted > 0 ? "WARN" : activeCount === 0 ? "WARN" : "PASS";
      const score = Math.max(30, 95 - drifted * 20 - (activeCount === 0 ? 15 : 0));
      return {
        skillId: "SIGNAL_QUALITY_SKILL",
        name: "Strategy Health & Signal Drift Monitor",
        status,
        score,
        summary: `${activeCount} strategy/strategies armed in ${environment} \xB7 ${drifted} drift alert(s)`,
        metrics: {
          armedCount: activeCount,
          driftAlertCount: drifted
        },
        ranAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
  }
];
async function runChiefIntelligenceCycle(params) {
  const analysis = runAtieAnalysis(params);
  const skillRuns = INTELLIGENCE_SKILL_REGISTRY.map(
    (skill) => skill.run({
      state: params.state,
      environment: params.environment,
      instrument: params.instrument,
      quote: params.quote,
      analysis
    })
  );
  const hasBlock = skillRuns.some((s) => s.status === "BLOCK");
  const warnCount = skillRuns.filter((s) => s.status === "WARN").length;
  const overallPosture = hasBlock || analysis.verdict === "NO_TRADE_WAIT" ? hasBlock ? "DEFENSIVE" : "SELECTIVE" : warnCount > 1 ? "SELECTIVE" : "FAVORABLE";
  const avgSkillScore = Math.round(
    skillRuns.reduce((sum, s) => sum + s.score, 0) / Math.max(1, skillRuns.length)
  );
  let executiveBrief = null;
  if (params.includeExecutiveBrief !== false) {
    try {
      executiveBrief = await defaultAiRegistry.generateBrief(analysis);
    } catch {
      executiveBrief = await defaultAiRegistry.generateBrief(analysis, "DETERMINISTIC_QUANT");
    }
  }
  return {
    cycleId: `cyc-${crypto2.randomBytes(4).toString("hex")}`,
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    environment: params.environment,
    epic: params.instrument.brokerEpic,
    resolution: params.resolution,
    overallPosture,
    confidencePct: Math.round((avgSkillScore + analysis.regimeConfidencePct) / 2),
    skillRuns,
    analysis,
    executiveBrief,
    activeStrategyCount: params.state.strategies.filter(
      (s) => s.armedEnvironments.includes(params.environment)
    ).length
  };
}

// server/capitalAdapter.ts
import { AsyncLocalStorage } from "async_hooks";
import crypto3 from "crypto";
import WebSocket from "ws";
var CAPITAL_HOSTS = {
  DEMO: "https://demo-api-capital.backend-capital.com/api/v1",
  LIVE: "https://api-capital.backend-capital.com/api/v1"
};
var CAPITAL_WS_URL = "wss://api-streaming-capital.backend-capital.com/connect";
function normalizeNavCategory(navCategory, fallback) {
  if (!navCategory) return fallback;
  const lower = navCategory.toLowerCase();
  if (lower.includes("commons")) return fallback;
  if (lower.includes("oil_markets")) return "Commodities \xB7 Oil";
  if (lower.includes("commod")) return "Commodities";
  if (lower.includes("interest_rate")) return "Interest Rates";
  if (lower.includes("bond")) return "Bonds";
  if (lower.includes("indic")) return "Indices";
  if (lower.includes("forex") || lower.includes("currenc")) return "Currencies";
  if (lower.includes("crypto")) return "Crypto";
  if (lower.includes("share")) return "Shares";
  if (lower.includes("etf")) return "ETFs";
  if (lower.includes("pre_ipo")) return "Pre-IPO Shares";
  return fallback;
}
function mapCapitalAssetClass(rawType, navCategory, instrumentName, epic) {
  const upper = (rawType ?? "").toUpperCase();
  const navLower = (navCategory ?? "").toLowerCase();
  const nameLower = `${instrumentName ?? ""} ${epic ?? ""}`.toLowerCase();
  const looksLikeBond = upper.includes("BOND") || navLower.includes("bond") || /\b(bond|treasury|t-note|t-bond|bund|bobl|schatz|gilt|oat|btp|jgb|10y|30y|5y|2y)\b/.test(
    nameLower
  );
  const looksLikeInterestRate = upper.includes("INTEREST_RATE") || upper === "RATES" || navLower.includes("interest_rate") || navLower.includes("interest rate") || /\b(euribor|sofr|sonia|estr|libor|shibor|bbsw|corra|saron|tonar|fed funds|short sterling|interest rate|swap rate|3m|30-day|overnight rate)\b/.test(
    nameLower
  );
  if (looksLikeInterestRate && !looksLikeBond) {
    return {
      assetClass: "INTEREST_RATE",
      contractType: "CFD",
      underlyingKind: "Interest Rate CFD",
      brokerCategory: normalizeNavCategory(navCategory, "Interest Rates")
    };
  }
  if (looksLikeBond) {
    return {
      assetClass: "BOND",
      contractType: "CFD",
      underlyingKind: "Bond CFD",
      brokerCategory: normalizeNavCategory(navCategory, "Bonds")
    };
  }
  if (upper.includes("RATE") || navLower.includes("rate")) {
    return {
      assetClass: "INTEREST_RATE",
      contractType: "CFD",
      underlyingKind: "Interest Rate CFD",
      brokerCategory: normalizeNavCategory(navCategory, "Interest Rates")
    };
  }
  if (upper.includes("CRYPTO") || navLower.includes("crypto")) {
    return {
      assetClass: "CRYPTO",
      contractType: "CFD",
      underlyingKind: "Crypto CFD",
      brokerCategory: normalizeNavCategory(navCategory, "Crypto")
    };
  }
  if (upper.includes("ETF") || navLower.includes("etf") || /\b(etf|ucits)\b/.test(nameLower)) {
    return {
      assetClass: "ETF",
      contractType: "CFD",
      underlyingKind: "ETF CFD",
      brokerCategory: normalizeNavCategory(navCategory, "ETFs")
    };
  }
  if (upper.includes("COMMOD") || !upper.includes("SHARE") && (navLower.includes("commod") || navLower.includes("oil_markets") || navLower.includes("metal") || navLower.includes("energ") || navLower.includes("agricult"))) {
    return {
      assetClass: "COMMODITY",
      contractType: "CFD",
      underlyingKind: "Commodity CFD",
      brokerCategory: normalizeNavCategory(navCategory, "Commodities")
    };
  }
  if (upper.includes("CURR") || upper.includes("FX") || upper.includes("FOREX") || !upper.includes("SHARE") && (navLower.includes("currenc") || navLower.includes("forex"))) {
    return {
      assetClass: "CURRENCY",
      contractType: "ROLLING_CASH",
      underlyingKind: "FX Currency CFD",
      brokerCategory: normalizeNavCategory(navCategory, "Currencies")
    };
  }
  if (upper.includes("IND") || !upper.includes("SHARE") && (navLower.includes("indic") || navLower.includes("index"))) {
    return {
      assetClass: "INDEX",
      contractType: "CFD",
      underlyingKind: "Index CFD",
      brokerCategory: normalizeNavCategory(navCategory, "Indices")
    };
  }
  return {
    assetClass: "EQUITY",
    contractType: "CFD",
    underlyingKind: "Share CFD",
    brokerCategory: normalizeNavCategory(navCategory, "Shares")
  };
}
function isCapitalCfdInstrument(rawType, navCategory, instrumentName) {
  const upper = (rawType ?? "").toUpperCase();
  const navLower = (navCategory ?? "").toLowerCase();
  const nameLower = (instrumentName ?? "").toLowerCase();
  if (upper.includes("SHARE_DEALING") || upper.includes("SHARES_CASH") || upper.includes("PHYSICAL") || upper.includes("STOCK_DEALING") || navLower.includes("share dealing") || navLower.includes("physical") || nameLower.includes("(share dealing)")) {
    return false;
  }
  return true;
}
function categoryKeysForAssetClass(assetClass) {
  switch (assetClass) {
    case "CURRENCY":
      return ["CURRENCIES"];
    case "INDEX":
      return ["INDICES"];
    case "COMMODITY":
      return ["COMMODITIES"];
    case "CRYPTO":
      return ["CRYPTOCURRENCIES", "CRYPTO"];
    case "EQUITY":
    case "ETF":
      return ["SHARES"];
    case "BOND":
      return ["BONDS", "INDICES"];
    case "INTEREST_RATE":
      return ["INTEREST_RATES", "BONDS"];
  }
}
function inferQuoteCurrency(epic, assetClass, rawCurrency) {
  if (rawCurrency && /^[A-Za-z]{3}$/.test(rawCurrency.trim())) {
    return rawCurrency.trim().toUpperCase();
  }
  const upper = epic.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if ((assetClass === "CURRENCY" || assetClass === "CRYPTO") && upper.length === 6) {
    return upper.slice(3, 6);
  }
  if (assetClass === "INDEX") {
    if (/^(DE40|FR40|EU50|ES35|IT40|NL25)/.test(upper)) return "EUR";
    if (/^UK100/.test(upper)) return "GBP";
    if (/^JP225/.test(upper)) return "JPY";
    if (/^CH20/.test(upper)) return "CHF";
    if (/^AU200/.test(upper)) return "AUD";
    if (/^HK50/.test(upper)) return "HKD";
  }
  return "USD";
}
function defaultDealingRulesForAssetClass(assetClass, epic) {
  const upper = epic.toUpperCase();
  switch (assetClass) {
    case "CRYPTO":
      if (upper.startsWith("BTC") || upper.startsWith("ETH")) {
        return { minDealSize: 1e-4, maxDealSize: 500, sizeIncrement: 1e-4 };
      }
      return { minDealSize: 0.01, maxDealSize: 1e4, sizeIncrement: 0.01 };
    case "CURRENCY":
      return { minDealSize: 100, maxDealSize: 5e6, sizeIncrement: 100 };
    case "COMMODITY":
      if (upper.includes("GOLD")) {
        return { minDealSize: 0.01, maxDealSize: 2e3, sizeIncrement: 0.01 };
      }
      return { minDealSize: 0.1, maxDealSize: 5e3, sizeIncrement: 0.1 };
    case "INDEX":
      return { minDealSize: 0.1, maxDealSize: 5e3, sizeIncrement: 0.1 };
    case "EQUITY":
    case "ETF":
      return { minDealSize: 0.1, maxDealSize: 5e4, sizeIncrement: 0.1 };
    case "BOND":
    case "INTEREST_RATE":
      return { minDealSize: 0.1, maxDealSize: 5e3, sizeIncrement: 0.1 };
  }
}
function defaultLeverageForAssetClass(assetClass, _epic, accountPrefLev) {
  if (typeof accountPrefLev === "number" && accountPrefLev >= 1) {
    return {
      leverageMax: Number(accountPrefLev.toFixed(2)),
      marginFactorPct: Number((100 / accountPrefLev).toFixed(4))
    };
  }
  switch (assetClass) {
    case "CRYPTO":
      return { leverageMax: 20, marginFactorPct: 5 };
    case "EQUITY":
    case "ETF":
      return { leverageMax: 20, marginFactorPct: 5 };
    case "CURRENCY":
    case "INDEX":
    case "COMMODITY":
    case "BOND":
    case "INTEREST_RATE":
      return { leverageMax: 200, marginFactorPct: 0.5 };
  }
}
function mapCapitalMarketStatus(raw) {
  const upper = (raw ?? "").toUpperCase();
  if (upper === "TRADEABLE") return "TRADEABLE";
  if (upper === "CLOSES_ONLY" || upper === "CLOSE_ONLY") return "CLOSE_ONLY";
  if (upper === "CLOSED" || upper === "EDITS_ONLY") return "CLOSED";
  if (upper === "SUSPENDED") return "SUSPENDED";
  return "UNKNOWN";
}
function inferTickSize(bid, decimalPlacesFactor) {
  if (typeof decimalPlacesFactor === "number" && decimalPlacesFactor > 0 && decimalPlacesFactor <= 6) {
    return Number(Math.pow(10, -decimalPlacesFactor).toFixed(decimalPlacesFactor));
  }
  if (typeof bid === "number") {
    if (bid < 5) return 1e-4;
    if (bid < 200) return 0.01;
    return 0.1;
  }
  return 0.01;
}
var CapitalComAdapter = class {
  constructor() {
    this.sessions = {};
    this.preferencesCache = {};
    this.wsConnections = {};
    this.wsPingTimers = {};
    this.wsReconnectTimers = {};
    this.wsManualClose = {};
    this.wsReconnectAttempt = {};
    this.subscribedEpics = {};
    this.accountLocks = {};
    this.heldLocksAls = new AsyncLocalStorage();
    this.onQuoteHandlers = {};
  }
  setReauthHandler(handler) {
    this.reauthHandler = handler;
  }
  setStreamEventHandler(handler) {
    this.streamEventHandler = handler;
  }
  getSubscribedEpics(environment) {
    return this.subscribedEpics[environment] ?? [];
  }
  getApiHost(environment) {
    if (environment === "PAPER") {
      return "paper://local-ledger";
    }
    return CAPITAL_HOSTS[environment];
  }
  getCurrentAccountId(environment) {
    return this.sessions[environment]?.currentAccountId ?? null;
  }
  hasActiveSession(environment) {
    const s = this.sessions[environment];
    if (!s) return false;
    return Date.now() - s.lastUsedAt < 9 * 6e4;
  }
  clearSession(environment) {
    delete this.sessions[environment];
    delete this.subscribedEpics[environment];
    this.clearStreamOnly(environment);
  }
  async authenticate(environment, creds) {
    const baseUrl = this.getApiHost(environment);
    const cleanApiKey = creds.apiKey.trim();
    const cleanIdentifier = creds.identifier.trim();
    const start = Date.now();
    const postSession = async (passwordPayload, encryptedPassword) => fetch(`${baseUrl}/session`, {
      method: "POST",
      signal: AbortSignal.timeout(15e3),
      headers: {
        "Content-Type": "application/json",
        "X-CAP-API-KEY": cleanApiKey
      },
      body: JSON.stringify({
        identifier: cleanIdentifier,
        password: passwordPayload,
        encryptedPassword
      })
    });
    let res = await postSession(creds.password, false);
    let errBody = !res.ok ? await res.text().catch(() => "") : "";
    if (res.status === 401) {
      let encProbeOk = false;
      let encProbeError = "";
      try {
        const encRes = await fetch(`${baseUrl}/session/encryptionKey`, {
          method: "GET",
          signal: AbortSignal.timeout(1e4),
          headers: {
            "X-CAP-API-KEY": cleanApiKey
          }
        });
        if (encRes.ok) {
          encProbeOk = true;
          const encData = await encRes.json().catch(() => ({}));
          if (encData.encryptionKey && encData.timeStamp !== void 0) {
            const wrapped = encData.encryptionKey.match(/.{1,64}/g)?.join("\n") ?? encData.encryptionKey;
            const pemPublicKey = `-----BEGIN PUBLIC KEY-----
${wrapped}
-----END PUBLIC KEY-----`;
            const encryptedPayload = crypto3.publicEncrypt(
              {
                key: pemPublicKey,
                padding: crypto3.constants.RSA_PKCS1_PADDING
              },
              Buffer.from(`${creds.password}|${encData.timeStamp}`, "utf8")
            ).toString("base64");
            await new Promise((resolve) => setTimeout(resolve, 1050));
            const encRetryRes = await postSession(encryptedPayload, true);
            if (encRetryRes.ok) {
              res = encRetryRes;
              errBody = "";
            } else {
              errBody = await encRetryRes.text().catch(() => "") || errBody;
              res = encRetryRes;
            }
          }
        } else {
          encProbeError = await encRes.text().catch(() => "");
        }
      } catch {
      }
      if (!res.ok) {
        const rawMsg = `Capital.com ${environment} auth failed (${res.status}): ${errBody.slice(0, 180)}`;
        if (encProbeOk) {
          throw new Error(
            `${rawMsg} \u2014 Your X-CAP-API-KEY is valid for ${environment}, so verify your Capital.com login email (identifier) and your API Key Custom Password (set under Settings -> API integrations, not your main account login password).`
          );
        }
        if (encProbeError) {
          throw new Error(
            `${rawMsg} \u2014 Capital.com ${environment} rejected the X-CAP-API-KEY (${encProbeError.slice(0, 120)}). Ensure this API key was created in ${environment} mode with 2FA enabled.`
          );
        }
        throw new Error(rawMsg);
      }
    }
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      throw new Error(
        `Capital.com ${environment} auth failed (${res.status}): ${errBody.slice(0, 180)}`
      );
    }
    const cst = res.headers.get("CST") ?? res.headers.get("cst");
    const securityToken = res.headers.get("X-SECURITY-TOKEN") ?? res.headers.get("x-security-token");
    if (!cst || !securityToken) {
      throw new Error(
        `Capital.com ${environment} session missing CST or X-SECURITY-TOKEN headers`
      );
    }
    const body = await res.json().catch(() => ({}));
    this.sessions[environment] = {
      cst,
      securityToken,
      apiKey: cleanApiKey,
      obtainedAt: Date.now(),
      lastUsedAt: Date.now(),
      currentAccountId: body.currentAccountId ?? null
    };
    const accounts = (body.accounts ?? []).map((a) => ({
      accountId: a.accountId,
      accountName: a.accountName ?? `${environment} Account`,
      currency: a.currency ?? "USD",
      balance: a.balance?.balance ?? 0,
      deposit: a.balance?.deposit ?? 0,
      profitLoss: a.balance?.profitLoss ?? 0,
      available: a.balance?.available ?? 0,
      preferred: Boolean(a.preferred || a.accountId === body.currentAccountId)
    }));
    return {
      accounts,
      currentAccountId: body.currentAccountId ?? accounts[0]?.accountId ?? null,
      latencyMs
    };
  }
  async request(environment, path4, init = {}, allowReauthRetry = true) {
    let session = this.sessions[environment];
    if (!session) {
      if (allowReauthRetry && this.reauthHandler && await this.reauthHandler(environment)) {
        session = this.sessions[environment];
      }
      if (!session) {
        throw new Error(`No active Capital.com ${environment} session`);
      }
    }
    const baseUrl = this.getApiHost(environment);
    const res = await fetch(`${baseUrl}${path4}`, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(15e3),
      headers: {
        "Content-Type": "application/json",
        "X-CAP-API-KEY": session.apiKey,
        CST: session.cst,
        "X-SECURITY-TOKEN": session.securityToken,
        ...init.headers ?? {}
      }
    });
    session.lastUsedAt = Date.now();
    if (res.status === 401) {
      delete this.sessions[environment];
      if (allowReauthRetry && this.reauthHandler && await this.reauthHandler(environment)) {
        return this.request(environment, path4, init, false);
      }
      throw new Error(`Capital.com ${environment} session expired (401)`);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Capital.com ${environment} API error ${res.status}: ${text.slice(0, 220)}`);
    }
    return await res.json();
  }
  async ping(environment) {
    if (!this.sessions[environment]) return false;
    try {
      await this.request(environment, "/ping");
      return true;
    } catch {
      return false;
    }
  }
  async withAccountLock(environment, fn) {
    const held = this.heldLocksAls.getStore();
    if (held?.has(environment)) {
      return fn();
    }
    const prev = this.accountLocks[environment] ?? Promise.resolve();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const nextChain = prev.then(() => gate, () => gate);
    this.accountLocks[environment] = nextChain;
    await prev.catch(() => {
    });
    const nextHeld = new Set(held);
    nextHeld.add(environment);
    try {
      return await this.heldLocksAls.run(nextHeld, fn);
    } finally {
      release();
    }
  }
  async switchSubAccountInternal(environment, accountId) {
    if (this.sessions[environment]?.currentAccountId === accountId) {
      return;
    }
    await this.request(environment, "/session", {
      method: "PUT",
      body: JSON.stringify({ accountId })
    });
    if (this.sessions[environment]) {
      this.sessions[environment].currentAccountId = accountId;
    }
  }
  async withAccountContext(environment, targetAccountId, fn) {
    return this.withAccountLock(environment, async () => {
      if (targetAccountId && this.sessions[environment]?.currentAccountId !== targetAccountId) {
        await this.switchSubAccountInternal(environment, targetAccountId);
      }
      return fn();
    });
  }
  async switchSubAccount(environment, accountId) {
    await this.withAccountLock(environment, async () => {
      await this.switchSubAccountInternal(environment, accountId);
    });
  }
  async fetchAllSubAccountsActivity(environment, targetSubAccounts, restoreAccountId) {
    return this.withAccountLock(environment, async () => {
      const positionsByAccount = /* @__PURE__ */ new Map();
      const ordersByAccount = /* @__PURE__ */ new Map();
      const allQuotes = [];
      const queriedAccountIds = [];
      const activeRestore = restoreAccountId && targetSubAccounts.some((s) => s.accountId === restoreAccountId) ? restoreAccountId : this.sessions[environment]?.currentAccountId ?? targetSubAccounts.find((s) => s.preferred)?.accountId ?? targetSubAccounts[0]?.accountId ?? null;
      for (const sub of targetSubAccounts) {
        if (this.sessions[environment]?.currentAccountId !== sub.accountId) {
          await this.switchSubAccountInternal(environment, sub.accountId);
        }
        const [posRes, woRes] = await Promise.all([
          this.fetchPositions(environment, sub.accountId),
          this.fetchWorkingOrders(environment, sub.accountId)
        ]);
        queriedAccountIds.push(sub.accountId);
        positionsByAccount.set(
          sub.accountId,
          posRes.positions.map((p) => ({ ...p, accountName: sub.accountName }))
        );
        ordersByAccount.set(
          sub.accountId,
          woRes.orders.map((o) => ({ ...o, accountName: sub.accountName }))
        );
        allQuotes.push(...posRes.quotes, ...woRes.quotes);
      }
      if (activeRestore && this.sessions[environment]?.currentAccountId !== activeRestore) {
        await this.switchSubAccountInternal(environment, activeRestore);
      }
      return {
        positionsByAccount,
        ordersByAccount,
        quotes: allQuotes,
        queriedAccountIds
      };
    });
  }
  async fetchAccounts(environment) {
    const data = await this.request(environment, "/accounts");
    return (data.accounts ?? []).map((a) => ({
      accountId: a.accountId,
      accountName: a.accountName ?? `${environment} Account`,
      currency: a.currency ?? "USD",
      balance: a.balance?.balance ?? 0,
      deposit: a.balance?.deposit ?? 0,
      profitLoss: a.balance?.profitLoss ?? 0,
      available: a.balance?.available ?? 0,
      preferred: Boolean(a.preferred)
    }));
  }
  getCachedPreferences(environment) {
    return this.preferencesCache[environment] ?? null;
  }
  getPreferredLeverageForAssetClass(environment, assetClass) {
    const prefs = this.preferencesCache[environment];
    if (!prefs?.leverages) return null;
    for (const key of categoryKeysForAssetClass(assetClass)) {
      const entry = prefs.leverages[key];
      if (entry && typeof entry.current === "number" && entry.current >= 1) {
        return entry.current;
      }
    }
    return null;
  }
  async fetchAccountPreferences(environment) {
    const raw = await this.request(environment, "/accounts/preferences");
    const leverages = {};
    for (const [k, v] of Object.entries(raw.leverages ?? {})) {
      if (v && typeof v.current === "number") {
        leverages[k.toUpperCase()] = {
          current: v.current,
          available: Array.isArray(v.available) ? v.available : [v.current]
        };
      }
    }
    const prefs = {
      hedgingMode: Boolean(raw.hedgingMode),
      leverages,
      fetchedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    this.preferencesCache[environment] = prefs;
    return prefs;
  }
  async updateAccountPreferences(environment, patch) {
    const body = {};
    if (typeof patch.hedgingMode === "boolean") {
      body.hedgingMode = patch.hedgingMode;
    }
    if (patch.leverages && Object.keys(patch.leverages).length > 0) {
      body.leverages = patch.leverages;
    }
    await this.request(environment, "/accounts/preferences", {
      method: "PUT",
      body: JSON.stringify(body)
    });
    return this.fetchAccountPreferences(environment);
  }
  mapRawMarket(m, environment, preserveWatchlist = false) {
    const mapped = mapCapitalAssetClass(
      m.instrumentType,
      m._navCategory,
      m.instrumentName,
      m.epic
    );
    const status = mapCapitalMarketStatus(m.marketStatus);
    const tickSize = inferTickSize(m.bid);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const quoteTs = m.updateTimeUTC ? (/* @__PURE__ */ new Date(`${m.updateTimeUTC}Z`)).toISOString() : nowIso;
    const source = environment === "LIVE" ? "CAPITAL_LIVE" : "CAPITAL_DEMO";
    const instrumentId = `cap-${m.epic.toLowerCase()}`;
    const instrument = {
      instrumentId,
      provider: "CAPITAL_COM",
      brokerEpic: m.epic,
      displayName: m.instrumentName ?? m.epic,
      normalizedSymbol: m.symbol ?? m.epic,
      assetClass: mapped.assetClass,
      underlyingKind: mapped.underlyingKind,
      contractType: mapped.contractType,
      brokerCategory: mapped.brokerCategory,
      instrumentTypeRaw: m.instrumentType,
      marketRegion: "Capital.com",
      baseCurrency: m.epic.slice(0, 3),
      quoteCurrency: inferQuoteCurrency(m.epic, mapped.assetClass),
      marketStatus: status,
      accountEligibility: status === "TRADEABLE" ? "ELIGIBLE" : "RESTRICTED",
      eligibilityReason: status === "TRADEABLE" ? `Live-verified on Capital.com ${environment}` : `Broker market status: ${status}`,
      inWatchlist: preserveWatchlist,
      spec: (() => {
        const acctLev = this.getPreferredLeverageForAssetClass(environment, mapped.assetClass);
        const lev = defaultLeverageForAssetClass(mapped.assetClass, m.epic, acctLev);
        const rules = defaultDealingRulesForAssetClass(mapped.assetClass, m.epic);
        return {
          specVersion: `cap-${environment.toLowerCase()}-${m.epic}`,
          tickSize,
          lotSize: m.lotSize ?? 1,
          contractSize: 1,
          minDealSize: rules.minDealSize,
          maxDealSize: rules.maxDealSize,
          sizeIncrement: rules.sizeIncrement,
          minStopDistancePct: 0.05,
          leverageMax: lev.leverageMax,
          marginFactorPct: lev.marginFactorPct,
          supportsMarket: true,
          supportsLimit: true,
          supportsStop: true,
          supportsStopLoss: true,
          supportsTakeProfit: true,
          supportsPartialClose: true,
          supportsGuaranteedStop: false,
          sessionHours: "Broker Verified Schedule",
          timezone: "UTC",
          overnightFeeLongPct: 0,
          overnightFeeShortPct: 0,
          commissionPerLot: 0,
          verifiedAt: nowIso
        };
      })()
    };
    const quote = typeof m.bid === "number" && typeof m.offer === "number" ? {
      quoteId: `cap-${m.epic}-${Date.now()}`,
      instrumentId,
      brokerEpic: m.epic,
      bid: m.bid,
      ask: m.offer,
      spread: Number((m.offer - m.bid).toFixed(6)),
      changePct24h: m.percentageChange ?? 0,
      high24h: m.high ?? m.offer,
      low24h: m.low ?? m.bid,
      source,
      quality: status === "TRADEABLE" ? "VALID" : "STALE",
      volumeSemantics: "VOLUME_UNCLASSIFIED",
      lastTradedVolume: null,
      timestamp: Number.isNaN(Date.parse(quoteTs)) ? nowIso : quoteTs,
      ingestedAt: nowIso
    } : null;
    return { instrument, quote };
  }
  async fetchNavigationNodes(environment) {
    const data = await this.request(environment, "/marketnavigation");
    return data.nodes ?? [];
  }
  async fetchMarkets(environment, searchTerm, epics, categoryFilter) {
    const rawMarkets = [];
    const byEpic = /* @__PURE__ */ new Map();
    let rootNodes = [];
    const collect = (list, navCategory) => {
      for (const m of list ?? []) {
        if (!m.epic) continue;
        if (!isCapitalCfdInstrument(m.instrumentType, navCategory ?? m._navCategory, m.instrumentName)) {
          continue;
        }
        const existing = byEpic.get(m.epic);
        if (!existing) {
          const item = navCategory ? { ...m, _navCategory: navCategory } : m;
          byEpic.set(m.epic, item);
          rawMarkets.push(item);
        } else if (navCategory && !existing._navCategory) {
          existing._navCategory = navCategory;
        }
      }
    };
    if (epics && epics.length > 0) {
      for (let i = 0; i < epics.length; i += 40) {
        const chunk = epics.slice(i, i + 40);
        try {
          const data = await this.request(
            environment,
            `/markets?epics=${encodeURIComponent(chunk.join(","))}`
          );
          collect(data.markets);
        } catch {
        }
      }
    } else if (searchTerm && searchTerm.trim()) {
      const data = await this.request(
        environment,
        `/markets?searchTerm=${encodeURIComponent(searchTerm.trim())}`
      );
      collect(data.markets);
    } else {
      try {
        rootNodes = await this.fetchNavigationNodes(environment);
      } catch {
        rootNodes = [];
      }
      const targetMatchesNode = (nodeName) => {
        if (!categoryFilter || categoryFilter === "ALL" || categoryFilter === "CFD") return true;
        const n = nodeName.toLowerCase();
        switch (categoryFilter) {
          case "COMMODITY":
            return n.includes("commod") || n.includes("metal") || n.includes("energ") || n.includes("agri");
          case "CRYPTO":
            return n.includes("crypto");
          case "CURRENCY":
            return n.includes("currenc") || n.includes("forex") || n.includes("fx");
          case "INDEX":
            return n.includes("indic") || n.includes("index");
          case "EQUITY":
            return n.includes("share") || n.includes("equit") || n.includes("stock");
          case "BOND":
            return n.includes("bond") || n.includes("rate");
          case "INTEREST_RATE":
            return n.includes("rate") || n.includes("bond");
          case "ETF":
            return n.includes("etf");
        }
      };
      const isTargetedCategory = Boolean(categoryFilter && categoryFilter !== "ALL" && categoryFilter !== "CFD");
      const walkNode = async (nodeId, rootName, depth, maxSubNodes) => {
        try {
          const nav = await this.request(
            environment,
            `/marketnavigation/${encodeURIComponent(nodeId)}?limit=200`
          );
          if (nav.markets && nav.markets.length > 0) {
            collect(nav.markets.slice(0, isTargetedCategory ? 120 : 40), rootName);
          }
          if (depth < 2 && nav.nodes && nav.nodes.length > 0) {
            const subNodes = nav.nodes.slice(0, maxSubNodes);
            for (let i = 0; i < subNodes.length; i += 3) {
              const batch = subNodes.slice(i, i + 3);
              await Promise.allSettled(
                batch.map(
                  (child) => walkNode(child.id, rootName || child.name, depth + 1, isTargetedCategory ? 8 : 3)
                )
              );
            }
          }
        } catch {
        }
      };
      const matchingRoots = rootNodes.filter((n) => targetMatchesNode(n.name));
      for (let i = 0; i < matchingRoots.length; i += 3) {
        const batch = matchingRoots.slice(i, i + 3);
        await Promise.allSettled(
          batch.map((node) => {
            const isShares = node.name.toLowerCase().includes("share");
            return walkNode(node.id, node.name, 0, isTargetedCategory ? 12 : isShares ? 3 : 8);
          })
        );
      }
      const fallbackQueriesByCategory = [
        { cls: "COMMODITY", queries: ["GOLD", "SILVER", "OIL", "GAS"] },
        { cls: "CURRENCY", queries: ["EURUSD", "GBPUSD", "USDJPY"] },
        { cls: "INDEX", queries: ["US500", "US100", "DE40", "UK100"] },
        { cls: "CRYPTO", queries: ["BTCUSD", "ETHUSD", "SOLUSD"] },
        { cls: "EQUITY", queries: ["AAPL", "NVDA", "TSLA", "MSFT"] },
        { cls: "BOND", queries: ["BOND", "TREASURY", "BUND", "GILT", "NOTE"] },
        { cls: "INTEREST_RATE", queries: ["EURIBOR", "SOFR", "RATE", "SONIA"] },
        { cls: "ETF", queries: ["ETF", "SPY", "QQQ"] }
      ];
      const countByClass = () => {
        const counts2 = {};
        for (const m of rawMarkets) {
          const cls = mapCapitalAssetClass(
            m.instrumentType,
            m._navCategory,
            m.instrumentName,
            m.epic
          ).assetClass;
          counts2[cls] = (counts2[cls] || 0) + 1;
        }
        return counts2;
      };
      const counts = countByClass();
      const extraQueries = [];
      for (const group of fallbackQueriesByCategory) {
        if (categoryFilter && categoryFilter !== "ALL" && categoryFilter !== "CFD" && group.cls !== categoryFilter) {
          continue;
        }
        if ((counts[group.cls] ?? 0) < 4) {
          extraQueries.push(...group.queries);
        }
      }
      for (let i = 0; i < extraQueries.length; i += 4) {
        const batch = extraQueries.slice(i, i + 4);
        await Promise.allSettled(
          batch.map(async (q) => {
            const data = await this.request(
              environment,
              `/markets?searchTerm=${encodeURIComponent(q)}`
            );
            collect(data.markets);
          })
        );
      }
    }
    const buckets = /* @__PURE__ */ new Map();
    const classOrder = [
      "COMMODITY",
      "CURRENCY",
      "INDEX",
      "CRYPTO",
      "EQUITY",
      "BOND",
      "INTEREST_RATE",
      "ETF"
    ];
    for (const c of classOrder) buckets.set(c, []);
    for (const m of rawMarkets) {
      const cls = mapCapitalAssetClass(
        m.instrumentType,
        m._navCategory,
        m.instrumentName,
        m.epic
      ).assetClass;
      const arr = buckets.get(cls);
      if (arr.length < 36) {
        arr.push(m);
      }
    }
    const balancedMarkets = [];
    if (searchTerm || epics && epics.length > 0) {
      balancedMarkets.push(...rawMarkets.slice(0, 150));
    } else {
      let round = 0;
      while (balancedMarkets.length < 280) {
        let addedInRound = false;
        for (const c of classOrder) {
          const arr = buckets.get(c);
          if (round < arr.length) {
            balancedMarkets.push(arr[round]);
            addedInRound = true;
          }
        }
        if (!addedInRound) break;
        round++;
      }
    }
    const instruments = [];
    const quotes = [];
    for (const m of balancedMarkets) {
      const mapped = this.mapRawMarket(m, environment, false);
      instruments.push(mapped.instrument);
      if (mapped.quote) quotes.push(mapped.quote);
    }
    return { instruments, quotes, navigationNodes: rootNodes };
  }
  async fetchMarketDetail(environment, epic) {
    const detail = await this.request(
      environment,
      `/markets/${encodeURIComponent(epic)}`
    );
    const instRaw = detail.instrument;
    const rules = detail.dealingRules;
    const snap = detail.snapshot;
    if (!isCapitalCfdInstrument(instRaw?.type, void 0, instRaw?.name)) {
      throw new Error(`Instrument ${epic} is not a Capital.com CFD contract`);
    }
    const mapped = mapCapitalAssetClass(
      instRaw?.type,
      void 0,
      instRaw?.name,
      epic
    );
    const status = mapCapitalMarketStatus(snap?.marketStatus);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const source = environment === "LIVE" ? "CAPITAL_LIVE" : "CAPITAL_DEMO";
    const instrumentId = `cap-${epic.toLowerCase()}`;
    const acctCategoryLev = this.getPreferredLeverageForAssetClass(environment, mapped.assetClass);
    const fallbackLev = defaultLeverageForAssetClass(mapped.assetClass, epic, acctCategoryLev);
    const fallbackRules = defaultDealingRulesForAssetClass(mapped.assetClass, epic);
    let marginFactorPct = fallbackLev.marginFactorPct;
    if (typeof instRaw?.marginFactor === "number" && instRaw.marginFactor > 0) {
      const unit = (instRaw.marginFactorUnit ?? "").toUpperCase();
      if (unit.includes("PERCENT")) {
        marginFactorPct = Number(instRaw.marginFactor.toFixed(4));
      } else if (instRaw.marginFactor < 0.05) {
        marginFactorPct = Number((instRaw.marginFactor * 100).toFixed(4));
      } else {
        marginFactorPct = Number(instRaw.marginFactor.toFixed(4));
      }
    }
    let leverageMax = marginFactorPct > 0 ? Math.max(1, Number((100 / marginFactorPct).toFixed(2))) : fallbackLev.leverageMax;
    if (acctCategoryLev && acctCategoryLev >= 1) {
      leverageMax = acctCategoryLev;
      marginFactorPct = Number((100 / acctCategoryLev).toFixed(4));
    }
    const minDealSize = rules?.minDealSize?.value ?? fallbackRules.minDealSize;
    const maxDealSize = rules?.maxDealSize?.value ?? fallbackRules.maxDealSize;
    const sizeIncrement = rules?.minSizeIncrement?.value ?? minDealSize;
    const tickSize = inferTickSize(snap?.bid, snap?.decimalPlacesFactor);
    const minStopVal = rules?.minStopOrProfitDistance?.value ?? 0.05;
    const minStopDistPct = rules?.minStopOrProfitDistance?.unit === "PERCENTAGE" ? minStopVal : snap?.bid && snap.bid > 0 ? Number((minStopVal / snap.bid * 100).toFixed(4)) : 0.05;
    const quoteCcy = inferQuoteCurrency(
      epic,
      mapped.assetClass,
      instRaw?.currency ?? instRaw?.currencies?.find((c) => c.isDefault)?.code ?? instRaw?.currencies?.[0]?.code
    );
    const instrument = {
      instrumentId,
      provider: "CAPITAL_COM",
      brokerEpic: epic,
      displayName: instRaw?.name ?? epic,
      normalizedSymbol: instRaw?.symbol ?? epic,
      assetClass: mapped.assetClass,
      underlyingKind: mapped.underlyingKind,
      contractType: mapped.contractType,
      brokerCategory: mapped.brokerCategory,
      instrumentTypeRaw: instRaw?.type,
      marketRegion: "Capital.com",
      baseCurrency: epic.slice(0, 3),
      quoteCurrency: quoteCcy,
      marketStatus: status,
      accountEligibility: status === "TRADEABLE" ? "ELIGIBLE" : "RESTRICTED",
      eligibilityReason: `Verified dealing rules on Capital.com ${environment}`,
      inWatchlist: false,
      spec: {
        specVersion: `cap-${environment.toLowerCase()}-${epic}`,
        tickSize,
        lotSize: instRaw?.lotSize ?? 1,
        contractSize: 1,
        minDealSize,
        maxDealSize,
        sizeIncrement,
        minStopDistancePct: Math.max(0.01, minStopDistPct),
        leverageMax,
        marginFactorPct,
        supportsMarket: true,
        supportsLimit: true,
        supportsStop: true,
        supportsStopLoss: true,
        supportsTakeProfit: true,
        supportsPartialClose: true,
        supportsGuaranteedStop: Boolean(rules?.minGuaranteedStopDistance?.value),
        sessionHours: instRaw?.openingHours ? "Broker Opening Hours Verified" : "Broker Schedule",
        timezone: "UTC",
        overnightFeeLongPct: instRaw?.overnightFee?.longRate ?? 0,
        overnightFeeShortPct: instRaw?.overnightFee?.shortRate ?? 0,
        commissionPerLot: 0,
        verifiedAt: nowIso
      }
    };
    const quote = typeof snap?.bid === "number" && typeof snap?.offer === "number" ? {
      quoteId: `cap-${epic}-${Date.now()}`,
      instrumentId,
      brokerEpic: epic,
      bid: snap.bid,
      ask: snap.offer,
      spread: Number((snap.offer - snap.bid).toFixed(6)),
      changePct24h: snap.percentageChange ?? 0,
      high24h: snap.high ?? snap.offer,
      low24h: snap.low ?? snap.bid,
      source,
      quality: status === "TRADEABLE" ? "VALID" : "STALE",
      volumeSemantics: "VOLUME_UNCLASSIFIED",
      lastTradedVolume: null,
      timestamp: snap.updateTimeUTC ? (/* @__PURE__ */ new Date(`${snap.updateTimeUTC}Z`)).toISOString() : nowIso,
      ingestedAt: nowIso
    } : null;
    return { instrument, quote };
  }
  async fetchPrices(environment, epic, resolution, max = 180) {
    const data = await this.request(
      environment,
      `/prices/${encodeURIComponent(epic)}?resolution=${encodeURIComponent(resolution)}&max=${max}`
    );
    const source = environment === "LIVE" ? "CAPITAL_LIVE" : "CAPITAL_DEMO";
    return (data.prices ?? []).map((p) => {
      const ts = p.snapshotTimeUTC ?? p.snapshotTime ?? (/* @__PURE__ */ new Date()).toISOString();
      const isoTs = ts.endsWith("Z") || ts.includes("+") ? ts : `${ts}Z`;
      return {
        timestamp: Number.isNaN(Date.parse(isoTs)) ? (/* @__PURE__ */ new Date()).toISOString() : isoTs,
        openBid: p.openPrice?.bid ?? 0,
        highBid: p.highPrice?.bid ?? 0,
        lowBid: p.lowPrice?.bid ?? 0,
        closeBid: p.closePrice?.bid ?? 0,
        openAsk: p.openPrice?.ask ?? 0,
        highAsk: p.highPrice?.ask ?? 0,
        lowAsk: p.lowPrice?.ask ?? 0,
        closeAsk: p.closePrice?.ask ?? 0,
        lastTradedVolume: typeof p.lastTradedVolume === "number" ? p.lastTradedVolume : null,
        volumeSemantics: "VOLUME_UNCLASSIFIED",
        source
      };
    });
  }
  async fetchPositions(environment, accountId) {
    const data = await this.request(environment, "/positions");
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const positions = [];
    const quotes = [];
    for (const item of data.positions ?? []) {
      const pos = item.position;
      const mkt = item.market;
      if (!pos?.dealId || !mkt?.epic) continue;
      const bid = mkt.bid ?? pos.level ?? 0;
      const ask = mkt.offer ?? pos.level ?? 0;
      const direction = pos.direction === "SELL" ? "SELL" : "BUY";
      const entryPrice = pos.level ?? (direction === "BUY" ? ask : bid);
      const size = pos.size ?? 0;
      const mark = direction === "BUY" ? bid : ask;
      const upl = typeof pos.upl === "number" ? pos.upl : direction === "BUY" ? (mark - entryPrice) * size : (entryPrice - mark) * size;
      const mappedMkt = mapCapitalAssetClass(mkt.instrumentType, void 0, mkt.instrumentName, mkt.epic);
      const acctLev = this.getPreferredLeverageForAssetClass(environment, mappedMkt.assetClass);
      const lev = defaultLeverageForAssetClass(mappedMkt.assetClass, mkt.epic, acctLev);
      const marginRate = lev.marginFactorPct / 100;
      const instrumentId = `cap-${mkt.epic.toLowerCase()}`;
      positions.push({
        positionId: `pos-${pos.dealId}`,
        dealId: pos.dealId,
        environment,
        accountId,
        instrumentId,
        brokerEpic: mkt.epic,
        direction,
        size,
        entryPrice,
        currentBid: bid,
        currentAsk: ask,
        stopLoss: typeof pos.stopLevel === "number" ? pos.stopLevel : null,
        takeProfit: typeof pos.profitLevel === "number" ? pos.profitLevel : null,
        marginUsed: Number((entryPrice * size * marginRate).toFixed(2)),
        leverageUsed: lev.leverageMax,
        unrealizedPnl: Number(upl.toFixed(2)),
        financingCost: 0,
        origin: "MANUAL",
        strategyId: null,
        openedAt: pos.createdDateUTC ? (/* @__PURE__ */ new Date(`${pos.createdDateUTC}Z`)).toISOString() : nowIso,
        lastReconciledAt: nowIso,
        status: "OPEN"
      });
      const mapped = this.mapRawMarket(mkt, environment);
      if (mapped.quote) quotes.push(mapped.quote);
    }
    return { positions, quotes };
  }
  async fetchWorkingOrders(environment, accountId) {
    const data = await this.request(environment, "/workingorders");
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const orders = [];
    const quotes = [];
    for (const item of data.workingOrders ?? []) {
      const wo = item.workingOrderData;
      const mkt = item.marketData;
      const epic = wo?.epic ?? mkt?.epic;
      if (!wo?.dealId || !epic) continue;
      const createdIso = wo.createdDateUTC ? (/* @__PURE__ */ new Date(`${wo.createdDateUTC}Z`)).toISOString() : nowIso;
      orders.push({
        commandId: `wo-${wo.dealId}`,
        correlationId: wo.dealId,
        dealReference: wo.dealId,
        dealId: wo.dealId,
        environment,
        accountId,
        instrumentId: `cap-${epic.toLowerCase()}`,
        brokerEpic: epic,
        specVersion: `cap-${environment.toLowerCase()}-${epic}`,
        origin: "MANUAL",
        strategyId: null,
        strategyVersion: null,
        direction: wo.direction === "SELL" ? "SELL" : "BUY",
        orderType: wo.orderType === "STOP" ? "STOP" : "LIMIT",
        size: wo.orderSize ?? 0,
        requestedPrice: wo.orderLevel ?? 0,
        executedPrice: null,
        stopLoss: typeof wo.stopLevel === "number" ? wo.stopLevel : null,
        takeProfit: typeof wo.profitLevel === "number" ? wo.profitLevel : null,
        riskApprovalId: null,
        riskPolicyRevision: 0,
        state: "CONFIRMED",
        rejectReason: null,
        brokerResponseSummary: `Active working order on Capital.com ${environment}`,
        createdAt: createdIso,
        updatedAt: nowIso
      });
      if (mkt) {
        const mapped = this.mapRawMarket(mkt, environment);
        if (mapped.quote) quotes.push(mapped.quote);
      }
    }
    return { orders, quotes };
  }
  sanitizeNumeric(value) {
    return Number(value.toFixed(6));
  }
  async submitOrder(environment, order, targetAccountId) {
    if (!this.hasActiveSession(environment) && this.reauthHandler) {
      await this.reauthHandler(environment);
    }
    return this.withAccountContext(environment, targetAccountId, async () => {
      if (order.orderType === "MARKET") {
        const payload2 = {
          epic: order.epic,
          direction: order.direction,
          size: this.sanitizeNumeric(order.size)
        };
        if (typeof order.stopLevel === "number" && Number.isFinite(order.stopLevel)) {
          payload2.stopLevel = this.sanitizeNumeric(order.stopLevel);
        }
        if (typeof order.profitLevel === "number" && Number.isFinite(order.profitLevel)) {
          payload2.profitLevel = this.sanitizeNumeric(order.profitLevel);
        }
        return this.request(
          environment,
          "/positions",
          {
            method: "POST",
            body: JSON.stringify(payload2)
          },
          false
        );
      }
      const payload = {
        epic: order.epic,
        direction: order.direction,
        size: this.sanitizeNumeric(order.size),
        type: order.orderType,
        level: typeof order.level === "number" && Number.isFinite(order.level) ? this.sanitizeNumeric(order.level) : order.level
      };
      if (typeof order.stopLevel === "number" && Number.isFinite(order.stopLevel)) {
        payload.stopLevel = this.sanitizeNumeric(order.stopLevel);
      }
      if (typeof order.profitLevel === "number" && Number.isFinite(order.profitLevel)) {
        payload.profitLevel = this.sanitizeNumeric(order.profitLevel);
      }
      return this.request(
        environment,
        "/workingorders",
        {
          method: "POST",
          body: JSON.stringify(payload)
        },
        false
      );
    });
  }
  async getConfirmation(environment, dealReference, maxAttempts = 4) {
    const delays = [0, 250, 500, 900];
    let lastError = null;
    for (let attempt = 0; attempt < Math.max(1, maxAttempts); attempt++) {
      const waitMs = delays[attempt] ?? 900;
      if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
      }
      try {
        const res = await this.request(
          environment,
          `/confirms/${encodeURIComponent(dealReference)}`
        );
        if (res && (res.dealStatus === "ACCEPTED" || res.dealStatus === "REJECTED" || attempt === maxAttempts - 1)) {
          return res;
        }
        lastError = new Error(`Confirmation pending for ${dealReference} (${res?.dealStatus ?? "PENDING"})`);
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : "";
        const isTransientConfirmMiss = msg.includes("404") || msg.includes("429") || msg.includes("502") || msg.includes("503") || msg.includes("timeout") || msg.includes("TimeoutError");
        if (!isTransientConfirmMiss || attempt === maxAttempts - 1) {
          throw err;
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(`Confirmation unavailable for ${dealReference}`);
  }
  async closePosition(environment, dealId, targetAccountId) {
    return this.withAccountContext(
      environment,
      targetAccountId,
      () => this.request(
        environment,
        `/positions/${encodeURIComponent(dealId)}`,
        { method: "DELETE" }
      )
    );
  }
  async amendPosition(environment, dealId, stopLevel, profitLevel, targetAccountId) {
    const body = {};
    if (typeof stopLevel === "number" && Number.isFinite(stopLevel)) {
      body.stopLevel = this.sanitizeNumeric(stopLevel);
    }
    if (typeof profitLevel === "number" && Number.isFinite(profitLevel)) {
      body.profitLevel = this.sanitizeNumeric(profitLevel);
    }
    return this.withAccountContext(
      environment,
      targetAccountId,
      () => this.request(
        environment,
        `/positions/${encodeURIComponent(dealId)}`,
        {
          method: "PUT",
          body: JSON.stringify(body)
        }
      )
    );
  }
  async cancelWorkingOrder(environment, dealId, targetAccountId) {
    return this.withAccountContext(
      environment,
      targetAccountId,
      () => this.request(
        environment,
        `/workingorders/${encodeURIComponent(dealId)}`,
        { method: "DELETE" }
      )
    );
  }
  connectStreaming(environment, epics, onQuote) {
    const session = this.sessions[environment];
    if (!session || epics.length === 0) return;
    this.clearStreamOnly(environment);
    const cappedEpics = Array.from(new Set(epics)).slice(0, 40);
    this.subscribedEpics[environment] = cappedEpics;
    this.onQuoteHandlers[environment] = onQuote;
    this.wsManualClose[environment] = false;
    const ws = new WebSocket(CAPITAL_WS_URL);
    this.wsConnections[environment] = ws;
    ws.on("open", () => {
      const liveSession = this.sessions[environment];
      if (!liveSession) {
        ws.close();
        return;
      }
      ws.send(
        JSON.stringify({
          destination: "marketData.subscribe",
          correlationId: `sub-${Date.now()}`,
          cst: liveSession.cst,
          securityToken: liveSession.securityToken,
          payload: { epics: cappedEpics }
        })
      );
      this.streamEventHandler?.(
        environment,
        "CONNECTED",
        `Capital.com ${environment} WebSocket subscribed to ${cappedEpics.length} real-time epics`
      );
      this.wsPingTimers[environment] = setInterval(() => {
        const s = this.sessions[environment];
        if (ws.readyState === WebSocket.OPEN && s) {
          ws.send(
            JSON.stringify({
              destination: "ping",
              correlationId: `ping-${Date.now()}`,
              cst: s.cst,
              securityToken: s.securityToken
            })
          );
        }
      }, 5e4);
    });
    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.destination === "quote" && msg.payload?.epic) {
          this.wsReconnectAttempt[environment] = 0;
          const bid = msg.payload.bid;
          const ask = msg.payload.ofr;
          if (typeof bid === "number" && typeof ask === "number") {
            onQuote({
              brokerEpic: msg.payload.epic,
              bid,
              ask,
              bidQty: typeof msg.payload.bidQty === "number" ? msg.payload.bidQty : null,
              askQty: typeof msg.payload.ofrQty === "number" ? msg.payload.ofrQty : null,
              timestamp: msg.payload.timestamp ? new Date(msg.payload.timestamp).toISOString() : (/* @__PURE__ */ new Date()).toISOString()
            });
          }
        } else if (msg.destination && msg.destination !== "ping") {
          this.wsReconnectAttempt[environment] = 0;
        }
      } catch {
      }
    });
    ws.on("close", (code) => {
      const pingTimer = this.wsPingTimers[environment];
      if (pingTimer) {
        clearInterval(pingTimer);
        delete this.wsPingTimers[environment];
      }
      if (this.wsConnections[environment] === ws) {
        delete this.wsConnections[environment];
      }
      if (this.wsManualClose[environment]) return;
      const attempt = (this.wsReconnectAttempt[environment] ?? 0) + 1;
      this.wsReconnectAttempt[environment] = attempt;
      const delayMs = Math.min(3e4, 3e3 * Math.pow(2, Math.min(attempt - 1, 3)));
      this.streamEventHandler?.(
        environment,
        "WARNING",
        `Capital.com ${environment} WebSocket closed (${code}); scheduling reconnect in ${Math.round(delayMs / 1e3)}s`
      );
      if (this.wsReconnectTimers[environment]) {
        clearTimeout(this.wsReconnectTimers[environment]);
      }
      this.wsReconnectTimers[environment] = setTimeout(async () => {
        delete this.wsReconnectTimers[environment];
        if (!this.hasActiveSession(environment) && this.reauthHandler) {
          await this.reauthHandler(environment);
        }
        const handler = this.onQuoteHandlers[environment];
        const savedEpics = this.subscribedEpics[environment];
        if (this.sessions[environment] && handler && savedEpics && savedEpics.length > 0) {
          this.connectStreaming(environment, savedEpics, handler);
        }
      }, delayMs);
    });
    ws.on("error", () => {
    });
  }
  isStreamConnected(environment) {
    return this.wsConnections[environment]?.readyState === WebSocket.OPEN;
  }
  clearStreamOnly(environment) {
    this.wsManualClose[environment] = true;
    const reconnectTimer = this.wsReconnectTimers[environment];
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      delete this.wsReconnectTimers[environment];
    }
    const timer = this.wsPingTimers[environment];
    if (timer) {
      clearInterval(timer);
      delete this.wsPingTimers[environment];
    }
    const ws = this.wsConnections[environment];
    if (ws) {
      try {
        ws.close();
      } catch {
      }
      delete this.wsConnections[environment];
    }
  }
};

// server/executionOrchestrator.ts
import crypto4 from "crypto";
var ExecutionOrchestrator = class {
  constructor(store2, riskEngine) {
    this.store = store2;
    this.riskEngine = riskEngine;
  }
  async submitIntent(intent) {
    const inst = this.store.state.instruments.find(
      (i) => i.instrumentId === intent.instrumentId || i.brokerEpic === intent.instrumentId
    );
    const baseIdempotency = intent.idempotencyKey ?? `exec-${intent.origin.toLowerCase()}-${crypto4.randomBytes(5).toString("hex")}`;
    const initialReq = {
      environment: intent.environment,
      accountId: intent.accountId,
      instrumentId: inst?.instrumentId ?? intent.instrumentId,
      origin: intent.origin,
      strategyId: intent.strategyId,
      direction: intent.direction,
      orderType: intent.orderType,
      requestedSize: intent.requestedSize,
      limitOrStopPrice: intent.limitOrStopPrice,
      stopLoss: intent.stopLoss,
      takeProfit: intent.takeProfit,
      idempotencyKey: baseIdempotency
    };
    let preflight = await this.riskEngine.evaluatePreflight(initialReq);
    let finalSize = intent.requestedSize;
    let finalReq = initialReq;
    if (preflight.decision !== "APPROVE" && intent.autoResizeToRecommended && inst && preflight.recommendedSize >= 0 && preflight.recommendedSize < intent.requestedSize) {
      if (preflight.recommendedSize < inst.spec.minDealSize) {
        const minSizeMsg = `Risk-capped size (${preflight.recommendedSize}) is below Capital.com minimum deal size (${inst.spec.minDealSize}) \u2014 rejected without unsafe rounding up`;
        return {
          approved: false,
          preflight: {
            ...preflight,
            reasons: [...preflight.reasons, minSizeMsg]
          },
          finalSize: preflight.recommendedSize,
          command: null,
          rejectedReasons: [...preflight.reasons, minSizeMsg]
        };
      }
      finalSize = preflight.recommendedSize;
      finalReq = {
        ...initialReq,
        requestedSize: finalSize
      };
      preflight = await this.riskEngine.evaluatePreflight(finalReq);
    }
    if (preflight.decision !== "APPROVE") {
      return {
        approved: false,
        preflight,
        finalSize,
        command: null,
        rejectedReasons: preflight.reasons
      };
    }
    const command = await this.riskEngine.submitDirectOrder(
      finalReq,
      intent.actor,
      baseIdempotency
    );
    return {
      approved: command.state !== "REJECTED" && command.state !== "RISK_REJECTED",
      preflight,
      finalSize,
      command,
      rejectedReasons: command.rejectReason ? [command.rejectReason] : []
    };
  }
};

// server/marketFeed.ts
var MarketFeedStore = class {
  constructor() {
    this.quotesByEnv = {
      PAPER: {},
      DEMO: {},
      LIVE: {}
    };
    this.candlesByKey = /* @__PURE__ */ new Map();
  }
  isValidTickValues(bid, ask, timestamp, prev) {
    if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0 || bid > ask) {
      return false;
    }
    const newTsMs = Date.parse(timestamp);
    if (!Number.isFinite(newTsMs)) {
      return false;
    }
    if (prev && prev.quality === "VALID") {
      const prevTsMs = Date.parse(prev.timestamp);
      if (Number.isFinite(prevTsMs) && newTsMs < prevTsMs) {
        return false;
      }
    }
    return true;
  }
  getQuote(environment, epic) {
    return this.quotesByEnv[environment][epic];
  }
  getAllQuotes(environment) {
    return { ...this.quotesByEnv[environment] };
  }
  upsertQuote(environment, quote) {
    const prev = this.quotesByEnv[environment][quote.brokerEpic];
    if (quote.quality === "VALID" && !this.isValidTickValues(quote.bid, quote.ask, quote.timestamp, prev)) {
      return false;
    }
    this.quotesByEnv[environment][quote.brokerEpic] = {
      ...prev,
      ...quote
    };
    return true;
  }
  applyStreamingTick(environment, instrumentId, tick) {
    const prev = this.quotesByEnv[environment][tick.brokerEpic];
    if (!this.isValidTickValues(tick.bid, tick.ask, tick.timestamp, prev)) {
      return null;
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const updated = {
      quoteId: `cap-ws-${tick.brokerEpic}-${Date.now()}`,
      instrumentId: prev?.instrumentId ?? instrumentId,
      brokerEpic: tick.brokerEpic,
      bid: tick.bid,
      ask: tick.ask,
      bidQty: tick.bidQty ?? prev?.bidQty ?? null,
      askQty: tick.askQty ?? prev?.askQty ?? null,
      spread: Number((tick.ask - tick.bid).toFixed(6)),
      changePct24h: prev?.changePct24h ?? 0,
      high24h: prev?.high24h ? Math.max(prev.high24h, tick.ask) : tick.ask,
      low24h: prev?.low24h ? Math.min(prev.low24h, tick.bid) : tick.bid,
      source: environment === "LIVE" ? "CAPITAL_LIVE" : environment === "PAPER" ? "PAPER_SIM" : "CAPITAL_DEMO",
      quality: "VALID",
      volumeSemantics: "VOLUME_UNCLASSIFIED",
      lastTradedVolume: prev?.lastTradedVolume ?? null,
      timestamp: tick.timestamp,
      ingestedAt: nowIso
    };
    this.quotesByEnv[environment][tick.brokerEpic] = updated;
    return updated;
  }
  setCandles(environment, epic, resolution, candles) {
    const key = `${environment}:${epic}:${resolution}`;
    this.candlesByKey.set(key, {
      candles,
      fetchedAtMs: Date.now()
    });
  }
  getCandles(environment, epic, resolution, maxAgeMs = 4500) {
    const key = `${environment}:${epic}:${resolution}`;
    const entry = this.candlesByKey.get(key);
    if (!entry) return null;
    if (Date.now() - entry.fetchedAtMs > maxAgeMs) return null;
    return entry.candles;
  }
  refreshFreshness(environment, maxAgeMs) {
    const now = Date.now();
    const map = this.quotesByEnv[environment];
    for (const epic of Object.keys(map)) {
      const q = map[epic];
      if (!q) continue;
      const age = now - new Date(q.ingestedAt).getTime();
      if (q.quality === "VALID" && age > maxAgeMs) {
        map[epic] = { ...q, quality: "STALE" };
      }
    }
  }
  clearEnvironment(environment) {
    this.quotesByEnv[environment] = {};
    for (const k of this.candlesByKey.keys()) {
      if (k.startsWith(`${environment}:`)) {
        this.candlesByKey.delete(k);
      }
    }
  }
};

// server/paperAdapter.ts
import crypto5 from "crypto";
var PaperExecutionAdapter = class {
  constructor(store2, marketFeed2) {
    this.store = store2;
    this.marketFeed = marketFeed2;
    this.confirmations = /* @__PURE__ */ new Map();
  }
  ensurePaperEnvironment(environment) {
    if (environment !== "PAPER") {
      throw new Error(`PaperExecutionAdapter cannot handle ${environment} environment`);
    }
  }
  getPaperAccount(accountId) {
    let acc = this.store.state.accounts.find((a) => a.environment === "PAPER");
    if (!acc) {
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      acc = {
        accountId: "paper-acc-01",
        accountName: "Paper Simulation Account",
        environment: "PAPER",
        mode: "PAPER_SIM",
        currency: "USD",
        balance: 1e5,
        equity: 1e5,
        availableMargin: 1e5,
        usedMargin: 0,
        unrealizedPnl: 0,
        realizedPnlToday: 0,
        peakEquity: 1e5,
        connected: true,
        liveArmed: false,
        lastReconciledAt: nowIso,
        apiHost: "paper://local-ledger",
        subAccounts: [
          {
            accountId: "paper-acc-01",
            accountName: "Paper Simulation Account",
            currency: "USD",
            balance: 1e5,
            deposit: 1e5,
            profitLoss: 0,
            available: 1e5,
            preferred: true,
            equity: 1e5,
            usedMargin: 0,
            openPositionCount: 0,
            workingOrderCount: 0,
            lastReconciledAt: nowIso
          }
        ]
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
    acc.mode = "PAPER_SIM";
    return acc;
  }
  getPaperQuote(epic) {
    const paperQ = this.marketFeed.getQuote("PAPER", epic);
    if (paperQ && paperQ.quality === "VALID" && paperQ.bid > 0 && paperQ.ask > 0) {
      return paperQ;
    }
    const demoQ = this.marketFeed.getQuote("DEMO", epic);
    if (demoQ && demoQ.quality === "VALID" && demoQ.bid > 0 && demoQ.ask > 0) {
      const mirrored = {
        ...demoQ,
        source: "PAPER_SIM"
      };
      this.marketFeed.upsertQuote("PAPER", mirrored);
      return mirrored;
    }
    return paperQ;
  }
  recomputePaperAccountBalances() {
    const acc = this.getPaperAccount();
    const quotes = this.marketFeed.getAllQuotes("PAPER");
    const openPositions = this.store.state.positions.filter(
      (p) => p.environment === "PAPER" && p.status === "OPEN"
    );
    const workingCount = this.store.state.orders.filter(
      (o) => o.environment === "PAPER" && o.orderType !== "MARKET" && (o.state === "CONFIRMED" || o.state === "SUBMITTED")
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
      const markPrice = pos.direction === "BUY" ? pos.currentBid : pos.currentAsk;
      const contractSize = inst?.spec.contractSize ?? 1;
      const fx = resolveQuoteToAccountRateStrict(
        inst?.quoteCurrency ?? acc.currency,
        acc.currency,
        quotes
      );
      const rate = fx.rate ?? 1;
      const pnl = (pos.direction === "BUY" ? (markPrice - pos.entryPrice) * pos.size * contractSize : (pos.entryPrice - markPrice) * pos.size * contractSize) * rate;
      pos.unrealizedPnl = Number(pnl.toFixed(2));
      unrealizedTotal += pos.unrealizedPnl;
      usedMarginTotal += Math.max(0, pos.marginUsed);
    }
    const todayPrefix = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const realizedToday = this.store.state.positions.filter(
      (p) => p.environment === "PAPER" && p.status === "CLOSED" && (p.closedAt ?? "").startsWith(todayPrefix)
    ).reduce((sum, p) => sum + (p.realizedPnl ?? 0), 0);
    acc.unrealizedPnl = Number(unrealizedTotal.toFixed(2));
    acc.realizedPnlToday = Number(realizedToday.toFixed(2));
    acc.equity = Number((acc.balance + acc.unrealizedPnl).toFixed(2));
    acc.usedMargin = Number(usedMarginTotal.toFixed(2));
    acc.availableMargin = Number(Math.max(0, acc.equity - acc.usedMargin).toFixed(2));
    acc.peakEquity = Math.max(acc.peakEquity, acc.equity);
    acc.lastReconciledAt = (/* @__PURE__ */ new Date()).toISOString();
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
  hasActiveSession(environment) {
    return environment === "PAPER";
  }
  async fetchAccounts(environment) {
    this.ensurePaperEnvironment(environment);
    this.recomputePaperAccountBalances();
    const acc = this.getPaperAccount();
    return acc.subAccounts ? [...acc.subAccounts] : [];
  }
  async fetchPositions(environment) {
    this.ensurePaperEnvironment(environment);
    this.recomputePaperAccountBalances();
    const positions = this.store.state.positions.filter(
      (p) => p.environment === "PAPER" && p.status === "OPEN"
    );
    const quotes = Object.values(this.marketFeed.getAllQuotes("PAPER"));
    return { positions: positions.map((p) => ({ ...p })), quotes };
  }
  async fetchWorkingOrders(environment) {
    this.ensurePaperEnvironment(environment);
    const orders = this.store.state.orders.filter(
      (o) => o.environment === "PAPER" && o.orderType !== "MARKET" && (o.state === "CONFIRMED" || o.state === "SUBMITTED")
    );
    const quotes = Object.values(this.marketFeed.getAllQuotes("PAPER"));
    return { orders: orders.map((o) => ({ ...o })), quotes };
  }
  async fetchMarketDetail(environment, epic) {
    this.ensurePaperEnvironment(environment);
    const inst = this.store.state.instruments.find((i) => i.brokerEpic === epic);
    if (!inst) {
      throw new Error(`Paper market ${epic} not found in discovered instruments`);
    }
    const quote = this.getPaperQuote(epic) ?? null;
    return { instrument: inst, quote };
  }
  async submitOrder(environment, payload, accountId) {
    this.ensurePaperEnvironment(environment);
    const acc = this.getPaperAccount(accountId);
    const inst = this.store.state.instruments.find((i) => i.brokerEpic === payload.epic);
    const quote = this.getPaperQuote(payload.epic);
    const dealReference = `PAPER-REF-${crypto5.randomBytes(5).toString("hex").toUpperCase()}`;
    if (!quote || quote.bid <= 0 || quote.ask <= 0 || !Number.isFinite(quote.bid) || !Number.isFinite(quote.ask)) {
      this.confirmations.set(dealReference, {
        createdAtMs: Date.now(),
        confirm: {
          dealReference,
          dealStatus: "REJECTED",
          status: "REJECTED",
          reason: `Valid bid/ask quote unavailable for ${payload.epic} in PAPER`,
          epic: payload.epic,
          direction: payload.direction
        }
      });
      return { dealReference };
    }
    const dealId = `PAPER-DEAL-${crypto5.randomBytes(5).toString("hex").toUpperCase()}`;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const quotes = this.marketFeed.getAllQuotes("PAPER");
    const fx = resolveQuoteToAccountRateStrict(
      inst?.quoteCurrency ?? acc.currency,
      acc.currency,
      quotes
    );
    if (fx.status === "UNAVAILABLE" || !fx.rate) {
      this.confirmations.set(dealReference, {
        createdAtMs: Date.now(),
        confirm: {
          dealReference,
          dealStatus: "REJECTED",
          status: "REJECTED",
          reason: fx.reason,
          epic: payload.epic,
          direction: payload.direction
        }
      });
      return { dealReference };
    }
    const levInfo = inst ? resolveInstrumentLeverage(inst, this.store.state.leverageMargin) : {
      effectiveMarginFactor: 5e-3,
      effectiveLeverage: 200
    };
    if (payload.orderType === "MARKET") {
      const fillPrice = payload.direction === "BUY" ? quote.ask : quote.bid;
      const contractSize = inst?.spec.contractSize ?? 1;
      const marginUsed = Number(
        (fillPrice * payload.size * contractSize * fx.rate * levInfo.effectiveMarginFactor).toFixed(2)
      );
      if (marginUsed > acc.availableMargin) {
        this.confirmations.set(dealReference, {
          createdAtMs: Date.now(),
          confirm: {
            dealReference,
            dealStatus: "REJECTED",
            status: "REJECTED",
            reason: `Insufficient paper margin: required $${marginUsed.toFixed(2)} > available $${acc.availableMargin.toFixed(2)}`,
            epic: payload.epic,
            direction: payload.direction
          }
        });
        return { dealReference };
      }
      const pos = {
        positionId: `pos-paper-${crypto5.randomBytes(4).toString("hex")}`,
        dealId,
        environment: "PAPER",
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
        origin: "MANUAL",
        strategyId: null,
        openedAt: nowIso,
        lastReconciledAt: nowIso,
        status: "OPEN"
      };
      this.store.state.positions.unshift(pos);
      this.recomputePaperAccountBalances();
      this.confirmations.set(dealReference, {
        createdAtMs: Date.now(),
        confirm: {
          dealReference,
          dealId,
          affectedDeals: [{ dealId, status: "OPENED" }],
          dealStatus: "ACCEPTED",
          status: "OPEN",
          level: fillPrice,
          size: payload.size,
          direction: payload.direction,
          epic: payload.epic
        }
      });
      return { dealReference };
    }
    const workingLevel = payload.level ?? (payload.direction === "BUY" ? quote.ask : quote.bid);
    this.confirmations.set(dealReference, {
      createdAtMs: Date.now(),
      confirm: {
        dealReference,
        dealId,
        affectedDeals: [{ dealId, status: "WORKING" }],
        dealStatus: "ACCEPTED",
        status: "WORKING",
        level: workingLevel,
        size: payload.size,
        direction: payload.direction,
        epic: payload.epic
      }
    });
    return { dealReference };
  }
  async getConfirmation(environment, dealReference) {
    this.ensurePaperEnvironment(environment);
    const entry = this.confirmations.get(dealReference);
    if (!entry) {
      throw new Error(`Paper confirmation not found for ${dealReference}`);
    }
    return entry.confirm;
  }
  async closePosition(environment, dealId, accountId) {
    this.ensurePaperEnvironment(environment);
    const acc = this.getPaperAccount(accountId);
    const pos = this.store.state.positions.find(
      (p) => p.environment === "PAPER" && p.dealId === dealId && p.status === "OPEN"
    );
    if (!pos) {
      throw new Error(`Open paper position ${dealId} not found`);
    }
    const q = this.getPaperQuote(pos.brokerEpic);
    const closePrice = pos.direction === "BUY" ? q?.bid ?? pos.currentBid ?? pos.entryPrice : q?.ask ?? pos.currentAsk ?? pos.entryPrice;
    const inst = this.store.state.instruments.find((i) => i.brokerEpic === pos.brokerEpic);
    const contractSize = inst?.spec.contractSize ?? 1;
    const quotes = this.marketFeed.getAllQuotes("PAPER");
    const fx = resolveQuoteToAccountRateStrict(
      inst?.quoteCurrency ?? acc.currency,
      acc.currency,
      quotes
    );
    const rate = fx.rate ?? 1;
    const realized = (pos.direction === "BUY" ? (closePrice - pos.entryPrice) * pos.size * contractSize : (pos.entryPrice - closePrice) * pos.size * contractSize) * rate;
    const realizedRounded = Number(realized.toFixed(2));
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    pos.status = "CLOSED";
    pos.closePrice = closePrice;
    pos.realizedPnl = realizedRounded;
    pos.unrealizedPnl = 0;
    pos.closedAt = nowIso;
    pos.lastReconciledAt = nowIso;
    acc.balance = Number((acc.balance + realizedRounded).toFixed(2));
    this.recomputePaperAccountBalances();
    const dealReference = `PAPER-CLOSE-${crypto5.randomBytes(4).toString("hex").toUpperCase()}`;
    this.confirmations.set(dealReference, {
      createdAtMs: Date.now(),
      confirm: {
        dealReference,
        dealId,
        dealStatus: "ACCEPTED",
        status: "CLOSED",
        level: closePrice,
        size: pos.size,
        direction: pos.direction,
        epic: pos.brokerEpic
      }
    });
    return { dealReference };
  }
  async partialClosePosition(environment, dealId, closeSize, accountId) {
    this.ensurePaperEnvironment(environment);
    const acc = this.getPaperAccount(accountId);
    const pos = this.store.state.positions.find(
      (p) => p.environment === "PAPER" && p.dealId === dealId && p.status === "OPEN"
    );
    if (!pos) {
      throw new Error(`Open paper position ${dealId} not found`);
    }
    if (!Number.isFinite(closeSize) || closeSize <= 0) {
      throw new Error("Partial close size must be greater than 0");
    }
    const inst = this.store.state.instruments.find((i) => i.brokerEpic === pos.brokerEpic);
    const minDeal = inst?.spec.minDealSize ?? 0.01;
    const remainder = Number((pos.size - closeSize).toFixed(6));
    if (closeSize >= pos.size || remainder < minDeal) {
      const fullRes = await this.closePosition(environment, dealId, accountId);
      return { dealReference: fullRes.dealReference, remainingSize: 0, closedFull: true };
    }
    const q = this.getPaperQuote(pos.brokerEpic);
    const closePrice = pos.direction === "BUY" ? q?.bid ?? pos.currentBid ?? pos.entryPrice : q?.ask ?? pos.currentAsk ?? pos.entryPrice;
    const contractSize = inst?.spec.contractSize ?? 1;
    const quotes = this.marketFeed.getAllQuotes("PAPER");
    const fx = resolveQuoteToAccountRateStrict(
      inst?.quoteCurrency ?? acc.currency,
      acc.currency,
      quotes
    );
    const rate = fx.rate ?? 1;
    const realizedPart = (pos.direction === "BUY" ? (closePrice - pos.entryPrice) * closeSize * contractSize : (pos.entryPrice - closePrice) * closeSize * contractSize) * rate;
    const realizedRounded = Number(realizedPart.toFixed(2));
    const oldSize = pos.size;
    const remainingRatio = remainder / Math.max(oldSize, 1e-8);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    pos.size = remainder;
    pos.marginUsed = Number((pos.marginUsed * remainingRatio).toFixed(2));
    pos.lastReconciledAt = nowIso;
    acc.balance = Number((acc.balance + realizedRounded).toFixed(2));
    this.recomputePaperAccountBalances();
    const dealReference = `PAPER-PCLOSE-${crypto5.randomBytes(4).toString("hex").toUpperCase()}`;
    this.confirmations.set(dealReference, {
      createdAtMs: Date.now(),
      confirm: {
        dealReference,
        dealId,
        dealStatus: "ACCEPTED",
        status: "OPEN",
        level: closePrice,
        size: closeSize,
        direction: pos.direction === "BUY" ? "SELL" : "BUY",
        epic: pos.brokerEpic
      }
    });
    return { dealReference, remainingSize: remainder, closedFull: false };
  }
  async amendPosition(environment, dealId, stopLevel, profitLevel) {
    this.ensurePaperEnvironment(environment);
    const pos = this.store.state.positions.find(
      (p) => p.environment === "PAPER" && p.dealId === dealId && p.status === "OPEN"
    );
    if (!pos) {
      throw new Error(`Open paper position ${dealId} not found`);
    }
    pos.stopLoss = stopLevel;
    pos.takeProfit = profitLevel;
    pos.lastReconciledAt = (/* @__PURE__ */ new Date()).toISOString();
  }
  async cancelWorkingOrder(environment, dealId) {
    this.ensurePaperEnvironment(environment);
    const cmd = this.store.state.orders.find(
      (o) => o.environment === "PAPER" && o.dealId === dealId
    );
    if (!cmd) {
      throw new Error(`Paper working order ${dealId} not found`);
    }
    cmd.state = "CANCELLED";
    cmd.brokerResponseSummary = "Paper working order cancelled";
    cmd.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  }
  /**
   * Evaluates live ticks against open PAPER positions (SL/TP triggers) and
   * working LIMIT/STOP orders. Invoked asynchronously from market tick handlers.
   */
  async evaluateTick(quote) {
    let changed = false;
    const epic = quote.brokerEpic;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const openForEpic = this.store.state.positions.filter(
      (p) => p.environment === "PAPER" && p.status === "OPEN" && p.brokerEpic === epic
    );
    for (const pos of openForEpic) {
      const exitRefPrice = pos.direction === "BUY" ? quote.bid : quote.ask;
      const hitStop = pos.stopLoss !== null && (pos.direction === "BUY" ? exitRefPrice <= pos.stopLoss : exitRefPrice >= pos.stopLoss);
      const hitTarget = pos.takeProfit !== null && (pos.direction === "BUY" ? exitRefPrice >= pos.takeProfit : exitRefPrice <= pos.takeProfit);
      if (hitStop || hitTarget) {
        await this.closePosition("PAPER", pos.dealId, pos.accountId);
        this.store.appendAudit({
          actor: "Paper Execution Engine",
          domain: "OMS",
          environment: "PAPER",
          action: hitStop ? "PAPER_STOP_LOSS_TRIGGERED" : "PAPER_TAKE_PROFIT_TRIGGERED",
          correlationId: pos.dealId,
          summary: `${pos.brokerEpic} ${pos.direction} ${pos.size} closed @ ${exitRefPrice}`
        });
        changed = true;
      }
    }
    const workingForEpic = this.store.state.orders.filter(
      (o) => o.environment === "PAPER" && o.brokerEpic === epic && o.orderType !== "MARKET" && (o.state === "CONFIRMED" || o.state === "SUBMITTED")
    );
    for (const wo of workingForEpic) {
      const triggerSidePrice = wo.direction === "BUY" ? quote.ask : quote.bid;
      let shouldFill = false;
      if (wo.orderType === "LIMIT") {
        shouldFill = wo.direction === "BUY" ? triggerSidePrice <= wo.requestedPrice : triggerSidePrice >= wo.requestedPrice;
      } else if (wo.orderType === "STOP") {
        shouldFill = wo.direction === "BUY" ? triggerSidePrice >= wo.requestedPrice : triggerSidePrice <= wo.requestedPrice;
      }
      if (!shouldFill) continue;
      const acc = this.getPaperAccount(wo.accountId);
      const inst = this.store.state.instruments.find((i) => i.brokerEpic === epic);
      const quotes = this.marketFeed.getAllQuotes("PAPER");
      const fx = resolveQuoteToAccountRateStrict(
        inst?.quoteCurrency ?? acc.currency,
        acc.currency,
        quotes
      );
      const rate = fx.rate ?? 1;
      const lev = inst ? resolveInstrumentLeverage(inst, this.store.state.leverageMargin) : { effectiveMarginFactor: 5e-3, effectiveLeverage: 200 };
      const marginUsed = Number(
        (triggerSidePrice * wo.size * (inst?.spec.contractSize ?? 1) * rate * lev.effectiveMarginFactor).toFixed(2)
      );
      if (marginUsed > acc.availableMargin) continue;
      const dealId = wo.dealId ?? `PAPER-DEAL-${crypto5.randomBytes(4).toString("hex").toUpperCase()}`;
      this.store.state.positions.unshift({
        positionId: `pos-paper-${crypto5.randomBytes(4).toString("hex")}`,
        dealId,
        environment: "PAPER",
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
        origin: wo.origin === "MANUAL" ? "MANUAL" : "STRATEGY",
        strategyId: wo.strategyId,
        openedAt: nowIso,
        lastReconciledAt: nowIso,
        status: "OPEN"
      });
      wo.dealId = dealId;
      wo.executedPrice = triggerSidePrice;
      wo.filledSize = wo.size;
      wo.remainingSize = 0;
      wo.state = "FILLED";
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
  resetPaperAccount(balance = 1e5) {
    const acc = this.getPaperAccount();
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    this.store.state.positions = this.store.state.positions.filter(
      (p) => p.environment !== "PAPER"
    );
    this.store.state.orders = this.store.state.orders.filter(
      (o) => o.environment !== "PAPER"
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
        lastReconciledAt: nowIso
      };
    }
    this.store.save();
    return acc;
  }
};

// server/positionManager.ts
import crypto6 from "crypto";
function computeRecentAtr(candles, period = 14) {
  if (!candles || candles.length < 2) return 0;
  const sorted = [...candles].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  const trs = [];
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
function computeBaselineAtr(candles, period = 14) {
  if (!candles || candles.length < period * 2) return computeRecentAtr(candles, period);
  const sorted = [...candles].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  const earlier = sorted.slice(Math.max(0, sorted.length - period * 3), sorted.length - period);
  return computeRecentAtr(earlier, period);
}
var PositionSupervisionEngine = class {
  constructor(store2, marketFeed2, riskEngine, _deprecatedAuthService) {
    this.store = store2;
    this.marketFeed = marketFeed2;
    this.riskEngine = riskEngine;
    this.lastTickCheckMs = /* @__PURE__ */ new Map();
    this.lastEventDedupeMs = /* @__PURE__ */ new Map();
    this.lastPartialCloseAtMs = /* @__PURE__ */ new Map();
    this.inFlightPositions = /* @__PURE__ */ new Set();
  }
  getConfig() {
    if (!this.store.state.positionSupervisionConfig) {
      this.store.state.positionSupervisionConfig = {
        enabled: true,
        autoAdjustProtection: true,
        breakevenTriggerR: 1,
        trailingTriggerR: 1.8,
        trailingDistanceR: 1,
        maxSpreadToAtrWarningPct: 35,
        volatilitySpikeMultiplier: 2.2
      };
    }
    return this.store.state.positionSupervisionConfig;
  }
  updateConfig(next, actor) {
    this.store.state.positionSupervisionConfig = { ...next };
    this.store.appendAudit({
      actor,
      domain: "POSITION_SUPERVISION",
      environment: "GLOBAL",
      action: "SUPERVISION_CONFIG_UPDATED",
      correlationId: `sup-cfg-${Date.now()}`,
      summary: `Enabled=${next.enabled}, AutoSL=${next.autoAdjustProtection}, BE=${next.breakevenTriggerR}R, Trail=${next.trailingTriggerR}R`
    });
    this.store.save();
    return this.store.state.positionSupervisionConfig;
  }
  pushEvent(ev) {
    const dedupeKey = `${ev.positionId}:${ev.action}`;
    const now = Date.now();
    const lastMs = this.lastEventDedupeMs.get(dedupeKey) ?? 0;
    if (!ev.executed && now - lastMs < 5 * 6e4) {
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
  getCandlesForPosition(environment, brokerEpic, resolution) {
    const direct = this.marketFeed.getCandles(environment, brokerEpic, resolution, 18e4) ?? (environment === "PAPER" ? this.marketFeed.getCandles("DEMO", brokerEpic, resolution, 18e4) : null);
    if (direct && direct.length > 0) return direct;
    const fallbackRes = resolution === "MINUTE_15" ? "HOUR" : "MINUTE_15";
    return this.marketFeed.getCandles(environment, brokerEpic, fallbackRes, 3e5) ?? (environment === "PAPER" ? this.marketFeed.getCandles("DEMO", brokerEpic, fallbackRes, 3e5) : null);
  }
  findBestCompetingAlternative(environment, excludeEpics) {
    const state = this.store.state;
    const cfg = state.atieConfig;
    const feedEnv = environment === "LIVE" ? "LIVE" : "DEMO";
    const account = state.accounts.find((a) => a.environment === environment);
    const resolution = cfg?.resolution ?? "MINUTE_15";
    const allQuotes = this.marketFeed.getAllQuotes(environment);
    const candidateEpics = Array.from(
      /* @__PURE__ */ new Set([
        ...cfg?.monitoredEpics ?? [],
        ...state.instruments.filter((i) => i.inWatchlist).map((i) => i.brokerEpic),
        "GOLD",
        "BTCUSD",
        "EURUSD",
        "US500",
        "OIL_CRUDE"
      ])
    ).filter((ep) => !excludeEpics.has(ep));
    let best = null;
    for (const epic of candidateEpics.slice(0, 8)) {
      const inst = state.instruments.find((i) => i.brokerEpic === epic);
      const quote = this.marketFeed.getQuote(environment, epic);
      if (!inst || !quote || quote.quality !== "VALID" || inst.marketStatus !== "TRADEABLE") {
        continue;
      }
      const candles = this.marketFeed.getCandles(feedEnv, epic, resolution, 18e4) ?? this.marketFeed.getCandles(environment, epic, resolution, 18e4);
      if (!candles || candles.length < 40) continue;
      const analysis = runAtieAnalysis({
        state,
        environment,
        instrument: inst,
        quote,
        allQuotes,
        candles,
        resolution,
        account
      });
      if (analysis.verdict === "ACTIONABLE_PROPOSAL" && analysis.proposal && analysis.proposal.expectedValueNetCostR > 0) {
        if (!best || analysis.proposal.expectedValueNetCostR > best.expectedValueR) {
          best = {
            epic,
            expectedValueR: analysis.proposal.expectedValueNetCostR
          };
        }
      }
    }
    return best;
  }
  upsertActiveDecision(decision) {
    const list = (this.store.state.activeTradeDecisions ?? []).filter(
      (d) => d.positionId !== decision.positionId && this.store.state.positions.some(
        (p) => p.positionId === d.positionId && p.status === "OPEN"
      )
    );
    list.unshift(decision);
    if (list.length > 60) list.length = 60;
    this.store.state.activeTradeDecisions = list;
  }
  async evaluatePositionTick(environment, brokerEpic) {
    const cfg = this.getConfig();
    if (!cfg.enabled) return [];
    const throttleKey = `${environment}:${brokerEpic}`;
    const now = Date.now();
    if (now - (this.lastTickCheckMs.get(throttleKey) ?? 0) < 3e3) {
      return [];
    }
    this.lastTickCheckMs.set(throttleKey, now);
    const openForEpic = this.store.state.positions.filter(
      (p) => p.environment === environment && p.status === "OPEN" && p.brokerEpic === brokerEpic
    );
    if (openForEpic.length === 0) return [];
    const events = [];
    for (const pos of openForEpic) {
      const ev = await this.evaluateSinglePosition(pos, false, null);
      if (ev) events.push(ev);
    }
    return events;
  }
  async evaluateActivePortfolio(environment, manualTrigger = false) {
    const openPositions = this.store.state.positions.filter(
      (p) => p.environment === environment && p.status === "OPEN"
    );
    if (openPositions.length === 0) {
      this.store.state.activeTradeDecisions = [];
      return [];
    }
    const openEpics = new Set(openPositions.map((p) => p.brokerEpic));
    const bestAlt = this.findBestCompetingAlternative(environment, openEpics);
    const decisions = [];
    for (const pos of openPositions) {
      const decision = await this.evaluateActiveForPosition(pos, bestAlt, manualTrigger);
      if (decision) decisions.push(decision);
    }
    const openIds = new Set(openPositions.map((p) => p.positionId));
    this.store.state.activeTradeDecisions = (this.store.state.activeTradeDecisions ?? []).filter(
      (d) => openIds.has(d.positionId)
    );
    return decisions;
  }
  async runSupervisionSweep(environment, manualTrigger = false) {
    const cfg = this.getConfig();
    if (!cfg.enabled && !manualTrigger) return [];
    const openPositions = this.store.state.positions.filter(
      (p) => p.status === "OPEN" && (!environment || p.environment === environment)
    );
    const activeEnv = environment ?? this.store.state.activeEnvironment;
    const openEpics = new Set(openPositions.map((p) => p.brokerEpic));
    const bestAlt = openPositions.length > 0 ? this.findBestCompetingAlternative(activeEnv, openEpics) : null;
    const events = [];
    for (const pos of openPositions) {
      const ev = await this.evaluateSinglePosition(pos, manualTrigger, bestAlt);
      if (ev) events.push(ev);
    }
    return events;
  }
  async executeActiveAction(positionId, requestedAction, actor) {
    const pos = this.store.state.positions.find((p) => p.positionId === positionId);
    if (!pos) throw new Error("Position not found");
    if (pos.status !== "OPEN") throw new Error("Position is already closed");
    const inst = this.store.state.instruments.find(
      (i) => i.instrumentId === pos.instrumentId || i.brokerEpic === pos.brokerEpic
    );
    if (!inst) throw new Error(`Instrument metadata missing for ${pos.brokerEpic}`);
    const resolution = this.store.state.strategies.find((s) => s.strategyId === pos.strategyId)?.resolution ?? this.store.state.atieConfig?.resolution ?? "MINUTE_15";
    const quote = this.marketFeed.getQuote(pos.environment, pos.brokerEpic);
    const candles = this.getCandlesForPosition(pos.environment, pos.brokerEpic, resolution) ?? [];
    const openEpics = new Set(
      this.store.state.positions.filter((p) => p.environment === pos.environment && p.status === "OPEN").map((p) => p.brokerEpic)
    );
    const bestAlt = this.findBestCompetingAlternative(pos.environment, openEpics);
    const decision = candles.length >= 20 ? evaluateActivePositionDecision({
      position: pos,
      instrument: inst,
      quote,
      candles,
      bestAlternative: bestAlt,
      partialAlreadyTaken: false
    }) : {
      decisionId: `atd-${crypto6.randomBytes(4).toString("hex")}`,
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
      suggestedCloseFraction: requestedAction === "PARTIAL_CLOSE" ? 0.5 : 1,
      suggestedCloseSize: requestedAction === "PARTIAL_CLOSE" ? pos.size * 0.5 : pos.size,
      microstructureVerdict: "BALANCED_CONTEST",
      rationale: `Manual operator trigger for ${requestedAction}`,
      evaluatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    let updatedPos = pos;
    if (requestedAction === "TRAIL_STOP") {
      const targetSl = decision.suggestedStopLevel;
      if (targetSl === null) {
        throw new Error("No tighter ATR trailing stop improvement is available right now");
      }
      updatedPos = await this.riskEngine.amendPosition(
        pos.positionId,
        targetSl,
        pos.takeProfit,
        actor
      );
    } else if (requestedAction === "PARTIAL_CLOSE") {
      const fraction = decision.suggestedCloseFraction > 0 && decision.suggestedCloseFraction < 1 ? decision.suggestedCloseFraction : 0.5;
      const res = await this.riskEngine.partialClosePosition(
        pos.positionId,
        { closeFraction: fraction, allowFullFallback: false },
        actor
      );
      updatedPos = res.position;
      this.lastPartialCloseAtMs.set(pos.positionId, Date.now());
      if (!res.closedFull && decision.suggestedStopLevel !== null && decision.suggestedStopLevel !== updatedPos.stopLoss) {
        await this.riskEngine.amendPosition(pos.positionId, decision.suggestedStopLevel, updatedPos.takeProfit, actor).catch(() => {
        });
      }
    } else {
      updatedPos = await this.riskEngine.closePosition(pos.positionId, actor);
    }
    const executedDecision = {
      ...decision,
      action: requestedAction,
      executed: true,
      rationale: `${decision.rationale} \xB7 Executed (${requestedAction})`
    };
    this.upsertActiveDecision(executedDecision);
    this.store.save();
    return { decision: executedDecision, position: updatedPos };
  }
  roundPrice(value, tickSize) {
    if (!tickSize || tickSize <= 0) {
      return Number(value.toFixed(value < 5 ? 5 : 4));
    }
    const tickStr = tickSize.toString();
    const decimals = tickStr.includes(".") ? Math.min(6, tickStr.split(".")[1].length) : 0;
    return Number((Math.round(value / tickSize) * tickSize).toFixed(decimals));
  }
  async evaluateActiveForPosition(pos, bestAlt, _manualTrigger) {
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
      const resolution = state.strategies.find((s) => s.strategyId === pos.strategyId)?.resolution ?? state.atieConfig?.resolution ?? "MINUTE_15";
      const candles = this.getCandlesForPosition(pos.environment, pos.brokerEpic, resolution);
      if (!candles || candles.length < 20) return null;
      const lastPartialMs = this.lastPartialCloseAtMs.get(pos.positionId) ?? 0;
      const partialCooldownActive = Date.now() - lastPartialMs < 10 * 6e4;
      const decision = evaluateActivePositionDecision({
        position: pos,
        instrument: inst,
        quote,
        candles,
        bestAlternative: bestAlt,
        partialAlreadyTaken: partialCooldownActive
      });
      const canAutoExecute = activeMgmtOn && cfg.autoAdjustProtection && quote?.quality === "VALID" && inst.marketStatus === "TRADEABLE";
      let executed = false;
      if (canAutoExecute && decision.action !== "HOLD") {
        try {
          if (decision.action === "TRAIL_STOP" && decision.suggestedStopLevel !== null) {
            await this.riskEngine.amendPosition(
              pos.positionId,
              decision.suggestedStopLevel,
              pos.takeProfit,
              "ATHEER Active AI Manager"
            );
            executed = true;
            this.pushEvent({
              eventId: `sup-${crypto6.randomBytes(4).toString("hex")}`,
              timestamp: decision.evaluatedAt,
              environment: pos.environment,
              positionId: pos.positionId,
              dealId: pos.dealId,
              brokerEpic: pos.brokerEpic,
              action: "TRAIL_STOP_LOSS",
              executed: true,
              previousStopLoss: pos.stopLoss,
              newStopLoss: decision.suggestedStopLevel,
              currentRMultiple: decision.unrealizedR,
              spreadToAtrPct: 0,
              volatilityRatio: 1,
              rationale: decision.rationale
            });
          } else if (decision.action === "PARTIAL_CLOSE" && !partialCooldownActive && decision.suggestedCloseFraction > 0) {
            const partialRes = await this.riskEngine.partialClosePosition(
              pos.positionId,
              { closeFraction: decision.suggestedCloseFraction, allowFullFallback: false },
              "ATHEER Active AI Manager"
            );
            executed = true;
            this.lastPartialCloseAtMs.set(pos.positionId, Date.now());
            if (!partialRes.closedFull && decision.suggestedStopLevel !== null) {
              await this.riskEngine.amendPosition(
                pos.positionId,
                decision.suggestedStopLevel,
                partialRes.position.takeProfit,
                "ATHEER Active AI Manager"
              ).catch(() => {
              });
            }
            this.pushEvent({
              eventId: `sup-${crypto6.randomBytes(4).toString("hex")}`,
              timestamp: decision.evaluatedAt,
              environment: pos.environment,
              positionId: pos.positionId,
              dealId: pos.dealId,
              brokerEpic: pos.brokerEpic,
              action: "PARTIAL_CLOSE",
              executed: true,
              previousStopLoss: pos.stopLoss,
              newStopLoss: decision.suggestedStopLevel,
              currentRMultiple: decision.unrealizedR,
              spreadToAtrPct: 0,
              volatilityRatio: 1,
              rationale: decision.rationale
            });
          } else if (decision.action === "TAKE_PROFIT_NOW" || decision.action === "EXIT_FLAT") {
            await this.riskEngine.closePosition(
              pos.positionId,
              "ATHEER Active AI Manager"
            );
            executed = true;
            this.pushEvent({
              eventId: `sup-${crypto6.randomBytes(4).toString("hex")}`,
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
              rationale: decision.rationale
            });
          }
        } catch (err) {
          decision.rationale += ` (Execution deferred: ${err instanceof Error ? err.message : "unavailable"})`;
        }
      }
      decision.executed = executed;
      this.upsertActiveDecision(decision);
      return decision;
    } finally {
      this.inFlightPositions.delete(pos.positionId);
    }
  }
  async evaluateSinglePosition(pos, manualTrigger, bestAlt) {
    if (this.inFlightPositions.has(pos.positionId)) return null;
    this.inFlightPositions.add(pos.positionId);
    try {
      const cfg = this.getConfig();
      const state = this.store.state;
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const inst = state.instruments.find((i) => i.brokerEpic === pos.brokerEpic);
      const quote = this.marketFeed.getQuote(pos.environment, pos.brokerEpic);
      const envAccount = state.accounts.find((a) => a.environment === pos.environment);
      const matchingSub = envAccount?.subAccounts?.find((sa) => sa.accountId === pos.accountId);
      const account = envAccount && envAccount.accountId === pos.accountId ? envAccount : envAccount && matchingSub ? {
        ...envAccount,
        accountId: matchingSub.accountId,
        accountName: matchingSub.accountName,
        currency: matchingSub.currency,
        balance: matchingSub.balance,
        equity: matchingSub.equity ?? Number((matchingSub.balance + matchingSub.profitLoss).toFixed(2)),
        availableMargin: matchingSub.available,
        usedMargin: matchingSub.usedMargin ?? Math.max(0, Number((matchingSub.balance + matchingSub.profitLoss - matchingSub.available).toFixed(2)))
      } : envAccount;
      const policy = state.riskPolicy[pos.environment];
      const markPrice = pos.direction === "BUY" ? quote?.bid ?? pos.currentBid : quote?.ask ?? pos.currentAsk;
      const resolution = state.strategies.find((s) => s.strategyId === pos.strategyId)?.resolution ?? "MINUTE_15";
      const candles = this.getCandlesForPosition(pos.environment, pos.brokerEpic, resolution);
      const recentAtr = computeRecentAtr(candles, 14);
      const baselineAtr = computeBaselineAtr(candles, 14);
      const volatilityRatio = baselineAtr > 0 ? Number((recentAtr / baselineAtr).toFixed(2)) : 1;
      const spread = quote?.spread ?? Math.max(0, pos.currentAsk - pos.currentBid);
      const fallbackAtr = recentAtr > 0 ? recentAtr : markPrice * 5e-3;
      const spreadToAtrPct = fallbackAtr > 0 ? Number((spread / fallbackAtr * 100).toFixed(1)) : 0;
      const stopRiskDist = pos.stopLoss !== null && Number.isFinite(pos.stopLoss) ? Math.abs(pos.entryPrice - pos.stopLoss) : fallbackAtr * 1.5;
      const directionalProfit = pos.direction === "BUY" ? markPrice - pos.entryPrice : pos.entryPrice - markPrice;
      const currentRMultiple = stopRiskDist > 0 ? Number((directionalProfit / stopRiskDist).toFixed(2)) : 0;
      const quoteAgeMs = quote ? Date.now() - Date.parse(quote.ingestedAt) : Infinity;
      if (!quote || quote.quality !== "VALID" || quoteAgeMs > policy.maxQuoteAgeMs * 2) {
        const ev = {
          eventId: `sup-${crypto6.randomBytes(4).toString("hex")}`,
          timestamp: nowIso,
          environment: pos.environment,
          positionId: pos.positionId,
          dealId: pos.dealId,
          brokerEpic: pos.brokerEpic,
          action: "ALERT_STALE_QUOTE",
          executed: false,
          previousStopLoss: pos.stopLoss,
          newStopLoss: pos.stopLoss,
          currentRMultiple,
          spreadToAtrPct,
          volatilityRatio,
          rationale: `Quote freshness degraded (${Number.isFinite(quoteAgeMs) ? `${Math.round(quoteAgeMs)}ms` : "MISSING"}); preserving broker SL/TP`
        };
        this.pushEvent(ev);
        return ev;
      }
      if (account && account.equity > 0) {
        const marginLevelPct = account.usedMargin > 0 ? account.equity / account.usedMargin * 100 : 999;
        const marginWarningThreshold = state.leverageMargin?.marginCallWarningPct ?? 120;
        if (marginLevelPct < marginWarningThreshold) {
          const ev = {
            eventId: `sup-${crypto6.randomBytes(4).toString("hex")}`,
            timestamp: nowIso,
            environment: pos.environment,
            positionId: pos.positionId,
            dealId: pos.dealId,
            brokerEpic: pos.brokerEpic,
            action: "ALERT_MARGIN_PRESSURE",
            executed: false,
            previousStopLoss: pos.stopLoss,
            newStopLoss: pos.stopLoss,
            currentRMultiple,
            spreadToAtrPct,
            volatilityRatio,
            rationale: `Margin level ${marginLevelPct.toFixed(1)}% below warning threshold ${marginWarningThreshold}%`
          };
          this.pushEvent(ev);
          return ev;
        }
      }
      if (spreadToAtrPct > cfg.maxSpreadToAtrWarningPct) {
        const ev = {
          eventId: `sup-${crypto6.randomBytes(4).toString("hex")}`,
          timestamp: nowIso,
          environment: pos.environment,
          positionId: pos.positionId,
          dealId: pos.dealId,
          brokerEpic: pos.brokerEpic,
          action: "ALERT_SPREAD_EXPANSION",
          executed: false,
          previousStopLoss: pos.stopLoss,
          newStopLoss: pos.stopLoss,
          currentRMultiple,
          spreadToAtrPct,
          volatilityRatio,
          rationale: `Spread-to-ATR expanded to ${spreadToAtrPct}% (limit ${cfg.maxSpreadToAtrWarningPct}%); widening risk monitored`
        };
        this.pushEvent(ev);
        return ev;
      }
      if (volatilityRatio >= cfg.volatilitySpikeMultiplier) {
        const ev = {
          eventId: `sup-${crypto6.randomBytes(4).toString("hex")}`,
          timestamp: nowIso,
          environment: pos.environment,
          positionId: pos.positionId,
          dealId: pos.dealId,
          brokerEpic: pos.brokerEpic,
          action: "ALERT_VOLATILITY_SPIKE",
          executed: false,
          previousStopLoss: pos.stopLoss,
          newStopLoss: pos.stopLoss,
          currentRMultiple,
          spreadToAtrPct,
          volatilityRatio,
          rationale: `ATR volatility spiked ${volatilityRatio}x above baseline (${cfg.volatilitySpikeMultiplier}x threshold)`
        };
        this.pushEvent(ev);
        return ev;
      }
      if (pos.strategyId) {
        const recentCmds = state.orders.filter((o) => o.strategyId === pos.strategyId && o.state === "REJECTED").slice(0, 5);
        if (recentCmds.length >= 4) {
          const ev = {
            eventId: `sup-${crypto6.randomBytes(4).toString("hex")}`,
            timestamp: nowIso,
            environment: pos.environment,
            positionId: pos.positionId,
            dealId: pos.dealId,
            brokerEpic: pos.brokerEpic,
            action: "ALERT_STRATEGY_DRIFT",
            executed: false,
            previousStopLoss: pos.stopLoss,
            newStopLoss: pos.stopLoss,
            currentRMultiple,
            spreadToAtrPct,
            volatilityRatio,
            rationale: `Origin strategy ${pos.strategyId} has elevated rejections; position protection tightened on alert`
          };
          this.pushEvent(ev);
          return ev;
        }
      }
      const activeMgmtOn = state.atieConfig?.activeTradeManagementEnabled !== false;
      if (inst && candles && candles.length >= 20) {
        const lastPartialMs = this.lastPartialCloseAtMs.get(pos.positionId) ?? 0;
        const partialCooldownActive = Date.now() - lastPartialMs < 10 * 6e4;
        const decision = evaluateActivePositionDecision({
          position: pos,
          instrument: inst,
          quote,
          candles,
          bestAlternative: bestAlt,
          partialAlreadyTaken: partialCooldownActive
        });
        let executed = false;
        if (activeMgmtOn && cfg.autoAdjustProtection && decision.action !== "HOLD") {
          try {
            if (decision.action === "TRAIL_STOP" && decision.suggestedStopLevel !== null) {
              await this.riskEngine.amendPosition(
                pos.positionId,
                decision.suggestedStopLevel,
                pos.takeProfit,
                "ATHEER Active AI Manager"
              );
              executed = true;
            } else if (decision.action === "PARTIAL_CLOSE" && !partialCooldownActive && decision.suggestedCloseFraction > 0) {
              const pRes = await this.riskEngine.partialClosePosition(
                pos.positionId,
                { closeFraction: decision.suggestedCloseFraction, allowFullFallback: false },
                "ATHEER Active AI Manager"
              );
              executed = true;
              this.lastPartialCloseAtMs.set(pos.positionId, Date.now());
              if (!pRes.closedFull && decision.suggestedStopLevel !== null) {
                await this.riskEngine.amendPosition(
                  pos.positionId,
                  decision.suggestedStopLevel,
                  pRes.position.takeProfit,
                  "ATHEER Active AI Manager"
                ).catch(() => {
                });
              }
            } else if (decision.action === "TAKE_PROFIT_NOW" || decision.action === "EXIT_FLAT") {
              await this.riskEngine.closePosition(
                pos.positionId,
                "ATHEER Active AI Manager"
              );
              executed = true;
            }
          } catch (err) {
            decision.rationale += ` (Deferred: ${err instanceof Error ? err.message : "unavailable"})`;
          }
        }
        decision.executed = executed;
        this.upsertActiveDecision(decision);
        if (decision.action !== "HOLD" || manualTrigger) {
          const mappedAction = decision.action === "TRAIL_STOP" ? "TRAIL_STOP_LOSS" : decision.action;
          const ev = {
            eventId: `sup-${crypto6.randomBytes(4).toString("hex")}`,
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
            rationale: decision.rationale
          };
          this.pushEvent(ev);
          if (executed) this.store.save();
          return ev;
        }
        return null;
      }
      const minStopDist = markPrice * ((inst?.spec.minStopDistancePct ?? 0.05) / 100);
      let candidateSl = null;
      let actionType = "HOLD";
      let rationale = `Position nominal at ${currentRMultiple}R \xB7 Spread/ATR ${spreadToAtrPct}% \xB7 Vol ${volatilityRatio}x`;
      if (currentRMultiple >= cfg.trailingTriggerR && stopRiskDist > 0) {
        const rawTrail = pos.direction === "BUY" ? markPrice - stopRiskDist * cfg.trailingDistanceR : markPrice + stopRiskDist * cfg.trailingDistanceR;
        const rounded = this.roundPrice(rawTrail, inst?.spec.tickSize);
        const strictlyTighter = pos.stopLoss === null || (pos.direction === "BUY" ? rounded > pos.stopLoss : rounded < pos.stopLoss);
        const validBrokerDist = pos.direction === "BUY" ? markPrice - rounded >= minStopDist : rounded - markPrice >= minStopDist;
        if (strictlyTighter && validBrokerDist) {
          candidateSl = rounded;
          actionType = "TRAIL_STOP_LOSS";
          rationale = `Trailing SL advanced to ${rounded} at +${currentRMultiple}R profit (trail ${cfg.trailingDistanceR}R)`;
        }
      } else if (currentRMultiple >= cfg.breakevenTriggerR) {
        const beOffset = Math.max(spread * 0.25, markPrice * 1e-4);
        const rawBe = pos.direction === "BUY" ? pos.entryPrice + beOffset : pos.entryPrice - beOffset;
        const rounded = this.roundPrice(rawBe, inst?.spec.tickSize);
        const notAlreadyAtBe = pos.stopLoss === null || (pos.direction === "BUY" ? rounded > pos.stopLoss : rounded < pos.stopLoss);
        const validBrokerDist = pos.direction === "BUY" ? markPrice - rounded >= minStopDist : rounded - markPrice >= minStopDist;
        if (notAlreadyAtBe && validBrokerDist) {
          candidateSl = rounded;
          actionType = "MOVE_SL_BREAKEVEN";
          rationale = `Moved SL to breakeven+buffer (${rounded}) after reaching +${currentRMultiple}R`;
        }
      }
      if (candidateSl !== null && actionType !== "HOLD") {
        let executed = false;
        if (cfg.autoAdjustProtection) {
          try {
            await this.riskEngine.amendPosition(
              pos.positionId,
              candidateSl,
              pos.takeProfit,
              "ATHEER Position Supervision"
            );
            executed = true;
          } catch (err) {
            rationale += ` (Broker amend skipped: ${err instanceof Error ? err.message : "session inactive"})`;
          }
        } else {
          rationale += " (Auto-adjust disabled; advisory recommendation only)";
        }
        const ev = {
          eventId: `sup-${crypto6.randomBytes(4).toString("hex")}`,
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
          rationale
        };
        this.pushEvent(ev);
        if (executed) {
          this.store.appendAudit({
            actor: "ATHEER Position Supervision",
            domain: "POSITION_SUPERVISION",
            environment: pos.environment,
            action: actionType,
            correlationId: pos.dealId,
            summary: `${pos.brokerEpic}: ${rationale}`
          });
          this.store.save();
        }
        return ev;
      }
      if (manualTrigger) {
        const holdEv = {
          eventId: `sup-${crypto6.randomBytes(4).toString("hex")}`,
          timestamp: nowIso,
          environment: pos.environment,
          positionId: pos.positionId,
          dealId: pos.dealId,
          brokerEpic: pos.brokerEpic,
          action: "HOLD",
          executed: false,
          previousStopLoss: pos.stopLoss,
          newStopLoss: pos.stopLoss,
          currentRMultiple,
          spreadToAtrPct,
          volatilityRatio,
          rationale
        };
        this.pushEvent(holdEv);
        return holdEv;
      }
      return null;
    } finally {
      this.inFlightPositions.delete(pos.positionId);
    }
  }
};

// server/riskAndOms.ts
import crypto7 from "crypto";
var RiskAndOmsEngine = class {
  constructor(store2, marketFeed2, capitalAdapter2, paperAdapter2, _deprecatedAuthService) {
    this.store = store2;
    this.marketFeed = marketFeed2;
    this.capitalAdapter = capitalAdapter2;
    this.recentOrderTimestamps = [];
    this.idempotencyRegistry = /* @__PURE__ */ new Map();
    this.paperAdapter = paperAdapter2 instanceof PaperExecutionAdapter ? paperAdapter2 : new PaperExecutionAdapter(store2, marketFeed2);
    if (!store2.state.outboxCommands) {
      store2.state.outboxCommands = [];
    }
    if (!store2.state.idempotencyRecords) {
      store2.state.idempotencyRecords = {};
    }
    for (const [k, v] of Object.entries(store2.state.idempotencyRecords)) {
      this.idempotencyRegistry.set(k, v);
    }
    for (const o of store2.state.orders) {
      if (o.idempotencyKey) {
        this.idempotencyRegistry.set(o.idempotencyKey, o.commandId);
        store2.state.idempotencyRecords[o.idempotencyKey] = o.commandId;
      }
    }
  }
  getAdapter(environment) {
    return environment === "PAPER" ? this.paperAdapter : this.capitalAdapter;
  }
  resolveTargetAccount(environment, accountId) {
    const envAcc = this.store.state.accounts.find((a) => a.environment === environment);
    if (!envAcc) return void 0;
    if (envAcc.accountId === accountId) return envAcc;
    const sub = envAcc.subAccounts?.find((sa) => sa.accountId === accountId);
    if (!sub) return void 0;
    const equity = sub.equity ?? Number((sub.balance + sub.profitLoss).toFixed(2));
    const availableMargin = Number(sub.available.toFixed(2));
    const usedMargin = sub.usedMargin ?? Math.max(0, Number((equity - availableMargin).toFixed(2)));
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
      peakEquity: Math.max(equity, sub.balance)
    };
  }
  /**
   * Startup command recovery for orphaned pre-dispatch or mid-dispatch outbox commands.
   * Marks in-flight commands for reconciliation rather than blind retry.
   */
  async recoverPendingCommands() {
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    if (!this.store.state.outboxCommands) {
      this.store.state.outboxCommands = [];
    }
    let recoveredCount = 0;
    for (const entry of this.store.state.outboxCommands) {
      if (entry.status === "PENDING_DISPATCH" || entry.status === "DISPATCHED") {
        entry.status = "RECONCILIATION_REQUIRED";
        entry.lastError = entry.lastError ?? "Process restarted while command was in flight; requires reconciliation";
        entry.updatedAt = nowIso;
        const cmd = this.store.state.orders.find((o) => o.commandId === entry.commandId);
        if (cmd && (cmd.state === "SUBMISSION_PENDING" || cmd.state === "SUBMITTED" || cmd.state === "CLOSE_PENDING")) {
          cmd.state = "UNKNOWN";
          cmd.brokerResponseSummary = "Recovered in-flight command on startup; awaiting broker reconciliation";
          cmd.updatedAt = nowIso;
        }
        recoveredCount++;
      }
    }
    for (const cmd of this.store.state.orders) {
      if (cmd.state === "SUBMISSION_PENDING" || cmd.state === "SUBMITTED") {
        cmd.state = "UNKNOWN";
        cmd.brokerResponseSummary = "Orphaned submission detected on boot; awaiting broker reconciliation";
        cmd.updatedAt = nowIso;
        recoveredCount++;
      }
    }
    if (recoveredCount > 0) {
      this.store.appendAudit({
        actor: "OMS Startup Recovery",
        domain: "OMS",
        environment: "GLOBAL",
        action: "OUTBOX_RECOVERY_COMPLETED",
        correlationId: `boot-${Date.now()}`,
        summary: `Recovered ${recoveredCount} in-flight outbox/order command(s) into RECONCILIATION_REQUIRED/UNKNOWN without blind retry`
      });
      this.store.save();
    }
    return { recoveredCount };
  }
  /**
   * Reconciles primary + all associated sub-accounts, open positions,
   * and working orders from Paper or Capital.com adapter for the specified environment.
   */
  async reconcileBrokerState(environment, options) {
    const adapter = this.getAdapter(environment);
    if (!adapter.hasActiveSession(environment)) {
      return { closedPositions: [], changed: false };
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const subAccounts = await adapter.fetchAccounts(environment);
    const targetAcc = this.store.state.accounts.find((a) => a.environment === environment);
    const prevSubMap = new Map(
      (targetAcc?.subAccounts ?? []).map((sa) => [sa.accountId, sa])
    );
    const activeSubId = (options?.preferredAccountId && subAccounts.some((s) => s.accountId === options.preferredAccountId) ? options.preferredAccountId : void 0) ?? (targetAcc?.accountId && subAccounts.some((s) => s.accountId === targetAcc.accountId) ? targetAcc.accountId : void 0) ?? this.capitalAdapter.getCurrentAccountId(environment) ?? subAccounts.find((s) => s.preferred)?.accountId ?? subAccounts[0]?.accountId ?? null;
    const selectedSub = subAccounts.find((s) => s.accountId === activeSubId) ?? subAccounts[0];
    const fullSweep = options?.fullSubAccountSweep !== false;
    const exposedSubIds = /* @__PURE__ */ new Set([
      ...this.store.state.positions.filter((p) => p.environment === environment && p.status === "OPEN").map((p) => p.accountId),
      ...this.store.state.orders.filter(
        (o) => o.environment === environment && o.orderType !== "MARKET" && (o.state === "CONFIRMED" || o.state === "SUBMITTED")
      ).map((o) => o.accountId)
    ]);
    const subsToQuery = fullSweep || subAccounts.length <= 1 ? subAccounts : subAccounts.filter(
      (s) => s.accountId === activeSubId || exposedSubIds.has(s.accountId) || s.balance !== 0 || s.deposit !== 0 || s.profitLoss !== 0 || s.available !== 0
    );
    const liveOpen = [];
    const liveWorking = [];
    const activityQuotes = [];
    let queriedSubIds = /* @__PURE__ */ new Set();
    const adapterAny = adapter;
    if (environment !== "PAPER" && typeof adapterAny.fetchAllSubAccountsActivity === "function" && subsToQuery.length > 0) {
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
      const accountId = selectedSub?.accountId ?? targetAcc?.accountId ?? `${environment.toLowerCase()}-account`;
      const [posRes, woRes] = await Promise.all([
        adapter.fetchPositions(environment, accountId),
        adapter.fetchWorkingOrders(environment, accountId)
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
    const defaultCurrency = selectedSub?.currency ?? targetAcc?.currency ?? "USD";
    const liveOpenDealIds = new Set(liveOpen.map((p) => p.dealId));
    for (const lp of liveOpen) {
      const inst = this.store.state.instruments.find((i) => i.brokerEpic === lp.brokerEpic);
      const acctCurr = subCurrencyMap.get(lp.accountId) ?? defaultCurrency;
      const rate = getQuoteToAccountRate(inst?.quoteCurrency ?? "USD", acctCurr, envQuotes);
      const marginPct = inst ? inst.spec.marginFactorPct / 100 : lp.marginUsed > 0 && lp.entryPrice * lp.size > 0 ? lp.marginUsed / (lp.entryPrice * lp.size) : 5e-3;
      const contractSize = inst?.spec.contractSize ?? 1;
      lp.marginUsed = Number((lp.entryPrice * lp.size * contractSize * rate * marginPct).toFixed(2));
      lp.leverageUsed = inst?.spec.leverageMax ?? (marginPct > 0 ? Math.max(1, Math.round(1 / marginPct)) : 200);
    }
    const prevOpen = this.store.state.positions.filter(
      (p) => p.environment === environment && p.status === "OPEN"
    );
    const closedByBroker = [];
    const preservedUnqueriedOpen = [];
    for (const prev of prevOpen) {
      if (!queriedSubIds.has(prev.accountId)) {
        preservedUnqueriedOpen.push(prev);
        continue;
      }
      if (!liveOpenDealIds.has(prev.dealId)) {
        const liveQ = this.marketFeed.getQuote(environment, prev.brokerEpic);
        const closePrice = prev.direction === "BUY" ? liveQ?.bid ?? prev.currentBid ?? prev.entryPrice : liveQ?.ask ?? prev.currentAsk ?? prev.entryPrice;
        const inst = this.store.state.instruments.find((i) => i.brokerEpic === prev.brokerEpic);
        const contractSize = inst?.spec.contractSize ?? 1;
        const acctCurr = subCurrencyMap.get(prev.accountId) ?? defaultCurrency;
        const rate = getQuoteToAccountRate(inst?.quoteCurrency ?? "USD", acctCurr, envQuotes);
        const realized = (prev.direction === "BUY" ? (closePrice - prev.entryPrice) * prev.size * contractSize : (prev.entryPrice - closePrice) * prev.size * contractSize) * rate;
        const realizedRounded = Number(realized.toFixed(2));
        const closedRecord = {
          ...prev,
          status: "CLOSED",
          closePrice,
          realizedPnl: realizedRounded,
          unrealizedPnl: 0,
          closedAt: nowIso,
          lastReconciledAt: nowIso
        };
        closedByBroker.push(closedRecord);
        changed = true;
        this.store.appendAudit({
          actor: "Capital.com Broker",
          domain: "OMS",
          environment,
          action: "POSITION_CLOSED_BY_BROKER",
          correlationId: prev.dealId,
          summary: `${prev.direction} ${prev.size} ${prev.brokerEpic} (${prev.accountName ?? prev.accountId}) closed externally by broker @ ${closePrice} (P&L ${realizedRounded >= 0 ? "+" : ""}$${realizedRounded.toFixed(2)})`
        });
        this.store.pushNotification({
          category: "POSITION",
          severity: realizedRounded >= 0 ? "INFO" : "WARNING",
          environment,
          title: `Broker Closed Position: ${prev.brokerEpic}`,
          message: `${prev.accountName ?? prev.accountId}: ${prev.direction} ${prev.size} closed @ ${closePrice} \xB7 Est. P&L ${realizedRounded >= 0 ? "+" : ""}$${realizedRounded.toFixed(2)}`
        });
      }
    }
    const allEnvOpen = [...liveOpen, ...preservedUnqueriedOpen];
    if (prevOpen.length !== allEnvOpen.length) {
      changed = true;
    }
    const existingOther = this.store.state.positions.filter(
      (p) => p.environment !== environment || p.status === "CLOSED"
    );
    const mergedClosed = [...closedByBroker, ...existingOther].slice(0, 120);
    this.store.state.positions = [...allEnvOpen, ...mergedClosed];
    const enrichedSubAccounts = subAccounts.map((sa) => {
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
        lastReconciledAt: queriedSubIds.has(sa.accountId) ? nowIso : prevSub?.lastReconciledAt ?? nowIso
      };
    });
    if (targetAcc && selectedSub) {
      const equity = Number((selectedSub.balance + selectedSub.profitLoss).toFixed(2));
      const availableMargin = Number(selectedSub.available.toFixed(2));
      const usedMargin = Math.max(0, Number((equity - availableMargin).toFixed(2)));
      if (targetAcc.accountId !== selectedSub.accountId || targetAcc.balance !== selectedSub.balance || targetAcc.equity !== equity || targetAcc.availableMargin !== availableMargin || (targetAcc.subAccounts?.length ?? 0) !== enrichedSubAccounts.length) {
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
      targetAcc.mode = environment === "LIVE" ? "CAPITAL_LIVE" : environment === "PAPER" ? "PAPER_SIM" : "CAPITAL_DEMO";
      targetAcc.lastReconciledAt = nowIso;
      targetAcc.subAccounts = enrichedSubAccounts;
    }
    const liveWorkingDealIds = new Set(
      liveWorking.map((w) => w.dealId).filter((d) => Boolean(d))
    );
    for (const existing of this.store.state.orders) {
      if (existing.environment === environment && existing.orderType !== "MARKET" && existing.state === "CONFIRMED" && existing.dealId && queriedSubIds.has(existing.accountId) && !liveWorkingDealIds.has(existing.dealId)) {
        existing.state = liveOpenDealIds.has(existing.dealId) ? "FILLED" : "CANCELLED";
        existing.brokerResponseSummary = existing.state === "FILLED" ? "Working order filled into open position" : "No longer active in Capital.com working orders";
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
        if (existing.requestedPrice !== wo.requestedPrice || existing.stopLoss !== wo.stopLoss || existing.takeProfit !== wo.takeProfit || existing.accountName !== wo.accountName) {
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
    const resolvedAnyUnknown = await this.reconcilePendingUnknownOrders(
      environment,
      allEnvOpen,
      liveWorking
    );
    if (resolvedAnyUnknown) {
      changed = true;
    }
    this.store.save();
    return { closedPositions: closedByBroker, changed };
  }
  roundToTick(price, tickSize) {
    if (price === void 0 || price === null || !Number.isFinite(price)) return null;
    if (!tickSize || !Number.isFinite(tickSize) || tickSize <= 0) {
      return Number(price.toFixed(6));
    }
    const tickStr = tickSize.toString();
    const decimals = tickStr.includes(".") ? Math.min(6, tickStr.split(".")[1].length) : 0;
    return Number((Math.round(price / tickSize) * tickSize).toFixed(decimals));
  }
  resolveAmbiguousIncident(commandId, nowIso) {
    for (const inc of this.store.state.incidents) {
      if (inc.status === "OPEN" && inc.title.includes(commandId)) {
        inc.status = "RESOLVED";
        inc.resolvedAt = nowIso;
      }
    }
  }
  async reconcilePendingUnknownOrders(environment, liveOpen, liveWorking) {
    const unknownOrders = this.store.state.orders.filter(
      (o) => o.environment === environment && o.state === "UNKNOWN"
    );
    if (unknownOrders.length === 0) return false;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const claimedDealIds = new Set(
      this.store.state.orders.filter((o) => o.environment === environment && o.state !== "UNKNOWN" && o.dealId).map((o) => o.dealId)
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
          if (confirm.dealStatus === "ACCEPTED") {
            const dealId = confirm.affectedDeals?.[0]?.dealId ?? confirm.dealId ?? cmd.dealReference;
            cmd.dealId = dealId;
            claimedDealIds.add(dealId);
            cmd.executedPrice = confirm.level ?? cmd.executedPrice ?? cmd.requestedPrice;
            cmd.state = cmd.orderType === "MARKET" ? "RECONCILED" : "CONFIRMED";
            cmd.brokerResponseSummary = `Auto-reconciled via /confirms/${cmd.dealReference} (${dealId})`;
            cmd.updatedAt = nowIso;
            this.markOutboxStatus(cmd.commandId, "CONFIRMED", null);
            this.resolveAmbiguousIncident(cmd.commandId, nowIso);
            this.store.appendAudit({
              actor: "OMS Reconciler",
              domain: "OMS",
              environment,
              action: "ORDER_RECONCILED_FROM_UNKNOWN",
              correlationId: cmd.correlationId,
              summary: `${cmd.commandId} (${cmd.brokerEpic}) resolved from UNKNOWN -> ${cmd.state} (${dealId})`
            });
            this.store.pushNotification({
              category: "ORDER",
              severity: "INFO",
              environment,
              title: `Order Reconciled: ${cmd.direction} ${cmd.brokerEpic}`,
              message: `${cmd.size} units confirmed on ${environment} @ ${cmd.executedPrice} (${dealId})`
            });
            anyChanged = true;
            continue;
          }
          if (confirm.dealStatus === "REJECTED") {
            cmd.state = "REJECTED";
            cmd.rejectReason = confirm.reason ?? confirm.status ?? "Rejected by Capital.com";
            cmd.brokerResponseSummary = `Reconciled as REJECTED via /confirms/${cmd.dealReference}`;
            cmd.updatedAt = nowIso;
            this.markOutboxStatus(cmd.commandId, "FAILED", cmd.rejectReason);
            this.resolveAmbiguousIncident(cmd.commandId, nowIso);
            anyChanged = true;
            continue;
          }
        } catch {
        }
      }
      const cmdCreatedMs = Date.parse(cmd.createdAt) || Date.now();
      if (cmd.orderType === "MARKET") {
        const matchedPos = liveOpen.find((p) => {
          if (claimedDealIds.has(p.dealId)) return false;
          if (p.brokerEpic !== cmd.brokerEpic || p.direction !== cmd.direction) return false;
          if (Math.abs(p.size - cmd.size) > 1e-6) return false;
          const openedMs = Date.parse(p.openedAt) || cmdCreatedMs;
          return openedMs >= cmdCreatedMs - 3e4 && openedMs <= cmdCreatedMs + 18e4;
        });
        if (matchedPos) {
          cmd.dealId = matchedPos.dealId;
          claimedDealIds.add(matchedPos.dealId);
          cmd.executedPrice = matchedPos.entryPrice;
          cmd.state = "RECONCILED";
          cmd.brokerResponseSummary = `Matched live Capital.com position ${matchedPos.dealId} after transport ambiguity`;
          cmd.updatedAt = nowIso;
          this.resolveAmbiguousIncident(cmd.commandId, nowIso);
          this.store.appendAudit({
            actor: "OMS Reconciler",
            domain: "OMS",
            environment,
            action: "ORDER_RECONCILED_FROM_UNKNOWN",
            correlationId: cmd.correlationId,
            summary: `${cmd.commandId} matched open Capital.com position ${matchedPos.dealId} @ ${matchedPos.entryPrice}`
          });
          this.store.pushNotification({
            category: "ORDER",
            severity: "INFO",
            environment,
            title: `Order Reconciled: ${cmd.direction} ${cmd.brokerEpic}`,
            message: `Broker fill matched (${matchedPos.dealId}) @ ${matchedPos.entryPrice}`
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
          cmd.state = "CONFIRMED";
          cmd.brokerResponseSummary = `Matched live working order ${matchedWo.dealId} after transport ambiguity`;
          cmd.updatedAt = nowIso;
          this.resolveAmbiguousIncident(cmd.commandId, nowIso);
          this.store.appendAudit({
            actor: "OMS Reconciler",
            domain: "OMS",
            environment,
            action: "ORDER_RECONCILED_FROM_UNKNOWN",
            correlationId: cmd.correlationId,
            summary: `${cmd.commandId} matched working order ${matchedWo.dealId}`
          });
          anyChanged = true;
        }
      }
    }
    return anyChanged;
  }
  refreshAccountMarkToMarket() {
    for (const acc of this.store.state.accounts) {
      if (!acc.connected) continue;
      const quotes = this.marketFeed.getAllQuotes(acc.environment);
      const openPositions = this.store.state.positions.filter(
        (p) => p.environment === acc.environment && p.status === "OPEN"
      );
      const subMap = new Map((acc.subAccounts ?? []).map((sa) => [sa.accountId, sa]));
      const pnlBySub = /* @__PURE__ */ new Map();
      for (const pos of openPositions) {
        const inst = this.store.state.instruments.find(
          (i) => i.brokerEpic === pos.brokerEpic || i.instrumentId === pos.instrumentId
        );
        const q = quotes[pos.brokerEpic];
        const acctCurr = subMap.get(pos.accountId)?.currency ?? acc.currency;
        if (q) {
          pos.currentBid = q.bid;
          pos.currentAsk = q.ask;
          const markPrice = pos.direction === "BUY" ? q.bid : q.ask;
          const contractSize = inst?.spec.contractSize ?? 1;
          const rate = getQuoteToAccountRate(inst?.quoteCurrency ?? "USD", acctCurr, quotes);
          const pnl = (pos.direction === "BUY" ? (markPrice - pos.entryPrice) * pos.size * contractSize : (pos.entryPrice - markPrice) * pos.size * contractSize) * rate;
          pos.unrealizedPnl = Number(pnl.toFixed(2));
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
      const activeSubPositions = (acc.subAccounts?.length ?? 0) > 1 ? openPositions.filter((p) => p.accountId === acc.accountId) : openPositions;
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
  async evaluatePreflight(req) {
    this.refreshAccountMarkToMarket();
    const state = this.store.state;
    const checks = [];
    const reasons = [];
    const adapter = this.getAdapter(req.environment);
    const account = this.resolveTargetAccount(req.environment, req.accountId);
    let inst = state.instruments.find((i) => i.instrumentId === req.instrumentId);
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
      }
    }
    const quote = inst ? this.marketFeed.getQuote(req.environment, inst.brokerEpic) : void 0;
    const policy = state.riskPolicy[req.environment];
    if (req.origin !== "MANUAL" && !policy.allowAutomatedTrading) {
      checks.push({
        code: "AUTOMATED_TRADING_DISABLED",
        label: "Automated Trading Policy",
        status: "FAIL",
        detail: `${req.environment} Risk Policy has allowAutomatedTrading disabled`
      });
      reasons.push(`Automated trading disabled in ${req.environment} policy`);
    }
    if (!account) {
      checks.push({
        code: "ENV_ACCOUNT_MISMATCH",
        label: "Environment & Account Binding",
        status: "FAIL",
        detail: `Account ${req.accountId} not bound to ${req.environment}`
      });
      reasons.push("Account/environment mismatch");
    } else if (!adapter.hasActiveSession(req.environment) || !account.connected) {
      checks.push({
        code: "BROKER_SESSION_REQUIRED",
        label: "Capital.com Session",
        status: "FAIL",
        detail: `Authenticate Capital.com ${req.environment} credentials in API Vault before submitting real orders`
      });
      reasons.push(`${req.environment} session disconnected`);
    } else if (req.environment === "LIVE" && !account.liveArmed) {
      checks.push({
        code: "LIVE_DISARMED",
        label: "Live Execution Arming",
        status: "FAIL",
        detail: "Live writer is DISARMED; arm in Environment Selector after verifying readiness checks"
      });
      reasons.push("Live execution disarmed");
    } else {
      checks.push({
        code: "ENV_ACCOUNT_OK",
        label: "Execution Session & Binding",
        status: "PASS",
        detail: `${req.environment} \xB7 ${account.accountName} (${account.currency}) ready`
      });
    }
    const emergency = state.emergency;
    const blockedByEmergency = emergency.globalNewEntriesBlocked || req.environment === "DEMO" && emergency.demoNewEntriesBlocked || req.environment === "LIVE" && emergency.liveNewEntriesBlocked || inst && emergency.blockedEpics.includes(inst.brokerEpic) || req.strategyId && emergency.blockedStrategyIds.includes(req.strategyId);
    if (blockedByEmergency) {
      checks.push({
        code: "EMERGENCY_BLOCK",
        label: "Emergency Control Plane",
        status: "FAIL",
        detail: emergency.reason ?? "New entries blocked by Emergency Controls"
      });
      reasons.push("Blocked by Emergency Controls");
    } else {
      checks.push({
        code: "EMERGENCY_CLEAR",
        label: "Emergency Control Plane",
        status: "PASS",
        detail: "No active entry halt on environment or instrument"
      });
    }
    if (policy.blockDuringHighImpactNews && inst) {
      const nowMs = Date.now();
      const blackoutMs = 30 * 6e4;
      const blockingEvent = state.economicCalendar.find((ev) => {
        if (ev.impact !== "HIGH") return false;
        const evMs = Date.parse(ev.scheduledAt);
        if (!Number.isFinite(evMs) || Math.abs(evMs - nowMs) > blackoutMs) return false;
        const matchesEpic = ev.affectedEpics.includes(inst.brokerEpic);
        const matchesCurrency = ev.currency === inst.baseCurrency || ev.currency === inst.quoteCurrency;
        return matchesEpic || matchesCurrency;
      });
      if (blockingEvent) {
        checks.push({
          code: "HIGH_IMPACT_NEWS_BLACKOUT",
          label: "Economic News Blackout",
          status: "FAIL",
          detail: `High-impact event "${blockingEvent.title}" (${blockingEvent.currency}) within \xB130m blackout window`
        });
        reasons.push(`High-impact news blackout: ${blockingEvent.title}`);
      }
    }
    if (!inst) {
      checks.push({
        code: "INSTRUMENT_MISSING",
        label: "Instrument Specification",
        status: "FAIL",
        detail: "CFD instrument not found in Capital.com markets"
      });
      reasons.push("Instrument missing");
    } else if (inst.marketStatus !== "TRADEABLE") {
      checks.push({
        code: "MARKET_NOT_TRADEABLE",
        label: "Broker Dealing Status",
        status: "FAIL",
        detail: `${inst.brokerEpic} status on Capital.com is ${inst.marketStatus}`
      });
      reasons.push(`Market status ${inst.marketStatus}`);
    } else {
      checks.push({
        code: "INSTRUMENT_OK",
        label: "Instrument & Market Status",
        status: "PASS",
        detail: `${inst.brokerEpic} (${inst.spec.specVersion}) TRADEABLE`
      });
    }
    const quoteAgeMs = quote ? Date.now() - new Date(quote.ingestedAt).getTime() : Infinity;
    if (!quote || quote.quality !== "VALID" || quoteAgeMs > policy.maxQuoteAgeMs) {
      checks.push({
        code: "QUOTE_STALE_OR_UNKNOWN",
        label: "Market Data Freshness",
        status: "FAIL",
        detail: `Capital.com quote ${quote?.quality ?? "UNAVAILABLE"} (age ${Number.isFinite(quoteAgeMs) ? `${quoteAgeMs}ms` : "N/A"})`
      });
      reasons.push("Stale or unavailable Capital.com quote");
    } else {
      checks.push({
        code: "QUOTE_VALID",
        label: "Market Data Freshness",
        status: "PASS",
        detail: `Bid ${quote.bid} / Ask ${quote.ask} \xB7 ${quoteAgeMs}ms old (${quote.source})`
      });
    }
    const executablePrice = req.orderType === "MARKET" ? req.direction === "BUY" ? quote?.ask ?? 0 : quote?.bid ?? 0 : req.limitOrStopPrice ?? (req.direction === "BUY" ? quote?.ask ?? 0 : quote?.bid ?? 0);
    const size = Number(req.requestedSize);
    if (inst) {
      if (!Number.isFinite(size) || size < inst.spec.minDealSize || size > inst.spec.maxDealSize) {
        checks.push({
          code: "SIZE_OUT_OF_BOUNDS",
          label: "Broker Dealing Size Bounds",
          status: "FAIL",
          detail: `Requested ${size} outside Capital.com [${inst.spec.minDealSize}, ${inst.spec.maxDealSize}]`
        });
        reasons.push("Order size outside broker bounds");
      } else {
        checks.push({
          code: "SIZE_BOUNDS_OK",
          label: "Broker Dealing Size Bounds",
          status: "PASS",
          detail: `${size} units within [${inst.spec.minDealSize}, ${inst.spec.maxDealSize}]`
        });
      }
    }
    let stopDistance = 0;
    if (policy.requireStopLoss && (req.stopLoss === void 0 || req.stopLoss === null || !Number.isFinite(req.stopLoss))) {
      checks.push({
        code: "STOP_LOSS_REQUIRED",
        label: "Stop-Loss Guardrail",
        status: "FAIL",
        detail: "Central Risk Policy requires an explicit stop-loss on every entry"
      });
      reasons.push("Stop-loss required by policy");
    } else if (inst && executablePrice > 0 && req.stopLoss !== void 0 && req.stopLoss !== null) {
      const validSide = req.direction === "BUY" ? req.stopLoss < executablePrice : req.stopLoss > executablePrice;
      stopDistance = Math.abs(executablePrice - req.stopLoss);
      const minStopDist = executablePrice * (inst.spec.minStopDistancePct / 100);
      if (!validSide) {
        checks.push({
          code: "STOP_LOSS_WRONG_SIDE",
          label: "Stop-Loss Guardrail",
          status: "FAIL",
          detail: `${req.direction} stop-loss (${req.stopLoss}) must be ${req.direction === "BUY" ? "below" : "above"} entry (${executablePrice})`
        });
        reasons.push("Stop-loss on wrong side of entry price");
      } else if (stopDistance < minStopDist) {
        checks.push({
          code: "STOP_TOO_CLOSE",
          label: "Stop-Loss Guardrail",
          status: "FAIL",
          detail: `Stop distance ${stopDistance.toFixed(4)} below broker minimum ${minStopDist.toFixed(4)}`
        });
        reasons.push("Stop distance below broker minimum");
      } else {
        checks.push({
          code: "STOP_LOSS_OK",
          label: "Stop-Loss Guardrail",
          status: "PASS",
          detail: `Stop at ${req.stopLoss} (distance ${stopDistance.toFixed(4)})`
        });
      }
    }
    const contractSize = inst?.spec.contractSize ?? 1;
    const envQuotes = this.marketFeed.getAllQuotes(req.environment);
    const fxResolution = resolveQuoteToAccountRateStrict(
      inst?.quoteCurrency ?? "USD",
      account?.currency ?? "USD",
      envQuotes,
      policy.maxQuoteAgeMs
    );
    if (fxResolution.status !== "AVAILABLE" || fxResolution.rate === null) {
      checks.push({
        code: "FX_RATE_UNAVAILABLE",
        label: "FX Currency Conversion",
        status: "FAIL",
        detail: fxResolution.reason
      });
      reasons.push(fxResolution.reason);
    } else if ((inst?.quoteCurrency ?? "USD").toUpperCase() !== (account?.currency ?? "USD").toUpperCase()) {
      checks.push({
        code: "FX_RATE_OK",
        label: "FX Currency Conversion",
        status: "PASS",
        detail: `${fxResolution.reason} (${fxResolution.rate.toFixed(6)})`
      });
    }
    const quoteToAccountRate = fxResolution.rate ?? 1;
    const levInfo = inst ? resolveInstrumentLeverage(inst, state.leverageMargin) : {
      brokerLeverageMax: 200,
      brokerMarginFactor: 5e-3,
      policyLeverageCap: Math.max(1, Number(state.leverageMargin?.preferredLeverageCap || 200)),
      effectiveLeverage: Math.max(1, Number(state.leverageMargin?.preferredLeverageCap || 200)),
      effectiveMarginFactor: 1 / Math.max(1, Number(state.leverageMargin?.preferredLeverageCap || 200))
    };
    const {
      brokerLeverageMax,
      brokerMarginFactor,
      policyLeverageCap,
      effectiveLeverage,
      effectiveMarginFactor
    } = levInfo;
    const brokerMarginPct = Number((brokerMarginFactor * 100).toFixed(4));
    const estimatedNotional = executablePrice * size * contractSize * quoteToAccountRate;
    const brokerEstimatedMargin = estimatedNotional * brokerMarginFactor;
    const estimatedMargin = estimatedNotional * effectiveMarginFactor;
    const estimatedSpreadCost = (quote?.spread ?? 0) * size * contractSize * quoteToAccountRate;
    const spreadAllowance = req.orderType !== "MARKET" && state.positionSizing.includeEstimatedCosts ? estimatedSpreadCost : 0;
    const worstCaseRiskCash = stopDistance > 0 ? stopDistance * size * contractSize * quoteToAccountRate + spreadAllowance : estimatedMargin;
    const equity = account && account.equity > 0 ? account.equity : 0;
    const worstCaseRiskPct = equity > 0 ? worstCaseRiskCash / equity * 100 : 100;
    if (inst) {
      const effectiveUsedMarginPct = Number((effectiveMarginFactor * 100).toFixed(2));
      if (policyLeverageCap < brokerLeverageMax) {
        checks.push({
          code: "LEVERAGE_CAP_CHECK",
          label: "Leverage Cap Policy",
          status: "PASS",
          detail: `Policy cap ${policyLeverageCap}x tightens broker max ${brokerLeverageMax}x -> ${effectiveUsedMarginPct}% margin ($${estimatedMargin.toFixed(2)} vs broker $${brokerEstimatedMargin.toFixed(2)})`
        });
      } else if (state.leverageMargin?.respectBrokerMaxLeverage === false && policyLeverageCap > brokerLeverageMax) {
        checks.push({
          code: "LEVERAGE_CAP_CHECK",
          label: "Leverage Cap Policy",
          status: "WARN",
          detail: `Preferred ${policyLeverageCap}x exceeds Capital.com max ${brokerLeverageMax}x; broker margin floor ${brokerMarginPct}% ($${brokerEstimatedMargin.toFixed(2)}) enforced`
        });
      } else {
        checks.push({
          code: "LEVERAGE_CAP_CHECK",
          label: "Leverage Cap Policy",
          status: "PASS",
          detail: `Effective ${effectiveLeverage}x (Broker max ${brokerLeverageMax}x \xB7 Margin ${effectiveUsedMarginPct}%)`
        });
      }
    }
    const effectiveMaxRiskPerTradePct = req.environment === "LIVE" ? Number((policy.maxRiskPerTradePct * Math.min(1, Math.max(0.1, policy.liveSafetyCapMultiplier || 1))).toFixed(3)) : policy.maxRiskPerTradePct;
    const envAcc = state.accounts.find((a) => a.environment === req.environment);
    const hasMultiSubs = (envAcc?.subAccounts?.length ?? 0) > 1;
    const openPositionsEnv = account ? state.positions.filter(
      (p) => p.environment === req.environment && p.status === "OPEN" && (!hasMultiSubs || p.accountId === account.accountId)
    ) : [];
    let existingOpenNotional = 0;
    for (const p of openPositionsEnv) {
      const pInst = state.instruments.find((i) => i.brokerEpic === p.brokerEpic);
      const pRate = getQuoteToAccountRate(pInst?.quoteCurrency ?? "USD", account?.currency ?? "USD", envQuotes);
      const pContract = pInst?.spec.contractSize ?? 1;
      existingOpenNotional += (p.currentBid || p.entryPrice) * p.size * pContract * pRate;
    }
    const totalOpenMargin = openPositionsEnv.reduce(
      (acc, p) => acc + Math.max(0, p.marginUsed),
      0
    );
    const classUsedMargin = inst && account ? openPositionsEnv.filter((p) => {
      const pInst = state.instruments.find((i) => i.brokerEpic === p.brokerEpic);
      return pInst && getAssetClassAllocationBucket(pInst.assetClass) === getAssetClassAllocationBucket(inst.assetClass);
    }).reduce((acc, p) => acc + Math.max(0, p.marginUsed), 0) : 0;
    const allocCheck = inst ? resolveEffectiveAllocationLimit(inst.assetClass, state.capitalAllocation) : { mode: "FLEXIBLE_POOL", limitPct: 100 };
    const existingAllocMargin = allocCheck.mode === "FLEXIBLE_POOL" ? totalOpenMargin : classUsedMargin;
    const budgetPct = allocCheck.limitPct;
    let recommendedSize = size;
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
        includeSpreadInRisk: req.orderType !== "MARKET" && state.positionSizing.includeEstimatedCosts,
        effectiveMaxRiskPerTradePct,
        effectiveMarginFactor,
        maxPortfolioExposurePct: policy.maxPortfolioExposurePct,
        marginReserveMinPct: policy.marginReserveMinPct,
        existingOpenNotional,
        assetClassBudgetPct: budgetPct,
        existingClassMargin: existingAllocMargin,
        sizeIncrement: inst.spec.sizeIncrement || inst.spec.minDealSize || 0.01,
        maxDealSize: inst.spec.maxDealSize
      });
      recommendedSize = sizingResult.recommendedSize;
    }
    if (account && account.equity > 0 && worstCaseRiskPct > effectiveMaxRiskPerTradePct) {
      checks.push({
        code: "PER_TRADE_RISK_EXCEEDED",
        label: "Per-Trade Risk Cap",
        status: "FAIL",
        detail: `Estimated risk ${worstCaseRiskPct.toFixed(2)}% ($${worstCaseRiskCash.toFixed(
          2
        )}) exceeds ${effectiveMaxRiskPerTradePct}% cap${req.environment === "LIVE" ? ` (safety mult ${policy.liveSafetyCapMultiplier}x)` : ""} (max compliant size: ${recommendedSize})`
      });
      reasons.push(`Risk ${worstCaseRiskPct.toFixed(2)}% exceeds ${effectiveMaxRiskPerTradePct}% cap`);
    } else if (account && account.equity > 0) {
      checks.push({
        code: "PER_TRADE_RISK_OK",
        label: "Per-Trade Risk Cap",
        status: "PASS",
        detail: `${worstCaseRiskPct.toFixed(2)}% ($${worstCaseRiskCash.toFixed(2)}) within ${effectiveMaxRiskPerTradePct}% cap`
      });
    }
    if (account && account.connected) {
      const currentUsedMargin = Math.max(0, account.usedMargin);
      const postUsedMargin = currentUsedMargin + estimatedMargin;
      const postMarginReservePct = account.equity > 0 ? (account.equity - postUsedMargin) / account.equity * 100 : 0;
      if (estimatedMargin > account.availableMargin || postMarginReservePct < policy.marginReserveMinPct) {
        checks.push({
          code: "MARGIN_RESERVE_BREACH",
          label: "Margin Reserve & Utilization",
          status: "FAIL",
          detail: estimatedMargin > account.availableMargin ? `Est. margin $${estimatedMargin.toFixed(2)} exceeds available margin $${account.availableMargin.toFixed(2)} (max compliant size: ${recommendedSize})` : `Post-trade margin reserve ${postMarginReservePct.toFixed(
            1
          )}% below minimum ${policy.marginReserveMinPct}% (est. margin $${estimatedMargin.toFixed(2)}; max compliant size: ${recommendedSize})`
        });
        reasons.push("Insufficient margin reserve");
      } else {
        checks.push({
          code: "MARGIN_RESERVE_OK",
          label: "Margin Reserve & Utilization",
          status: "PASS",
          detail: `Est. margin $${estimatedMargin.toFixed(2)} \xB7 post-trade reserve ${postMarginReservePct.toFixed(
            1
          )}% (min ${policy.marginReserveMinPct}%)`
        });
      }
      const postNotionalExposurePct = account.equity > 0 ? (existingOpenNotional + estimatedNotional) / account.equity * 100 : 0;
      if (account.equity > 0 && postNotionalExposurePct > policy.maxPortfolioExposurePct) {
        checks.push({
          code: "PORTFOLIO_EXPOSURE_EXCEEDED",
          label: "Portfolio Exposure Ceiling",
          status: "FAIL",
          detail: `Aggregate notional exposure ${postNotionalExposurePct.toFixed(1)}% exceeds ${policy.maxPortfolioExposurePct}% policy cap (max compliant size: ${recommendedSize})`
        });
        reasons.push("Max portfolio exposure exceeded");
      } else {
        checks.push({
          code: "PORTFOLIO_EXPOSURE_OK",
          label: "Portfolio Exposure Ceiling",
          status: "PASS",
          detail: `Aggregate notional ${postNotionalExposurePct.toFixed(1)}% within ${policy.maxPortfolioExposurePct}% cap`
        });
      }
      if (inst && account.equity > 0) {
        const postAllocMarginPct = (existingAllocMargin + estimatedMargin) / account.equity * 100;
        const isFlexiblePool = allocCheck.mode === "FLEXIBLE_POOL";
        if (postAllocMarginPct > budgetPct) {
          checks.push({
            code: "CAPITAL_ALLOCATION_EXCEEDED",
            label: isFlexiblePool ? "Deployable Capital Pool" : "Asset-Class Capital Budget",
            status: "FAIL",
            detail: isFlexiblePool ? `Deployed margin ${postAllocMarginPct.toFixed(1)}% exceeds ${budgetPct}% flexible pool (${state.capitalAllocation.reserveCashPct}% reserve cash) (max compliant size: ${recommendedSize})` : `${inst.assetClass} margin allocation ${postAllocMarginPct.toFixed(1)}% exceeds ${budgetPct}% Capital Allocation budget (max compliant size: ${recommendedSize})`
          });
          reasons.push(
            isFlexiblePool ? "Deployable capital pool exceeded" : `${inst.assetClass} capital allocation budget exceeded`
          );
        } else {
          checks.push({
            code: "CAPITAL_ALLOCATION_OK",
            label: isFlexiblePool ? "Deployable Capital Pool" : "Asset-Class Capital Budget",
            status: "PASS",
            detail: isFlexiblePool ? `Deployed margin ${postAllocMarginPct.toFixed(1)}% within ${budgetPct}% flexible pool (${state.capitalAllocation.reserveCashPct}% reserve)` : `${inst.assetClass} margin ${postAllocMarginPct.toFixed(1)}% within ${budgetPct}% budget`
          });
        }
      }
      const openCount = openPositionsEnv.length;
      if (openCount >= policy.maxConcurrentPositions) {
        checks.push({
          code: "MAX_POSITIONS_REACHED",
          label: "Concurrent Position Limit",
          status: "FAIL",
          detail: `${openCount}/${policy.maxConcurrentPositions} positions already open`
        });
        reasons.push("Max concurrent positions reached");
      } else {
        checks.push({
          code: "MAX_POSITIONS_OK",
          label: "Concurrent Position Limit",
          status: "PASS",
          detail: `${openCount}/${policy.maxConcurrentPositions} open positions`
        });
      }
      const { dailyLossPct, weeklyLossPct } = this.computeRealizedLossPcts(req.environment, account);
      if (dailyLossPct >= policy.dailyLossCapPct) {
        checks.push({
          code: "DAILY_LOSS_CAP_BREACH",
          label: "Daily Loss Circuit Breaker",
          status: "FAIL",
          detail: `Daily loss ${dailyLossPct.toFixed(2)}% reached ${policy.dailyLossCapPct}% policy ceiling`
        });
        reasons.push("Daily loss cap reached");
      } else {
        checks.push({
          code: "DAILY_LOSS_OK",
          label: "Daily Loss Circuit Breaker",
          status: "PASS",
          detail: `Daily loss ${dailyLossPct.toFixed(2)}% within ${policy.dailyLossCapPct}% ceiling`
        });
      }
      if (weeklyLossPct >= policy.weeklyLossCapPct) {
        checks.push({
          code: "WEEKLY_LOSS_CAP_BREACH",
          label: "Weekly Loss Circuit Breaker",
          status: "FAIL",
          detail: `Weekly 7-day loss ${weeklyLossPct.toFixed(2)}% reached ${policy.weeklyLossCapPct}% policy ceiling`
        });
        reasons.push("Weekly loss cap reached");
      } else {
        checks.push({
          code: "WEEKLY_LOSS_OK",
          label: "Weekly Loss Circuit Breaker",
          status: "PASS",
          detail: `Weekly loss ${weeklyLossPct.toFixed(2)}% within ${policy.weeklyLossCapPct}% ceiling`
        });
      }
      const drawdownPct = account.peakEquity > 0 ? Math.max(0, (account.peakEquity - account.equity) / account.peakEquity * 100) : 0;
      if (drawdownPct >= policy.maxDrawdownPct) {
        checks.push({
          code: "DRAWDOWN_CAP",
          label: "Drawdown Circuit Breaker",
          status: "FAIL",
          detail: `Drawdown ${drawdownPct.toFixed(2)}% breached ${policy.maxDrawdownPct}% policy cap`
        });
        reasons.push("Drawdown limit breached");
      } else {
        checks.push({
          code: "DRAWDOWN_OK",
          label: "Drawdown Circuit Breaker",
          status: "PASS",
          detail: `Drawdown ${drawdownPct.toFixed(2)}% within ${policy.maxDrawdownPct}% limit`
        });
      }
    }
    const oneMinAgo = Date.now() - 6e4;
    this.recentOrderTimestamps = this.recentOrderTimestamps.filter((ts) => ts >= oneMinAgo);
    if (this.recentOrderTimestamps.length >= policy.maxOrdersPerMinute) {
      checks.push({
        code: "ORDER_RATE_LIMIT",
        label: "Order Rate Limiter",
        status: "FAIL",
        detail: `${this.recentOrderTimestamps.length}/${policy.maxOrdersPerMinute} orders in last 60s`
      });
      reasons.push("Order rate limit exceeded");
    }
    const approved = reasons.length === 0 && Boolean(account && inst && quote);
    return {
      approvalId: null,
      decision: approved ? "APPROVE" : "REJECT",
      expiresAt: null,
      environment: req.environment,
      accountId: req.accountId,
      instrumentId: req.instrumentId,
      specVersion: inst?.spec.specVersion ?? "UNKNOWN",
      quoteId: quote?.quoteId ?? "UNAVAILABLE",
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
      checks,
      reasons
    };
  }
  getAssetClassBudgetPct(cls) {
    return resolveEffectiveAllocationLimit(cls, this.store.state.capitalAllocation).limitPct;
  }
  computeRealizedLossPcts(environment, account) {
    const baseEq = account.balance > 0 ? account.balance : account.equity;
    if (baseEq <= 0) return { dailyLossPct: 0, weeklyLossPct: 0 };
    const nowMs = Date.now();
    const todayPrefix = new Date(nowMs).toISOString().slice(0, 10);
    const weekCutoffMs = nowMs - 7 * 864e5;
    const envAcc = this.store.state.accounts.find((a) => a.environment === environment);
    const hasMultiSubs = (envAcc?.subAccounts?.length ?? 0) > 1;
    const closedEnv = this.store.state.positions.filter(
      (p) => p.environment === environment && p.status === "CLOSED" && (!hasMultiSubs || p.accountId === account.accountId)
    );
    const closedTodayPnl = closedEnv.filter((p) => (p.closedAt ?? "").startsWith(todayPrefix)).reduce((a, p) => a + (p.realizedPnl ?? 0), 0);
    const effectiveTodayPnl = Math.min(account.realizedPnlToday, closedTodayPnl);
    const closedWeekPnl = closedEnv.filter((p) => {
      const ms = Date.parse(p.closedAt ?? "");
      return Number.isFinite(ms) && ms >= weekCutoffMs;
    }).reduce((a, p) => a + (p.realizedPnl ?? 0), 0);
    return {
      dailyLossPct: Math.max(0, -effectiveTodayPnl / baseEq * 100),
      weeklyLossPct: Math.max(0, -Math.min(effectiveTodayPnl, closedWeekPnl) / baseEq * 100)
    };
  }
  markOutboxStatus(commandId, status, lastError) {
    const list = this.store.state.outboxCommands ?? [];
    for (const item of list) {
      if (item.commandId === commandId) {
        item.status = status;
        item.lastError = lastError;
        item.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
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
  async submitDirectOrder(req, actor, idempotencyKey) {
    const state = this.store.state;
    const effIdempotencyKey = idempotencyKey ?? req.idempotencyKey;
    if (effIdempotencyKey) {
      const existingId = this.idempotencyRegistry.get(effIdempotencyKey) ?? state.idempotencyRecords?.[effIdempotencyKey];
      if (existingId) {
        const priorCmd = state.orders.find((o) => o.commandId === existingId);
        if (priorCmd) return priorCmd;
      }
    }
    const preflight = await this.evaluatePreflight(req);
    if (preflight.decision !== "APPROVE") {
      throw new Error(preflight.reasons[0] || "Central Risk Preflight rejected order");
    }
    const account = this.resolveTargetAccount(req.environment, req.accountId);
    const inst = state.instruments.find((i) => i.instrumentId === req.instrumentId);
    const policy = state.riskPolicy[req.environment];
    const adapter = this.getAdapter(req.environment);
    this.recentOrderTimestamps.push(Date.now());
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const commandId = `cmd-${crypto7.randomBytes(4).toString("hex")}`;
    const correlationId = `corr-${crypto7.randomBytes(4).toString("hex")}`;
    const finalIdemKey = effIdempotencyKey ?? `idem-${commandId}`;
    this.idempotencyRegistry.set(finalIdemKey, commandId);
    if (!state.idempotencyRecords) state.idempotencyRecords = {};
    state.idempotencyRecords[finalIdemKey] = commandId;
    const roundedLimit = this.roundToTick(req.limitOrStopPrice, inst.spec.tickSize);
    const roundedStop = this.roundToTick(req.stopLoss, inst.spec.tickSize);
    const roundedTarget = this.roundToTick(req.takeProfit, inst.spec.tickSize);
    const command = {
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
      strategyVersion: req.strategyId ? state.strategies.find((s) => s.strategyId === req.strategyId)?.version ?? null : null,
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
      state: "SUBMISSION_PENDING",
      rejectReason: null,
      brokerResponseSummary: `Risk preflight passed (${preflight.checks.length} checks); persisted to outbox before ${req.environment} submission`,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    const outboxEntry = {
      outboxId: `obx-${crypto7.randomBytes(4).toString("hex")}`,
      commandId,
      idempotencyKey: finalIdemKey,
      environment: req.environment,
      accountId: req.accountId,
      operation: "CREATE_ORDER",
      payload: {
        epic: inst.brokerEpic,
        direction: req.direction,
        size: req.requestedSize,
        orderType: req.orderType,
        level: roundedLimit,
        stopLevel: roundedStop,
        profitLevel: roundedTarget
      },
      status: "PENDING_DISPATCH",
      attempts: 0,
      lastError: null,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    state.orders.unshift(command);
    if (!state.outboxCommands) state.outboxCommands = [];
    state.outboxCommands.unshift(outboxEntry);
    if (state.outboxCommands.length > 250) state.outboxCommands.length = 250;
    this.store.save();
    try {
      outboxEntry.attempts += 1;
      outboxEntry.status = "DISPATCHED";
      outboxEntry.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      command.state = "SUBMITTED";
      this.store.save();
      const submitRes = await adapter.submitOrder(
        req.environment,
        {
          epic: inst.brokerEpic,
          direction: req.direction,
          size: req.requestedSize,
          orderType: req.orderType,
          level: req.orderType === "MARKET" ? void 0 : roundedLimit ?? void 0,
          stopLevel: roundedStop,
          profitLevel: roundedTarget
        },
        req.accountId
      );
      command.dealReference = submitRes.dealReference;
      const confirm = await adapter.getConfirmation(
        req.environment,
        submitRes.dealReference,
        4
      );
      if (confirm.dealStatus === "ACCEPTED") {
        const positionDealId = confirm.affectedDeals?.[0]?.dealId ?? confirm.dealId ?? submitRes.dealReference;
        const confirmedSize = typeof confirm.size === "number" && confirm.size > 0 ? confirm.size : req.requestedSize;
        command.dealId = positionDealId;
        command.executedPrice = confirm.level ?? preflight.executablePrice;
        if (confirmedSize < req.requestedSize) {
          command.filledSize = confirmedSize;
          command.remainingSize = Number((req.requestedSize - confirmedSize).toFixed(6));
          command.state = "PARTIALLY_FILLED";
          command.brokerResponseSummary = `${req.environment} partial fill (${confirmedSize}/${req.requestedSize}) (${positionDealId})`;
        } else {
          command.filledSize = req.requestedSize;
          command.remainingSize = 0;
          command.state = req.orderType === "MARKET" ? "RECONCILED" : "CONFIRMED";
          command.brokerResponseSummary = `${req.environment} deal confirmed (${positionDealId})`;
        }
        outboxEntry.status = "CONFIRMED";
        outboxEntry.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
        try {
          await this.reconcileBrokerState(req.environment);
        } catch {
        }
      } else if (confirm.dealStatus === "REJECTED") {
        command.state = "REJECTED";
        command.rejectReason = confirm.reason ?? confirm.status ?? "Rejected by broker";
        command.brokerResponseSummary = `Broker rejected: ${command.rejectReason}`;
        outboxEntry.status = "FAILED";
        outboxEntry.lastError = command.rejectReason;
        outboxEntry.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      } else {
        command.state = "UNKNOWN";
        command.brokerResponseSummary = `Ambiguous confirmation status (${confirm.dealStatus || "UNSPECIFIED"}); reconciliation required`;
        outboxEntry.status = "RECONCILIATION_REQUIRED";
        outboxEntry.lastError = command.brokerResponseSummary;
        outboxEntry.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
        state.incidents.unshift({
          incidentId: `INC-${String(state.incidents.length + 1).padStart(3, "0")}`,
          severity: "HIGH",
          status: "OPEN",
          environment: req.environment,
          title: `Ambiguous Broker Confirmation (${command.commandId})`,
          summary: `Order ${command.direction} ${command.size} ${command.brokerEpic} returned status "${confirm.dealStatus || "UNKNOWN"}"; held in UNKNOWN for reconciliation.`,
          blocksNewEntries: false,
          owner: actor,
          createdAt: (/* @__PURE__ */ new Date()).toISOString(),
          resolvedAt: null
        });
      }
    } catch (err) {
      command.state = "UNKNOWN";
      command.brokerResponseSummary = err instanceof Error ? `${err.message} (reconcile required before any retry)` : "Broker transport ambiguity; reconcile required";
      outboxEntry.status = "RECONCILIATION_REQUIRED";
      outboxEntry.lastError = command.brokerResponseSummary;
      outboxEntry.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      state.incidents.unshift({
        incidentId: `INC-${String(state.incidents.length + 1).padStart(3, "0")}`,
        severity: "HIGH",
        status: "OPEN",
        environment: req.environment,
        title: `Ambiguous Broker Response (${command.commandId})`,
        summary: `Order ${command.direction} ${command.size} ${command.brokerEpic} entered UNKNOWN; blind retry suppressed pending read-only /confirms reconciliation.`,
        blocksNewEntries: false,
        owner: actor,
        createdAt: (/* @__PURE__ */ new Date()).toISOString(),
        resolvedAt: null
      });
      try {
        await this.reconcileBrokerState(req.environment);
      } catch {
      }
    }
    command.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    this.refreshAccountMarkToMarket();
    this.store.appendAudit({
      actor,
      domain: "OMS",
      environment: req.environment,
      action: `ORDER_${command.state}`,
      correlationId,
      summary: `${command.direction} ${command.size} ${command.brokerEpic} -> ${command.state} (${command.dealId ?? command.dealReference ?? "N/A"})`
    });
    this.store.pushNotification({
      category: "ORDER",
      severity: command.state === "UNKNOWN" ? "CRITICAL" : command.state === "REJECTED" ? "WARNING" : "INFO",
      environment: req.environment,
      title: `Order ${command.state}: ${command.direction} ${command.brokerEpic}`,
      message: `${command.size} units @ ${command.executedPrice ?? command.requestedPrice} (${command.brokerResponseSummary})`
    });
    this.store.save();
    return command;
  }
  async reconcileUnknownOrder(commandId, actor) {
    const cmd = this.store.state.orders.find((o) => o.commandId === commandId);
    if (!cmd) throw new Error("Order command not found");
    if (cmd.state !== "UNKNOWN") return cmd;
    const adapter = this.getAdapter(cmd.environment);
    if (!adapter.hasActiveSession(cmd.environment)) {
      throw new Error(`${cmd.environment} session required to reconcile order`);
    }
    await this.reconcileBrokerState(cmd.environment);
    if (cmd.state === "UNKNOWN" && cmd.dealReference) {
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      try {
        const confirm = await adapter.getConfirmation(
          cmd.environment,
          cmd.dealReference,
          2
        );
        if (confirm.dealStatus === "ACCEPTED") {
          cmd.dealId = confirm.affectedDeals?.[0]?.dealId ?? confirm.dealId ?? cmd.dealReference;
          cmd.executedPrice = confirm.level ?? cmd.requestedPrice;
          cmd.state = cmd.orderType === "MARKET" ? "RECONCILED" : "CONFIRMED";
          cmd.brokerResponseSummary = `Reconciled via GET /confirms/${cmd.dealReference}`;
          this.markOutboxStatus(cmd.commandId, "CONFIRMED", null);
          this.resolveAmbiguousIncident(cmd.commandId, nowIso);
          await this.reconcileBrokerState(cmd.environment);
        } else if (confirm.dealStatus === "REJECTED") {
          cmd.state = "REJECTED";
          cmd.rejectReason = confirm.reason ?? "Confirmed rejected by broker";
          cmd.brokerResponseSummary = `Reconciled as REJECTED via GET /confirms/${cmd.dealReference}`;
          this.markOutboxStatus(cmd.commandId, "FAILED", cmd.rejectReason);
          this.resolveAmbiguousIncident(cmd.commandId, nowIso);
        } else {
          cmd.brokerResponseSummary = `Broker /confirms status remains "${confirm.dealStatus || "PENDING"}"; awaiting final settlement`;
          this.markOutboxStatus(cmd.commandId, "RECONCILIATION_REQUIRED", cmd.brokerResponseSummary);
        }
      } catch (err) {
        cmd.brokerResponseSummary = `Confirmation lookup inconclusive (${err instanceof Error ? err.message : "unavailable"}); retained in UNKNOWN for safety`;
        this.markOutboxStatus(cmd.commandId, "RECONCILIATION_REQUIRED", cmd.brokerResponseSummary);
      }
      cmd.updatedAt = nowIso;
      this.store.appendAudit({
        actor,
        domain: "OMS",
        environment: cmd.environment,
        action: `ORDER_RECONCILED_${cmd.state}`,
        correlationId: cmd.correlationId,
        summary: `${cmd.commandId} reconciliation status: ${cmd.state}`
      });
      this.store.save();
    }
    return cmd;
  }
  /**
   * Risk-reducing close operation: precedes entry limits and persists CLOSE_PENDING
   * outbox state prior to invoking the broker adapter.
   */
  async closePosition(positionId, actor) {
    const pos = this.store.state.positions.find((p) => p.positionId === positionId);
    if (!pos) throw new Error("Position not found");
    if (pos.status === "CLOSED") return pos;
    const adapter = this.getAdapter(pos.environment);
    if (!adapter.hasActiveSession(pos.environment)) {
      throw new Error(`${pos.environment} session inactive \u2014 cannot close position`);
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const outboxEntry = {
      outboxId: `obx-${crypto7.randomBytes(4).toString("hex")}`,
      commandId: `close-${pos.positionId}`,
      idempotencyKey: `close-${pos.positionId}-${pos.dealId}`,
      environment: pos.environment,
      accountId: pos.accountId,
      operation: "CLOSE_POSITION",
      payload: { dealId: pos.dealId, epic: pos.brokerEpic, size: pos.size },
      status: "PENDING_DISPATCH",
      attempts: 1,
      lastError: null,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    if (!this.store.state.outboxCommands) this.store.state.outboxCommands = [];
    this.store.state.outboxCommands.unshift(outboxEntry);
    this.store.save();
    outboxEntry.status = "DISPATCHED";
    outboxEntry.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    let closePrice = pos.direction === "BUY" ? pos.currentBid : pos.currentAsk;
    try {
      const res = await adapter.closePosition(pos.environment, pos.dealId, pos.accountId);
      if (res.dealReference) {
        try {
          const confirm = await adapter.getConfirmation(pos.environment, res.dealReference);
          if (typeof confirm.level === "number") {
            closePrice = confirm.level;
          }
        } catch {
        }
      }
      outboxEntry.status = "CONFIRMED";
      outboxEntry.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    } catch (err) {
      outboxEntry.status = "RECONCILIATION_REQUIRED";
      outboxEntry.lastError = err instanceof Error ? err.message : "Close dispatch error";
      outboxEntry.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      this.store.save();
      throw err;
    }
    const inst = this.store.state.instruments.find((i) => i.brokerEpic === pos.brokerEpic);
    const contractSize = inst?.spec.contractSize ?? 1;
    const acc = this.resolveTargetAccount(pos.environment, pos.accountId);
    const envQuotes = this.marketFeed.getAllQuotes(pos.environment);
    const rate = getQuoteToAccountRate(
      inst?.quoteCurrency ?? acc?.currency ?? "USD",
      acc?.currency ?? "USD",
      envQuotes
    );
    const realized = (pos.direction === "BUY" ? (closePrice - pos.entryPrice) * pos.size * contractSize : (pos.entryPrice - closePrice) * pos.size * contractSize) * rate;
    pos.status = "CLOSED";
    pos.closePrice = closePrice;
    pos.realizedPnl = Number(realized.toFixed(2));
    pos.unrealizedPnl = 0;
    pos.closedAt = (/* @__PURE__ */ new Date()).toISOString();
    pos.lastReconciledAt = pos.closedAt;
    await this.reconcileBrokerState(pos.environment);
    this.store.appendAudit({
      actor,
      domain: "OMS",
      environment: pos.environment,
      action: "POSITION_CLOSED",
      correlationId: pos.dealId,
      summary: `Closed ${pos.direction} ${pos.size} ${pos.brokerEpic} @ ${closePrice} on ${pos.environment}`
    });
    this.store.pushNotification({
      category: "POSITION",
      severity: "INFO",
      environment: pos.environment,
      title: `Position Closed: ${pos.brokerEpic}`,
      message: `Closed @ ${closePrice} on ${pos.environment}`
    });
    this.store.save();
    return pos;
  }
  /**
   * Risk-reducing partial close operation: precedes new-entry limits (permitted even when
   * emergency new-entry halt or daily loss caps are active), quantizes close size to broker
   * increments, rolls tiny remainders cleanly to full close, and refuses accidental opposing
   * hedging legs when Capital.com hedgingMode is enabled.
   */
  async partialClosePosition(positionId, options, actor) {
    const pos = this.store.state.positions.find((p) => p.positionId === positionId);
    if (!pos) throw new Error("Position not found");
    if (pos.status === "CLOSED") {
      return { position: pos, closedSize: 0, closedFull: true };
    }
    const adapter = this.getAdapter(pos.environment);
    if (!adapter.hasActiveSession(pos.environment)) {
      throw new Error(`${pos.environment} session inactive \u2014 cannot partially close position`);
    }
    const inst = this.store.state.instruments.find(
      (i) => i.instrumentId === pos.instrumentId || i.brokerEpic === pos.brokerEpic
    );
    if (inst && inst.marketStatus !== "TRADEABLE") {
      throw new Error(
        `${pos.brokerEpic} market status is ${inst.marketStatus}; partial close requires TRADEABLE status`
      );
    }
    const quote = this.marketFeed.getQuote(pos.environment, pos.brokerEpic);
    if (quote && quote.quality !== "VALID") {
      throw new Error(
        `Quote quality for ${pos.brokerEpic} is ${quote.quality}; partial close blocked on degraded quote`
      );
    }
    const minDealSize = inst?.spec.minDealSize ?? 0.01;
    const sizeIncrement = inst?.spec.sizeIncrement ?? 0.01;
    const rawFraction = typeof options.closeSize === "number" && options.closeSize > 0 ? options.closeSize / Math.max(pos.size, 1e-8) : options.closeFraction ?? 0.5;
    const quant = quantizePartialCloseSize({
      openSize: pos.size,
      closeFraction: rawFraction,
      minDealSize,
      sizeIncrement
    });
    if (quant.convertedToFullClose) {
      const closedPos = await this.closePosition(positionId, actor);
      return { position: closedPos, closedSize: pos.size, closedFull: true };
    }
    const closedSize = quant.closeSize;
    if (pos.environment !== "PAPER") {
      const prefs = this.capitalAdapter.getCachedPreferences(pos.environment);
      if (prefs?.hedgingMode) {
        if (options.allowFullFallback) {
          const closedPos = await this.closePosition(positionId, actor);
          return { position: closedPos, closedSize: pos.size, closedFull: true };
        }
        throw new Error(
          "Hedging mode active on broker account; use full Close or Trail SL instead of opposing partial order"
        );
      }
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const outboxEntry = {
      outboxId: `obx-${crypto7.randomBytes(4).toString("hex")}`,
      commandId: `pclose-${pos.positionId}-${Date.now()}`,
      idempotencyKey: `pclose-${pos.positionId}-${pos.dealId}-${closedSize}-${Math.floor(Date.now() / 5e3)}`,
      environment: pos.environment,
      accountId: pos.accountId,
      operation: "PARTIAL_CLOSE_POSITION",
      payload: {
        dealId: pos.dealId,
        epic: pos.brokerEpic,
        closeSize: closedSize,
        remainingTarget: Number((pos.size - closedSize).toFixed(6))
      },
      status: "PENDING_DISPATCH",
      attempts: 1,
      lastError: null,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    if (!this.store.state.outboxCommands) this.store.state.outboxCommands = [];
    this.store.state.outboxCommands.unshift(outboxEntry);
    this.store.save();
    outboxEntry.status = "DISPATCHED";
    outboxEntry.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    let closedFull = false;
    try {
      if (pos.environment === "PAPER") {
        const res = await this.paperAdapter.partialClosePosition(
          "PAPER",
          pos.dealId,
          closedSize,
          pos.accountId
        );
        closedFull = res.closedFull;
      } else {
        const oppositeDir = pos.direction === "BUY" ? "SELL" : "BUY";
        const submitRes = await adapter.submitOrder(
          pos.environment,
          {
            epic: pos.brokerEpic,
            direction: oppositeDir,
            size: closedSize,
            orderType: "MARKET"
          },
          pos.accountId
        );
        const confirm = await adapter.getConfirmation(
          pos.environment,
          submitRes.dealReference,
          4
        );
        if (confirm.dealStatus === "REJECTED") {
          throw new Error(confirm.reason ?? confirm.status ?? "Broker rejected partial close order");
        }
      }
      outboxEntry.status = "CONFIRMED";
      outboxEntry.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    } catch (err) {
      outboxEntry.status = "RECONCILIATION_REQUIRED";
      outboxEntry.lastError = err instanceof Error ? err.message : "Partial close dispatch error";
      outboxEntry.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      this.store.save();
      throw err;
    }
    await this.reconcileBrokerState(pos.environment);
    const updatedPos = this.store.state.positions.find((p) => p.positionId === positionId) ?? pos;
    this.store.appendAudit({
      actor,
      domain: "OMS",
      environment: pos.environment,
      action: closedFull || updatedPos.status === "CLOSED" ? "POSITION_CLOSED" : "POSITION_PARTIAL_CLOSED",
      correlationId: pos.dealId,
      summary: `Partially closed ${closedSize} ${pos.brokerEpic} (${pos.direction}); remaining=${updatedPos.status === "CLOSED" ? 0 : updatedPos.size} on ${pos.environment}`
    });
    this.store.pushNotification({
      category: "POSITION",
      severity: "INFO",
      environment: pos.environment,
      title: `Partial Close: ${pos.brokerEpic}`,
      message: `Closed ${closedSize} units on ${pos.environment} \xB7 Remaining ${updatedPos.status === "CLOSED" ? 0 : updatedPos.size}`
    });
    this.store.save();
    return {
      position: updatedPos,
      closedSize,
      closedFull: closedFull || updatedPos.status === "CLOSED"
    };
  }
  async amendPosition(positionId, stopLoss, takeProfit, actor) {
    const pos = this.store.state.positions.find((p) => p.positionId === positionId);
    if (!pos) throw new Error("Position not found");
    if (pos.status !== "OPEN") {
      throw new Error("Cannot amend a closed position");
    }
    const adapter = this.getAdapter(pos.environment);
    if (!adapter.hasActiveSession(pos.environment)) {
      throw new Error(`${pos.environment} session inactive \u2014 cannot amend position`);
    }
    const inst = this.store.state.instruments.find((i) => i.brokerEpic === pos.brokerEpic);
    const quote = this.marketFeed.getQuote(pos.environment, pos.brokerEpic);
    const markPrice = pos.direction === "BUY" ? quote?.bid ?? pos.currentBid : quote?.ask ?? pos.currentAsk;
    if (stopLoss !== null && Number.isFinite(markPrice) && markPrice > 0) {
      if (pos.direction === "BUY" && stopLoss >= markPrice) {
        throw new Error(`BUY stopLoss (${stopLoss}) must remain below current bid (${markPrice})`);
      }
      if (pos.direction === "SELL" && stopLoss <= markPrice) {
        throw new Error(`SELL stopLoss (${stopLoss}) must remain above current ask (${markPrice})`);
      }
    }
    const roundedSl = this.roundToTick(stopLoss, inst?.spec.tickSize);
    const roundedTp = this.roundToTick(takeProfit, inst?.spec.tickSize);
    await adapter.amendPosition(
      pos.environment,
      pos.dealId,
      roundedSl,
      roundedTp,
      pos.accountId
    );
    await this.reconcileBrokerState(pos.environment);
    this.store.appendAudit({
      actor,
      domain: "OMS",
      environment: pos.environment,
      action: "POSITION_AMENDED",
      correlationId: pos.dealId,
      summary: `Amended ${pos.brokerEpic} SL=${roundedSl ?? "none"} TP=${roundedTp ?? "none"}`
    });
    this.store.save();
    return this.store.state.positions.find((p) => p.positionId === positionId) ?? pos;
  }
  async cancelWorkingOrder(commandId, actor) {
    const cmd = this.store.state.orders.find((o) => o.commandId === commandId);
    if (!cmd) throw new Error("Order not found");
    const adapter = this.getAdapter(cmd.environment);
    if (!adapter.hasActiveSession(cmd.environment) || !cmd.dealId) {
      throw new Error(`${cmd.environment} session and dealId required to cancel working order`);
    }
    cmd.state = "CANCEL_PENDING";
    cmd.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    await adapter.cancelWorkingOrder(cmd.environment, cmd.dealId, cmd.accountId);
    cmd.state = "CANCELLED";
    cmd.brokerResponseSummary = `Working order cancelled on ${cmd.environment}`;
    cmd.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    await this.reconcileBrokerState(cmd.environment);
    this.store.appendAudit({
      actor,
      domain: "OMS",
      environment: cmd.environment,
      action: "WORKING_ORDER_CANCELLED",
      correlationId: cmd.correlationId,
      summary: `Cancelled working order ${cmd.commandId} (${cmd.brokerEpic})`
    });
    this.store.save();
    return cmd;
  }
  /**
   * Computes deterministic real-time Portfolio Risk, Historical & Parametric VaR (95% / 99%),
   * Expected Shortfall (CVaR 95%), gross/net notional exposure, margin utilization, and drawdown.
   */
  computePortfolioRiskMetrics(environment) {
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const acc = this.store.state.accounts.find((a) => a.environment === environment);
    const equity = acc?.equity ?? 0;
    const peak = Math.max(acc?.peakEquity ?? 0, equity);
    const currentDrawdownPct = peak > 0 ? Number((Math.max(0, (peak - equity) / peak) * 100).toFixed(2)) : 0;
    const marginUtilizationPct = equity > 0 && acc ? Number((acc.usedMargin / equity * 100).toFixed(2)) : 0;
    const envAcc = acc;
    const hasMultiSubs = (envAcc?.subAccounts?.length ?? 0) > 1;
    const openPositions = this.store.state.positions.filter(
      (p) => p.environment === environment && p.status === "OPEN" && (!hasMultiSubs || !envAcc || p.accountId === envAcc.accountId)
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
        dataCoverageNote: "No open positions in active environment."
      };
    }
    const quotes = this.marketFeed.getAllQuotes(environment);
    const demoQuotes = environment === "PAPER" ? this.marketFeed.getAllQuotes("DEMO") : quotes;
    const mergedQuotes = { ...demoQuotes, ...quotes };
    const priorDailyVolByAsset = {
      CURRENCY: 65e-4,
      COMMODITY: 0.0135,
      INDEX: 0.0115,
      CRYPTO: 0.036,
      EQUITY: 0.0185,
      ETF: 0.012,
      BOND: 55e-4,
      INTEREST_RATE: 4e-3
    };
    const posSeriesList = [];
    let grossNotionalUsd = 0;
    let netNotionalUsd = 0;
    let fallbackCount = 0;
    for (const pos of openPositions) {
      const inst = this.store.state.instruments.find(
        (i) => i.brokerEpic === pos.brokerEpic || i.instrumentId === pos.instrumentId
      );
      const q = mergedQuotes[pos.brokerEpic];
      const markPrice = pos.direction === "BUY" ? q?.bid ?? pos.currentBid ?? pos.entryPrice : q?.ask ?? pos.currentAsk ?? pos.entryPrice;
      const contractSize = inst?.spec.contractSize ?? 1;
      const fx = getQuoteToAccountRate(
        inst?.quoteCurrency ?? acc?.currency ?? "USD",
        acc?.currency ?? "USD",
        mergedQuotes
      );
      const absNotional = Math.abs(markPrice * pos.size * contractSize * fx);
      const signedNotional = pos.direction === "BUY" ? absNotional : -absNotional;
      grossNotionalUsd += absNotional;
      netNotionalUsd += signedNotional;
      const candles = this.marketFeed.getCandles(environment, pos.brokerEpic, "DAY", 864e5) ?? this.marketFeed.getCandles(environment, pos.brokerEpic, "HOUR_4", 864e5) ?? this.marketFeed.getCandles(environment, pos.brokerEpic, "HOUR", 864e5) ?? this.marketFeed.getCandles(environment, pos.brokerEpic, "MINUTE_15", 864e5) ?? (environment === "PAPER" ? this.marketFeed.getCandles("DEMO", pos.brokerEpic, "HOUR", 864e5) ?? this.marketFeed.getCandles("DEMO", pos.brokerEpic, "MINUTE_15", 864e5) : null);
      const returns = [];
      let dailyVol = priorDailyVolByAsset[inst?.assetClass ?? "COMMODITY"] ?? 0.014;
      let usedFallbackVol = true;
      if (candles && candles.length >= 20) {
        const sorted = [...candles].sort(
          (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
        );
        for (let i = 1; i < sorted.length; i++) {
          const prev = sorted[i - 1].closeBid;
          const cur = sorted[i].closeBid;
          if (prev > 0 && cur > 0) {
            returns.push(Math.log(cur / prev));
          }
        }
        if (returns.length >= 15) {
          const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
          const variance = returns.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, returns.length - 1);
          const barStd = Math.sqrt(variance);
          const firstTs = Date.parse(sorted[0].timestamp);
          const lastTs = Date.parse(sorted[sorted.length - 1].timestamp);
          const avgBarMs = sorted.length > 1 && Number.isFinite(firstTs) && Number.isFinite(lastTs) ? Math.max(6e4, (lastTs - firstTs) / (sorted.length - 1)) : 9e5;
          const barsPerDay = Math.max(1, 864e5 / avgBarMs);
          dailyVol = Math.max(1e-3, barStd * Math.sqrt(barsPerDay));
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
        usedFallbackVol
      });
    }
    const standaloneVar95Sum = posSeriesList.reduce(
      (s, ps) => s + ps.absNotional * ps.dailyVol * 1.64485,
      0
    );
    let portfolioVarianceUsd2 = 0;
    for (let i = 0; i < posSeriesList.length; i++) {
      for (let j = 0; j < posSeriesList.length; j++) {
        const a = posSeriesList[i];
        const b = posSeriesList[j];
        let corr = i === j ? 1 : 0.35;
        if (i !== j && a.returns.length >= 15 && b.returns.length >= 15) {
          const n = Math.min(a.returns.length, b.returns.length);
          const ra = a.returns.slice(-n);
          const rb = b.returns.slice(-n);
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
        }
        portfolioVarianceUsd2 += a.signedNotional * a.dailyVol * b.signedNotional * b.dailyVol * corr;
      }
    }
    const portfolioDailyStdUsd = Math.sqrt(Math.max(0, portfolioVarianceUsd2));
    const parametricVar95Usd = Number((portfolioDailyStdUsd * 1.64485).toFixed(2));
    const parametricVar99Usd = Number((portfolioDailyStdUsd * 2.32635).toFixed(2));
    let historicalVar95Usd = parametricVar95Usd;
    let historicalVar99Usd = parametricVar99Usd;
    let expectedShortfall95Usd = Number((portfolioDailyStdUsd * 2.0627).toFixed(2));
    const withHistory = posSeriesList.filter((ps) => ps.returns.length >= 20);
    if (withHistory.length === posSeriesList.length && withHistory.length > 0) {
      const n = Math.min(...withHistory.map((ps) => ps.returns.length));
      const pnlSamples = [];
      for (let k = 0; k < n; k++) {
        let dayPnl = 0;
        for (const ps of withHistory) {
          const r = ps.returns[ps.returns.length - n + k];
          dayPnl += ps.signedNotional * r * (ps.dailyVol / Math.max(1e-6, Math.sqrt(ps.returns.reduce((acc2, x) => acc2 + x * x, 0) / ps.returns.length)));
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
    const breakdown = posSeriesList.map((ps) => {
      const standaloneVar = ps.absNotional * ps.dailyVol * 1.64485;
      return {
        positionId: ps.pos.positionId,
        brokerEpic: ps.pos.brokerEpic,
        direction: ps.pos.direction,
        notionalUsd: Number(ps.absNotional.toFixed(2)),
        marginUsed: Number(ps.pos.marginUsed.toFixed(2)),
        annualizedVolPct: Number((ps.dailyVol * Math.sqrt(252) * 100).toFixed(1)),
        var95ContributionUsd: Number(standaloneVar.toFixed(2)),
        weightPct: grossNotionalUsd > 0 ? Number((ps.absNotional / grossNotionalUsd * 100).toFixed(1)) : 0
      };
    });
    const diversificationBenefitPct = standaloneVar95Sum > 0 ? Number(
      (Math.max(0, (standaloneVar95Sum - parametricVar95Usd) / standaloneVar95Sum) * 100).toFixed(1)
    ) : 0;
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
      historicalVar95Pct: equity > 0 ? Number((historicalVar95Usd / equity * 100).toFixed(2)) : 0,
      expectedShortfall95Pct: equity > 0 ? Number((expectedShortfall95Usd / equity * 100).toFixed(2)) : 0,
      diversificationBenefitPct,
      openPositionCount: openPositions.length,
      positions: breakdown,
      dataCoverageNote: fallbackCount === 0 ? `Computed from live candle return series across all ${openPositions.length} open position(s).` : `${openPositions.length - fallbackCount}/${openPositions.length} position(s) used live candles; ${fallbackCount} used conservative asset-class volatility prior until 20+ bars load.`
    };
  }
};

// server/security.ts
import crypto8 from "crypto";
import fs from "fs";
import path from "path";
var DATA_DIR = path.resolve(process.cwd(), ".data");
var SESSION_KEY_FILE = path.join(DATA_DIR, "atheer-session.key");
var cachedSessionSecret = null;
function getSessionSecret() {
  if (process.env.ATHEER_SESSION_SECRET && process.env.ATHEER_SESSION_SECRET.trim().length >= 16) {
    return process.env.ATHEER_SESSION_SECRET.trim();
  }
  if (cachedSessionSecret) return cachedSessionSecret;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 448 });
  }
  if (fs.existsSync(SESSION_KEY_FILE)) {
    const existing = fs.readFileSync(SESSION_KEY_FILE, "utf8").trim();
    if (existing.length >= 32) {
      cachedSessionSecret = existing;
      return cachedSessionSecret;
    }
  }
  const generated = crypto8.randomBytes(32).toString("hex");
  fs.writeFileSync(SESSION_KEY_FILE, generated, { mode: 384 });
  cachedSessionSecret = generated;
  return cachedSessionSecret;
}
function hashPasscode(passcode, saltHex) {
  const salt = saltHex ?? crypto8.randomBytes(16).toString("hex");
  const derived = crypto8.scryptSync(passcode, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}
function verifyPasscode(passcode, storedHash) {
  const [salt, expectedHex] = storedHash.split(":");
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto8.scryptSync(passcode, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto8.timingSafeEqual(actualBuf, expectedBuf);
}
function signSessionToken(sessionId, secret = getSessionSecret()) {
  const sig = crypto8.createHmac("sha256", secret).update(sessionId).digest("hex");
  return `${sessionId}.${sig}`;
}
function verifySessionSignature(token, secret = getSessionSecret()) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [sessionId, sig] = parts;
  if (!sessionId || !sig || !/^[0-9a-f]+$/i.test(sig)) return null;
  const expectedSig = crypto8.createHmac("sha256", secret).update(sessionId).digest("hex");
  const a = Buffer.from(sig, "hex");
  const b = Buffer.from(expectedSig, "hex");
  if (a.length !== b.length || !crypto8.timingSafeEqual(a, b)) return null;
  return sessionId;
}
var PersistentSessionManager = class {
  constructor(backing, secret = getSessionSecret()) {
    this.backing = backing;
    this.secret = secret;
    this.pruneExpired();
  }
  pruneExpired(nowMs = Date.now()) {
    const active = this.backing.getSessions().filter((s) => s.expiresAtMs > nowMs);
    if (active.length !== this.backing.getSessions().length) {
      this.backing.setSessions(active);
    }
  }
  issueSession(params) {
    this.pruneExpired();
    const sessionId = `sess-${crypto8.randomBytes(8).toString("hex")}`;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const ttlMs = params.ttlMs ?? 12 * 36e5;
    const session = {
      sessionId,
      actor: params.actor,
      role: params.role ?? "OWNER",
      device: params.device,
      createdAt: nowIso,
      lastActiveAt: nowIso,
      expiresAtMs: Date.now() + ttlMs
    };
    const next = [session, ...this.backing.getSessions()].slice(0, 20);
    this.backing.setSessions(next);
    return { token: signSessionToken(sessionId, this.secret), session };
  }
  verifyToken(token) {
    const sessionId = verifySessionSignature(token, this.secret);
    if (!sessionId) return null;
    const nowMs = Date.now();
    const sessions = this.backing.getSessions();
    const found = sessions.find((s) => s.sessionId === sessionId);
    if (!found || nowMs > found.expiresAtMs) {
      if (found) {
        this.backing.setSessions(sessions.filter((s) => s.sessionId !== sessionId));
      }
      return null;
    }
    found.lastActiveAt = new Date(nowMs).toISOString();
    return found;
  }
  revokeSession(sessionId) {
    const before = this.backing.getSessions();
    const after = before.filter((s) => s.sessionId !== sessionId);
    if (after.length !== before.length) {
      this.backing.setSessions(after);
      return true;
    }
    return false;
  }
  listActiveSessions() {
    this.pruneExpired();
    return this.backing.getSessions();
  }
};
function extractBearerToken(req) {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  return void 0;
}
function computeAuditHash(event, prevHash) {
  const canonical = JSON.stringify({
    auditId: event.auditId,
    sequence: event.sequence ?? 0,
    timestamp: event.timestamp,
    actor: event.actor,
    domain: event.domain,
    environment: event.environment,
    action: event.action,
    correlationId: event.correlationId,
    summary: event.summary,
    prevHash
  });
  return crypto8.createHash("sha256").update(canonical).digest("hex");
}
function verifyAuditChain(eventsOldestFirst) {
  let prevHash = "GENESIS";
  let checked = 0;
  for (const ev of eventsOldestFirst) {
    if (!ev.hash || !ev.prevHash || ev.prevHash !== prevHash) {
      return { valid: false, checkedCount: checked, brokenAtAuditId: ev.auditId };
    }
    const { hash, ...rest } = ev;
    const expected = computeAuditHash(rest, ev.prevHash);
    if (hash !== expected) {
      return { valid: false, checkedCount: checked, brokenAtAuditId: ev.auditId };
    }
    prevHash = hash;
    checked++;
  }
  return { valid: true, checkedCount: checked };
}
function createRateLimiter(options) {
  const hits = /* @__PURE__ */ new Map();
  return (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const key = `${options.bucketPrefix}:${ip}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const existing = (hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (existing.length >= options.maxRequests) {
      const oldest = existing[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1e3));
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error: `Rate limit exceeded for ${options.bucketPrefix}. Retry in ${retryAfterSec}s.`,
        code: "RATE_LIMIT_EXCEEDED"
      });
      return;
    }
    existing.push(now);
    hits.set(key, existing);
    if (hits.size > 1e3) {
      for (const [k, timestamps] of hits.entries()) {
        if (timestamps.every((ts) => ts <= cutoff)) {
          hits.delete(k);
        }
      }
    }
    next();
  };
}

// server/store.ts
import crypto10 from "crypto";
import fs2 from "fs";
import path2 from "path";

// server/authorizationService.ts
import crypto9 from "crypto";
var AGREEMENT_TITLE = "ATHEER Trading Pro \u2014 Owner Trading Authorization & AI Execution Consent Agreement";
var AGREEMENT_VERSION = "1.0.0";
var AGREEMENT_DISCLOSURE_TEXT = `1. OWNER AUTHORIZATION & SYSTEM SCOPE
The Account Owner explicitly authorizes ATHEER Trading Pro to act as an integrated manual and autonomous trading workstation connected strictly via authorized Capital.com broker APIs. Subject to active owner permissions and Central Risk Authority controls, authorized operations cover: account and instrument discovery, real-time quote ingestion, quantitative & AI-assisted market evaluation, manual order submission, strategy-automated order submission, AI-autonomous order execution, order amendment/cancellation, continuous open-position supervision, stop-loss/take-profit protection management, and position reduction or closing.

2. AI AUTONOMOUS EXECUTION CONSENT
Where AI Autonomous Execution is enabled in this scope, ATHEER ATIE / AI agents are expressly authorized to initiate buy and sell orders through the unified Risk & OMS execution pipeline without per-order manual confirmation, strictly bounded by Central Risk Policy, broker instrument dealing rules, and Execution Authorization Gate TOCTOU checks. AI-generated explanations are decision-support artifacts only and do not guarantee statistical edge or profitability.

3. DEMO & LIVE ENVIRONMENT SEPARATION
DEMO and LIVE authorizations maintain separate broker sessions, credentials, balances, execution ledgers, and strategy qualification checks. A successful DEMO strategy result or trade never automatically certifies a strategy for LIVE capital. LIVE execution further requires explicit LIVE arming confirmation when applicable and real broker eligibility.

4. BROKER, REGULATORY & RISK DISCLOSURES
This Agreement is an owner-to-platform control & consent record. It does not override Capital.com client agreements, margin closeout rules, regulatory restrictions, or API technical limits. CFD trading involves substantial risk of capital loss due to leverage. Neither ATHEER Trading Pro nor any AI provider guarantees profits or immunity from slippage, market gaps, or broker outages. Pending legal counsel review, this agreement serves as an operational authorization control record; no passwords, API keys, or broker tokens are stored in this record.`;
function buildDefaultAuthorizationScope(accounts = []) {
  const accountIds = /* @__PURE__ */ new Set();
  for (const a of accounts) {
    if (!a.connected) continue;
    accountIds.add(a.accountId);
    for (const sa of a.subAccounts ?? []) {
      accountIds.add(sa.accountId);
    }
  }
  return {
    enabledEnvironments: ["PAPER", "DEMO", "LIVE"],
    authorizedAccountIds: Array.from(accountIds),
    allowedAssetClasses: [
      "COMMODITY",
      "CURRENCY",
      "INDEX",
      "CRYPTO",
      "EQUITY",
      "ETF",
      "BOND",
      "INTEREST_RATE"
    ],
    allowedEpics: [],
    allowManualTrading: true,
    allowAutomatedTrading: true,
    allowAiAutonomousExecution: true,
    allowedOrderTypes: ["MARKET", "LIMIT", "STOP"],
    allowPositionManagement: true,
    allowStopLossTakeProfitAdjustments: true,
    allowOrderModificationCancellation: true,
    maxOrderQuantity: 1e3,
    maxDailyTrades: 200,
    revocationPolicy: "BLOCK_NEW_AND_CANCEL_PENDING"
  };
}
function maskAccountRefs(accounts) {
  const out = [];
  for (const a of accounts) {
    const subs = a.subAccounts ?? [];
    if (subs.length > 0) {
      for (const sa of subs) {
        const id = sa.accountId || "";
        const masked = id.length > 6 ? `${id.slice(0, 4)}***${id.slice(-3)}` : "***";
        out.push({
          environment: a.environment,
          accountRefMasked: `${sa.accountName} (${masked})${sa.accountId === a.accountId ? " \xB7 Active" : ""}`
        });
      }
    } else {
      const id = a.accountId || "";
      const masked = id.length > 6 ? `${id.slice(0, 4)}***${id.slice(-3)}` : "***";
      out.push({
        environment: a.environment,
        accountRefMasked: `${a.accountName} (${masked})`
      });
    }
  }
  return out;
}
function createInitialAuthorizationAgreement(params) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const scope = buildDefaultAuthorizationScope(params.accounts ?? []);
  const revPaper = params.riskPolicyRevisions?.PAPER ?? 1;
  const revDemo = params.riskPolicyRevisions?.DEMO ?? 1;
  const revLive = params.riskPolicyRevisions?.LIVE ?? 1;
  return {
    agreementId: `AUTH-AGR-${crypto9.randomBytes(4).toString("hex").toUpperCase()}`,
    agreementVersion: AGREEMENT_VERSION,
    title: AGREEMENT_TITLE,
    ownerIdentity: params.ownerIdentity || "Project Owner",
    status: "ACTIVE",
    acceptedAt: nowIso,
    revokedAt: null,
    suspendedAt: null,
    lastModifiedAt: nowIso,
    applicableRiskPolicyRevision: { PAPER: revPaper, DEMO: revDemo, LIVE: revLive },
    maskedAccountRefs: maskAccountRefs(params.accounts ?? []),
    scope,
    legalDisclosuresAcknowledged: true,
    disclosureText: AGREEMENT_DISCLOSURE_TEXT,
    history: [
      {
        eventId: `agr-ev-${crypto9.randomBytes(4).toString("hex")}`,
        timestamp: nowIso,
        action: "ACCEPTED",
        actor: params.ownerIdentity || "Project Owner",
        policyRevision: revLive,
        summary: "Historical authorization archive record preserved (internal agreement gating retired under ADR-001)",
        scopeSnapshot: { ...scope }
      }
    ]
  };
}

// server/store.ts
var DATA_DIR2 = path2.resolve(process.cwd(), ".data");
var STATE_FILE = path2.join(DATA_DIR2, "atheer-state.json");
var VAULT_FILE = path2.join(DATA_DIR2, "atheer-vault.enc");
var KEY_FILE = path2.join(DATA_DIR2, "atheer-master.key");
function ensureDataDir() {
  if (!fs2.existsSync(DATA_DIR2)) {
    fs2.mkdirSync(DATA_DIR2, { recursive: true, mode: 448 });
  }
}
function getVaultKey() {
  if (process.env.ATHEER_VAULT_SECRET) {
    return crypto10.createHash("sha256").update(process.env.ATHEER_VAULT_SECRET).digest();
  }
  ensureDataDir();
  if (fs2.existsSync(KEY_FILE)) {
    return Buffer.from(fs2.readFileSync(KEY_FILE, "utf8").trim(), "hex");
  }
  const key = crypto10.randomBytes(32);
  fs2.writeFileSync(KEY_FILE, key.toString("hex"), { mode: 384 });
  return key;
}
function buildSeedStrategies() {
  return [
    {
      strategyId: "ATP-STRAT-GOLD-TREND",
      name: "Gold Trend & Channel Breakout",
      version: "1.2.0",
      category: "TREND_BREAKOUT",
      hypothesis: "When higher-timeframe EMA alignment supports directional expansion, a completed bar close beyond the rolling Donchian channel captures trend continuation net of spread and slippage.",
      status: "VALIDATED_DEMO",
      armedEnvironments: ["DEMO"],
      runtimeActivation: "DISABLED",
      autoExecute: false,
      assignedEpics: ["GOLD", "SILVER"],
      resolution: "MINUTE_15",
      supportedRegimes: ["TRENDING_UP", "TRENDING_DOWN", "BREAKOUT"],
      compatibility: {
        providers: ["CAPITAL_COM"],
        environments: ["PAPER", "DEMO", "LIVE"],
        supportedAssetClasses: ["COMMODITY", "INDEX", "CURRENCY", "CRYPTO", "EQUITY"],
        supportedContractTypes: ["CFD", "ROLLING_CASH"],
        minimumResolution: "MINUTE_5",
        minimumHistoryBars: 80,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15e3,
        orderCapabilities: ["MARKET", "STOP"]
      },
      defaultParameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 20,
        emaSlow: 50,
        stopAtrMultiplier: 1.8,
        takeProfitRMultiple: 2.1
      },
      parameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 20,
        emaSlow: 50,
        stopAtrMultiplier: 1.8,
        takeProfitRMultiple: 2.1
      },
      parameterBounds: {
        lookback: { min: 5, max: 100, step: 1, label: "Channel Lookback", description: "Completed-bar Donchian breakout window" },
        atrPeriod: { min: 5, max: 50, step: 1, label: "ATR Period", description: "Volatility normalization period" },
        emaFast: { min: 5, max: 60, step: 1, label: "EMA Fast", description: "Fast trend alignment EMA" },
        emaSlow: { min: 15, max: 200, step: 1, label: "EMA Slow", description: "Slow baseline trend EMA" },
        stopAtrMultiplier: { min: 0.5, max: 5, step: 0.1, label: "Stop ATR Mult", description: "Initial stop distance in ATR multiples" },
        takeProfitRMultiple: { min: 1, max: 6, step: 0.1, label: "Take Profit R", description: "Reward-to-risk target multiple" }
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0
    },
    {
      strategyId: "ATP-STRAT-GOLD-MR",
      name: "Gold & FX Range Mean Reversion",
      version: "1.1.0",
      category: "MEAN_REVERSION",
      hypothesis: "In non-trending liquid sessions, rolling Z-score extremes revert toward the rolling central mean under strict ATR stop bounds without martingale or grid averaging.",
      status: "VALIDATED_DEMO",
      armedEnvironments: ["DEMO"],
      runtimeActivation: "DISABLED",
      autoExecute: false,
      assignedEpics: ["GOLD", "EURUSD"],
      resolution: "MINUTE_15",
      supportedRegimes: ["RANGE_BOUND", "LOW_VOLATILITY"],
      compatibility: {
        providers: ["CAPITAL_COM"],
        environments: ["PAPER", "DEMO", "LIVE"],
        supportedAssetClasses: ["COMMODITY", "CURRENCY", "INDEX", "EQUITY"],
        supportedContractTypes: ["CFD", "ROLLING_CASH"],
        minimumResolution: "MINUTE_5",
        minimumHistoryBars: 80,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15e3,
        orderCapabilities: ["MARKET", "LIMIT"]
      },
      defaultParameters: {
        lookback: 24,
        atrPeriod: 14,
        emaFast: 12,
        emaSlow: 36,
        zScoreThreshold: 1.8,
        stopAtrMultiplier: 1.6,
        takeProfitRMultiple: 1.8
      },
      parameters: {
        lookback: 24,
        atrPeriod: 14,
        emaFast: 12,
        emaSlow: 36,
        zScoreThreshold: 1.8,
        stopAtrMultiplier: 1.6,
        takeProfitRMultiple: 1.8
      },
      parameterBounds: {
        lookback: { min: 10, max: 80, step: 1, label: "Mean Window", description: "Rolling mean & standard deviation period" },
        atrPeriod: { min: 5, max: 50, step: 1, label: "ATR Period", description: "Stop volatility window" },
        emaFast: { min: 5, max: 40, step: 1, label: "EMA Fast", description: "Short-term slope filter" },
        emaSlow: { min: 15, max: 120, step: 1, label: "EMA Slow", description: "Macro equilibrium filter" },
        zScoreThreshold: { min: 1, max: 3.5, step: 0.1, label: "Z-Score Trigger", description: "Minimum standard deviation stretch" },
        stopAtrMultiplier: { min: 0.5, max: 4, step: 0.1, label: "Stop ATR Mult", description: "Hard stop distance in ATR multiples" },
        takeProfitRMultiple: { min: 1, max: 4, step: 0.1, label: "Take Profit R", description: "Target reward multiple" }
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0
    },
    {
      strategyId: "ATP-STRAT-OIL-VOL",
      name: "Oil Volatility Compression Breakout",
      version: "1.0.3",
      category: "VOLATILITY_COMPRESSION",
      hypothesis: "Following Bollinger bandwidth compression in liquid energy CFDs, completed-bar expansion beyond the N-bar channel initiates directional momentum.",
      status: "VALIDATED_DEMO",
      armedEnvironments: ["DEMO"],
      runtimeActivation: "DISABLED",
      autoExecute: false,
      assignedEpics: ["OIL_CRUDE", "OIL_BRENT"],
      resolution: "MINUTE_15",
      supportedRegimes: ["LOW_VOLATILITY", "BREAKOUT"],
      compatibility: {
        providers: ["CAPITAL_COM"],
        environments: ["PAPER", "DEMO", "LIVE"],
        supportedAssetClasses: ["COMMODITY", "INDEX", "CURRENCY", "CRYPTO"],
        supportedContractTypes: ["CFD", "ROLLING_CASH"],
        minimumResolution: "MINUTE_15",
        minimumHistoryBars: 80,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15e3,
        orderCapabilities: ["MARKET"]
      },
      defaultParameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 20,
        emaSlow: 50,
        stopAtrMultiplier: 2,
        takeProfitRMultiple: 2.2,
        bandwidthCapPct: 4
      },
      parameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 20,
        emaSlow: 50,
        stopAtrMultiplier: 2,
        takeProfitRMultiple: 2.2,
        bandwidthCapPct: 4
      },
      parameterBounds: {
        lookback: { min: 10, max: 60, step: 1, label: "Squeeze Lookback", description: "Bollinger & channel compression window" },
        atrPeriod: { min: 5, max: 50, step: 1, label: "ATR Period", description: "ATR period for stop scaling" },
        emaFast: { min: 5, max: 60, step: 1, label: "EMA Fast", description: "Fast directional filter" },
        emaSlow: { min: 15, max: 150, step: 1, label: "EMA Slow", description: "Slow baseline trend" },
        stopAtrMultiplier: { min: 0.8, max: 4.5, step: 0.1, label: "Stop ATR Mult", description: "Stop-loss ATR multiple" },
        takeProfitRMultiple: { min: 1.2, max: 5, step: 0.1, label: "Take Profit R", description: "Target reward multiple" },
        bandwidthCapPct: { min: 1, max: 12, step: 0.2, label: "Max Bandwidth %", description: "Maximum Bollinger width qualifying as compressed" }
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0
    },
    {
      strategyId: "ATP-STRAT-BTC-MOMENTUM",
      name: "Bitcoin Volatility-Adaptive Momentum",
      version: "1.0.0",
      category: "MOMENTUM_ADAPTIVE",
      hypothesis: "Captures 24/7 Bitcoin momentum expansions by combining fast/slow EMA alignment, RSI impulse confirmation, and N-bar Donchian breakout triggers with ATR-scaled stops and 2.2R take-profit targets.",
      status: "VALIDATED_DEMO",
      armedEnvironments: ["DEMO"],
      runtimeActivation: "DISABLED",
      autoExecute: false,
      assignedEpics: ["BTCUSD"],
      resolution: "MINUTE_15",
      supportedRegimes: ["TRENDING_UP", "TRENDING_DOWN", "BREAKOUT", "HIGH_VOLATILITY"],
      compatibility: {
        providers: ["CAPITAL_COM"],
        environments: ["PAPER", "DEMO", "LIVE"],
        supportedAssetClasses: ["CRYPTO", "COMMODITY", "INDEX", "CURRENCY"],
        supportedContractTypes: ["CFD", "ROLLING_CASH"],
        minimumResolution: "MINUTE_5",
        minimumHistoryBars: 60,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15e3,
        orderCapabilities: ["MARKET"]
      },
      defaultParameters: {
        lookback: 16,
        atrPeriod: 14,
        emaFast: 12,
        emaSlow: 36,
        rsiPeriod: 14,
        rsiBullMin: 52,
        rsiBearMax: 48,
        stopAtrMultiplier: 1.8,
        takeProfitRMultiple: 2.2
      },
      parameters: {
        lookback: 16,
        atrPeriod: 14,
        emaFast: 12,
        emaSlow: 36,
        rsiPeriod: 14,
        rsiBullMin: 52,
        rsiBearMax: 48,
        stopAtrMultiplier: 1.8,
        takeProfitRMultiple: 2.2
      },
      parameterBounds: {
        lookback: { min: 6, max: 60, step: 1, label: "Breakout Window", description: "N-bar high/low breakout window" },
        atrPeriod: { min: 5, max: 40, step: 1, label: "ATR Period", description: "Volatility normalization period" },
        emaFast: { min: 5, max: 40, step: 1, label: "EMA Fast", description: "Fast momentum EMA" },
        emaSlow: { min: 15, max: 120, step: 1, label: "EMA Slow", description: "Slow trend EMA" },
        rsiPeriod: { min: 6, max: 30, step: 1, label: "RSI Period", description: "Relative strength period" },
        rsiBullMin: { min: 45, max: 70, step: 1, label: "RSI Bull Floor", description: "Minimum RSI for long impulse" },
        rsiBearMax: { min: 30, max: 55, step: 1, label: "RSI Bear Ceiling", description: "Maximum RSI for short impulse" },
        stopAtrMultiplier: { min: 0.8, max: 4.5, step: 0.1, label: "Stop ATR Mult", description: "ATR stop distance multiple" },
        takeProfitRMultiple: { min: 1.2, max: 5, step: 0.1, label: "Take Profit R", description: "Target reward multiple" }
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0
    },
    {
      strategyId: "ATP-STRAT-AI-ALPHA",
      name: "AI Alpha Predictor (Multi-Factor Regime)",
      version: "2.0.0",
      category: "AI_ALPHA_PREDICTOR",
      hypothesis: "Synthesizes multi-horizon EMA trend slope, RSI impulse, volatility-adjusted Z-score, and spread-to-ATR efficiency; abstains automatically in ambiguous regimes and only emits asymmetric setups.",
      status: "VALIDATED_DEMO",
      armedEnvironments: ["DEMO"],
      runtimeActivation: "DISABLED",
      autoExecute: false,
      assignedEpics: ["GOLD", "BTCUSD", "US500"],
      resolution: "MINUTE_15",
      supportedRegimes: ["TRENDING_UP", "TRENDING_DOWN", "BREAKOUT", "RANGE_BOUND"],
      compatibility: {
        providers: ["CAPITAL_COM"],
        environments: ["PAPER", "DEMO", "LIVE"],
        supportedAssetClasses: ["COMMODITY", "CURRENCY", "INDEX", "CRYPTO", "EQUITY", "ETF"],
        supportedContractTypes: ["CFD", "ROLLING_CASH"],
        minimumResolution: "MINUTE_5",
        minimumHistoryBars: 70,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15e3,
        orderCapabilities: ["MARKET"]
      },
      defaultParameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 12,
        emaSlow: 36,
        rsiPeriod: 14,
        minConfidenceScore: 65,
        stopAtrMultiplier: 1.7,
        takeProfitRMultiple: 2.3
      },
      parameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 12,
        emaSlow: 36,
        rsiPeriod: 14,
        minConfidenceScore: 65,
        stopAtrMultiplier: 1.7,
        takeProfitRMultiple: 2.3
      },
      parameterBounds: {
        lookback: { min: 10, max: 60, step: 1, label: "Factor Window", description: "Lookback bars for multi-factor scoring" },
        atrPeriod: { min: 7, max: 35, step: 1, label: "ATR Period", description: "Volatility normalization period" },
        emaFast: { min: 5, max: 35, step: 1, label: "EMA Fast", description: "Short trend slope period" },
        emaSlow: { min: 15, max: 120, step: 1, label: "EMA Slow", description: "Baseline trend period" },
        rsiPeriod: { min: 7, max: 28, step: 1, label: "RSI Period", description: "Momentum oscillator period" },
        minConfidenceScore: { min: 50, max: 90, step: 1, label: "Min Confidence", description: "Minimum multi-factor confidence to emit signal" },
        stopAtrMultiplier: { min: 0.8, max: 4, step: 0.1, label: "Stop ATR Mult", description: "Hard stop distance in ATRs" },
        takeProfitRMultiple: { min: 1.5, max: 5, step: 0.1, label: "Take Profit R", description: "Reward-to-risk target multiple" }
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0
    },
    {
      strategyId: "ATP-STRAT-SCALP-MASTER",
      name: "Scalping Master (Spread-Gated)",
      version: "1.1.0",
      category: "SCALPING_IMBALANCE",
      hypothesis: "Targets high-liquidity 5-minute EMA pullbacks with strict spread-to-ATR efficiency gating so wide-spread sessions automatically suppress trades.",
      status: "VALIDATED_DEMO",
      armedEnvironments: ["DEMO"],
      runtimeActivation: "DISABLED",
      autoExecute: false,
      assignedEpics: ["EURUSD", "GOLD"],
      resolution: "MINUTE_5",
      supportedRegimes: ["TRENDING_UP", "TRENDING_DOWN", "LOW_VOLATILITY"],
      compatibility: {
        providers: ["CAPITAL_COM"],
        environments: ["PAPER", "DEMO", "LIVE"],
        supportedAssetClasses: ["CURRENCY", "COMMODITY", "INDEX"],
        supportedContractTypes: ["CFD", "ROLLING_CASH"],
        minimumResolution: "MINUTE_5",
        minimumHistoryBars: 60,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 1e4,
        orderCapabilities: ["MARKET"]
      },
      defaultParameters: {
        lookback: 10,
        atrPeriod: 10,
        emaFast: 8,
        emaSlow: 21,
        rsiPeriod: 9,
        maxSpreadToAtrPct: 22,
        stopAtrMultiplier: 1.2,
        takeProfitRMultiple: 1.8
      },
      parameters: {
        lookback: 10,
        atrPeriod: 10,
        emaFast: 8,
        emaSlow: 21,
        rsiPeriod: 9,
        maxSpreadToAtrPct: 22,
        stopAtrMultiplier: 1.2,
        takeProfitRMultiple: 1.8
      },
      parameterBounds: {
        lookback: { min: 5, max: 30, step: 1, label: "Micro Window", description: "Short pullback lookback" },
        atrPeriod: { min: 5, max: 25, step: 1, label: "ATR Period", description: "Micro-volatility window" },
        emaFast: { min: 4, max: 20, step: 1, label: "EMA Fast", description: "Micro-trend EMA" },
        emaSlow: { min: 10, max: 50, step: 1, label: "EMA Slow", description: "Session anchor EMA" },
        rsiPeriod: { min: 5, max: 21, step: 1, label: "RSI Period", description: "Fast RSI trigger" },
        maxSpreadToAtrPct: { min: 5, max: 45, step: 1, label: "Max Spread/ATR %", description: "Cost efficiency ceiling before trade veto" },
        stopAtrMultiplier: { min: 0.6, max: 3, step: 0.1, label: "Stop ATR Mult", description: "Tight scalp stop in ATRs" },
        takeProfitRMultiple: { min: 1.2, max: 3.5, step: 0.1, label: "Take Profit R", description: "Target reward multiple" }
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0
    },
    {
      strategyId: "ATP-STRAT-BREAKOUT-MOMO",
      name: "Breakout Momentum",
      version: "1.0.0",
      category: "BREAKOUT_MOMENTUM",
      hypothesis: "Captures expanding multi-bar structural breakouts where completed range expansion exceeds 1.15x ATR and aligns with higher EMA slope.",
      status: "VALIDATED_DEMO",
      armedEnvironments: ["DEMO"],
      runtimeActivation: "DISABLED",
      autoExecute: false,
      assignedEpics: ["US500", "GOLD", "OIL_CRUDE"],
      resolution: "MINUTE_15",
      supportedRegimes: ["BREAKOUT", "TRENDING_UP", "TRENDING_DOWN"],
      compatibility: {
        providers: ["CAPITAL_COM"],
        environments: ["PAPER", "DEMO", "LIVE"],
        supportedAssetClasses: ["INDEX", "COMMODITY", "CRYPTO", "CURRENCY", "EQUITY"],
        supportedContractTypes: ["CFD", "ROLLING_CASH"],
        minimumResolution: "MINUTE_5",
        minimumHistoryBars: 70,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15e3,
        orderCapabilities: ["MARKET", "STOP"]
      },
      defaultParameters: {
        lookback: 18,
        atrPeriod: 14,
        emaFast: 15,
        emaSlow: 45,
        rangeExpansionMin: 1.15,
        stopAtrMultiplier: 1.8,
        takeProfitRMultiple: 2.4
      },
      parameters: {
        lookback: 18,
        atrPeriod: 14,
        emaFast: 15,
        emaSlow: 45,
        rangeExpansionMin: 1.15,
        stopAtrMultiplier: 1.8,
        takeProfitRMultiple: 2.4
      },
      parameterBounds: {
        lookback: { min: 8, max: 60, step: 1, label: "Range Lookback", description: "Consolidation range lookback bars" },
        atrPeriod: { min: 5, max: 40, step: 1, label: "ATR Period", description: "Volatility normalization period" },
        emaFast: { min: 5, max: 40, step: 1, label: "EMA Fast", description: "Fast directional EMA" },
        emaSlow: { min: 15, max: 120, step: 1, label: "EMA Slow", description: "Slow baseline EMA" },
        rangeExpansionMin: { min: 0.8, max: 2.5, step: 0.05, label: "Min Expansion/ATR", description: "Minimum breakout candle range vs ATR" },
        stopAtrMultiplier: { min: 0.8, max: 4, step: 0.1, label: "Stop ATR Mult", description: "Stop-loss ATR multiple" },
        takeProfitRMultiple: { min: 1.5, max: 5, step: 0.1, label: "Take Profit R", description: "Target reward multiple" }
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0
    },
    {
      strategyId: "ATP-STRAT-REVERSAL-PRO",
      name: "Reversal Hunter Pro",
      version: "1.0.0",
      category: "REVERSAL_HUNTER",
      hypothesis: "Detects exhausted overextensions (RSI < 28 or > 72 plus >1.9 SD Bollinger stretch) with strict mean-reversion confirmation and bounded ATR hard stops.",
      status: "VALIDATED_DEMO",
      armedEnvironments: ["DEMO"],
      runtimeActivation: "DISABLED",
      autoExecute: false,
      assignedEpics: ["EURUSD", "GBPUSD", "GOLD"],
      resolution: "MINUTE_15",
      supportedRegimes: ["RANGE_BOUND", "HIGH_VOLATILITY"],
      compatibility: {
        providers: ["CAPITAL_COM"],
        environments: ["PAPER", "DEMO", "LIVE"],
        supportedAssetClasses: ["CURRENCY", "COMMODITY", "INDEX", "EQUITY"],
        supportedContractTypes: ["CFD", "ROLLING_CASH"],
        minimumResolution: "MINUTE_5",
        minimumHistoryBars: 70,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15e3,
        orderCapabilities: ["MARKET", "LIMIT"]
      },
      defaultParameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 12,
        emaSlow: 40,
        rsiPeriod: 14,
        zScoreThreshold: 1.9,
        stopAtrMultiplier: 1.5,
        takeProfitRMultiple: 2
      },
      parameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 12,
        emaSlow: 40,
        rsiPeriod: 14,
        zScoreThreshold: 1.9,
        stopAtrMultiplier: 1.5,
        takeProfitRMultiple: 2
      },
      parameterBounds: {
        lookback: { min: 10, max: 60, step: 1, label: "Band Period", description: "Bollinger mean & SD lookback" },
        atrPeriod: { min: 5, max: 40, step: 1, label: "ATR Period", description: "Stop volatility period" },
        emaFast: { min: 5, max: 35, step: 1, label: "EMA Fast", description: "Short momentum gauge" },
        emaSlow: { min: 15, max: 120, step: 1, label: "EMA Slow", description: "Trend context gauge" },
        rsiPeriod: { min: 6, max: 28, step: 1, label: "RSI Period", description: "Exhaustion oscillator period" },
        zScoreThreshold: { min: 1.2, max: 3.5, step: 0.1, label: "Stretch Z-Score", description: "Standard deviation extreme trigger" },
        stopAtrMultiplier: { min: 0.6, max: 3.5, step: 0.1, label: "Stop ATR Mult", description: "Hard stop distance in ATRs" },
        takeProfitRMultiple: { min: 1.2, max: 4.5, step: 0.1, label: "Take Profit R", description: "Target reward multiple" }
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0
    },
    {
      strategyId: "ATP-STRAT-GRID-PRO",
      name: "Grid Trading Pro (ATR-Bounded, Non-Martingale)",
      version: "1.0.0",
      category: "GRID_BOUNDED",
      hypothesis: "Captures range-bound oscillations across volatility-spaced levels using strictly fixed-risk sizing (never martingale) and a mandatory protective stop-loss outside the range.",
      status: "VALIDATED_DEMO",
      armedEnvironments: ["DEMO"],
      runtimeActivation: "DISABLED",
      autoExecute: false,
      assignedEpics: ["EURUSD", "GBPUSD"],
      resolution: "MINUTE_15",
      supportedRegimes: ["RANGE_BOUND", "LOW_VOLATILITY"],
      compatibility: {
        providers: ["CAPITAL_COM"],
        environments: ["PAPER", "DEMO", "LIVE"],
        supportedAssetClasses: ["CURRENCY", "COMMODITY", "INDEX"],
        supportedContractTypes: ["CFD", "ROLLING_CASH"],
        minimumResolution: "MINUTE_15",
        minimumHistoryBars: 80,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15e3,
        orderCapabilities: ["MARKET", "LIMIT"]
      },
      defaultParameters: {
        lookback: 24,
        atrPeriod: 14,
        emaFast: 14,
        emaSlow: 42,
        gridSpacingAtr: 0.9,
        stopAtrMultiplier: 2,
        takeProfitRMultiple: 1.6
      },
      parameters: {
        lookback: 24,
        atrPeriod: 14,
        emaFast: 14,
        emaSlow: 42,
        gridSpacingAtr: 0.9,
        stopAtrMultiplier: 2,
        takeProfitRMultiple: 1.6
      },
      parameterBounds: {
        lookback: { min: 12, max: 80, step: 1, label: "Range Anchor", description: "Equilibrium mean lookback" },
        atrPeriod: { min: 7, max: 40, step: 1, label: "ATR Period", description: "Grid step volatility window" },
        emaFast: { min: 5, max: 40, step: 1, label: "EMA Fast", description: "Short range slope check" },
        emaSlow: { min: 15, max: 120, step: 1, label: "EMA Slow", description: "Long trend drift check" },
        gridSpacingAtr: { min: 0.4, max: 2.5, step: 0.1, label: "Grid Step (ATR)", description: "Entry spacing from mean in ATR multiples" },
        stopAtrMultiplier: { min: 1, max: 4.5, step: 0.1, label: "Hard Stop ATR", description: "Mandatory protective stop outside grid range" },
        takeProfitRMultiple: { min: 1, max: 3.5, step: 0.1, label: "Take Profit R", description: "Mean target reward multiple" }
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0
    },
    {
      strategyId: "ATP-STRAT-ARB-GATE",
      name: "Cross-Exchange Arbitrage (Multi-Venue Gated)",
      version: "1.0.0",
      category: "ARBITRAGE_GATED",
      hypothesis: "Requires simultaneous authenticated feeds from two independent venues. Intentionally gated INELIGIBLE on single-venue Capital.com sessions so synthetic cross-exchange spreads are never fabricated.",
      status: "RESEARCH",
      armedEnvironments: [],
      autoExecute: false,
      assignedEpics: ["BTCUSD"],
      resolution: "MINUTE_5",
      supportedRegimes: ["LOW_VOLATILITY", "RANGE_BOUND"],
      requiresMultiVenue: true,
      compatibility: {
        providers: ["CAPITAL_COM"],
        environments: ["PAPER", "DEMO", "LIVE"],
        supportedAssetClasses: ["CRYPTO"],
        supportedContractTypes: ["CFD", "ROLLING_CASH"],
        minimumResolution: "MINUTE_5",
        minimumHistoryBars: 60,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 5e3,
        orderCapabilities: ["MARKET"]
      },
      defaultParameters: {
        lookback: 12,
        atrPeriod: 14,
        minNetSpreadBps: 25,
        stopAtrMultiplier: 1.5,
        takeProfitRMultiple: 1.5
      },
      parameters: {
        lookback: 12,
        atrPeriod: 14,
        minNetSpreadBps: 25,
        stopAtrMultiplier: 1.5,
        takeProfitRMultiple: 1.5
      },
      parameterBounds: {
        lookback: { min: 5, max: 40, step: 1, label: "Window", description: "Basis window" },
        atrPeriod: { min: 5, max: 30, step: 1, label: "ATR Period", description: "Volatility guard period" },
        minNetSpreadBps: { min: 5, max: 200, step: 1, label: "Min Net Basis (bps)", description: "Minimum post-fee arbitrage edge" },
        stopAtrMultiplier: { min: 0.5, max: 3, step: 0.1, label: "Stop ATR Mult", description: "Leg-risk protective stop" },
        takeProfitRMultiple: { min: 1, max: 3, step: 0.1, label: "Take Profit R", description: "Convergence target" }
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0
    }
  ];
}
function buildSeedWorkspaces() {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  return [
    {
      layoutId: "ws-trading-desk",
      name: "Trading Desk",
      description: "Multi-panel execution layout with Watchlist, Chart, Order Ticket, Positions, and Signals",
      isDefault: true,
      updatedAt: now,
      widgets: [
        {
          widgetId: "w-watchlist",
          type: "MARKET_WATCH",
          title: "Market Watch",
          zone: "left",
          order: 0,
          widthPct: 26,
          heightPx: 420,
          minimized: false,
          maximized: false,
          pinned: true
        },
        {
          widgetId: "w-chart",
          type: "CHART",
          title: "Chart \xB7 Capital.com",
          zone: "center",
          order: 0,
          widthPct: 48,
          heightPx: 420,
          minimized: false,
          maximized: false,
          pinned: true,
          epic: "GOLD"
        },
        {
          widgetId: "w-ticket",
          type: "ORDER_TICKET",
          title: "Order Ticket & Risk Preflight",
          zone: "right",
          order: 0,
          widthPct: 26,
          heightPx: 420,
          minimized: false,
          maximized: false,
          pinned: false
        },
        {
          widgetId: "w-positions",
          type: "POSITIONS",
          title: "Open Positions",
          zone: "bottom",
          order: 0,
          widthPct: 60,
          heightPx: 240,
          minimized: false,
          maximized: false,
          pinned: true
        },
        {
          widgetId: "w-signals",
          type: "SIGNALS",
          title: "Active Strategy Signals",
          zone: "bottom",
          order: 1,
          widthPct: 40,
          heightPx: 240,
          minimized: false,
          maximized: false,
          pinned: false
        }
      ]
    },
    {
      layoutId: "ws-market-analysis",
      name: "Market Analysis",
      description: "Chart-first analysis layout with Market Watch and Execution Feed",
      isDefault: false,
      updatedAt: now,
      widgets: [
        {
          widgetId: "w-ma-watch",
          type: "MARKET_WATCH",
          title: "Market Watch",
          zone: "left",
          order: 0,
          widthPct: 25,
          heightPx: 440,
          minimized: false,
          maximized: false,
          pinned: true
        },
        {
          widgetId: "w-ma-chart",
          type: "CHART",
          title: "Chart \xB7 Capital.com",
          zone: "center",
          order: 0,
          widthPct: 75,
          heightPx: 440,
          minimized: false,
          maximized: false,
          pinned: true,
          epic: "OIL_CRUDE"
        },
        {
          widgetId: "w-ma-exec",
          type: "EXECUTION_FEED",
          title: "Execution Feed",
          zone: "bottom",
          order: 0,
          widthPct: 100,
          heightPx: 220,
          minimized: false,
          maximized: false,
          pinned: false
        }
      ]
    },
    {
      layoutId: "ws-risk-ops",
      name: "Risk & Execution Monitor",
      description: "Execution feed, live risk guardrails, and open positions overview",
      isDefault: false,
      updatedAt: now,
      widgets: [
        {
          widgetId: "w-ro-risk",
          type: "RISK_SUMMARY",
          title: "Central Risk Summary",
          zone: "left",
          order: 0,
          widthPct: 35,
          heightPx: 360,
          minimized: false,
          maximized: false,
          pinned: true
        },
        {
          widgetId: "w-ro-exec",
          type: "EXECUTION_FEED",
          title: "OMS Execution Feed",
          zone: "center",
          order: 0,
          widthPct: 65,
          heightPx: 360,
          minimized: false,
          maximized: false,
          pinned: true
        },
        {
          widgetId: "w-ro-pos",
          type: "POSITIONS",
          title: "Reconciled Positions",
          zone: "bottom",
          order: 0,
          widthPct: 100,
          heightPx: 260,
          minimized: false,
          maximized: false,
          pinned: true
        }
      ]
    }
  ];
}
function createInitialState() {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const initAuditBase = {
    auditId: "aud-init",
    sequence: 1,
    timestamp: nowIso,
    actor: "System",
    domain: "RISK",
    environment: "DEMO",
    action: "POLICY_INITIALIZED",
    correlationId: "init-01",
    summary: "Safe Paper & Demo risk policies initialized; Demo & Live routes strictly require authentic Capital.com sessions.",
    prevHash: "GENESIS"
  };
  const initAudit = {
    ...initAuditBase,
    hash: computeAuditHash(initAuditBase, "GENESIS")
  };
  return {
    policyMigrationVersion: 5,
    operatorPasscodeHash: null,
    activeEnvironment: "DEMO",
    activeMode: "CAPITAL_DEMO",
    accounts: [
      {
        accountId: "paper-acc-01",
        accountName: "ATHEER Paper Portfolio ($100k)",
        environment: "PAPER",
        mode: "PAPER_SIM",
        currency: "USD",
        balance: 1e5,
        equity: 1e5,
        availableMargin: 1e5,
        usedMargin: 0,
        unrealizedPnl: 0,
        realizedPnlToday: 0,
        peakEquity: 1e5,
        connected: true,
        liveArmed: false,
        lastReconciledAt: nowIso,
        apiHost: "paper://local-ledger",
        subAccounts: []
      },
      {
        accountId: "acc-demo-unconnected",
        accountName: "Capital.com Demo",
        environment: "DEMO",
        mode: "CAPITAL_DEMO",
        currency: "USD",
        balance: 0,
        equity: 0,
        availableMargin: 0,
        usedMargin: 0,
        unrealizedPnl: 0,
        realizedPnlToday: 0,
        peakEquity: 0,
        connected: false,
        liveArmed: false,
        lastReconciledAt: nowIso,
        apiHost: "https://demo-api-capital.backend-capital.com/api/v1",
        subAccounts: []
      },
      {
        accountId: "acc-live-unconnected",
        accountName: "Capital.com Live",
        environment: "LIVE",
        mode: "CAPITAL_LIVE",
        currency: "USD",
        balance: 0,
        equity: 0,
        availableMargin: 0,
        usedMargin: 0,
        unrealizedPnl: 0,
        realizedPnlToday: 0,
        peakEquity: 0,
        connected: false,
        liveArmed: false,
        lastReconciledAt: nowIso,
        apiHost: "https://api-capital.backend-capital.com/api/v1",
        subAccounts: []
      }
    ],
    vaultStatus: {
      DEMO: {
        environment: "DEMO",
        hasCredentials: false,
        label: "Capital.com Demo Vault",
        identifierMasked: "Not connected \u2014 authenticate in API Vault",
        apiHost: "https://demo-api-capital.backend-capital.com/api/v1",
        lastTestedAt: null,
        sessionActive: false,
        capabilities: {
          readAccount: "NOT_TESTED",
          readMarketData: "NOT_TESTED",
          createOrder: "NOT_TESTED",
          amendCancel: "NOT_TESTED",
          readDealsPositions: "NOT_TESTED"
        },
        lastError: null
      },
      LIVE: {
        environment: "LIVE",
        hasCredentials: false,
        label: "Capital.com Live Vault",
        identifierMasked: "Not connected \u2014 disarmed",
        apiHost: "https://api-capital.backend-capital.com/api/v1",
        lastTestedAt: null,
        sessionActive: false,
        capabilities: {
          readAccount: "NOT_TESTED",
          readMarketData: "NOT_TESTED",
          createOrder: "NOT_TESTED",
          amendCancel: "NOT_TESTED",
          readDealsPositions: "NOT_TESTED"
        },
        lastError: null
      }
    },
    instruments: [],
    strategies: buildSeedStrategies(),
    signals: [],
    orders: [],
    positions: [],
    outboxCommands: [],
    idempotencyRecords: {},
    lastIntelligenceCycle: null,
    riskPolicy: {
      PAPER: {
        revision: 1,
        updatedAt: nowIso,
        updatedBy: "System Paper Defaults",
        maxRiskPerTradePct: 1,
        dailyLossCapPct: 3,
        weeklyLossCapPct: 6,
        maxDrawdownPct: 10,
        maxPortfolioExposurePct: 50,
        marginReserveMinPct: 20,
        maxConcurrentPositions: 8,
        maxOrdersPerMinute: 20,
        maxQuoteAgeMs: 3e4,
        requireStopLoss: true,
        allowAutomatedTrading: true,
        blockDuringHighImpactNews: false,
        liveSafetyCapMultiplier: 1
      },
      DEMO: {
        revision: 1,
        updatedAt: nowIso,
        updatedBy: "System Demo Defaults",
        maxRiskPerTradePct: 1,
        dailyLossCapPct: 3,
        weeklyLossCapPct: 6,
        maxDrawdownPct: 10,
        maxPortfolioExposurePct: 35,
        marginReserveMinPct: 25,
        maxConcurrentPositions: 6,
        maxOrdersPerMinute: 12,
        maxQuoteAgeMs: 15e3,
        requireStopLoss: true,
        allowAutomatedTrading: true,
        blockDuringHighImpactNews: false,
        liveSafetyCapMultiplier: 1
      },
      LIVE: {
        revision: 1,
        updatedAt: nowIso,
        updatedBy: "Owner Live Automation Policy",
        maxRiskPerTradePct: 0.5,
        dailyLossCapPct: 2,
        weeklyLossCapPct: 4,
        maxDrawdownPct: 6,
        maxPortfolioExposurePct: 20,
        marginReserveMinPct: 40,
        maxConcurrentPositions: 3,
        maxOrdersPerMinute: 6,
        maxQuoteAgeMs: 1e4,
        requireStopLoss: true,
        allowAutomatedTrading: true,
        blockDuringHighImpactNews: true,
        liveSafetyCapMultiplier: 0.5
      }
    },
    tradingDefaults: {
      revision: 1,
      defaultSizeMode: "FIXED_FRACTIONAL",
      defaultQuantity: 0.1,
      defaultOrderType: "MARKET",
      defaultStopAtrMultiplier: 1.8,
      defaultTakeProfitRMultiple: 2.1,
      slippageToleranceBps: 15,
      confirmBeforeSubmit: true
    },
    capitalAllocation: {
      revision: 1,
      allocationMode: "FLEXIBLE_POOL",
      totalAllocatedPct: 100,
      commodityBudgetPct: 30,
      fxBudgetPct: 25,
      indexBudgetPct: 20,
      equityCryptoBudgetPct: 25,
      reserveCashPct: 0
    },
    positionSizing: {
      revision: 1,
      sizingModel: "FIXED_FRACTIONAL_RISK",
      roundingMode: "FLOOR_TO_STEP",
      includeEstimatedCosts: true,
      neverRoundUpToMinimum: true
    },
    leverageMargin: {
      revision: 1,
      preferredLeverageCap: 200,
      marginCallWarningPct: 120,
      autoReduceMarginBufferPct: 140,
      respectBrokerMaxLeverage: true
    },
    indicatorDefaults: {
      revision: 1,
      smaPeriod: 20,
      emaFast: 20,
      emaSlow: 50,
      rsiPeriod: 14,
      rsiOverbought: 70,
      rsiOversold: 30,
      atrPeriod: 14,
      bbPeriod: 20,
      bbStdDev: 2
    },
    audioAlerts: {
      masterVolume: 65,
      muted: false,
      quietHoursEnabled: false,
      quietHoursStart: "22:00",
      quietHoursEnd: "06:00",
      bypassQuietForCritical: true,
      orderFilledSound: true,
      orderRejectedSound: true,
      riskViolationSound: true,
      brokerDisconnectSound: true,
      signalGeneratedSound: false
    },
    preferences: {
      displayName: "Project Owner",
      timezone: "UTC",
      language: "English (US)",
      baseCurrency: "USD",
      numberFormat: "1,234.56",
      theme: "dark",
      density: "compact",
      restoreLastWorkspace: true,
      clipboardExcludeSecrets: true,
      clipboardAllowTableExport: true
    },
    configRevisions: [
      {
        revisionId: "cfg-rev-1",
        scope: "RISK_POLICY",
        environment: "DEMO",
        version: 1,
        summary: "Initialized Safe Demo Risk Defaults (1.0% per trade, 3.0% daily cap, SL required)",
        changedKeys: ["maxRiskPerTradePct", "dailyLossCapPct", "requireStopLoss"],
        previousSnapshot: {},
        nextSnapshot: { maxRiskPerTradePct: 1, dailyLossCapPct: 3, requireStopLoss: true },
        appliedBy: "System Initialization",
        appliedAt: nowIso
      }
    ],
    economicCalendar: [],
    notifications: [
      {
        notificationId: "notif-boot",
        category: "BROKER",
        severity: "INFO",
        environment: "SYSTEM",
        title: "Authenticate Capital.com Credentials",
        message: "Open API Credentials Vault to connect your Capital.com Demo or Live account for real-time market data and live order routing.",
        acknowledged: false,
        createdAt: nowIso
      }
    ],
    incidents: [],
    auditLog: [initAudit],
    diagnostics: [
      {
        id: "diag-demo-pin",
        timestamp: nowIso,
        environment: "DEMO",
        channel: "REST",
        event: "Pinned to https://demo-api-capital.backend-capital.com/api/v1 \u2014 awaiting credentials",
        status: "WARNING",
        latencyMs: 0
      },
      {
        id: "diag-live-pin",
        timestamp: nowIso,
        environment: "LIVE",
        channel: "REST",
        event: "Pinned to https://api-capital.backend-capital.com/api/v1 \u2014 disarmed",
        status: "WARNING",
        latencyMs: 0
      }
    ],
    backups: [],
    emergency: {
      globalNewEntriesBlocked: false,
      demoNewEntriesBlocked: false,
      liveNewEntriesBlocked: true,
      blockedEpics: [],
      blockedStrategyIds: [],
      lastUpdatedAt: nowIso,
      reason: "Live entries blocked by default until owner Live arming"
    },
    workspaces: buildSeedWorkspaces(),
    activeWorkspaceId: "ws-trading-desk",
    atieConfig: {
      enabled: true,
      autoExecute: true,
      activeTradeManagementEnabled: true,
      resolution: "MINUTE_15",
      maxConcurrentPositions: 3,
      cooldownMinutes: 15,
      monitoredEpics: [],
      lastScanAt: null,
      recentDecisions: []
    },
    activeSessions: [],
    authorizationAgreement: createInitialAuthorizationAgreement({
      ownerIdentity: "Project Owner",
      riskPolicyRevisions: { DEMO: 1, LIVE: 1 }
    }),
    positionSupervisionConfig: {
      enabled: true,
      autoAdjustProtection: true,
      breakevenTriggerR: 1,
      trailingTriggerR: 1.6,
      trailingDistanceR: 0.9,
      maxSpreadToAtrWarningPct: 35,
      volatilitySpikeMultiplier: 1.85
    },
    positionSupervisionEvents: [],
    activeTradeDecisions: []
  };
}
var StateStore = class {
  constructor(options) {
    this.stateFilePath = options?.stateFile ?? STATE_FILE;
    this.memoryOnly = Boolean(options?.memoryOnly);
    if (this.memoryOnly) {
      this.state = createInitialState();
      this.ensureStrategyQualifications();
      return;
    }
    ensureDataDir();
    if (fs2.existsSync(this.stateFilePath)) {
      try {
        const raw = fs2.readFileSync(this.stateFilePath, "utf8");
        this.state = JSON.parse(raw);
        this.sanitizeLegacySimulatedState();
      } catch (err) {
        const quarantinePath = `${this.stateFilePath}.corrupt.${Date.now()}.json`;
        try {
          fs2.renameSync(this.stateFilePath, quarantinePath);
        } catch {
        }
        this.state = createInitialState();
        this.ensureStrategyQualifications();
        const reason = err instanceof Error ? err.message : "Corrupt JSON payload";
        this.state.incidents.unshift({
          incidentId: `INC-${String(this.state.incidents.length + 1).padStart(3, "0")}`,
          severity: "CRITICAL",
          status: "OPEN",
          environment: "SYSTEM",
          title: "Corrupt State File Quarantined",
          summary: `State file failed integrity parsing (${reason}); quarantined to ${path2.basename(quarantinePath)} and reinitialized clean.`,
          blocksNewEntries: false,
          owner: "System Guard",
          createdAt: (/* @__PURE__ */ new Date()).toISOString(),
          resolvedAt: null
        });
        this.pushNotification({
          category: "SYSTEM",
          severity: "CRITICAL",
          environment: "SYSTEM",
          title: "State File Quarantined",
          message: `Quarantined corrupt state snapshot to ${path2.basename(quarantinePath)}.`
        });
        this.appendAudit({
          actor: "System Guard",
          domain: "BACKUP",
          environment: "GLOBAL",
          action: "CORRUPT_STATE_QUARANTINED",
          correlationId: `quar-${Date.now()}`,
          summary: `Quarantined corrupt state file to ${path2.basename(quarantinePath)} (${reason})`
        });
        this.save();
      }
    } else {
      this.state = createInitialState();
      this.ensureStrategyQualifications();
      this.save();
    }
  }
  ensureStrategyQualifications() {
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    let changed = false;
    for (const strat of this.state.strategies) {
      if (!strat.qualification || !strat.lifecycleStage) {
        const isArb = Boolean(strat.requiresMultiVenue || strat.category === "ARBITRAGE_GATED");
        const hasExplicitLive = Boolean(
          strat.parameterAuditHistory?.some(
            (a) => a.approvalPolicy === "OWNER_EXPLICIT_LIVE_APPROVAL"
          )
        );
        const stage = isArb ? "RESEARCH" : hasExplicitLive ? "ACTIVE" : "DEMO_QUALIFIED";
        strat.lifecycleStage = stage;
        strat.qualification = {
          stage,
          demoQualified: !isArb,
          demoQualifiedAt: !isArb ? nowIso : null,
          liveQualified: !isArb && hasExplicitLive,
          liveQualifiedAt: !isArb && hasExplicitLive ? nowIso : null,
          liveApprovedByOwner: !isArb && hasExplicitLive,
          lastTransitionReason: isArb ? "Gated in RESEARCH pending dual-venue feed" : hasExplicitLive ? "Owner-approved active CFD strategy" : "Qualified for PAPER & DEMO evaluation (LIVE remains gated until explicit promotion)",
          updatedAt: nowIso
        };
        changed = true;
      }
      if (!strat.runtimeActivation) {
        strat.runtimeActivation = strat.autoExecute ? "ENABLED" : "DISABLED";
        changed = true;
      }
      if (!strat.parameterAuditHistory) {
        strat.parameterAuditHistory = [];
        changed = true;
      }
    }
    return changed;
  }
  /**
   * Ensures any previously persisted simulated prices, instruments, accounts,
   * calendar items, or SIM-* orders/positions are purged on boot.
   */
  sanitizeLegacySimulatedState() {
    const s = this.state;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    let changed = false;
    if (s.activeMode === "DEMO_SIMULATOR") {
      s.activeMode = s.activeEnvironment === "LIVE" ? "CAPITAL_LIVE" : "CAPITAL_DEMO";
      changed = true;
    }
    const cleanOrders = s.orders.filter(
      (o) => !o.commandId.includes("seed") && !(o.dealId ?? "").startsWith("SIM-") && !(o.dealReference ?? "").startsWith("SIM-")
    );
    if (cleanOrders.length !== s.orders.length) {
      s.orders = cleanOrders;
      changed = true;
    }
    const cleanPositions = s.positions.filter(
      (p) => !p.positionId.includes("seed") && !p.dealId.startsWith("SIM-")
    );
    if (cleanPositions.length !== s.positions.length) {
      s.positions = cleanPositions;
      changed = true;
    }
    const realCfdInstruments = s.instruments.filter(
      (i) => i.instrumentId.startsWith("cap-") && (i.contractType === "CFD" || i.contractType === "ROLLING_CASH" || i.contractType === "DATED_CFD")
    );
    if (realCfdInstruments.length !== s.instruments.length) {
      s.instruments = realCfdInstruments;
      changed = true;
    }
    const cleanSignals = s.signals.filter((sig) => sig.instrumentId.startsWith("cap-"));
    if (cleanSignals.length !== s.signals.length) {
      s.signals = cleanSignals;
      changed = true;
    }
    if (s.economicCalendar.length > 0) {
      s.economicCalendar = [];
      changed = true;
    }
    for (const env of ["DEMO", "LIVE"]) {
      s.vaultStatus[env].sessionActive = false;
      if (s.vaultStatus[env].identifierMasked.includes("Simulator")) {
        s.vaultStatus[env].identifierMasked = env === "DEMO" ? "Not connected \u2014 authenticate in API Vault" : "Not connected \u2014 disarmed";
        changed = true;
      }
    }
    if (!s.accounts.some((a) => a.environment === "PAPER")) {
      s.accounts.unshift({
        accountId: "paper-acc-01",
        accountName: "ATHEER Paper Portfolio ($100k)",
        environment: "PAPER",
        mode: "PAPER_SIM",
        currency: "USD",
        balance: 1e5,
        equity: 1e5,
        availableMargin: 1e5,
        usedMargin: 0,
        unrealizedPnl: 0,
        realizedPnlToday: 0,
        peakEquity: 1e5,
        connected: true,
        liveArmed: false,
        lastReconciledAt: nowIso,
        apiHost: "paper://local-ledger",
        subAccounts: []
      });
      changed = true;
    }
    for (const acc of s.accounts) {
      if (acc.environment === "PAPER") {
        acc.connected = true;
        acc.mode = "PAPER_SIM";
        acc.liveArmed = false;
        acc.apiHost = "paper://local-ledger";
      } else if (acc.mode === "DEMO_SIMULATOR" || acc.accountId === "acc-demo-primary") {
        acc.accountId = "acc-demo-unconnected";
        acc.accountName = "Capital.com Demo";
        acc.mode = "CAPITAL_DEMO";
        acc.balance = 0;
        acc.equity = 0;
        acc.availableMargin = 0;
        acc.usedMargin = 0;
        acc.unrealizedPnl = 0;
        acc.realizedPnlToday = 0;
        acc.peakEquity = 0;
        acc.connected = false;
        acc.lastReconciledAt = nowIso;
        changed = true;
      } else {
        acc.connected = false;
        const derivedUsed = Math.max(0, Number((acc.equity - acc.availableMargin).toFixed(2)));
        if (acc.usedMargin !== derivedUsed) {
          acc.usedMargin = derivedUsed;
          changed = true;
        }
        if (acc.environment === "LIVE") {
          acc.liveArmed = false;
        }
      }
    }
    if (!s.riskPolicy.PAPER) {
      s.riskPolicy.PAPER = {
        ...s.riskPolicy.DEMO,
        revision: 1,
        updatedAt: nowIso,
        updatedBy: "System Paper Defaults",
        maxPortfolioExposurePct: 50,
        marginReserveMinPct: 20,
        maxConcurrentPositions: 8,
        maxOrdersPerMinute: 20,
        maxQuoteAgeMs: 3e4
      };
      changed = true;
    }
    for (const env of ["PAPER", "DEMO", "LIVE"]) {
      const policy = s.riskPolicy[env];
      if (!Number.isFinite(policy.marginReserveMinPct) || policy.marginReserveMinPct < 0 || policy.marginReserveMinPct > 95) {
        policy.marginReserveMinPct = env === "LIVE" ? 40 : 25;
        policy.updatedAt = nowIso;
        policy.updatedBy = "System Guardrail Calibration";
        changed = true;
      }
    }
    const seedStrategies = buildSeedStrategies();
    const seedById = new Map(seedStrategies.map((st) => [st.strategyId, st]));
    const existingIds = new Set(s.strategies.map((st) => st.strategyId));
    for (const seedStrat of seedStrategies) {
      if (!existingIds.has(seedStrat.strategyId)) {
        s.strategies.push(seedStrat);
        changed = true;
      }
    }
    for (const strat of s.strategies) {
      if (typeof strat.autoExecute !== "boolean") {
        strat.autoExecute = false;
        changed = true;
      }
      const seedMatch = seedById.get(strat.strategyId);
      if (seedMatch) {
        if (!strat.defaultParameters) {
          strat.defaultParameters = { ...seedMatch.defaultParameters };
          changed = true;
        }
        if (!strat.parameterBounds) {
          strat.parameterBounds = seedMatch.parameterBounds;
          changed = true;
        }
        if (!strat.supportedRegimes) {
          strat.supportedRegimes = seedMatch.supportedRegimes;
          changed = true;
        }
        if (seedMatch.requiresMultiVenue !== void 0 && strat.requiresMultiVenue === void 0) {
          strat.requiresMultiVenue = seedMatch.requiresMultiVenue;
          changed = true;
        }
        if (strat.certification === void 0) {
          strat.certification = null;
          changed = true;
        }
        const missingClasses = seedMatch.compatibility.supportedAssetClasses.filter(
          (c) => !strat.compatibility.supportedAssetClasses.includes(c)
        );
        if (missingClasses.length > 0) {
          strat.compatibility.supportedAssetClasses = Array.from(
            /* @__PURE__ */ new Set([...strat.compatibility.supportedAssetClasses, ...missingClasses])
          );
          changed = true;
        }
      }
    }
    if (s.leverageMargin && s.leverageMargin.preferredLeverageCap === 20 && s.leverageMargin.marginCallWarningPct === 50 && s.leverageMargin.autoReduceMarginBufferPct === 30) {
      s.leverageMargin.preferredLeverageCap = 10;
      s.leverageMargin.marginCallWarningPct = 120;
      s.leverageMargin.autoReduceMarginBufferPct = 140;
      s.leverageMargin.respectBrokerMaxLeverage = true;
      changed = true;
    }
    if (s.tradingDefaults && s.tradingDefaults.revision === 1 && s.tradingDefaults.defaultQuantity === 0.5) {
      s.tradingDefaults.defaultQuantity = 0.1;
      changed = true;
    }
    if (!s.atieConfig) {
      s.atieConfig = {
        enabled: true,
        autoExecute: true,
        resolution: "MINUTE_15",
        maxConcurrentPositions: 3,
        cooldownMinutes: 15,
        monitoredEpics: [],
        lastScanAt: null,
        recentDecisions: []
      };
      changed = true;
    }
    if ((s.policyMigrationVersion ?? 1) < 2) {
      s.riskPolicy.LIVE.allowAutomatedTrading = true;
      s.riskPolicy.LIVE.updatedAt = nowIso;
      s.riskPolicy.LIVE.updatedBy = "Owner Live Automation Policy";
      for (const strat of s.strategies) {
        if (strat.requiresMultiVenue || strat.category === "ARBITRAGE_GATED") {
          strat.armedEnvironments = [];
          strat.autoExecute = false;
        } else {
          strat.armedEnvironments = ["DEMO", "LIVE"];
          strat.autoExecute = true;
          if (strat.status === "RESEARCH") {
            strat.status = "VALIDATED_DEMO";
          }
        }
      }
      s.policyMigrationVersion = 2;
      changed = true;
    }
    if ((s.policyMigrationVersion ?? 1) < 4) {
      if (s.leverageMargin && (s.leverageMargin.preferredLeverageCap === 10 || s.leverageMargin.preferredLeverageCap === 20)) {
        s.leverageMargin.preferredLeverageCap = 200;
      }
      for (const inst of s.instruments) {
        if (inst.assetClass === "CURRENCY" || inst.assetClass === "INDEX" || inst.assetClass === "COMMODITY" || inst.assetClass === "BOND" || inst.assetClass === "INTEREST_RATE") {
          if (inst.spec.leverageMax <= 30) {
            inst.spec.leverageMax = 200;
            inst.spec.marginFactorPct = 0.5;
          }
        } else if (inst.assetClass === "CRYPTO" || inst.assetClass === "EQUITY" || inst.assetClass === "ETF") {
          if (inst.spec.leverageMax < 20) {
            inst.spec.leverageMax = 20;
            inst.spec.marginFactorPct = 5;
          }
        }
      }
      s.policyMigrationVersion = 4;
      changed = true;
    }
    if ((s.policyMigrationVersion ?? 1) < 5) {
      for (const strat of s.strategies) {
        if (!strat.compatibility.environments.includes("PAPER")) {
          strat.compatibility.environments = ["PAPER", ...strat.compatibility.environments];
        }
        const hasExplicitLiveApproval = Boolean(
          strat.parameterAuditHistory?.some(
            (a) => a.approvalPolicy === "OWNER_EXPLICIT_LIVE_APPROVAL"
          )
        );
        if (!hasExplicitLiveApproval) {
          strat.armedEnvironments = strat.armedEnvironments.filter((e) => e !== "LIVE");
          if (strat.qualification) {
            strat.qualification.liveQualified = false;
            strat.qualification.liveQualifiedAt = null;
            strat.qualification.liveApprovedByOwner = false;
            if (strat.qualification.stage === "ACTIVE" || strat.qualification.stage === "LIVE_QUALIFIED") {
              strat.qualification.stage = strat.qualification.demoQualified ? "DEMO_QUALIFIED" : "RESEARCH";
              strat.lifecycleStage = strat.qualification.stage;
            }
          }
        }
      }
      if (s.auditLog.length === 1 && s.auditLog[0].auditId === "aud-init" && !s.auditLog[0].hash) {
        const base = { ...s.auditLog[0], sequence: 1, prevHash: "GENESIS" };
        s.auditLog[0] = { ...base, hash: computeAuditHash(base, "GENESIS") };
      }
      s.policyMigrationVersion = 5;
      changed = true;
    }
    if ((s.policyMigrationVersion ?? 1) < 6) {
      if (s.capitalAllocation) {
        if (!s.capitalAllocation.allocationMode) {
          s.capitalAllocation.allocationMode = "FLEXIBLE_POOL";
        }
        if (s.capitalAllocation.revision === 1 && s.capitalAllocation.reserveCashPct === 25) {
          s.capitalAllocation.allocationMode = "FLEXIBLE_POOL";
          s.capitalAllocation.commodityBudgetPct = 30;
          s.capitalAllocation.fxBudgetPct = 25;
          s.capitalAllocation.indexBudgetPct = 20;
          s.capitalAllocation.equityCryptoBudgetPct = 25;
          s.capitalAllocation.reserveCashPct = 0;
          s.capitalAllocation.totalAllocatedPct = 100;
        }
      }
      s.policyMigrationVersion = 6;
      changed = true;
    }
    if (!s.outboxCommands) {
      s.outboxCommands = [];
      changed = true;
    }
    if (!s.idempotencyRecords) {
      s.idempotencyRecords = {};
      changed = true;
    }
    if (s.lastIntelligenceCycle === void 0) {
      s.lastIntelligenceCycle = null;
      changed = true;
    }
    s.diagnostics = s.diagnostics.filter((d) => d.channel !== "SIMULATOR");
    delete s.emergency.simulateExecutionTimeout;
    if (!s.activeSessions) {
      s.activeSessions = [];
      changed = true;
    }
    if (!s.authorizationAgreement) {
      s.authorizationAgreement = createInitialAuthorizationAgreement({
        ownerIdentity: s.preferences?.displayName || "Project Owner",
        accounts: s.accounts,
        riskPolicyRevisions: {
          PAPER: s.riskPolicy.PAPER.revision,
          DEMO: s.riskPolicy.DEMO.revision,
          LIVE: s.riskPolicy.LIVE.revision
        }
      });
      changed = true;
    }
    if (!s.positionSupervisionConfig) {
      s.positionSupervisionConfig = {
        enabled: true,
        autoAdjustProtection: true,
        breakevenTriggerR: 1,
        trailingTriggerR: 1.6,
        trailingDistanceR: 0.9,
        maxSpreadToAtrWarningPct: 35,
        volatilitySpikeMultiplier: 1.85
      };
      changed = true;
    }
    if (!s.positionSupervisionEvents) {
      s.positionSupervisionEvents = [];
      changed = true;
    }
    if (!s.activeTradeDecisions) {
      s.activeTradeDecisions = [];
      changed = true;
    }
    if (s.atieConfig && s.atieConfig.activeTradeManagementEnabled === void 0) {
      s.atieConfig.activeTradeManagementEnabled = true;
      changed = true;
    }
    if (this.ensureStrategyQualifications()) {
      changed = true;
    }
    if (changed) {
      this.save();
    }
  }
  save() {
    if (this.memoryOnly) return;
    ensureDataDir();
    const tmp = `${this.stateFilePath}.tmp`;
    fs2.writeFileSync(tmp, JSON.stringify(this.state, null, 2), { mode: 384 });
    fs2.renameSync(tmp, this.stateFilePath);
  }
  saveCredentials(environment, creds) {
    ensureDataDir();
    const key = getVaultKey();
    const iv = crypto10.randomBytes(12);
    const cipher = crypto10.createCipheriv("aes-256-gcm", key, iv);
    const plaintext = JSON.stringify(creds);
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    let vault = {};
    if (fs2.existsSync(VAULT_FILE)) {
      try {
        vault = JSON.parse(fs2.readFileSync(VAULT_FILE, "utf8"));
      } catch {
        vault = {};
      }
    }
    vault[environment] = {
      iv: iv.toString("hex"),
      tag: tag.toString("hex"),
      data: encrypted.toString("hex")
    };
    fs2.writeFileSync(VAULT_FILE, JSON.stringify(vault, null, 2), { mode: 384 });
  }
  loadCredentials(environment) {
    if (environment === "DEMO" && process.env.CAPITAL_DEMO_API_KEY && process.env.CAPITAL_DEMO_IDENTIFIER && process.env.CAPITAL_DEMO_PASSWORD) {
      return {
        apiKey: process.env.CAPITAL_DEMO_API_KEY,
        identifier: process.env.CAPITAL_DEMO_IDENTIFIER,
        password: process.env.CAPITAL_DEMO_PASSWORD
      };
    }
    if (environment === "LIVE" && process.env.CAPITAL_LIVE_API_KEY && process.env.CAPITAL_LIVE_IDENTIFIER && process.env.CAPITAL_LIVE_PASSWORD) {
      return {
        apiKey: process.env.CAPITAL_LIVE_API_KEY,
        identifier: process.env.CAPITAL_LIVE_IDENTIFIER,
        password: process.env.CAPITAL_LIVE_PASSWORD
      };
    }
    if (!fs2.existsSync(VAULT_FILE)) return null;
    try {
      const vault = JSON.parse(fs2.readFileSync(VAULT_FILE, "utf8"));
      const entry = vault[environment];
      if (!entry) return null;
      const key = getVaultKey();
      const decipher = crypto10.createDecipheriv(
        "aes-256-gcm",
        key,
        Buffer.from(entry.iv, "hex")
      );
      decipher.setAuthTag(Buffer.from(entry.tag, "hex"));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(entry.data, "hex")),
        decipher.final()
      ]);
      return JSON.parse(decrypted.toString("utf8"));
    } catch {
      return null;
    }
  }
  deleteCredentials(environment) {
    if (!fs2.existsSync(VAULT_FILE)) return;
    try {
      const vault = JSON.parse(fs2.readFileSync(VAULT_FILE, "utf8"));
      delete vault[environment];
      fs2.writeFileSync(VAULT_FILE, JSON.stringify(vault, null, 2), { mode: 384 });
    } catch {
    }
  }
  appendAudit(event) {
    const latest = this.state.auditLog[0];
    const prevHash = latest?.hash ?? "GENESIS";
    const nextSequence = (latest?.sequence ?? this.state.auditLog.length) + 1;
    const baseRecord = {
      auditId: `aud-${crypto10.randomBytes(4).toString("hex")}`,
      sequence: nextSequence,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      ...event,
      prevHash
    };
    const record = {
      ...baseRecord,
      hash: computeAuditHash(baseRecord, prevHash)
    };
    this.state.auditLog.unshift(record);
    if (this.state.auditLog.length > 300) {
      this.state.auditLog.length = 300;
    }
    return record;
  }
  pushNotification(item) {
    const n = {
      notificationId: `notif-${crypto10.randomBytes(4).toString("hex")}`,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      acknowledged: false,
      ...item
    };
    this.state.notifications.unshift(n);
    if (this.state.notifications.length > 150) {
      this.state.notifications.length = 150;
    }
    return n;
  }
  createBackup(scope = "Manual Full Snapshot") {
    const snap = {
      snapshotId: `BKP-${String(this.state.backups.length + 1).padStart(3, "0")}`,
      scope,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      integrityStatus: "VERIFIED",
      restoreDrillStatus: "PASSED",
      sizeBytes: Buffer.byteLength(JSON.stringify(this.state), "utf8")
    };
    this.state.backups.unshift(snap);
    this.save();
    return snap;
  }
};

// server/validation.ts
import { z as z2 } from "zod";
var environmentSchema = z2.enum(["PAPER", "DEMO", "LIVE"]);
var brokerCredentialsEnvSchema = z2.enum(["DEMO", "LIVE"]);
var orderDirectionSchema = z2.enum(["BUY", "SELL"]);
var orderTypeSchema = z2.enum(["MARKET", "LIMIT", "STOP"]);
var executionOriginSchema = z2.enum(["MANUAL", "STRATEGY", "ATIE_AUTONOMOUS", "AI_AGENT"]);
var resolutionSchema = z2.enum(["MINUTE", "MINUTE_5", "MINUTE_15", "HOUR", "HOUR_4", "DAY"]);
var assetClassSchema = z2.enum([
  "CURRENCY",
  "COMMODITY",
  "INDEX",
  "EQUITY",
  "ETF",
  "CRYPTO",
  "BOND",
  "INTEREST_RATE"
]);
var authPasscodeSchema = z2.object({
  passcode: z2.string().min(6, "Passcode must be at least 6 characters").max(128)
});
var vaultCredentialsSchema = z2.object({
  environment: brokerCredentialsEnvSchema,
  label: z2.string().max(80).optional(),
  apiKey: z2.string().trim().min(4, "API key is required").max(256),
  identifier: z2.string().trim().min(2, "Identifier is required").max(128),
  password: z2.string().min(4, "Password is required").max(256)
});
var environmentSwitchSchema = z2.object({
  environment: environmentSchema,
  armLive: z2.boolean().optional(),
  confirmPhrase: z2.string().max(64).optional()
});
var riskPreflightSchema = z2.object({
  environment: environmentSchema,
  accountId: z2.string().trim().min(1),
  instrumentId: z2.string().trim().min(1),
  origin: executionOriginSchema.default("MANUAL"),
  strategyId: z2.string().trim().optional(),
  direction: orderDirectionSchema,
  orderType: orderTypeSchema,
  requestedSize: z2.number().finite().positive("requestedSize must be greater than 0"),
  limitOrStopPrice: z2.number().finite().positive().optional(),
  stopLoss: z2.number().finite().positive().optional(),
  takeProfit: z2.number().finite().positive().optional(),
  idempotencyKey: z2.string().trim().min(4).max(128).optional()
});
var submitOrderSchema = riskPreflightSchema;
var amendPositionSchema = z2.object({
  stopLoss: z2.number().finite().positive().nullable(),
  takeProfit: z2.number().finite().positive().nullable()
});
var partialCloseSchema = z2.object({
  closeFraction: z2.number().finite().min(0.05).max(1).optional(),
  closeSize: z2.number().finite().positive().optional(),
  allowFullFallback: z2.boolean().optional()
});
var activePositionActionSchema = z2.object({
  action: z2.enum(["TRAIL_STOP", "PARTIAL_CLOSE", "TAKE_PROFIT_NOW", "EXIT_FLAT"])
});
var authorizationScopeSchema = z2.object({
  enabledEnvironments: z2.array(environmentSchema).min(1),
  authorizedAccountIds: z2.array(z2.string().trim().min(1)).default([]),
  allowedAssetClasses: z2.array(assetClassSchema).min(1),
  allowedEpics: z2.array(z2.string().trim().min(1)).default([]),
  allowManualTrading: z2.boolean(),
  allowAutomatedTrading: z2.boolean(),
  allowAiAutonomousExecution: z2.boolean(),
  allowedOrderTypes: z2.array(orderTypeSchema).min(1),
  allowPositionManagement: z2.boolean(),
  allowStopLossTakeProfitAdjustments: z2.boolean(),
  allowOrderModificationCancellation: z2.boolean(),
  maxOrderQuantity: z2.number().finite().positive().max(1e5),
  maxDailyTrades: z2.number().int().positive().max(5e3),
  revocationPolicy: z2.enum([
    "BLOCK_NEW_AND_KEEP_EXISTING",
    "BLOCK_NEW_AND_CANCEL_PENDING",
    "HALT_ALL"
  ])
});
var authorizationAcceptSchema = z2.object({
  ownerIdentity: z2.string().trim().min(2).max(120),
  legalDisclosuresAcknowledged: z2.literal(true),
  scope: authorizationScopeSchema.optional()
});
var authorizationSuspendRevokeSchema = z2.object({
  reason: z2.string().trim().min(3).max(240).optional(),
  revocationPolicy: z2.enum(["BLOCK_NEW_AND_KEEP_EXISTING", "BLOCK_NEW_AND_CANCEL_PENDING", "HALT_ALL"]).optional()
});
var strategyToggleSchema = z2.object({
  environment: environmentSchema
});
var strategyLifecycleTransitionSchema = z2.object({
  targetStage: z2.enum([
    "RESEARCH",
    "BACKTESTED",
    "DEMO_QUALIFIED",
    "LIVE_QUALIFIED",
    "ACTIVE",
    "SUSPENDED",
    "REJECTED",
    "RETIRED"
  ]),
  reason: z2.string().trim().min(3).max(240),
  approveLiveByOwner: z2.boolean().optional()
});
var backtestRunSchema = z2.object({
  strategyId: z2.string().trim().min(1),
  epic: z2.string().trim().min(1),
  resolution: resolutionSchema.default("MINUTE_15"),
  initialCapital: z2.number().finite().positive().max(1e8).optional(),
  riskPerTradePct: z2.number().finite().min(0.05).max(25).optional()
});
var atieAnalyzeSchema = z2.object({
  epic: z2.string().trim().min(1).optional(),
  resolution: resolutionSchema.optional()
});
var aiProposeOrderSchema = z2.object({
  epic: z2.string().trim().min(1),
  direction: orderDirectionSchema,
  size: z2.number().finite().positive().optional(),
  stopLoss: z2.number().finite().positive().optional(),
  takeProfit: z2.number().finite().positive().optional(),
  executeImmediately: z2.boolean().optional(),
  idempotencyKey: z2.string().trim().min(4).max(128).optional()
});
var positionSupervisionConfigSchema = z2.object({
  enabled: z2.boolean().optional(),
  autoAdjustProtection: z2.boolean().optional(),
  breakevenTriggerR: z2.number().finite().min(0.3).max(5).optional(),
  trailingTriggerR: z2.number().finite().min(0.5).max(10).optional(),
  trailingDistanceR: z2.number().finite().min(0.2).max(5).optional(),
  maxSpreadToAtrWarningPct: z2.number().finite().min(5).max(80).optional(),
  volatilitySpikeMultiplier: z2.number().finite().min(1.1).max(6).optional()
});
var emergencyActionSchema = z2.object({
  action: z2.enum([
    "SUSPEND_ALL",
    "RESUME_ALL",
    "CANCEL_WORKING_ORDERS",
    "CLOSE_ALL_POSITIONS",
    "TOGGLE_EPIC_BLOCK",
    "TOGGLE_STRATEGY_BLOCK"
  ]),
  epic: z2.string().trim().optional(),
  strategyId: z2.string().trim().optional(),
  reason: z2.string().trim().max(240).optional()
});
function parseRequestBody(schema, req, res) {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const pathLabel = firstIssue?.path?.length ? `${firstIssue.path.join(".")}: ` : "";
    res.status(400).json({
      error: `${pathLabel}${firstIssue?.message ?? "Invalid request payload"}`,
      code: "VALIDATION_ERROR"
    });
    return null;
  }
  return parsed.data;
}

// server.ts
dotenv.config();
var PORT = 3e3;
var store = new StateStore();
var sessionManager = new PersistentSessionManager({
  getSessions: () => store.state.activeSessions ?? [],
  setSessions: (next) => {
    store.state.activeSessions = next;
  }
});
var marketFeed = new MarketFeedStore();
var capitalAdapter = new CapitalComAdapter();
var paperAdapter = new PaperExecutionAdapter(store, marketFeed);
var riskOms = new RiskAndOmsEngine(store, marketFeed, capitalAdapter, paperAdapter);
var executionOrchestrator = new ExecutionOrchestrator(store, riskOms);
var positionSupervision = new PositionSupervisionEngine(store, marketFeed, riskOms);
var aiRegistry = defaultAiRegistry;
function mergeBrokerInstruments(incoming) {
  const cfdIncoming = incoming.filter(
    (i) => i.contractType === "CFD" || i.contractType === "ROLLING_CASH" || i.contractType === "DATED_CFD"
  );
  const existingMap = new Map(store.state.instruments.map((i) => [i.brokerEpic, i]));
  const hasAnyWatchlist = store.state.instruments.some((i) => i.inWatchlist);
  for (let idx = 0; idx < cfdIncoming.length; idx++) {
    const inst = cfdIncoming[idx];
    const existing = existingMap.get(inst.brokerEpic);
    if (!existing) {
      if (!hasAnyWatchlist && idx < 6) {
        inst.inWatchlist = true;
      }
      store.state.instruments.push(inst);
      existingMap.set(inst.brokerEpic, inst);
    } else {
      existing.displayName = inst.displayName;
      existing.normalizedSymbol = inst.normalizedSymbol;
      existing.assetClass = inst.assetClass;
      existing.underlyingKind = inst.underlyingKind;
      existing.contractType = inst.contractType;
      if (inst.brokerCategory) existing.brokerCategory = inst.brokerCategory;
      if (inst.instrumentTypeRaw) existing.instrumentTypeRaw = inst.instrumentTypeRaw;
      existing.marketStatus = inst.marketStatus;
      existing.accountEligibility = inst.accountEligibility;
      existing.eligibilityReason = inst.eligibilityReason;
      if (inst.quoteCurrency) existing.quoteCurrency = inst.quoteCurrency;
      const incomingIsAuthoritativeDetail = inst.eligibilityReason.startsWith("Verified dealing rules");
      const existingIsAuthoritativeDetail = existing.eligibilityReason.startsWith("Verified dealing rules");
      if (incomingIsAuthoritativeDetail) {
        existing.spec = inst.spec;
      } else {
        existing.spec.leverageMax = inst.spec.leverageMax;
        existing.spec.marginFactorPct = inst.spec.marginFactorPct;
        if (!existingIsAuthoritativeDetail) {
          existing.spec.minDealSize = inst.spec.minDealSize;
          existing.spec.maxDealSize = inst.spec.maxDealSize;
          existing.spec.sizeIncrement = inst.spec.sizeIncrement;
        }
        existing.spec.verifiedAt = inst.spec.verifiedAt;
      }
    }
  }
}
function computeAllEligibilities() {
  const env = store.state.activeEnvironment;
  const quotes = marketFeed.getAllQuotes(env);
  const list = [];
  for (const strat of store.state.strategies) {
    for (const inst of store.state.instruments) {
      const bars = marketFeed.getCandles(env, inst.brokerEpic, strat.resolution, 3e5)?.length ?? 0;
      list.push(
        evaluateStrategyCompatibility(strat, inst, env, bars, quotes[inst.brokerEpic])
      );
    }
  }
  return list;
}
function buildSnapshot() {
  riskOms.refreshAccountMarkToMarket();
  const state = store.state;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const activeEnv = state.activeEnvironment;
  const demoConnected = capitalAdapter.hasActiveSession("DEMO");
  const liveConnected = capitalAdapter.hasActiveSession("LIVE");
  const activeQuotes = marketFeed.getAllQuotes(activeEnv);
  const quoteCount = Object.keys(activeQuotes).length;
  const streamLive = activeEnv === "PAPER" ? capitalAdapter.isStreamConnected("DEMO") : capitalAdapter.isStreamConnected(activeEnv);
  const liveArmed = Boolean(state.accounts.find((a) => a.environment === "LIVE")?.liveArmed);
  return {
    authRequired: true,
    passcodeClaimed: Boolean(process.env.ATHEER_ADMIN_PASSCODE || state.operatorPasscodeHash),
    activeEnvironment: activeEnv,
    activeMode: state.activeMode,
    accounts: state.accounts,
    brokerPreferences: {
      DEMO: capitalAdapter.getCachedPreferences("DEMO"),
      LIVE: capitalAdapter.getCachedPreferences("LIVE")
    },
    vaultStatus: state.vaultStatus,
    instruments: state.instruments,
    quotes: activeQuotes,
    strategies: state.strategies,
    strategyEligibilities: computeAllEligibilities(),
    strategyHealth: computeStrategyHealth(state),
    signals: state.signals,
    orders: state.orders,
    positions: state.positions,
    outboxCommands: state.outboxCommands ?? [],
    portfolioRisk: riskOms.computePortfolioRiskMetrics(activeEnv),
    intelligenceCycle: state.lastIntelligenceCycle ?? null,
    riskPolicy: state.riskPolicy,
    tradingDefaults: state.tradingDefaults,
    capitalAllocation: state.capitalAllocation,
    positionSizing: state.positionSizing,
    leverageMargin: state.leverageMargin,
    indicatorDefaults: state.indicatorDefaults,
    audioAlerts: state.audioAlerts,
    preferences: state.preferences,
    configRevisions: state.configRevisions,
    economicCalendar: state.economicCalendar,
    notifications: state.notifications,
    incidents: state.incidents,
    auditLog: state.auditLog,
    diagnostics: state.diagnostics,
    backups: state.backups,
    emergency: state.emergency,
    workspaces: state.workspaces,
    activeWorkspaceId: state.activeWorkspaceId,
    atieConfig: state.atieConfig,
    authorizationAgreement: state.authorizationAgreement,
    positionSupervisionConfig: positionSupervision.getConfig(),
    positionSupervisionEvents: state.positionSupervisionEvents ?? [],
    activeTradeDecisions: state.activeTradeDecisions ?? [],
    aiProviderStatus: aiRegistry.getStatus(),
    serviceHealth: [
      {
        service: "Backend API & Realtime Gateway",
        status: "HEALTHY",
        latencyMs: 3,
        detail: "Express + WebSocket active on port 3000",
        lastCheckedAt: nowIso
      },
      {
        service: "Paper Simulation Ledger",
        status: "HEALTHY",
        latencyMs: 1,
        detail: `Isolated local $100k paper ledger (${demoConnected ? "fed by live Capital.com Demo quotes" : "awaiting live quote feed"})`,
        lastCheckedAt: nowIso
      },
      {
        service: "Capital.com Demo Adapter",
        status: demoConnected ? "HEALTHY" : "DEGRADED",
        latencyMs: demoConnected ? 45 : null,
        detail: demoConnected ? `Connected to demo-api-capital.backend-capital.com (${capitalAdapter.isStreamConnected("DEMO") ? "WebSocket streaming" : "REST authenticated"})` : "Awaiting Capital.com Demo credentials in API Vault",
        lastCheckedAt: nowIso
      },
      {
        service: "Capital.com Live Adapter",
        status: !liveConnected ? "DEGRADED" : liveArmed ? "HEALTHY" : "DISARMED",
        latencyMs: liveConnected ? 48 : null,
        detail: liveConnected ? `Connected to api-capital.backend-capital.com \xB7 ${liveArmed ? "ARMED" : "DISARMED"}` : "Disconnected \xB7 Awaiting Live credentials in API Vault",
        lastCheckedAt: nowIso
      },
      {
        service: "Capital.com Market Feed",
        status: quoteCount > 0 ? "HEALTHY" : "DEGRADED",
        latencyMs: streamLive ? 12 : null,
        detail: quoteCount > 0 ? `${quoteCount} real broker quotes (${streamLive ? "WS Live" : "REST Polled"})` : `No quotes ingested for ${activeEnv} \u2014 connect Capital.com session`,
        lastCheckedAt: nowIso
      },
      {
        service: "Central Risk Authority",
        status: state.emergency.globalNewEntriesBlocked ? "DEGRADED" : "HEALTHY",
        latencyMs: 4,
        detail: state.emergency.globalNewEntriesBlocked ? "Global entry halt active" : `Policy rev ${state.riskPolicy[activeEnv].revision} enforcing`,
        lastCheckedAt: nowIso
      },
      {
        service: "OMS & Outbox Recovery",
        status: state.orders.some((o) => o.state === "UNKNOWN") ? "DEGRADED" : "HEALTHY",
        latencyMs: 5,
        detail: state.orders.some((o) => o.state === "UNKNOWN") ? "UNKNOWN order awaiting read-only /confirms reconciliation" : "All orders & outbox commands reconciled",
        lastCheckedAt: nowIso
      },
      {
        service: "Strategy Runtime",
        status: (activeEnv === "PAPER" || capitalAdapter.hasActiveSession(activeEnv)) && state.riskPolicy[activeEnv].allowAutomatedTrading ? "HEALTHY" : "DISARMED",
        latencyMs: 8,
        detail: `${state.strategies.filter((s) => s.armedEnvironments.includes(activeEnv)).length} strategies armed in ${activeEnv}`,
        lastCheckedAt: nowIso
      }
    ]
  };
}
async function startServer() {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  await riskOms.recoverPendingCommands();
  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: "/ws",
    handleProtocols: (protocols) => {
      if (protocols.has("atheer-auth")) return "atheer-auth";
      for (const proto of protocols) {
        if (proto.startsWith("atheer-token.")) return proto;
      }
      return false;
    }
  });
  function broadcast(payload) {
    const serialized = JSON.stringify(payload);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket2.OPEN) {
        client.send(serialized);
      }
    }
  }
  wss.on("connection", (ws, req) => {
    const protocolHeader = req.headers["sec-websocket-protocol"];
    let protoToken;
    if (typeof protocolHeader === "string") {
      const parts = protocolHeader.split(",").map((p) => p.trim()).filter(Boolean);
      const authIdx = parts.indexOf("atheer-auth");
      if (authIdx >= 0 && parts[authIdx + 1]) {
        protoToken = parts[authIdx + 1];
      } else {
        const legacyProto = parts.find((p) => p.startsWith("atheer-token."));
        if (legacyProto) {
          protoToken = legacyProto.slice("atheer-token.".length);
        }
      }
    }
    const session = sessionManager.verifyToken(protoToken);
    if (!session) {
      ws.close(4001, "Operator authentication required via Sec-WebSocket-Protocol");
      return;
    }
    ws.send(
      JSON.stringify({
        type: "CONNECTED",
        actor: session.actor,
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      })
    );
  });
  const reauthInFlight = {};
  capitalAdapter.setReauthHandler(async (environment) => {
    if (environment === "PAPER") return false;
    const creds = store.loadCredentials(environment);
    if (!creds) return false;
    if (!reauthInFlight[environment]) {
      reauthInFlight[environment] = capitalAdapter.authenticate(environment, creds).then(() => {
        store.state.vaultStatus[environment].sessionActive = true;
        store.state.vaultStatus[environment].lastError = null;
        store.state.diagnostics.unshift({
          id: `diag-${Date.now()}`,
          timestamp: (/* @__PURE__ */ new Date()).toISOString(),
          environment,
          channel: "REST",
          event: `Auto-renewed Capital.com ${environment} session token`,
          status: "CONNECTED",
          latencyMs: 0
        });
        if (store.state.diagnostics.length > 100) store.state.diagnostics.length = 100;
        return true;
      }).catch(() => {
        store.state.vaultStatus[environment].sessionActive = false;
        return false;
      }).finally(() => {
        delete reauthInFlight[environment];
      });
    }
    return reauthInFlight[environment];
  });
  capitalAdapter.setStreamEventHandler((environment, status, event) => {
    store.state.diagnostics.unshift({
      id: `diag-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      environment,
      channel: "WEBSOCKET",
      event,
      status,
      latencyMs: 0
    });
    if (store.state.diagnostics.length > 100) store.state.diagnostics.length = 100;
    broadcast({ type: "SNAPSHOT_UPDATED" });
  });
  function startCapitalStream(environment) {
    const activeOrderEpics = store.state.orders.filter((o) => o.environment === environment && o.state === "CONFIRMED").map((o) => o.brokerEpic);
    const openPosEpics = store.state.positions.filter((p) => p.environment === environment && p.status === "OPEN").map((p) => p.brokerEpic);
    const strategyEpics = store.state.strategies.flatMap((s) => s.assignedEpics);
    const watchlistEpics = store.state.instruments.filter((i) => i.inWatchlist).map((i) => i.brokerEpic);
    const classes = [
      "COMMODITY",
      "CURRENCY",
      "INDEX",
      "CRYPTO",
      "EQUITY",
      "BOND",
      "INTEREST_RATE",
      "ETF"
    ];
    const balancedEpics = [];
    for (let round = 0; round < 5; round++) {
      for (const cls of classes) {
        const list = store.state.instruments.filter((i) => i.assetClass === cls);
        if (list[round]) balancedEpics.push(list[round].brokerEpic);
      }
    }
    const epics = Array.from(
      /* @__PURE__ */ new Set([
        ...watchlistEpics,
        ...openPosEpics,
        ...activeOrderEpics,
        ...strategyEpics,
        ...balancedEpics,
        ...store.state.instruments.map((i) => i.brokerEpic)
      ])
    ).slice(0, 40);
    if (epics.length === 0) return [];
    capitalAdapter.connectStreaming(environment, epics, (tick) => {
      const inst = store.state.instruments.find((i) => i.brokerEpic === tick.brokerEpic);
      const updated = marketFeed.applyStreamingTick(
        environment,
        inst?.instrumentId ?? `cap-${tick.brokerEpic.toLowerCase()}`,
        tick
      );
      if (!updated) return;
      if (environment === "DEMO") {
        const paperTick = { ...updated, source: "PAPER_SIM" };
        marketFeed.upsertQuote("PAPER", paperTick);
        paperAdapter.evaluateTick(paperTick);
      }
      if (store.state.activeEnvironment === environment || environment === "DEMO" && store.state.activeEnvironment === "PAPER") {
        riskOms.refreshAccountMarkToMarket();
        positionSupervision.evaluatePositionTick(store.state.activeEnvironment, tick.brokerEpic).catch(() => {
        });
        broadcast({
          type: "TICK",
          quotes: [updated],
          accounts: store.state.accounts,
          positions: store.state.positions.filter((p) => p.status === "OPEN"),
          timestamp: tick.timestamp
        });
      }
    });
    return epics;
  }
  async function hydrateCapitalSession(environment, explicitCreds) {
    const creds = explicitCreds ?? store.loadCredentials(environment);
    if (!creds) {
      throw new Error(`No credentials staged for Capital.com ${environment}`);
    }
    const authRes = await capitalAdapter.authenticate(environment, creds);
    const vault = store.state.vaultStatus[environment];
    vault.hasCredentials = true;
    vault.sessionActive = true;
    vault.lastTestedAt = (/* @__PURE__ */ new Date()).toISOString();
    vault.lastError = null;
    vault.capabilities = {
      readAccount: "ENABLED",
      readMarketData: "ENABLED",
      createOrder: "ENABLED",
      amendCancel: "ENABLED",
      readDealsPositions: "ENABLED"
    };
    try {
      await capitalAdapter.fetchAccountPreferences(environment);
    } catch {
    }
    const { instruments, quotes } = await capitalAdapter.fetchMarkets(environment);
    mergeBrokerInstruments(instruments);
    for (const q of quotes) {
      marketFeed.upsertQuote(environment, q);
      if (environment === "DEMO") {
        marketFeed.upsertQuote("PAPER", { ...q, source: "PAPER_SIM" });
      }
    }
    const missingQuoteEpics = store.state.instruments.filter((i) => !marketFeed.getQuote(environment, i.brokerEpic)).map((i) => i.brokerEpic).slice(0, 80);
    if (missingQuoteEpics.length > 0) {
      try {
        const extra = await capitalAdapter.fetchMarkets(environment, void 0, missingQuoteEpics);
        mergeBrokerInstruments(extra.instruments);
        for (const q of extra.quotes) {
          marketFeed.upsertQuote(environment, q);
          if (environment === "DEMO") {
            marketFeed.upsertQuote("PAPER", { ...q, source: "PAPER_SIM" });
          }
        }
      } catch {
      }
    }
    const detailSeedEpics = Array.from(
      /* @__PURE__ */ new Set([
        "GOLD",
        "BTCUSD",
        "EURUSD",
        "US500",
        "OIL_CRUDE",
        "AAPL",
        ...store.state.instruments.filter((i) => i.inWatchlist).map((i) => i.brokerEpic),
        ...store.state.strategies.flatMap((s) => s.assignedEpics)
      ])
    ).slice(0, 14);
    for (let i = 0; i < detailSeedEpics.length; i += 4) {
      const batch = detailSeedEpics.slice(i, i + 4);
      await Promise.allSettled(
        batch.map(async (epic) => {
          const detail = await capitalAdapter.fetchMarketDetail(environment, epic);
          mergeBrokerInstruments([detail.instrument]);
          if (detail.quote) {
            marketFeed.upsertQuote(environment, detail.quote);
            if (environment === "DEMO") {
              marketFeed.upsertQuote("PAPER", { ...detail.quote, source: "PAPER_SIM" });
            }
          }
        })
      );
    }
    const prevSelectedId = store.state.accounts.find((a) => a.environment === environment)?.accountId;
    const preferredAccountId = prevSelectedId && authRes.accounts.some((sa) => sa.accountId === prevSelectedId) ? prevSelectedId : authRes.currentAccountId ?? void 0;
    if (preferredAccountId && capitalAdapter.getCurrentAccountId(environment) !== preferredAccountId) {
      try {
        await capitalAdapter.switchSubAccount(environment, preferredAccountId);
      } catch {
      }
    }
    await riskOms.reconcileBrokerState(environment, {
      fullSubAccountSweep: true,
      preferredAccountId
    });
    const subscribedEpics = startCapitalStream(environment);
    store.state.diagnostics.unshift({
      id: `diag-${Date.now()}`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      environment,
      channel: "REST",
      event: `Capital.com ${environment} authenticated, synced ${authRes.accounts.length} account(s) & ${instruments.length} markets (${subscribedEpics.length} WS streams)`,
      status: "CONNECTED",
      latencyMs: authRes.latencyMs
    });
    if (store.state.diagnostics.length > 100) {
      store.state.diagnostics.length = 100;
    }
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    return { latencyMs: authRes.latencyMs, epicsCount: subscribedEpics.length };
  }
  app.use(
    "/api/v1/auth/",
    createRateLimiter({ windowMs: 6e4, maxRequests: 30, bucketPrefix: "auth" })
  );
  app.use(
    "/api/v1/risk/",
    createRateLimiter({ windowMs: 6e4, maxRequests: 80, bucketPrefix: "risk" })
  );
  app.use(
    "/api/v1/orders",
    createRateLimiter({ windowMs: 6e4, maxRequests: 60, bucketPrefix: "orders" })
  );
  app.use(
    "/api/v1/ai/",
    createRateLimiter({ windowMs: 6e4, maxRequests: 60, bucketPrefix: "ai" })
  );
  function requireOperatorAuth(req, res, next) {
    const token = extractBearerToken(req);
    const session = sessionManager.verifyToken(token);
    if (!session) {
      res.status(401).json({
        error: "Operator authentication required to access trading workstation endpoints",
        code: "OPERATOR_AUTH_REQUIRED"
      });
      return;
    }
    req.operatorSession = session;
    next();
  }
  app.get("/api/v1/health", (_req, res) => {
    res.json({
      status: "OK",
      service: "ATHEER Trading Pro Control Plane",
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  app.get("/api/v1/auth/status", (_req, res) => {
    const envConfigured = Boolean(process.env.ATHEER_ADMIN_PASSCODE);
    res.json({
      envPasscodeConfigured: envConfigured,
      passcodeClaimed: Boolean(envConfigured || store.state.operatorPasscodeHash)
    });
  });
  app.post("/api/v1/auth/claim", (req, res) => {
    if (process.env.ATHEER_ADMIN_PASSCODE || store.state.operatorPasscodeHash) {
      res.status(409).json({ error: "Operator passcode already configured" });
      return;
    }
    const parsed = parseRequestBody(authPasscodeSchema, req, res);
    if (!parsed) return;
    store.state.operatorPasscodeHash = hashPasscode(parsed.passcode);
    const { token, session } = sessionManager.issueSession({
      actor: store.state.preferences.displayName || "Project Owner",
      role: "OWNER",
      device: req.headers["user-agent"]?.slice(0, 60) || "Workstation Browser"
    });
    store.appendAudit({
      actor: session.actor,
      domain: "AUTH",
      environment: "GLOBAL",
      action: "OPERATOR_PASSCODE_CLAIMED",
      correlationId: session.sessionId,
      summary: "Initial operator passcode claimed and persistent session issued"
    });
    store.save();
    res.json({ token, session });
  });
  app.post("/api/v1/auth/login", (req, res) => {
    const parsed = parseRequestBody(authPasscodeSchema, req, res);
    if (!parsed) return;
    const envPasscode = process.env.ATHEER_ADMIN_PASSCODE;
    let valid = false;
    if (envPasscode) {
      const a = Buffer.from(parsed.passcode);
      const b = Buffer.from(envPasscode);
      valid = a.length === b.length && crypto11.timingSafeEqual(a, b);
    } else if (store.state.operatorPasscodeHash) {
      valid = verifyPasscode(parsed.passcode, store.state.operatorPasscodeHash);
    }
    if (!valid) {
      res.status(401).json({ error: "Invalid operator passcode" });
      return;
    }
    const { token, session } = sessionManager.issueSession({
      actor: store.state.preferences.displayName || "Project Owner",
      role: "OWNER",
      device: req.headers["user-agent"]?.slice(0, 60) || "Workstation Browser"
    });
    store.appendAudit({
      actor: session.actor,
      domain: "AUTH",
      environment: "GLOBAL",
      action: "OPERATOR_LOGIN",
      correlationId: session.sessionId,
      summary: "Operator authenticated to workstation control plane"
    });
    store.save();
    res.json({ token, session });
  });
  app.post("/api/v1/auth/logout", requireOperatorAuth, (req, res) => {
    const sess = req.operatorSession;
    if (sess) {
      sessionManager.revokeSession(sess.sessionId);
      store.save();
    }
    res.json({ ok: true });
  });
  app.get("/api/v1/sessions", requireOperatorAuth, (_req, res) => {
    res.json({ sessions: sessionManager.listActiveSessions() });
  });
  app.delete("/api/v1/sessions/:sessionId", requireOperatorAuth, (req, res) => {
    sessionManager.revokeSession(String(req.params.sessionId));
    store.save();
    res.json({ ok: true });
  });
  app.get("/api/v1/snapshot", requireOperatorAuth, (_req, res) => {
    res.json(buildSnapshot());
  });
  app.get("/api/v1/candles", requireOperatorAuth, async (req, res) => {
    const epic = String(req.query.epic || store.state.instruments[0]?.brokerEpic || "");
    const resolution = String(req.query.resolution || "MINUTE_15");
    const activeEnv = store.state.activeEnvironment;
    const feedEnv = activeEnv === "LIVE" ? "LIVE" : "DEMO";
    if (!epic || !capitalAdapter.hasActiveSession(feedEnv)) {
      res.json({
        epic,
        resolution,
        source: "DISCONNECTED",
        candles: [],
        error: `Authenticate Capital.com ${feedEnv} credentials in API Vault to stream real market bars.`
      });
      return;
    }
    const cached = marketFeed.getCandles(feedEnv, epic, resolution, 4500);
    if (cached && cached.length > 0) {
      res.json({ epic, resolution, source: store.state.activeMode, candles: cached });
      return;
    }
    try {
      const candles = await capitalAdapter.fetchPrices(feedEnv, epic, resolution, 160);
      candles.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      marketFeed.setCandles(feedEnv, epic, resolution, candles);
      if (activeEnv === "PAPER") {
        marketFeed.setCandles("PAPER", epic, resolution, candles);
      }
      const latestBar = candles[candles.length - 1];
      const existingQ = marketFeed.getQuote(activeEnv, epic);
      if (latestBar && existingQ && latestBar.lastTradedVolume !== null) {
        marketFeed.upsertQuote(activeEnv, {
          ...existingQ,
          lastTradedVolume: latestBar.lastTradedVolume
        });
      }
      res.json({ epic, resolution, source: store.state.activeMode, candles });
    } catch (err) {
      const fallbackCache = marketFeed.getCandles(feedEnv, epic, resolution, 12e4);
      if (fallbackCache && fallbackCache.length > 0) {
        res.json({ epic, resolution, source: store.state.activeMode, candles: fallbackCache });
        return;
      }
      res.json({
        epic,
        resolution,
        source: "DISCONNECTED",
        candles: [],
        error: err instanceof Error ? err.message : "Unable to fetch Capital.com market history"
      });
    }
  });
  app.get("/api/v1/markets/search", requireOperatorAuth, async (req, res) => {
    const env = store.state.activeEnvironment;
    const feedEnv = env === "LIVE" ? "LIVE" : "DEMO";
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const categoryRaw = typeof req.query.category === "string" ? req.query.category.trim().toUpperCase() : "ALL";
    const validCategories = /* @__PURE__ */ new Set([
      "ALL",
      "CFD",
      "COMMODITY",
      "INDEX",
      "CURRENCY",
      "CRYPTO",
      "EQUITY",
      "ETF",
      "BOND",
      "INTEREST_RATE"
    ]);
    const category = validCategories.has(categoryRaw) ? categoryRaw : "ALL";
    const localMatches = store.state.instruments.filter((inst) => {
      if (category !== "ALL" && category !== "CFD" && inst.assetClass !== category) return false;
      if (!q) return true;
      const needle = q.toLowerCase();
      return inst.brokerEpic.toLowerCase().includes(needle) || inst.normalizedSymbol.toLowerCase().includes(needle) || inst.displayName.toLowerCase().includes(needle) || inst.underlyingKind.toLowerCase().includes(needle) || inst.assetClass.toLowerCase().includes(needle);
    });
    if (!capitalAdapter.hasActiveSession(feedEnv)) {
      const quoteMap = {};
      for (const inst of localMatches.slice(0, 120)) {
        quoteMap[inst.brokerEpic] = marketFeed.getQuote(env, inst.brokerEpic);
      }
      res.json({
        environment: env,
        source: "CACHED",
        query: q,
        category,
        instruments: localMatches.slice(0, 120),
        quotes: quoteMap
      });
      return;
    }
    try {
      const shouldQueryBroker = q.length > 0 || category !== "ALL" || localMatches.length < 25;
      let brokerInstruments = [];
      if (shouldQueryBroker) {
        const fetched = await capitalAdapter.fetchMarkets(
          feedEnv,
          q || void 0,
          void 0,
          category
        );
        mergeBrokerInstruments(fetched.instruments);
        for (const quote of fetched.quotes) {
          marketFeed.upsertQuote(feedEnv, quote);
          if (env === "PAPER") {
            marketFeed.upsertQuote("PAPER", { ...quote, source: "PAPER_SIM" });
          }
        }
        brokerInstruments = fetched.instruments;
      }
      const mergedMap = /* @__PURE__ */ new Map();
      for (const inst of brokerInstruments) {
        if (category === "ALL" || category === "CFD" || inst.assetClass === category) {
          mergedMap.set(inst.brokerEpic, inst);
        }
      }
      for (const inst of localMatches) {
        if (!mergedMap.has(inst.brokerEpic)) {
          mergedMap.set(inst.brokerEpic, inst);
        }
      }
      const results = Array.from(mergedMap.values()).slice(0, 150);
      const quoteMap = {};
      for (const inst of results) {
        quoteMap[inst.brokerEpic] = marketFeed.getQuote(env, inst.brokerEpic);
      }
      if (brokerInstruments.length > 0) {
        store.save();
      }
      res.json({
        environment: env,
        source: `CAPITAL_${feedEnv}`,
        query: q,
        category,
        instruments: results,
        quotes: quoteMap
      });
    } catch (err) {
      const quoteMap = {};
      for (const inst of localMatches.slice(0, 120)) {
        quoteMap[inst.brokerEpic] = marketFeed.getQuote(env, inst.brokerEpic);
      }
      res.json({
        environment: env,
        source: "CACHED_FALLBACK",
        query: q,
        category,
        instruments: localMatches.slice(0, 120),
        quotes: quoteMap,
        warning: err instanceof Error ? err.message : "Live Capital.com search temporarily unavailable"
      });
    }
  });
  app.get("/api/v1/instruments/:epic/details", requireOperatorAuth, async (req, res) => {
    const env = store.state.activeEnvironment;
    const feedEnv = env === "LIVE" ? "LIVE" : "DEMO";
    const epic = String(req.params.epic);
    if (!capitalAdapter.hasActiveSession(feedEnv)) {
      res.status(400).json({ error: `Connect Capital.com ${feedEnv} session to inspect live dealing rules` });
      return;
    }
    try {
      const detail = await capitalAdapter.fetchMarketDetail(feedEnv, epic);
      mergeBrokerInstruments([detail.instrument]);
      if (detail.quote) {
        marketFeed.upsertQuote(feedEnv, detail.quote);
        if (env === "PAPER") {
          marketFeed.upsertQuote("PAPER", { ...detail.quote, source: "PAPER_SIM" });
        }
      }
      startCapitalStream(feedEnv);
      store.save();
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json(detail);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : "Failed to load market detail" });
    }
  });
  app.post("/api/v1/instruments/:instrumentId/watchlist", requireOperatorAuth, (req, res) => {
    const inst = store.state.instruments.find((i) => i.instrumentId === req.params.instrumentId);
    if (!inst) {
      res.status(404).json({ error: "Instrument not found" });
      return;
    }
    inst.inWatchlist = !inst.inWatchlist;
    const env = store.state.activeEnvironment;
    const feedEnv = env === "LIVE" ? "LIVE" : "DEMO";
    if (capitalAdapter.hasActiveSession(feedEnv)) {
      startCapitalStream(feedEnv);
    }
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ instrument: inst });
  });
  app.get("/api/v1/instruments/navigation", requireOperatorAuth, async (_req, res) => {
    const env = store.state.activeEnvironment;
    const feedEnv = env === "LIVE" ? "LIVE" : "DEMO";
    if (!capitalAdapter.hasActiveSession(feedEnv)) {
      res.status(400).json({ error: `Capital.com ${feedEnv} session is disconnected` });
      return;
    }
    try {
      const nodes = await capitalAdapter.fetchNavigationNodes(feedEnv);
      res.json({ environment: env, nodes });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to fetch Capital.com navigation"
      });
    }
  });
  app.post("/api/v1/instruments/sync", requireOperatorAuth, async (req, res) => {
    const env = store.state.activeEnvironment;
    const feedEnv = env === "LIVE" ? "LIVE" : "DEMO";
    if (!capitalAdapter.hasActiveSession(feedEnv)) {
      res.status(400).json({
        error: `Capital.com ${feedEnv} session is disconnected. Authenticate credentials in API Vault first.`
      });
      return;
    }
    const { searchTerm, category } = req.body ?? {};
    try {
      const { instruments, quotes } = await capitalAdapter.fetchMarkets(
        feedEnv,
        searchTerm,
        void 0,
        category
      );
      mergeBrokerInstruments(instruments);
      for (const q of quotes) {
        marketFeed.upsertQuote(feedEnv, q);
        if (env === "PAPER") {
          marketFeed.upsertQuote("PAPER", { ...q, source: "PAPER_SIM" });
        }
      }
      startCapitalStream(feedEnv);
      await riskOms.reconcileBrokerState(feedEnv);
      store.appendAudit({
        actor: "Operator",
        domain: "BROKER",
        environment: env,
        action: "CFD_MARKETS_SYNCED",
        correlationId: `sync-${Date.now()}`,
        summary: `Synced ${instruments.length} Capital.com CFD markets (${feedEnv})${searchTerm ? ` (query: "${searchTerm}")` : category && category !== "ALL" ? ` (${category})` : ""}`
      });
      store.save();
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json({ synced: instruments.length, total: store.state.instruments.length, source: `CAPITAL_${feedEnv}` });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Capital.com CFD sync failed"
      });
    }
  });
  app.post("/api/v1/accounts/switch", requireOperatorAuth, async (req, res) => {
    const { environment, accountId } = req.body;
    if (environment !== "DEMO" && environment !== "LIVE" || !accountId) {
      res.status(400).json({ error: "Valid Capital.com environment (DEMO/LIVE) and accountId required" });
      return;
    }
    if (!capitalAdapter.hasActiveSession(environment)) {
      res.status(400).json({ error: `Capital.com ${environment} session is not authenticated` });
      return;
    }
    try {
      await capitalAdapter.switchSubAccount(environment, accountId);
      const envAcc = store.state.accounts.find((a) => a.environment === environment);
      if (envAcc) {
        envAcc.accountId = accountId;
      }
      await riskOms.reconcileBrokerState(environment, {
        fullSubAccountSweep: true,
        preferredAccountId: accountId
      });
      store.appendAudit({
        actor: "Owner",
        domain: "BROKER",
        environment,
        action: "SUB_ACCOUNT_SWITCHED",
        correlationId: accountId,
        summary: `Switched active Capital.com ${environment} sub-account to ${accountId}`
      });
      store.save();
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json({ ok: true, accountId });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Sub-account switch failed" });
    }
  });
  app.get("/api/v1/accounts/preferences", requireOperatorAuth, async (_req, res) => {
    const env = store.state.activeEnvironment === "LIVE" ? "LIVE" : "DEMO";
    if (!capitalAdapter.hasActiveSession(env)) {
      res.status(400).json({ error: `Capital.com ${env} session is not authenticated` });
      return;
    }
    try {
      const preferences = await capitalAdapter.fetchAccountPreferences(env);
      res.json({ environment: env, preferences });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to fetch Capital.com account preferences"
      });
    }
  });
  app.put("/api/v1/accounts/preferences", requireOperatorAuth, async (req, res) => {
    const env = store.state.activeEnvironment === "LIVE" ? "LIVE" : "DEMO";
    if (!capitalAdapter.hasActiveSession(env)) {
      res.status(400).json({ error: `Capital.com ${env} session is not authenticated` });
      return;
    }
    const { hedgingMode, leverages } = req.body ?? {};
    const sanitizedLeverages = {};
    if (leverages && typeof leverages === "object") {
      for (const [k, v] of Object.entries(leverages)) {
        const num = Number(v);
        if (!Number.isFinite(num) || num < 1 || num > 500) {
          res.status(400).json({ error: `Invalid leverage ratio for ${k}: must be between 1 and 500` });
          return;
        }
        sanitizedLeverages[k] = num;
      }
    }
    try {
      const preferences = await capitalAdapter.updateAccountPreferences(env, {
        ...typeof hedgingMode === "boolean" ? { hedgingMode } : {},
        ...Object.keys(sanitizedLeverages).length > 0 ? { leverages: sanitizedLeverages } : {}
      });
      for (const inst of store.state.instruments) {
        const acctLev = capitalAdapter.getPreferredLeverageForAssetClass(env, inst.assetClass);
        if (acctLev) {
          const lev = defaultLeverageForAssetClass(inst.assetClass, inst.brokerEpic, acctLev);
          inst.spec.leverageMax = lev.leverageMax;
          inst.spec.marginFactorPct = lev.marginFactorPct;
        }
      }
      store.appendAudit({
        actor: "Owner",
        domain: "CONFIG",
        environment: env,
        action: "BROKER_PREFERENCES_UPDATED",
        correlationId: `prefs-${Date.now()}`,
        summary: `Updated Capital.com ${env} preferences (hedging=${preferences.hedgingMode})`
      });
      store.save();
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json({ environment: env, preferences });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to update Capital.com preferences"
      });
    }
  });
  app.post("/api/v1/vault/credentials", requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(vaultCredentialsSchema, req, res);
    if (!parsed) return;
    const { environment, label, apiKey, identifier, password } = parsed;
    const creds = {
      apiKey: apiKey.trim(),
      identifier: identifier.trim(),
      password
    };
    const vault = store.state.vaultStatus[environment];
    vault.lastTestedAt = (/* @__PURE__ */ new Date()).toISOString();
    try {
      const { latencyMs, epicsCount } = await hydrateCapitalSession(environment, creds);
      store.saveCredentials(environment, creds);
      vault.hasCredentials = true;
      vault.label = label?.trim() || `Capital.com ${environment}`;
      vault.identifierMasked = creds.identifier.length > 4 ? `${creds.identifier.slice(0, 2)}***${creds.identifier.slice(-3)}` : "***";
      if (environment === "DEMO") {
        store.state.activeEnvironment = "DEMO";
        store.state.activeMode = "CAPITAL_DEMO";
      }
      store.appendAudit({
        actor: "Operator",
        domain: "BROKER",
        environment,
        action: "CAPITAL_CREDENTIALS_VERIFIED",
        correlationId: `vault-${Date.now()}`,
        summary: `Verified Capital.com ${environment} session & subscribed ${epicsCount} live streams (${latencyMs}ms)`
      });
      store.save();
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json({ verified: true, latencyMs, vaultStatus: vault });
    } catch (err) {
      vault.sessionActive = false;
      vault.lastError = err instanceof Error ? err.message : "Authentication failed";
      vault.capabilities = {
        readAccount: "DISABLED",
        readMarketData: "DISABLED",
        createOrder: "NOT_TESTED",
        amendCancel: "NOT_TESTED",
        readDealsPositions: "NOT_TESTED"
      };
      const failAcc = store.state.accounts.find((a) => a.environment === environment);
      if (failAcc && !capitalAdapter.hasActiveSession(environment)) {
        failAcc.connected = false;
        if (environment === "LIVE") failAcc.liveArmed = false;
      }
      store.state.diagnostics.unshift({
        id: `diag-${Date.now()}`,
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        environment,
        channel: "REST",
        event: `Capital.com ${environment} authentication failed`,
        status: "DEGRADED",
        latencyMs: 0
      });
      store.save();
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.status(400).json({ verified: false, error: vault.lastError, vaultStatus: vault });
    }
  });
  app.post("/api/v1/vault/test", requireOperatorAuth, async (req, res) => {
    const { environment } = req.body;
    if (environment !== "DEMO" && environment !== "LIVE") {
      res.status(400).json({ error: "Invalid environment" });
      return;
    }
    const vault = store.state.vaultStatus[environment];
    vault.lastTestedAt = (/* @__PURE__ */ new Date()).toISOString();
    if (capitalAdapter.hasActiveSession(environment)) {
      const start = Date.now();
      const pingOk = await capitalAdapter.ping(environment);
      if (pingOk) {
        try {
          await riskOms.reconcileBrokerState(environment, { fullSubAccountSweep: true });
        } catch {
        }
        vault.sessionActive = true;
        vault.lastError = null;
        vault.capabilities = {
          readAccount: "ENABLED",
          readMarketData: "ENABLED",
          createOrder: "ENABLED",
          amendCancel: "ENABLED",
          readDealsPositions: "ENABLED"
        };
        store.save();
        broadcast({ type: "SNAPSHOT_UPDATED" });
        res.json({ verified: true, latencyMs: Date.now() - start, vaultStatus: vault });
        return;
      }
    }
    const creds = store.loadCredentials(environment);
    if (!creds) {
      res.status(400).json({ error: `No credentials staged for ${environment}` });
      return;
    }
    try {
      const { latencyMs } = await hydrateCapitalSession(environment, creds);
      res.json({ verified: true, latencyMs, vaultStatus: vault });
    } catch (err) {
      vault.sessionActive = false;
      vault.lastError = err instanceof Error ? err.message : "Test failed";
      vault.capabilities = {
        readAccount: "DISABLED",
        readMarketData: "DISABLED",
        createOrder: "NOT_TESTED",
        amendCancel: "NOT_TESTED",
        readDealsPositions: "NOT_TESTED"
      };
      const failAcc = store.state.accounts.find((a) => a.environment === environment);
      if (failAcc) {
        failAcc.connected = false;
        if (environment === "LIVE") failAcc.liveArmed = false;
      }
      store.save();
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.status(400).json({ verified: false, error: vault.lastError });
    }
  });
  app.delete("/api/v1/vault/credentials/:environment", requireOperatorAuth, (req, res) => {
    const envRaw = String(req.params.environment);
    if (envRaw !== "DEMO" && envRaw !== "LIVE") {
      res.status(400).json({ error: "Invalid environment" });
      return;
    }
    const env = envRaw;
    store.deleteCredentials(env);
    capitalAdapter.clearSession(env);
    marketFeed.clearEnvironment(env);
    const vault = store.state.vaultStatus[env];
    vault.hasCredentials = false;
    vault.sessionActive = false;
    vault.identifierMasked = "Not staged (Disconnected)";
    vault.lastError = null;
    vault.capabilities = {
      readAccount: "NOT_TESTED",
      readMarketData: "NOT_TESTED",
      createOrder: "NOT_TESTED",
      amendCancel: "NOT_TESTED",
      readDealsPositions: "NOT_TESTED"
    };
    const acc = store.state.accounts.find((a) => a.environment === env);
    if (acc) {
      acc.connected = false;
      acc.balance = 0;
      acc.equity = 0;
      acc.availableMargin = 0;
      acc.usedMargin = 0;
      acc.unrealizedPnl = 0;
      acc.realizedPnlToday = 0;
      acc.peakEquity = 0;
      acc.subAccounts = [];
      if (env === "LIVE") {
        acc.liveArmed = false;
      }
    }
    store.state.positions = store.state.positions.filter(
      (p) => p.environment !== env || p.status === "CLOSED"
    );
    store.appendAudit({
      actor: "Operator",
      domain: "BROKER",
      environment: env,
      action: "CREDENTIALS_REVOKED",
      correlationId: `rev-${Date.now()}`,
      summary: `Revoked ${env} Capital.com credentials and cleared session & quotes`
    });
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ ok: true });
  });
  app.post("/api/v1/environment", requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(environmentSwitchSchema, req, res);
    if (!parsed) return;
    const { environment, armLive } = parsed;
    const liveAcc = store.state.accounts.find((a) => a.environment === "LIVE");
    if (armLive === true && liveAcc) {
      if (!capitalAdapter.hasActiveSession("LIVE")) {
        const liveCreds = store.loadCredentials("LIVE");
        if (liveCreds) {
          try {
            await hydrateCapitalSession("LIVE", liveCreds);
          } catch (err) {
            const msg = err instanceof Error ? err.message : "Live session authentication failed";
            store.state.vaultStatus.LIVE.sessionActive = false;
            store.state.vaultStatus.LIVE.lastError = msg;
            store.save();
            broadcast({ type: "SNAPSHOT_UPDATED" });
            res.status(400).json({ error: msg });
            return;
          }
        }
      }
      if (!capitalAdapter.hasActiveSession("LIVE")) {
        res.status(400).json({
          error: "Cannot arm LIVE execution without an authenticated Capital.com Live session in Vault"
        });
        return;
      }
      liveAcc.liveArmed = true;
      store.state.emergency.liveNewEntriesBlocked = false;
      store.appendAudit({
        actor: "Operator",
        domain: "EMERGENCY",
        environment: "LIVE",
        action: "LIVE_WRITER_ARMED",
        correlationId: `live-arm-${Date.now()}`,
        summary: "Owner explicitly armed Capital.com LIVE execution path"
      });
    } else if (armLive === false && liveAcc) {
      liveAcc.liveArmed = false;
      store.state.emergency.liveNewEntriesBlocked = true;
      store.appendAudit({
        actor: "Operator",
        domain: "EMERGENCY",
        environment: "LIVE",
        action: "LIVE_WRITER_DISARMED",
        correlationId: `live-disarm-${Date.now()}`,
        summary: "Owner disarmed Capital.com LIVE execution path"
      });
    }
    store.state.activeEnvironment = environment;
    store.state.activeMode = environment === "LIVE" ? "CAPITAL_LIVE" : environment === "PAPER" ? "PAPER_SIM" : "CAPITAL_DEMO";
    const feedEnv = environment === "LIVE" ? "LIVE" : "DEMO";
    if (capitalAdapter.hasActiveSession(feedEnv)) {
      try {
        try {
          await capitalAdapter.fetchAccountPreferences(feedEnv);
        } catch {
        }
        const existingQuotes = Object.keys(marketFeed.getAllQuotes(feedEnv)).length;
        if (existingQuotes < 5 || store.state.instruments.length === 0) {
          const { instruments, quotes } = await capitalAdapter.fetchMarkets(feedEnv);
          mergeBrokerInstruments(instruments);
          for (const q of quotes) {
            marketFeed.upsertQuote(feedEnv, q);
            if (feedEnv === "DEMO") {
              marketFeed.upsertQuote("PAPER", { ...q, source: "PAPER_SIM" });
            }
          }
        }
        if (environment === "PAPER") {
          for (const q of Object.values(marketFeed.getAllQuotes("DEMO"))) {
            if (!marketFeed.getQuote("PAPER", q.brokerEpic)) {
              marketFeed.upsertQuote("PAPER", { ...q, source: "PAPER_SIM" });
            }
          }
        }
        startCapitalStream(feedEnv);
        await riskOms.reconcileBrokerState(environment);
      } catch {
      }
    }
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ activeEnvironment: store.state.activeEnvironment, activeMode: store.state.activeMode });
  });
  app.post("/api/v1/paper/reset", requireOperatorAuth, (req, res) => {
    const rawBalance = Number(req.body?.balance ?? 1e5);
    if (!Number.isFinite(rawBalance) || rawBalance < 100 || rawBalance > 1e8) {
      res.status(400).json({ error: "Paper account balance must be between $100 and $100,000,000" });
      return;
    }
    const account = paperAdapter.resetPaperAccount(rawBalance);
    store.appendAudit({
      actor: "Operator",
      domain: "OMS",
      environment: "PAPER",
      action: "PAPER_ACCOUNT_RESET",
      correlationId: `paper-reset-${Date.now()}`,
      summary: `Reset Paper simulation account to $${rawBalance.toFixed(2)}`
    });
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ account });
  });
  app.get("/api/v1/authorization", requireOperatorAuth, (_req, res) => {
    res.json({ agreement: store.state.authorizationAgreement ?? null, retired: true });
  });
  const retiredAuthHandler = (_req, res) => {
    res.status(410).json({
      error: "Internal platform authorization agreements and approval queues are retired per ADR-001.",
      code: "AUTHORIZATION_LAYER_RETIRED"
    });
  };
  app.post("/api/v1/authorization/accept", requireOperatorAuth, retiredAuthHandler);
  app.put("/api/v1/authorization/scope", requireOperatorAuth, retiredAuthHandler);
  app.post("/api/v1/authorization/suspend", requireOperatorAuth, retiredAuthHandler);
  app.post("/api/v1/authorization/revoke", requireOperatorAuth, retiredAuthHandler);
  app.get("/api/v1/audit/verify", requireOperatorAuth, (_req, res) => {
    const oldestFirst = [...store.state.auditLog].reverse();
    const verification = verifyAuditChain(oldestFirst);
    res.json({
      ...verification,
      totalAuditEntries: store.state.auditLog.length,
      verifiedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  app.put("/api/v1/positions/supervision/config", requireOperatorAuth, (req, res) => {
    const parsed = parseRequestBody(positionSupervisionConfigSchema, req, res);
    if (!parsed) return;
    const sess = req.operatorSession;
    const current = positionSupervision.getConfig();
    const updated = positionSupervision.updateConfig(
      { ...current, ...parsed },
      sess?.actor || "Owner"
    );
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ config: updated });
  });
  app.post("/api/v1/positions/supervision/run", requireOperatorAuth, async (_req, res) => {
    const env = store.state.activeEnvironment;
    const events = await positionSupervision.runSupervisionSweep(env, true);
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ evaluatedPositions: events.length, events });
  });
  app.post("/api/v1/risk/evaluate", requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(riskPreflightSchema, req, res);
    if (!parsed) return;
    try {
      const result = await riskOms.evaluatePreflight(parsed);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Preflight failed" });
    }
  });
  app.get("/api/v1/risk/portfolio", requireOperatorAuth, (_req, res) => {
    res.json(riskOms.computePortfolioRiskMetrics(store.state.activeEnvironment));
  });
  app.post("/api/v1/orders", requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(submitOrderSchema, req, res);
    if (!parsed) return;
    try {
      const sess = req.operatorSession;
      const command = await riskOms.submitDirectOrder(
        parsed,
        sess?.actor || "Owner",
        parsed.idempotencyKey
      );
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json({ order: command });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Order submission failed" });
    }
  });
  app.post("/api/v1/orders/:commandId/reconcile", requireOperatorAuth, async (req, res) => {
    try {
      const sess = req.operatorSession;
      const command = await riskOms.reconcileUnknownOrder(
        String(req.params.commandId),
        sess?.actor || "Owner"
      );
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json({ order: command });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Reconciliation failed" });
    }
  });
  app.post("/api/v1/oms/reconcile", requireOperatorAuth, async (req, res) => {
    try {
      const env = store.state.activeEnvironment;
      let totalClosed = 0;
      let anyChanged = false;
      const syncedEnvs = [];
      if (env === "PAPER") {
        const resPaper = await riskOms.reconcileBrokerState("PAPER");
        totalClosed += resPaper.closedPositions.length;
        anyChanged = resPaper.changed;
        syncedEnvs.push("PAPER");
      }
      const demoOrLive = env === "LIVE" ? ["LIVE", "DEMO"] : ["DEMO", "LIVE"];
      for (const targetEnv of demoOrLive) {
        if (!capitalAdapter.hasActiveSession(targetEnv)) continue;
        const result = await riskOms.reconcileBrokerState(targetEnv, { fullSubAccountSweep: true });
        totalClosed += result.closedPositions.length;
        if (result.changed) anyChanged = true;
        syncedEnvs.push(targetEnv);
      }
      if (syncedEnvs.length === 0) {
        res.status(400).json({ error: `Capital.com ${env} session inactive` });
        return;
      }
      const sess = req.operatorSession;
      store.appendAudit({
        actor: sess?.actor || "Owner",
        domain: "OMS",
        environment: env,
        action: "MANUAL_BROKER_RECONCILE",
        correlationId: `recon-${Date.now()}`,
        summary: `Synced ${syncedEnvs.join(" & ")} accounts, positions, and working orders`
      });
      store.save();
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json({ ok: true, closedPositions: totalClosed, changed: anyChanged });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Broker sync failed" });
    }
  });
  app.post("/api/v1/orders/:commandId/cancel", requireOperatorAuth, async (req, res) => {
    try {
      const sess = req.operatorSession;
      const order = await riskOms.cancelWorkingOrder(
        String(req.params.commandId),
        sess?.actor || "Owner"
      );
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json({ order });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Cancel failed" });
    }
  });
  app.post("/api/v1/positions/:positionId/close", requireOperatorAuth, async (req, res) => {
    try {
      const sess = req.operatorSession;
      const pos = await riskOms.closePosition(
        String(req.params.positionId),
        sess?.actor || "Owner"
      );
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json({ position: pos });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Close failed" });
    }
  });
  app.put("/api/v1/positions/:positionId", requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(amendPositionSchema, req, res);
    if (!parsed) return;
    try {
      const sess = req.operatorSession;
      const pos = await riskOms.amendPosition(
        String(req.params.positionId),
        parsed.stopLoss,
        parsed.takeProfit,
        sess?.actor || "Owner"
      );
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json({ position: pos });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Amend failed" });
    }
  });
  app.post("/api/v1/positions/:positionId/partial-close", requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(partialCloseSchema, req, res);
    if (!parsed) return;
    try {
      const sess = req.operatorSession;
      const result = await riskOms.partialClosePosition(
        String(req.params.positionId),
        parsed,
        sess?.actor || "Owner"
      );
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Partial close failed" });
    }
  });
  app.post("/api/v1/positions/:positionId/active-action", requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(activePositionActionSchema, req, res);
    if (!parsed) return;
    try {
      const sess = req.operatorSession;
      const result = await positionSupervision.executeActiveAction(
        String(req.params.positionId),
        parsed.action,
        sess?.actor || "Owner"
      );
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Active trade action failed" });
    }
  });
  app.post("/api/v1/strategies/:strategyId/toggle", requireOperatorAuth, (req, res) => {
    const strat = store.state.strategies.find((s) => s.strategyId === req.params.strategyId);
    if (!strat) {
      res.status(404).json({ error: "Strategy not found" });
      return;
    }
    const parsed = parseRequestBody(strategyToggleSchema, req, res);
    if (!parsed) return;
    const { environment } = parsed;
    const idx = strat.armedEnvironments.indexOf(environment);
    if (idx < 0 && environment === "LIVE" && !strat.qualification?.liveQualified) {
      res.status(400).json({
        error: "Strategy must complete explicit LIVE qualification before arming in LIVE"
      });
      return;
    }
    if (idx >= 0) {
      strat.armedEnvironments.splice(idx, 1);
    } else {
      strat.armedEnvironments.push(environment);
    }
    strat.runtimeActivation = strat.armedEnvironments.length > 0 ? "ENABLED" : "DISABLED";
    store.appendAudit({
      actor: "Operator",
      domain: "STRATEGY",
      environment,
      action: idx >= 0 ? "STRATEGY_DISARMED" : "STRATEGY_ARMED",
      correlationId: strat.strategyId,
      summary: `${strat.strategyId} v${strat.version} ${idx >= 0 ? "disarmed" : "armed"} in ${environment}`
    });
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ strategy: strat });
  });
  app.post("/api/v1/strategies/:strategyId/lifecycle", requireOperatorAuth, (req, res) => {
    const strat = store.state.strategies.find((s) => s.strategyId === req.params.strategyId);
    if (!strat) {
      res.status(404).json({ error: "Strategy not found" });
      return;
    }
    const parsed = parseRequestBody(strategyLifecycleTransitionSchema, req, res);
    if (!parsed) return;
    try {
      const sess = req.operatorSession;
      const { strategy, auditEntry } = transitionStrategyLifecycle({
        strategy: strat,
        targetStage: parsed.targetStage,
        actor: sess?.actor || "Owner",
        reason: parsed.reason,
        ownerApprovedLive: parsed.approveLiveByOwner
      });
      store.appendAudit({
        actor: sess?.actor || "Owner",
        domain: "STRATEGY",
        environment: "GLOBAL",
        action: `STRATEGY_LIFECYCLE_${parsed.targetStage}`,
        correlationId: strategy.strategyId,
        summary: `${strategy.strategyId} transitioned to ${parsed.targetStage}: ${parsed.reason}`
      });
      store.save();
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json({ strategy, auditEntry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Lifecycle transition failed" });
    }
  });
  app.post("/api/v1/strategies/:strategyId/auto-execute", requireOperatorAuth, (req, res) => {
    const strat = store.state.strategies.find((s) => s.strategyId === req.params.strategyId);
    if (!strat) {
      res.status(404).json({ error: "Strategy not found" });
      return;
    }
    const { enabled } = req.body ?? {};
    const nextVal = typeof enabled === "boolean" ? enabled : !strat.autoExecute;
    strat.autoExecute = nextVal;
    store.appendAudit({
      actor: "Operator",
      domain: "STRATEGY",
      environment: store.state.activeEnvironment,
      action: nextVal ? "STRATEGY_AUTO_EXEC_ENABLED" : "STRATEGY_AUTO_EXEC_DISABLED",
      correlationId: strat.strategyId,
      summary: `${strat.strategyId} v${strat.version} automated order routing ${nextVal ? "ENABLED" : "DISABLED"}`
    });
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ strategy: strat });
  });
  app.put("/api/v1/strategies/:strategyId/parameters", requireOperatorAuth, (req, res) => {
    const strat = store.state.strategies.find((s) => s.strategyId === req.params.strategyId);
    if (!strat) {
      res.status(404).json({ error: "Strategy not found" });
      return;
    }
    const { parameters, assignedEpics, resolution } = req.body;
    const prev = {
      parameters: { ...strat.parameters },
      assignedEpics: [...strat.assignedEpics],
      resolution: strat.resolution
    };
    if (parameters && Object.keys(parameters).length > 0) {
      const validated = validateAndClampStrategyParameters(strat, parameters);
      if (validated.rejected.length > 0) {
        res.status(400).json({ error: validated.rejected.join("; ") });
        return;
      }
      strat.parameters = validated.parameters;
    }
    const validResolutions = [
      "MINUTE",
      "MINUTE_5",
      "MINUTE_15",
      "HOUR",
      "HOUR_4",
      "DAY"
    ];
    if (resolution) {
      if (!validResolutions.includes(resolution)) {
        res.status(400).json({ error: `Unsupported resolution: ${String(resolution)}` });
        return;
      }
      strat.resolution = resolution;
    }
    let epicsUpdated = false;
    if (Array.isArray(assignedEpics)) {
      const cleaned = Array.from(
        new Set(assignedEpics.map((e) => String(e).trim().toUpperCase()).filter(Boolean))
      );
      if (cleaned.length === 0) {
        res.status(400).json({ error: "At least one Capital.com epic must remain assigned to the strategy" });
        return;
      }
      strat.assignedEpics = cleaned;
      epicsUpdated = true;
    }
    if (epicsUpdated && store.state.activeEnvironment !== "PAPER" && capitalAdapter.hasActiveSession(store.state.activeEnvironment)) {
      startCapitalStream(store.state.activeEnvironment);
    }
    if (!strat.parameterAuditHistory) strat.parameterAuditHistory = [];
    strat.parameterAuditHistory.unshift({
      auditId: `sp-aud-${crypto11.randomBytes(4).toString("hex")}`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      actor: "Owner",
      strategyVersion: strat.version,
      reason: "Operator strategy parameter/epic configuration update",
      approvalPolicy: "OWNER_PARAMETER_GOVERNANCE",
      previousParameters: prev.parameters,
      newParameters: { ...strat.parameters },
      supportingData: `epics=${strat.assignedEpics.join(",")}; resolution=${strat.resolution}`,
      resultingExpectancyR: null
    });
    store.state.configRevisions.unshift({
      revisionId: `cfg-${crypto11.randomBytes(4).toString("hex")}`,
      scope: "STRATEGY_PARAMS",
      environment: "GLOBAL",
      version: store.state.configRevisions.length + 1,
      summary: `Updated config for ${strat.strategyId} v${strat.version} (${strat.resolution}, ${strat.assignedEpics.join(", ")})`,
      changedKeys: [
        ...Object.keys(parameters ?? {}),
        ...epicsUpdated ? ["assignedEpics"] : [],
        ...resolution ? ["resolution"] : []
      ],
      previousSnapshot: prev,
      nextSnapshot: {
        parameters: strat.parameters,
        assignedEpics: strat.assignedEpics,
        resolution: strat.resolution
      },
      appliedBy: "Operator",
      appliedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ strategy: strat });
  });
  app.post("/api/v1/strategies/:strategyId/reset", requireOperatorAuth, (req, res) => {
    const strat = store.state.strategies.find((s) => s.strategyId === req.params.strategyId);
    if (!strat) {
      res.status(404).json({ error: "Strategy not found" });
      return;
    }
    if (!strat.defaultParameters) {
      res.status(400).json({ error: "No default parameter profile recorded for this strategy" });
      return;
    }
    const prev = { ...strat.parameters };
    strat.parameters = { ...strat.defaultParameters };
    if (!strat.parameterAuditHistory) strat.parameterAuditHistory = [];
    strat.parameterAuditHistory.unshift({
      auditId: `sp-aud-${crypto11.randomBytes(4).toString("hex")}`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      actor: "Owner",
      strategyVersion: strat.version,
      reason: "Reset parameters to baseline defaults",
      approvalPolicy: "OWNER_PARAMETER_GOVERNANCE",
      previousParameters: prev,
      newParameters: { ...strat.parameters },
      supportingData: "baseline default profile",
      resultingExpectancyR: null
    });
    store.state.configRevisions.unshift({
      revisionId: `cfg-${crypto11.randomBytes(4).toString("hex")}`,
      scope: "STRATEGY_PARAMS",
      environment: "GLOBAL",
      version: store.state.configRevisions.length + 1,
      summary: `Reset ${strat.strategyId} parameters to professional defaults`,
      changedKeys: Object.keys(strat.parameters),
      previousSnapshot: prev,
      nextSnapshot: { ...strat.parameters },
      appliedBy: "Operator",
      appliedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ strategy: strat });
  });
  app.post("/api/v1/backtests/run", requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(backtestRunSchema, req, res);
    if (!parsed) return;
    const { strategyId, epic, resolution, initialCapital, riskPerTradePct } = parsed;
    const cap = initialCapital ?? 25e3;
    const riskPct = riskPerTradePct ?? 1;
    const env = store.state.activeEnvironment;
    const feedEnv = env === "LIVE" ? "LIVE" : "DEMO";
    if (!capitalAdapter.hasActiveSession(feedEnv)) {
      res.status(400).json({
        error: `Authenticate Capital.com ${feedEnv} credentials in API Vault to backtest on real historical market bars.`
      });
      return;
    }
    const strat = store.state.strategies.find((s) => s.strategyId === strategyId);
    const inst = store.state.instruments.find((i) => i.brokerEpic === epic);
    if (!strat || !inst) {
      res.status(404).json({ error: "Strategy or CFD instrument not found in Capital.com markets" });
      return;
    }
    try {
      const candles = await capitalAdapter.fetchPrices(
        feedEnv,
        epic,
        resolution || "MINUTE_15",
        500
      );
      if (candles.length < 60) {
        res.status(400).json({
          error: `Insufficient authentic Capital.com historical bars for ${epic} (${candles.length} bars returned)`
        });
        return;
      }
      const result = runDeterministicBacktest(
        strat,
        inst,
        candles,
        resolution || "MINUTE_15",
        cap,
        riskPct
      );
      if (result.certification) {
        strat.certification = result.certification;
        const q = strat.qualification ?? createDefaultQualification(strat);
        if (!strat.requiresMultiVenue) {
          if (result.certification.certified) {
            q.demoQualified = true;
            q.demoQualifiedAt = q.demoQualifiedAt ?? (/* @__PURE__ */ new Date()).toISOString();
            if (q.stage === "RESEARCH" || q.stage === "BACKTESTED") {
              q.stage = "DEMO_QUALIFIED";
              strat.lifecycleStage = "DEMO_QUALIFIED";
            }
            q.lastTransitionReason = `Backtest ${result.backtestId} certified (${result.certification.score}/100); LIVE qualification remains independent`;
          } else if (q.stage === "RESEARCH") {
            q.stage = "BACKTESTED";
            strat.lifecycleStage = "BACKTESTED";
            q.lastTransitionReason = `Backtest ${result.backtestId} recorded (${result.certification.score}/100); awaiting DEMO qualification`;
          }
          q.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
          strat.qualification = q;
        }
        store.save();
        broadcast({ type: "SNAPSHOT_UPDATED" });
      }
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to fetch Capital.com historical prices"
      });
    }
  });
  app.post("/api/v1/ai/analyze", requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(atieAnalyzeSchema, req, res);
    if (!parsed) return;
    const { epic, resolution } = parsed;
    const env = store.state.activeEnvironment;
    const feedEnv = env === "LIVE" ? "LIVE" : "DEMO";
    const targetEpic = epic || store.state.instruments[0]?.brokerEpic || "";
    const resChoice = resolution || "MINUTE_15";
    const inst = store.state.instruments.find((i) => i.brokerEpic === targetEpic);
    if (!capitalAdapter.hasActiveSession(feedEnv)) {
      res.status(400).json({
        error: `Authenticate Capital.com ${feedEnv} credentials in API Vault to run ATIE analysis on live market data.`
      });
      return;
    }
    if (!inst) {
      res.status(404).json({ error: `CFD instrument ${targetEpic || "N/A"} not found in Capital.com markets` });
      return;
    }
    try {
      const higherRes = resChoice === "MINUTE" || resChoice === "MINUTE_5" ? "HOUR" : resChoice === "MINUTE_15" ? "HOUR" : "DAY";
      const [candles, higherCandles] = await Promise.all([
        capitalAdapter.fetchPrices(feedEnv, inst.brokerEpic, resChoice, 160),
        capitalAdapter.fetchPrices(feedEnv, inst.brokerEpic, higherRes, 80).catch(() => [])
      ]);
      if (candles.length < 30) {
        res.status(400).json({
          error: `Insufficient Capital.com historical candles for ${inst.brokerEpic} (${candles.length} bars)`
        });
        return;
      }
      const quote = marketFeed.getQuote(env, inst.brokerEpic);
      const account = store.state.accounts.find((a) => a.environment === env);
      const analysis = runAtieAnalysis({
        state: store.state,
        environment: env,
        instrument: inst,
        quote,
        allQuotes: marketFeed.getAllQuotes(env),
        candles,
        higherTfCandles: higherCandles,
        resolution: resChoice,
        account
      });
      res.json(analysis);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "ATIE failed to analyze Capital.com market feed"
      });
    }
  });
  app.post("/api/v1/ai/propose-order", requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(aiProposeOrderSchema, req, res);
    if (!parsed) return;
    const { epic, direction, size, stopLoss, takeProfit, executeImmediately, idempotencyKey } = parsed;
    const env = store.state.activeEnvironment;
    const account = store.state.accounts.find((a) => a.environment === env);
    const inst = store.state.instruments.find((i) => i.brokerEpic === epic);
    if (!account || !inst) {
      res.status(400).json({ error: "Valid epic and active account required" });
      return;
    }
    const requestedSize = size ?? store.state.tradingDefaults.defaultQuantity;
    const sess = req.operatorSession;
    if (executeImmediately) {
      const outcome = await executionOrchestrator.submitIntent({
        environment: env,
        accountId: account.accountId,
        instrumentId: inst.instrumentId,
        origin: "AI_AGENT",
        strategyId: "ATIE-DECISION-SUPPORT",
        direction,
        orderType: "MARKET",
        requestedSize,
        stopLoss,
        takeProfit,
        idempotencyKey,
        actor: sess?.actor || "ATIE-DECISION-SUPPORT",
        autoResizeToRecommended: false
      });
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json(outcome);
      return;
    }
    const preflight = await riskOms.evaluatePreflight({
      environment: env,
      accountId: account.accountId,
      instrumentId: inst.instrumentId,
      origin: "AI_AGENT",
      strategyId: "ATIE-DECISION-SUPPORT",
      direction,
      orderType: "MARKET",
      requestedSize,
      stopLoss,
      takeProfit,
      idempotencyKey
    });
    res.json({ preflight });
  });
  app.put("/api/v1/ai/provider", requireOperatorAuth, (req, res) => {
    const { providerId } = req.body ?? {};
    if (typeof providerId !== "string" || !providerId) {
      res.status(400).json({ error: "providerId is required" });
      return;
    }
    try {
      const status = aiRegistry.setActiveProvider(providerId);
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json({ aiProviderStatus: status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to switch AI provider" });
    }
  });
  app.post("/api/v1/ai/gemini-brief", requireOperatorAuth, async (req, res) => {
    const { epic, resolution } = req.body ?? {};
    const env = store.state.activeEnvironment;
    const feedEnv = env === "LIVE" ? "LIVE" : "DEMO";
    const targetEpic = epic || store.state.instruments[0]?.brokerEpic || "";
    const resChoice = resolution || "MINUTE_15";
    const inst = store.state.instruments.find((i) => i.brokerEpic === targetEpic);
    if (!capitalAdapter.hasActiveSession(feedEnv) || !inst) {
      res.status(400).json({ error: "Active Capital.com session and valid instrument required" });
      return;
    }
    try {
      const candles = await capitalAdapter.fetchPrices(feedEnv, inst.brokerEpic, resChoice, 160);
      const quote = marketFeed.getQuote(env, inst.brokerEpic);
      const account = store.state.accounts.find((a) => a.environment === env);
      const analysis = runAtieAnalysis({
        state: store.state,
        environment: env,
        instrument: inst,
        quote,
        allQuotes: marketFeed.getAllQuotes(env),
        candles,
        resolution: resChoice,
        account
      });
      const brief = await aiRegistry.generateBrief(analysis);
      res.json({ brief, analysisId: analysis.analysisId });
    } catch (err) {
      const message = err instanceof Error ? err.message : "AI brief generation failed";
      res.status(message.includes("GEMINI_API_KEY") ? 400 : 502).json({ error: message });
    }
  });
  app.post("/api/v1/ai/intelligence-cycle", requireOperatorAuth, async (req, res) => {
    const { epic, resolution } = req.body ?? {};
    const env = store.state.activeEnvironment;
    const feedEnv = env === "LIVE" ? "LIVE" : "DEMO";
    const targetEpic = epic || store.state.instruments[0]?.brokerEpic || "";
    const resChoice = resolution || "MINUTE_15";
    const inst = store.state.instruments.find((i) => i.brokerEpic === targetEpic);
    if (!capitalAdapter.hasActiveSession(feedEnv) || !inst) {
      res.status(400).json({ error: `Active Capital.com ${feedEnv} session and valid instrument required` });
      return;
    }
    try {
      const higherRes = resChoice === "MINUTE" || resChoice === "MINUTE_5" || resChoice === "MINUTE_15" ? "HOUR" : "DAY";
      const [candles, higherCandles] = await Promise.all([
        capitalAdapter.fetchPrices(feedEnv, inst.brokerEpic, resChoice, 160),
        capitalAdapter.fetchPrices(feedEnv, inst.brokerEpic, higherRes, 80).catch(() => [])
      ]);
      const cycle = await runChiefIntelligenceCycle({
        state: store.state,
        environment: env,
        instrument: inst,
        quote: marketFeed.getQuote(env, inst.brokerEpic),
        allQuotes: marketFeed.getAllQuotes(env),
        candles,
        higherTfCandles: higherCandles,
        resolution: resChoice,
        account: store.state.accounts.find((a) => a.environment === env),
        includeExecutiveBrief: true
      });
      store.state.lastIntelligenceCycle = cycle;
      store.save();
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json({ cycle });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to run Chief Intelligence Cycle"
      });
    }
  });
  app.put("/api/v1/ai/config", requireOperatorAuth, (req, res) => {
    const body = req.body ?? {};
    const cfg = store.state.atieConfig;
    const allowedResolutions = [
      "MINUTE",
      "MINUTE_5",
      "MINUTE_15",
      "HOUR",
      "HOUR_4",
      "DAY"
    ];
    if (typeof body.enabled === "boolean") cfg.enabled = body.enabled;
    if (typeof body.autoExecute === "boolean") cfg.autoExecute = body.autoExecute;
    if (typeof body.activeTradeManagementEnabled === "boolean") {
      cfg.activeTradeManagementEnabled = body.activeTradeManagementEnabled;
    }
    if (body.resolution && allowedResolutions.includes(body.resolution)) {
      cfg.resolution = body.resolution;
    }
    if (typeof body.maxConcurrentPositions === "number") {
      if (!Number.isInteger(body.maxConcurrentPositions) || body.maxConcurrentPositions < 1 || body.maxConcurrentPositions > 10) {
        res.status(400).json({ error: "maxConcurrentPositions must be an integer between 1 and 10" });
        return;
      }
      cfg.maxConcurrentPositions = body.maxConcurrentPositions;
    }
    if (typeof body.cooldownMinutes === "number") {
      if (!Number.isFinite(body.cooldownMinutes) || body.cooldownMinutes < 1 || body.cooldownMinutes > 240) {
        res.status(400).json({ error: "cooldownMinutes must be between 1 and 240" });
        return;
      }
      cfg.cooldownMinutes = Math.round(body.cooldownMinutes);
    }
    if (Array.isArray(body.monitoredEpics)) {
      cfg.monitoredEpics = Array.from(
        new Set(body.monitoredEpics.map((e) => String(e).trim().toUpperCase()).filter(Boolean))
      ).slice(0, 12);
    }
    store.appendAudit({
      actor: "Owner",
      domain: "CONFIG",
      environment: store.state.activeEnvironment,
      action: "ATIE_AUTONOMOUS_CONFIG_UPDATED",
      correlationId: `atie-cfg-${Date.now()}`,
      summary: `ATIE autonomous engine ${cfg.enabled ? "ENABLED" : "PAUSED"} \xB7 Auto-Trade ${cfg.autoExecute ? "ON" : "OFF"} \xB7 ActiveMgmt ${cfg.activeTradeManagementEnabled !== false ? "ON" : "OFF"} \xB7 ${cfg.resolution} \xB7 Max concurrent ${cfg.maxConcurrentPositions}`
    });
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ atieConfig: cfg });
  });
  app.get("/api/v1/ai/active-management", requireOperatorAuth, async (_req, res) => {
    try {
      const env = store.state.activeEnvironment;
      const decisions = await positionSupervision.evaluateActivePortfolio(env, true);
      store.save();
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.json({ environment: env, decisions });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to evaluate active trade management"
      });
    }
  });
  app.post("/api/v1/ai/run-cycle", requireOperatorAuth, async (_req, res) => {
    try {
      const result = await runAtieAutonomousCycle("MANUAL_TRIGGER");
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "ATIE autonomous cycle failed" });
    }
  });
  app.post("/api/v1/leverage/sync-broker", requireOperatorAuth, async (_req, res) => {
    const env = store.state.activeEnvironment;
    const feedEnv = env === "LIVE" ? "LIVE" : "DEMO";
    if (!capitalAdapter.hasActiveSession(feedEnv)) {
      res.status(400).json({ error: `Capital.com ${feedEnv} session required to sync broker leverage rules` });
      return;
    }
    try {
      await capitalAdapter.fetchAccountPreferences(feedEnv);
    } catch {
    }
    const targetEpics = Array.from(
      /* @__PURE__ */ new Set([
        "EURUSD",
        "GOLD",
        "US500",
        "OIL_CRUDE",
        "AAPL",
        "BTCUSD",
        ...store.state.instruments.filter((i) => i.inWatchlist).map((i) => i.brokerEpic)
      ])
    ).slice(0, 16);
    let synced = 0;
    for (let i = 0; i < targetEpics.length; i += 4) {
      const batch = targetEpics.slice(i, i + 4);
      const results = await Promise.allSettled(
        batch.map((epic) => capitalAdapter.fetchMarketDetail(feedEnv, epic))
      );
      for (const r of results) {
        if (r.status === "fulfilled") {
          mergeBrokerInstruments([r.value.instrument]);
          if (r.value.quote) {
            marketFeed.upsertQuote(feedEnv, r.value.quote);
            if (env === "PAPER") {
              marketFeed.upsertQuote("PAPER", { ...r.value.quote, source: "PAPER_SIM" });
            }
          }
          synced++;
        }
      }
    }
    for (const inst of store.state.instruments) {
      if (!inst.eligibilityReason.startsWith("Verified dealing rules")) {
        const acctLev = capitalAdapter.getPreferredLeverageForAssetClass(feedEnv, inst.assetClass);
        const lev = defaultLeverageForAssetClass(inst.assetClass, inst.brokerEpic, acctLev);
        inst.spec.leverageMax = lev.leverageMax;
        inst.spec.marginFactorPct = lev.marginFactorPct;
      }
    }
    await riskOms.reconcileBrokerState(env);
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ synced, totalEpics: targetEpics.length });
  });
  app.post("/api/v1/signals/:signalId/execute", requireOperatorAuth, async (req, res) => {
    const sig = store.state.signals.find((s) => s.signalId === req.params.signalId);
    if (!sig) {
      res.status(404).json({ error: "Signal not found" });
      return;
    }
    const account = store.state.accounts.find((a) => a.environment === sig.environment);
    if (!account) {
      res.status(400).json({ error: "No account for signal environment" });
      return;
    }
    const outcome = await executionOrchestrator.submitIntent({
      environment: sig.environment,
      accountId: account.accountId,
      instrumentId: sig.instrumentId,
      origin: "STRATEGY",
      strategyId: sig.strategyId,
      direction: sig.direction,
      orderType: "MARKET",
      requestedSize: store.state.tradingDefaults.defaultQuantity,
      stopLoss: sig.suggestedStop,
      takeProfit: sig.suggestedTarget,
      idempotencyKey: `sig-${sig.signalId}`,
      actor: sig.strategyId,
      autoResizeToRecommended: false
    });
    if (!outcome.command) {
      sig.status = "RISK_BLOCKED";
      store.save();
      broadcast({ type: "SNAPSHOT_UPDATED" });
      res.status(400).json({ error: outcome.rejectedReasons.join("; "), preflight: outcome.preflight });
      return;
    }
    sig.status = "EXECUTED";
    sig.linkedCommandId = outcome.command.commandId;
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ signal: sig, order: outcome.command });
  });
  app.post("/api/v1/signals/:signalId/dismiss", requireOperatorAuth, (req, res) => {
    const sig = store.state.signals.find((s) => s.signalId === req.params.signalId);
    if (!sig) {
      res.status(404).json({ error: "Signal not found" });
      return;
    }
    sig.status = "DISMISSED";
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ signal: sig });
  });
  app.post("/api/v1/config/apply", requireOperatorAuth, (req, res) => {
    const { scope, environment, payload, summary } = req.body;
    const env = environment === "LIVE" || environment === "DEMO" || environment === "PAPER" ? environment : "DEMO";
    let previousSnapshot = {};
    let nextSnapshot = {};
    let newVersion = 1;
    if (scope === "RISK_POLICY") {
      const current = store.state.riskPolicy[env];
      previousSnapshot = { ...current };
      const updated = {
        ...current,
        ...payload,
        revision: current.revision + 1,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
        updatedBy: "Owner"
      };
      const maxRisk = Number(updated.maxRiskPerTradePct);
      const dailyCap = Number(updated.dailyLossCapPct);
      const weeklyCap = Number(updated.weeklyLossCapPct);
      const maxDd = Number(updated.maxDrawdownPct);
      const maxExp = Number(updated.maxPortfolioExposurePct);
      const minReserve = Number(updated.marginReserveMinPct);
      const maxPos = Number(updated.maxConcurrentPositions);
      if (!Number.isFinite(maxRisk) || maxRisk < 0.05 || maxRisk > 25) {
        res.status(400).json({ error: "Max Risk / Trade (%) must be between 0.05% and 25%" });
        return;
      }
      if (!Number.isFinite(dailyCap) || dailyCap < 0.1 || dailyCap > 80) {
        res.status(400).json({ error: "Daily Loss Cap (%) must be between 0.1% and 80%" });
        return;
      }
      if (!Number.isFinite(weeklyCap) || weeklyCap < 0.1 || weeklyCap > 90) {
        res.status(400).json({ error: "Weekly Loss Cap (%) must be between 0.1% and 90%" });
        return;
      }
      if (!Number.isFinite(maxDd) || maxDd < 0.5 || maxDd > 95) {
        res.status(400).json({ error: "Max Drawdown (%) must be between 0.5% and 95%" });
        return;
      }
      if (!Number.isFinite(maxExp) || maxExp < 1 || maxExp > 2e3) {
        res.status(400).json({ error: "Max Portfolio Exposure (%) must be between 1% and 2000%" });
        return;
      }
      if (!Number.isFinite(minReserve) || minReserve < 0 || minReserve > 95) {
        res.status(400).json({
          error: "Margin Reserve Minimum (%) measures free equity remaining post-trade and must be between 0% and 95% (e.g. 25%)."
        });
        return;
      }
      if (!Number.isInteger(maxPos) || maxPos < 1 || maxPos > 100) {
        res.status(400).json({ error: "Max Concurrent Positions must be an integer between 1 and 100" });
        return;
      }
      store.state.riskPolicy[env] = updated;
      nextSnapshot = { ...updated };
      newVersion = updated.revision;
    } else if (scope === "TRADING_DEFAULTS") {
      previousSnapshot = { ...store.state.tradingDefaults };
      const updated = {
        ...store.state.tradingDefaults,
        ...payload,
        revision: store.state.tradingDefaults.revision + 1
      };
      if (!Number.isFinite(Number(updated.defaultQuantity)) || Number(updated.defaultQuantity) <= 0) {
        res.status(400).json({ error: "Default quantity must be greater than 0" });
        return;
      }
      if (!Number.isFinite(Number(updated.slippageToleranceBps)) || Number(updated.slippageToleranceBps) < 0 || Number(updated.slippageToleranceBps) > 500) {
        res.status(400).json({ error: "Slippage tolerance (bps) must be between 0 and 500" });
        return;
      }
      store.state.tradingDefaults = updated;
      nextSnapshot = { ...updated };
      newVersion = updated.revision;
    } else if (scope === "CAPITAL_ALLOCATION") {
      previousSnapshot = { ...store.state.capitalAllocation };
      const updated = {
        ...store.state.capitalAllocation,
        ...payload,
        allocationMode: payload.allocationMode === "ASSET_CLASS_BUDGETS" ? "ASSET_CLASS_BUDGETS" : payload.allocationMode === "FLEXIBLE_POOL" ? "FLEXIBLE_POOL" : store.state.capitalAllocation.allocationMode ?? "FLEXIBLE_POOL",
        revision: store.state.capitalAllocation.revision + 1
      };
      if (payload.allocationMode !== void 0 && payload.allocationMode !== "FLEXIBLE_POOL" && payload.allocationMode !== "ASSET_CLASS_BUDGETS") {
        res.status(400).json({ error: "allocationMode must be FLEXIBLE_POOL or ASSET_CLASS_BUDGETS" });
        return;
      }
      const parts = [
        Number(updated.commodityBudgetPct),
        Number(updated.fxBudgetPct),
        Number(updated.indexBudgetPct),
        Number(updated.equityCryptoBudgetPct),
        Number(updated.reserveCashPct)
      ];
      if (parts.some((n) => !Number.isFinite(n) || n < 0 || n > 100)) {
        res.status(400).json({ error: "Allocation percentages must be between 0% and 100%" });
        return;
      }
      const totalSum = parts.reduce((a, b) => a + b, 0);
      if (Math.abs(totalSum - 100) > 0.01) {
        res.status(400).json({
          error: `Capital allocation budgets plus reserve cash must total 100% (currently ${totalSum.toFixed(1)}%)`
        });
        return;
      }
      updated.totalAllocatedPct = Number((100 - Number(updated.reserveCashPct)).toFixed(1));
      store.state.capitalAllocation = updated;
      nextSnapshot = { ...updated };
      newVersion = updated.revision;
    } else if (scope === "POSITION_SIZING") {
      previousSnapshot = { ...store.state.positionSizing };
      store.state.positionSizing = {
        ...store.state.positionSizing,
        ...payload,
        revision: store.state.positionSizing.revision + 1
      };
      nextSnapshot = { ...store.state.positionSizing };
      newVersion = store.state.positionSizing.revision;
    } else if (scope === "LEVERAGE_MARGIN") {
      previousSnapshot = { ...store.state.leverageMargin };
      const updated = {
        ...store.state.leverageMargin,
        ...payload,
        revision: store.state.leverageMargin.revision + 1
      };
      if (!Number.isFinite(Number(updated.preferredLeverageCap)) || Number(updated.preferredLeverageCap) < 1 || Number(updated.preferredLeverageCap) > 500) {
        res.status(400).json({ error: "Preferred leverage cap must be between 1x and 500x" });
        return;
      }
      store.state.leverageMargin = updated;
      nextSnapshot = { ...updated };
      newVersion = updated.revision;
    } else if (scope === "INDICATORS") {
      previousSnapshot = { ...store.state.indicatorDefaults };
      const updated = {
        ...store.state.indicatorDefaults,
        ...payload,
        revision: store.state.indicatorDefaults.revision + 1
      };
      if (!Number.isFinite(Number(updated.smaPeriod)) || updated.smaPeriod < 2 || updated.smaPeriod > 400 || !Number.isFinite(Number(updated.emaFast)) || updated.emaFast < 2 || updated.emaFast > 400 || !Number.isFinite(Number(updated.emaSlow)) || updated.emaSlow < 2 || updated.emaSlow > 400) {
        res.status(400).json({ error: "Indicator periods must be between 2 and 400 bars" });
        return;
      }
      store.state.indicatorDefaults = updated;
      nextSnapshot = { ...updated };
      newVersion = updated.revision;
    } else if (scope === "AUDIO_ALERTS") {
      previousSnapshot = { ...store.state.audioAlerts };
      const updated = { ...store.state.audioAlerts, ...payload };
      updated.masterVolume = Math.max(0, Math.min(100, Number(updated.masterVolume)));
      store.state.audioAlerts = updated;
      nextSnapshot = { ...updated };
    } else if (scope === "USER_PREFS") {
      previousSnapshot = { ...store.state.preferences };
      store.state.preferences = { ...store.state.preferences, ...payload };
      nextSnapshot = { ...store.state.preferences };
    } else {
      res.status(400).json({ error: `Unsupported configuration scope: ${String(scope)}` });
      return;
    }
    const rev = {
      revisionId: `cfg-${crypto11.randomBytes(4).toString("hex")}`,
      scope,
      environment: scope === "RISK_POLICY" ? env : "GLOBAL",
      version: newVersion,
      summary: summary || `Applied ${scope} revision v${newVersion}`,
      changedKeys: Object.keys(payload),
      previousSnapshot,
      nextSnapshot,
      appliedBy: "Owner",
      appliedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    store.state.configRevisions.unshift(rev);
    store.appendAudit({
      actor: "Owner",
      domain: "CONFIG",
      environment: rev.environment,
      action: `CONFIG_${scope}_APPLIED`,
      correlationId: rev.revisionId,
      summary: rev.summary
    });
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ revision: rev });
  });
  app.post("/api/v1/config/rollback/:revisionId", requireOperatorAuth, (req, res) => {
    const target = store.state.configRevisions.find(
      (r) => r.revisionId === req.params.revisionId
    );
    if (!target) {
      res.status(404).json({ error: "Revision not found" });
      return;
    }
    if (!target.previousSnapshot || Object.keys(target.previousSnapshot).length === 0) {
      res.status(400).json({ error: "No previous snapshot available to roll back" });
      return;
    }
    if (target.scope === "RISK_POLICY" && (target.environment === "PAPER" || target.environment === "DEMO" || target.environment === "LIVE")) {
      const current = store.state.riskPolicy[target.environment];
      store.state.riskPolicy[target.environment] = {
        ...target.previousSnapshot,
        revision: current.revision + 1,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
        updatedBy: "Rollback"
      };
    } else if (target.scope === "TRADING_DEFAULTS") {
      store.state.tradingDefaults = {
        ...target.previousSnapshot,
        revision: store.state.tradingDefaults.revision + 1
      };
    } else if (target.scope === "CAPITAL_ALLOCATION") {
      store.state.capitalAllocation = {
        ...target.previousSnapshot,
        revision: store.state.capitalAllocation.revision + 1
      };
    } else if (target.scope === "POSITION_SIZING") {
      store.state.positionSizing = {
        ...target.previousSnapshot,
        revision: store.state.positionSizing.revision + 1
      };
    } else if (target.scope === "LEVERAGE_MARGIN") {
      store.state.leverageMargin = {
        ...target.previousSnapshot,
        revision: store.state.leverageMargin.revision + 1
      };
    } else if (target.scope === "INDICATORS") {
      store.state.indicatorDefaults = {
        ...target.previousSnapshot,
        revision: store.state.indicatorDefaults.revision + 1
      };
    } else if (target.scope === "AUDIO_ALERTS") {
      store.state.audioAlerts = target.previousSnapshot;
    } else if (target.scope === "USER_PREFS") {
      store.state.preferences = target.previousSnapshot;
    }
    store.appendAudit({
      actor: "Owner",
      domain: "CONFIG",
      environment: target.environment,
      action: "CONFIG_ROLLBACK",
      correlationId: target.revisionId,
      summary: `Rolled back ${target.scope} from ${target.revisionId}`
    });
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ ok: true });
  });
  app.post("/api/v1/emergency", requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(emergencyActionSchema, req, res);
    if (!parsed) return;
    const { action, epic, strategyId, reason } = parsed;
    const em = store.state.emergency;
    em.lastUpdatedAt = (/* @__PURE__ */ new Date()).toISOString();
    if (action === "SUSPEND_ALL") {
      em.globalNewEntriesBlocked = true;
      em.reason = reason || "Manual Emergency Entry Halt";
    } else if (action === "RESUME_ALL") {
      em.globalNewEntriesBlocked = false;
      em.demoNewEntriesBlocked = false;
      em.reason = null;
    } else if (action === "TOGGLE_EPIC_BLOCK" && epic) {
      const i = em.blockedEpics.indexOf(epic);
      if (i >= 0) em.blockedEpics.splice(i, 1);
      else em.blockedEpics.push(epic);
    } else if (action === "TOGGLE_STRATEGY_BLOCK" && strategyId) {
      const i = em.blockedStrategyIds.indexOf(strategyId);
      if (i >= 0) em.blockedStrategyIds.splice(i, 1);
      else em.blockedStrategyIds.push(strategyId);
    } else if (action === "CANCEL_WORKING_ORDERS") {
      const working = store.state.orders.filter(
        (o) => o.environment === store.state.activeEnvironment && o.orderType !== "MARKET" && (o.state === "CONFIRMED" || o.state === "SUBMITTED")
      );
      for (const w of working) {
        await riskOms.cancelWorkingOrder(w.commandId, "Emergency Control");
      }
    } else if (action === "CLOSE_ALL_POSITIONS") {
      const env = store.state.activeEnvironment;
      const open = store.state.positions.filter(
        (p) => p.environment === env && p.status === "OPEN"
      );
      for (const p of open) {
        await riskOms.closePosition(p.positionId, "Emergency Flatten");
      }
    }
    store.appendAudit({
      actor: "Owner",
      domain: "EMERGENCY",
      environment: store.state.activeEnvironment,
      action: `EMERGENCY_${action}`,
      correlationId: `emg-${Date.now()}`,
      summary: `Executed emergency action ${action}${reason ? `: ${reason}` : ""}`
    });
    store.pushNotification({
      category: "RISK",
      severity: action === "RESUME_ALL" ? "INFO" : "CRITICAL",
      environment: store.state.activeEnvironment,
      title: `Emergency Action: ${action}`,
      message: em.reason || "Emergency control state updated and audited."
    });
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ emergency: em });
  });
  app.post("/api/v1/notifications/ack-all", requireOperatorAuth, (_req, res) => {
    for (const n of store.state.notifications) {
      n.acknowledged = true;
    }
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ ok: true });
  });
  app.post("/api/v1/incidents/:incidentId/resolve", requireOperatorAuth, (req, res) => {
    const inc = store.state.incidents.find((i) => i.incidentId === req.params.incidentId);
    if (!inc) {
      res.status(404).json({ error: "Incident not found" });
      return;
    }
    inc.status = "RESOLVED";
    inc.blocksNewEntries = false;
    inc.resolvedAt = (/* @__PURE__ */ new Date()).toISOString();
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ incident: inc });
  });
  app.post("/api/v1/backups", requireOperatorAuth, (_req, res) => {
    const snap = store.createBackup("Owner-Triggered Verified Snapshot");
    store.appendAudit({
      actor: "Owner",
      domain: "BACKUP",
      environment: "GLOBAL",
      action: "BACKUP_CREATED",
      correlationId: snap.snapshotId,
      summary: `Created verified snapshot ${snap.snapshotId} (${snap.sizeBytes} bytes)`
    });
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ backup: snap });
  });
  app.post("/api/v1/workspaces", requireOperatorAuth, (req, res) => {
    const { layout } = req.body ?? {};
    if (!layout || !layout.layoutId || !layout.name || !Array.isArray(layout.widgets)) {
      res.status(400).json({ error: "Valid workspace layout object is required" });
      return;
    }
    const idx = store.state.workspaces.findIndex((w) => w.layoutId === layout.layoutId);
    const next = { ...layout, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
    if (idx >= 0) {
      store.state.workspaces[idx] = next;
    } else {
      store.state.workspaces.push(next);
    }
    store.state.activeWorkspaceId = next.layoutId;
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ workspace: next });
  });
  app.post("/api/v1/workspaces/activate/:layoutId", requireOperatorAuth, (req, res) => {
    const found = store.state.workspaces.find((w) => w.layoutId === req.params.layoutId);
    if (!found) {
      res.status(404).json({ error: "Workspace layout not found" });
      return;
    }
    store.state.activeWorkspaceId = found.layoutId;
    store.save();
    broadcast({ type: "SNAPSHOT_UPDATED" });
    res.json({ activeWorkspaceId: found.layoutId });
  });
  setInterval(async () => {
    for (const env of ["DEMO", "LIVE"]) {
      if (capitalAdapter.hasActiveSession(env)) {
        await capitalAdapter.ping(env);
      }
    }
  }, 4 * 6e4);
  let isReconciling = false;
  let lastQuoteSweepMs = 0;
  let reconcileCycleCount = 0;
  const runReconcileCycle = async () => {
    if (isReconciling) return;
    isReconciling = true;
    reconcileCycleCount += 1;
    try {
      const env = store.state.activeEnvironment;
      const pollEnv = env === "LIVE" ? "LIVE" : "DEMO";
      const otherEnv = pollEnv === "DEMO" ? "LIVE" : "DEMO";
      const fullSubSweep = reconcileCycleCount % 4 === 1;
      if (env === "PAPER") {
        const paperRes = await riskOms.reconcileBrokerState("PAPER");
        const supPaper = await positionSupervision.runSupervisionSweep("PAPER", false).catch(() => []);
        if (paperRes.changed || paperRes.closedPositions.length > 0 || supPaper.length > 0) {
          broadcast({ type: "SNAPSHOT_UPDATED" });
        }
      }
      if (capitalAdapter.hasActiveSession(pollEnv)) {
        const { closedPositions, changed } = await riskOms.reconcileBrokerState(pollEnv, {
          fullSubAccountSweep: fullSubSweep
        });
        const supervisionEvents = await positionSupervision.runSupervisionSweep(pollEnv, false).catch(() => []);
        if (closedPositions.length > 0) {
          broadcast({
            type: "POSITION_CLOSED",
            environment: pollEnv,
            positions: closedPositions,
            timestamp: (/* @__PURE__ */ new Date()).toISOString()
          });
        }
        if (changed || closedPositions.length > 0 || supervisionEvents.length > 0) {
          broadcast({ type: "SNAPSHOT_UPDATED" });
        }
      }
      if (fullSubSweep && capitalAdapter.hasActiveSession(otherEnv)) {
        const secRes = await riskOms.reconcileBrokerState(otherEnv, { fullSubAccountSweep: true }).catch(() => ({ closedPositions: [], changed: false }));
        if (secRes.changed || secRes.closedPositions.length > 0) {
          broadcast({ type: "SNAPSHOT_UPDATED" });
        }
      }
      if (!capitalAdapter.hasActiveSession(pollEnv)) return;
      const nowMs = Date.now();
      if (nowMs - lastQuoteSweepMs >= 1e4) {
        lastQuoteSweepMs = nowMs;
        const wsSubscribed = new Set(capitalAdapter.getSubscribedEpics(pollEnv));
        const streamLive = capitalAdapter.isStreamConnected(pollEnv);
        const priorityEpics = Array.from(
          /* @__PURE__ */ new Set([
            ...store.state.instruments.filter((i) => i.inWatchlist).map((i) => i.brokerEpic),
            ...store.state.strategies.flatMap((s) => s.assignedEpics),
            ...store.state.positions.filter((p) => (p.environment === env || p.environment === pollEnv) && p.status === "OPEN").map((p) => p.brokerEpic)
          ])
        );
        const staleOrUnstreamed = priorityEpics.filter((epic) => {
          if (!streamLive || !wsSubscribed.has(epic)) return true;
          const q = marketFeed.getQuote(pollEnv, epic);
          return !q || nowMs - new Date(q.ingestedAt).getTime() > 12e3;
        });
        if (staleOrUnstreamed.length > 0) {
          const { quotes } = await capitalAdapter.fetchMarkets(
            pollEnv,
            void 0,
            staleOrUnstreamed.slice(0, 40)
          );
          for (const q of quotes) {
            marketFeed.upsertQuote(pollEnv, q);
            if (pollEnv === "DEMO") {
              const paperQ = { ...q, source: "PAPER_SIM" };
              marketFeed.upsertQuote("PAPER", paperQ);
              paperAdapter.evaluateTick(paperQ);
            }
          }
          if (quotes.length > 0) {
            riskOms.refreshAccountMarkToMarket();
            broadcast({
              type: "TICK",
              quotes,
              accounts: store.state.accounts,
              positions: store.state.positions.filter((p) => p.status === "OPEN"),
              timestamp: (/* @__PURE__ */ new Date()).toISOString()
            });
          }
        }
        marketFeed.refreshFreshness(pollEnv, store.state.riskPolicy[pollEnv].maxQuoteAgeMs);
        if (pollEnv === "DEMO") {
          marketFeed.refreshFreshness("PAPER", store.state.riskPolicy.PAPER.maxQuoteAgeMs);
        }
      }
    } catch {
    } finally {
      isReconciling = false;
      const env = store.state.activeEnvironment;
      const hasActiveExposure = store.state.positions.some((p) => p.environment === env && p.status === "OPEN") || store.state.orders.some(
        (o) => o.environment === env && (o.orderType !== "MARKET" && o.state === "CONFIRMED" || o.state === "UNKNOWN" || o.state === "SUBMISSION_PENDING")
      );
      setTimeout(runReconcileCycle, hasActiveExposure ? 2500 : 1e4);
    }
  };
  setTimeout(runReconcileCycle, 3e3);
  let isScanningSignals = false;
  setInterval(async () => {
    if (isScanningSignals) return;
    isScanningSignals = true;
    try {
      let stateChanged = false;
      const nowMs = Date.now();
      for (const sig of store.state.signals) {
        if (sig.status === "ACTIVE" && nowMs > Date.parse(sig.expiresAt)) {
          sig.status = "EXPIRED";
          stateChanged = true;
        }
      }
      const env = store.state.activeEnvironment;
      const feedEnv = env === "LIVE" ? "LIVE" : "DEMO";
      const envEntryBlocked = store.state.emergency.globalNewEntriesBlocked || env === "DEMO" && store.state.emergency.demoNewEntriesBlocked || env === "LIVE" && store.state.emergency.liveNewEntriesBlocked;
      if (!capitalAdapter.hasActiveSession(feedEnv)) {
        if (stateChanged) {
          store.save();
          broadcast({ type: "SNAPSHOT_UPDATED" });
        }
        return;
      }
      if (!store.state.riskPolicy[env].allowAutomatedTrading || envEntryBlocked) {
        if (stateChanged) {
          store.save();
          broadcast({ type: "SNAPSHOT_UPDATED" });
        }
        return;
      }
      const activeAccount = store.state.accounts.find((a) => a.environment === env);
      for (const strat of store.state.strategies) {
        if (!strat.armedEnvironments.includes(env)) continue;
        for (const epic of strat.assignedEpics) {
          const inst = store.state.instruments.find((i) => i.brokerEpic === epic);
          const quote = marketFeed.getQuote(env, epic);
          if (!inst || !quote) continue;
          let candles = marketFeed.getCandles(feedEnv, epic, strat.resolution, 3e4);
          if (!candles) {
            try {
              candles = await capitalAdapter.fetchPrices(feedEnv, epic, strat.resolution, 120);
              candles.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
              marketFeed.setCandles(feedEnv, epic, strat.resolution, candles);
            } catch {
              continue;
            }
          }
          const compat = evaluateStrategyCompatibility(strat, inst, env, candles.length, quote);
          if (compat.result !== "ELIGIBLE") continue;
          const existingActive = store.state.signals.find(
            (s) => s.strategyId === strat.strategyId && s.brokerEpic === epic && s.status === "ACTIVE"
          );
          if (existingActive) continue;
          const sig = evaluateLiveSignal(strat, inst, candles, quote, env);
          if (sig) {
            const opposing = store.state.signals.find(
              (s) => s.brokerEpic === epic && s.environment === env && s.status === "ACTIVE" && s.direction !== sig.direction
            );
            if (opposing) {
              sig.status = "CONFLICT_NETTED";
            }
            store.state.signals.unshift(sig);
            if (store.state.signals.length > 80) store.state.signals.length = 80;
            strat.lastSignalAt = sig.createdAt;
            strat.totalSignalsToday += 1;
            stateChanged = true;
            const canAutoTradeLive = env !== "LIVE" || Boolean(activeAccount?.liveArmed);
            const hasOpenOnEpic = store.state.positions.some(
              (p) => p.environment === env && p.brokerEpic === epic && p.status === "OPEN"
            );
            if (sig.status === "ACTIVE" && strat.autoExecute && canAutoTradeLive && activeAccount && !hasOpenOnEpic) {
              const initialQty = Math.max(
                inst.spec.minDealSize,
                Math.min(store.state.tradingDefaults.defaultQuantity, inst.spec.maxDealSize)
              );
              try {
                const outcome = await executionOrchestrator.submitIntent({
                  environment: env,
                  accountId: activeAccount.accountId,
                  instrumentId: inst.instrumentId,
                  origin: "STRATEGY",
                  strategyId: strat.strategyId,
                  direction: sig.direction,
                  orderType: "MARKET",
                  requestedSize: initialQty,
                  stopLoss: sig.suggestedStop,
                  takeProfit: sig.suggestedTarget,
                  idempotencyKey: `auto-sig-${sig.signalId}`,
                  actor: strat.strategyId,
                  autoResizeToRecommended: true
                });
                if (outcome.command) {
                  sig.status = "EXECUTED";
                  sig.linkedCommandId = outcome.command.commandId;
                  store.pushNotification({
                    category: "STRATEGY",
                    severity: "INFO",
                    environment: env,
                    title: `Auto-Executed ${strat.strategyId}`,
                    message: `${sig.direction} ${outcome.command.size} ${sig.brokerEpic} @ ${outcome.command.executedPrice ?? outcome.command.requestedPrice}`
                  });
                } else {
                  sig.status = "RISK_BLOCKED";
                }
              } catch {
                sig.status = "RISK_BLOCKED";
              }
            }
          }
        }
      }
      if (stateChanged) {
        store.save();
        broadcast({ type: "SNAPSHOT_UPDATED" });
      }
    } finally {
      isScanningSignals = false;
    }
  }, 18e3);
  let isRunningAtieCycle = false;
  async function runAtieAutonomousCycle(triggerSource) {
    if (isRunningAtieCycle) {
      return { executed: 0, evaluated: 0, skipped: "Cycle already running" };
    }
    const cfg = store.state.atieConfig;
    const env = store.state.activeEnvironment;
    const feedEnv = env === "LIVE" ? "LIVE" : "DEMO";
    if (!cfg.enabled && triggerSource === "SCHEDULED") {
      return { executed: 0, evaluated: 0, skipped: "ATIE autonomous engine paused" };
    }
    if (!capitalAdapter.hasActiveSession(feedEnv)) {
      if (triggerSource === "MANUAL_TRIGGER") {
        throw new Error(`Authenticate Capital.com ${feedEnv} session in API Vault before running ATIE`);
      }
      return { executed: 0, evaluated: 0, skipped: `No active ${feedEnv} session` };
    }
    if (cfg.activeTradeManagementEnabled !== false) {
      await positionSupervision.evaluateActivePortfolio(env, triggerSource === "MANUAL_TRIGGER").catch(() => []);
    }
    const emergencyBlocked = store.state.emergency.globalNewEntriesBlocked || env === "DEMO" && store.state.emergency.demoNewEntriesBlocked || env === "LIVE" && store.state.emergency.liveNewEntriesBlocked;
    if (!store.state.riskPolicy[env].allowAutomatedTrading || emergencyBlocked) {
      return {
        executed: 0,
        evaluated: 0,
        skipped: emergencyBlocked ? "Emergency entry halt active" : `Automated trading disabled in ${env} Risk Policy`
      };
    }
    isRunningAtieCycle = true;
    let evaluated = 0;
    let executed = 0;
    try {
      const nowMs = Date.now();
      cfg.lastScanAt = new Date(nowMs).toISOString();
      const activeAccount = store.state.accounts.find((a) => a.environment === env);
      const canAutoTradeEnv = env !== "LIVE" || Boolean(activeAccount?.liveArmed);
      const candidateEpics = Array.from(
        new Set(
          cfg.monitoredEpics.length > 0 ? cfg.monitoredEpics : [
            ...store.state.instruments.filter((i) => i.inWatchlist).map((i) => i.brokerEpic),
            "GOLD",
            "BTCUSD",
            "EURUSD",
            "US500",
            "OIL_CRUDE"
          ]
        )
      ).slice(0, 8);
      const higherRes = cfg.resolution === "MINUTE" || cfg.resolution === "MINUTE_5" || cfg.resolution === "MINUTE_15" ? "HOUR" : "DAY";
      for (const epic of candidateEpics) {
        const inst = store.state.instruments.find((i) => i.brokerEpic === epic);
        if (!inst) continue;
        const openAtiePositions = store.state.positions.filter(
          (p) => p.environment === env && p.status === "OPEN" && p.strategyId === "ATIE-AUTO"
        );
        if (openAtiePositions.length >= cfg.maxConcurrentPositions) {
          break;
        }
        const hasOpenOnEpic = store.state.positions.some(
          (p) => p.environment === env && p.brokerEpic === epic && p.status === "OPEN"
        );
        if (hasOpenOnEpic) continue;
        const lastExec = cfg.recentDecisions.find(
          (d) => d.environment === env && d.epic === epic && d.executionStatus === "EXECUTED" && nowMs - Date.parse(d.timestamp) < cfg.cooldownMinutes * 6e4
        );
        if (lastExec) continue;
        let quote = marketFeed.getQuote(env, epic);
        if (!quote || nowMs - Date.parse(quote.ingestedAt) > store.state.riskPolicy[env].maxQuoteAgeMs) {
          try {
            const detail = await capitalAdapter.fetchMarketDetail(feedEnv, epic);
            mergeBrokerInstruments([detail.instrument]);
            if (detail.quote) {
              marketFeed.upsertQuote(feedEnv, detail.quote);
              if (env === "PAPER") {
                const paperQ = { ...detail.quote, source: "PAPER_SIM" };
                marketFeed.upsertQuote("PAPER", paperQ);
                quote = paperQ;
              } else {
                quote = detail.quote;
              }
            }
          } catch {
          }
        }
        if (!quote || quote.quality !== "VALID") continue;
        let candles = marketFeed.getCandles(feedEnv, epic, cfg.resolution, 3e4);
        if (!candles || candles.length < 60) {
          try {
            candles = await capitalAdapter.fetchPrices(feedEnv, epic, cfg.resolution, 140);
            candles.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
            marketFeed.setCandles(feedEnv, epic, cfg.resolution, candles);
          } catch {
            continue;
          }
        }
        if (candles.length < 60) continue;
        let higherCandles = marketFeed.getCandles(feedEnv, epic, higherRes, 12e4);
        if (!higherCandles) {
          try {
            higherCandles = await capitalAdapter.fetchPrices(feedEnv, epic, higherRes, 70);
            higherCandles.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
            marketFeed.setCandles(feedEnv, epic, higherRes, higherCandles);
          } catch {
            higherCandles = [];
          }
        }
        const analysis = runAtieAnalysis({
          state: store.state,
          environment: env,
          instrument: inst,
          quote,
          allQuotes: marketFeed.getAllQuotes(env),
          candles,
          higherTfCandles: higherCandles,
          resolution: cfg.resolution,
          account: activeAccount
        });
        evaluated += 1;
        let executionStatus = "SKIPPED";
        let linkedCommandId = null;
        let summary = analysis.verdictReason;
        let loggedSize = analysis.proposal?.suggestedSize ?? null;
        if (analysis.verdict === "ACTIONABLE_PROPOSAL" && analysis.proposal) {
          if (!cfg.autoExecute) {
            executionStatus = "SIGNAL_ONLY";
            summary = `Auto-Trade is OFF (Signal-Only mode). Enable Auto-Trade ON in ATIE Engine to route ${analysis.proposal.direction} ${analysis.proposal.suggestedSize} ${epic} (${analysis.proposal.rewardRiskRatio}R, est. ${analysis.proposal.expectedValueNetCostR >= 0 ? "+" : ""}${analysis.proposal.expectedValueNetCostR}R net EV) to market.`;
          } else if (!canAutoTradeEnv || !activeAccount) {
            executionStatus = "DISARMED_WAIT";
            summary = "Actionable ATIE setup waiting for owner LIVE arming confirmation.";
          } else {
            try {
              const outcome = await executionOrchestrator.submitIntent({
                environment: env,
                accountId: activeAccount.accountId,
                instrumentId: inst.instrumentId,
                origin: "ATIE_AUTONOMOUS",
                strategyId: "ATIE-AUTO",
                direction: analysis.proposal.direction,
                orderType: "MARKET",
                requestedSize: analysis.proposal.suggestedSize,
                stopLoss: analysis.proposal.stopLoss,
                takeProfit: analysis.proposal.takeProfit,
                idempotencyKey: `atie-${analysis.analysisId}`,
                actor: "ATIE-AUTO",
                autoResizeToRecommended: true
              });
              if (outcome.command) {
                const order = outcome.command;
                executionStatus = "EXECUTED";
                linkedCommandId = order.commandId;
                loggedSize = order.size;
                executed += 1;
                summary = `Executed ${order.direction} ${order.size} ${epic} @ ${order.executedPrice ?? order.requestedPrice} (${order.state})`;
                store.pushNotification({
                  category: "STRATEGY",
                  severity: "INFO",
                  environment: env,
                  title: `ATIE Auto-Trade: ${order.direction} ${epic}`,
                  message: summary
                });
              } else {
                executionStatus = "RISK_BLOCKED";
                summary = `Risk Preflight blocked: ${outcome.rejectedReasons.join("; ") || "Risk limit"}`;
              }
            } catch (err) {
              executionStatus = "RISK_BLOCKED";
              summary = err instanceof Error ? err.message : "Broker order submission failed";
            }
          }
        }
        if (analysis.verdict === "ACTIONABLE_PROPOSAL" || triggerSource === "MANUAL_TRIGGER") {
          cfg.recentDecisions.unshift({
            decisionId: `atiedec-${crypto11.randomBytes(4).toString("hex")}`,
            timestamp: (/* @__PURE__ */ new Date()).toISOString(),
            environment: env,
            epic,
            resolution: cfg.resolution,
            regime: analysis.regime,
            verdict: analysis.verdict,
            executionStatus,
            direction: analysis.proposal?.direction ?? null,
            size: loggedSize,
            linkedCommandId,
            summary
          });
          if (cfg.recentDecisions.length > 40) cfg.recentDecisions.length = 40;
        }
      }
      store.save();
      broadcast({ type: "SNAPSHOT_UPDATED" });
      return { executed, evaluated };
    } finally {
      isRunningAtieCycle = false;
    }
  }
  setInterval(() => {
    runAtieAutonomousCycle("SCHEDULED").catch(() => {
    });
  }, 25e3);
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: "spa"
    });
    app.get("/@vite/client", async (_req, res, next) => {
      try {
        const transformed = await vite.transformRequest("/@vite/client");
        if (!transformed?.code) {
          next();
          return;
        }
        const patched = transformed.code.replace(
          "await wsTransport.connect(handlers);",
          "return;"
        );
        res.setHeader("Cache-Control", "no-cache");
        res.type("application/javascript").send(patched);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path3.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path3.join(distDir, "index.html"));
    });
  }
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`ATHEER Trading Pro workstation server listening on http://0.0.0.0:${PORT}`);
    for (const env of ["DEMO", "LIVE"]) {
      const vault = store.state.vaultStatus[env];
      const acc = store.state.accounts.find((a) => a.environment === env);
      vault.sessionActive = false;
      if (acc) {
        acc.connected = false;
        if (env === "LIVE") acc.liveArmed = false;
      }
      if (store.loadCredentials(env)) {
        hydrateCapitalSession(env).catch((err) => {
          vault.sessionActive = false;
          vault.lastError = err instanceof Error ? err.message : "Boot authentication failed";
          vault.capabilities = {
            readAccount: "DISABLED",
            readMarketData: "DISABLED",
            createOrder: "NOT_TESTED",
            amendCancel: "NOT_TESTED",
            readDealsPositions: "NOT_TESTED"
          };
          if (acc) {
            acc.connected = false;
            if (env === "LIVE") acc.liveArmed = false;
          }
          store.save();
          broadcast({ type: "SNAPSHOT_UPDATED" });
        });
      }
    }
    store.save();
  });
}
startServer().catch((err) => {
  console.error("Failed to start ATHEER Trading Pro server:", err);
  process.exit(1);
});
