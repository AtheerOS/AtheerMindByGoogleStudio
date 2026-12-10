import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { withGeminiRetry } from './aiProvider.ts';
import { calculatePipsBetweenPrices } from './smcDetector.ts';
import type {
  SkillActionType,
  SkillAutonomyMode,
  SkillEvaluationDecision,
  SkillExecutionMode,
  SkillProfileSummary,
  SmcAnalysisSummary,
} from './types.ts';

const SKILL_ID_REGEX = /^[a-z0-9_-]{1,64}$/i;

const geminiSkillDecisionSchema = z.object({
  skill_id: z.string().optional(),
  symbol: z.string().optional(),
  wave_direction: z.enum(['GO_LONG', 'RETURN_SHORT', 'WAIT']).default('WAIT'),
  action: z.enum(['BUY', 'SELL', 'FLIP_TO_BUY', 'FLIP_TO_SELL', 'HOLD']).default('HOLD'),
  lot_mode: z.enum(['FIXED_MIN_LOT', 'COMPOUNDING']).optional(),
  confidence_score: z.number().min(0).max(100).default(0),
  levels: z
    .object({
      entry_price: z.number().optional().default(0),
      stop_loss: z.number().optional().default(0),
      take_profit: z.number().optional().default(0),
      expected_pips: z.number().optional().default(0),
      sl_pips: z.number().optional().default(0),
    })
    .default({ entry_price: 0, stop_loss: 0, take_profit: 0, expected_pips: 0, sl_pips: 0 }),
  rationale: z.string().min(1).optional(),
  reasoning_ar: z.string().min(1).optional(),
});

const LOOKAHEAD_RULES: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\bfuture\s+(bar|candle|close|high|low|price)\b/i,
    reason: 'References future candle/bar price data.',
  },
  {
    pattern: /\bnext\s+(bar|candle|open|close)\b/i,
    reason: 'References next candle/bar outcomes prior to close.',
  },
  {
    pattern: /\b(shift\s*\(\s*-|iloc\s*\[\s*[a-z0-9_]+\s*\+\s*1\s*\]|candles\s*\[\s*i\s*\+\s*1\s*\])/i,
    reason: 'Contains forward-indexing offset (t+1 lookahead bias).',
  },
  {
    pattern: /\b(tomorrow'?s\s+close|before\s+bar\s+closes?\s+use\s+high|lookahead)\b/i,
    reason: 'Explicit lookahead clause detected in skill specification.',
  },
];

export function validateSkillNoLookahead(content: string): {
  passed: boolean;
  issues: string[];
} {
  const issues: string[] = [];
  for (const rule of LOOKAHEAD_RULES) {
    if (rule.pattern.test(content)) {
      issues.push(rule.reason);
    }
  }
  return {
    passed: issues.length === 0,
    issues,
  };
}

function parseNumberField(content: string, regex: RegExp, fallback: number): number {
  const match = content.match(regex);
  if (!match) return fallback;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function parseSkillMetadata(
  skillId: string,
  content: string,
  updatedAt: string,
  autonomyOverride?: SkillAutonomyMode
): SkillProfileSummary {
  const titleMatch = content.match(/^#\s*Skill Profile:\s*(.+)$/im);
  const title = titleMatch ? titleMatch[1].trim() : skillId;
  const targetMatch = content.match(/\*\*Target Asset:\*\*.*?`([^`]+)`/i);
  const targetAsset = targetMatch
    ? targetMatch[1].trim().toUpperCase()
    : skillId.includes('usoil')
    ? 'OIL_CRUDE'
    : 'GOLD';

  const lotMode: SkillExecutionMode =
    content.includes('FIXED_MIN_LOT') || skillId.includes('pingpong')
      ? 'FIXED_MIN_LOT'
      : 'COMPOUNDING';

  const maxDailyTrades = Math.round(
    parseNumberField(
      content,
      /\*\*Max Daily Trades:\*\*\s*`?(\d+)`?/i,
      skillId === 'usoil_pingpong' ? 50 : skillId === 'multi_sniper' ? 6 : 20
    )
  );

  const horizonMatch = content.match(/\*\*Horizon:\*\*\s*`?(SCALP|INTRADAY|SWING)`?/i);
  const horizon: 'SCALP' | 'INTRADAY' | 'SWING' = horizonMatch
    ? (horizonMatch[1].toUpperCase() as 'SCALP' | 'INTRADAY' | 'SWING')
    : skillId === 'usoil_pingpong'
    ? 'SCALP'
    : skillId === 'multi_sniper'
    ? 'INTRADAY'
    : 'SWING';

  const autonomyMatch = content.match(
    /\*\*Autonomy Mode:\*\*\s*`?(OFF|SHADOW|CO_PILOT|AUTO)`?/i
  );
  const parsedAutonomy: SkillAutonomyMode = autonomyMatch
    ? (autonomyMatch[1].toUpperCase() as SkillAutonomyMode)
    : skillId === 'usoil_pingpong'
    ? 'AUTO'
    : 'CO_PILOT';

  const antiLookahead = validateSkillNoLookahead(content);
  const quarantined = !antiLookahead.passed;
  const quarantineReason = quarantined
    ? `Quarantined by Static Anti-Lookahead Validator: ${antiLookahead.issues.join('; ')}`
    : null;

  const effectiveAutonomy: SkillAutonomyMode = quarantined
    ? 'OFF'
    : autonomyOverride ?? parsedAutonomy;

  const maxSpreadPips = parseNumberField(
    content,
    /Max Spread[^0-9]*([0-9]+(?:\.[0-9]+)?)/i,
    skillId === 'usoil_pingpong' ? 5.5 : 6.0
  );
  const breakEvenPips = parseNumberField(
    content,
    /Break-Even[^0-9]*([0-9]+(?:\.[0-9]+)?)/i,
    skillId === 'usoil_pingpong' ? 10 : 18
  );
  const riskPerTradePct = parseNumberField(
    content,
    /Risk Per Trade[^0-9]*([0-9]+(?:\.[0-9]+)?)/i,
    lotMode === 'FIXED_MIN_LOT' ? 0.5 : 1.0
  );
  const timeExitMinutes = parseNumberField(
    content,
    /Time Exit[^0-9]*([0-9]+(?:\.[0-9]+)?)/i,
    skillId === 'usoil_pingpong' ? 20 : 120
  );

  return {
    skillId,
    title,
    targetAsset,
    lotMode,
    maxDailyTrades,
    autonomyMode: effectiveAutonomy,
    horizon,
    quarantined,
    quarantineReason,
    antiLookaheadPassed: antiLookahead.passed,
    antiLookaheadIssues: antiLookahead.issues,
    parameters: {
      maxSpreadPips,
      breakEvenPips,
      riskPerTradePct,
      timeExitMinutes,
    },
    updatedAt,
    content,
  };
}

/**
 * Single Responsibility repository for Plug-and-Play Markdown trading skills.
 * Validates skill identifiers and resolves files strictly within skillsDir.
 */
export class SkillRepository {
  private readonly baseDir: string;

  constructor(skillsDir?: string) {
    this.baseDir = path.resolve(skillsDir ?? path.join(process.cwd(), 'server', 'skills'));
    if (!fs.existsSync(this.baseDir)) {
      fs.mkdirSync(this.baseDir, { recursive: true });
    }
  }

  private resolveSafePath(skillId: string): string {
    const clean = skillId.trim();
    if (!SKILL_ID_REGEX.test(clean)) {
      throw new Error(
        'Invalid skill identifier: allowed characters are letters, numbers, _ and -'
      );
    }
    const resolved = path.resolve(this.baseDir, `${clean}.md`);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      throw new Error('Path traversal blocked while resolving skill file');
    }
    return resolved;
  }

  public listSkills(
    autonomyOverrides?: Record<string, SkillAutonomyMode>
  ): SkillProfileSummary[] {
    if (!fs.existsSync(this.baseDir)) return [];
    const entries = fs.readdirSync(this.baseDir, { withFileTypes: true });
    const result: SkillProfileSummary[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      const skillId = entry.name.slice(0, -3);
      if (!SKILL_ID_REGEX.test(skillId)) continue;
      const filePath = this.resolveSafePath(skillId);
      const stat = fs.statSync(filePath);
      const content = fs.readFileSync(filePath, 'utf8');
      result.push(
        parseSkillMetadata(
          skillId,
          content,
          stat.mtime.toISOString(),
          autonomyOverrides?.[skillId]
        )
      );
    }
    return result.sort((a, b) => a.skillId.localeCompare(b.skillId));
  }

  public getSkill(
    skillId: string,
    autonomyOverride?: SkillAutonomyMode
  ): SkillProfileSummary {
    const filePath = this.resolveSafePath(skillId);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Skill file not found: ${skillId}.md`);
    }
    const stat = fs.statSync(filePath);
    const content = fs.readFileSync(filePath, 'utf8');
    return parseSkillMetadata(skillId.trim(), content, stat.mtime.toISOString(), autonomyOverride);
  }

  public saveSkill(skillId: string, content: string): SkillProfileSummary {
    const filePath = this.resolveSafePath(skillId);
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, filePath);
    return this.getSkill(skillId);
  }
}

export interface SkillMarketContext {
  skillId: string;
  epic: string;
  lotMode: SkillExecutionMode;
  bid: number;
  ask: number;
  spreadPips: number;
  maxSpreadPips: number;
  smc: SmcAnalysisSummary;
  account: {
    equity: number;
    availableMargin: number;
    usedMargin: number;
    marginLevelPct: number | null;
  };
  openPosition: {
    direction: 'BUY' | 'SELL';
    entryPrice: number;
    currentPips: number;
    stopLoss: number | null;
    takeProfit: number | null;
  } | null;
  isNewsWindow: boolean;
}

export interface BaseAIBrain {
  evaluateMarket(context: SkillMarketContext): Promise<SkillEvaluationDecision>;
}

/**
 * Local Zero-Cost AI Token Gatekeeper.
 * Prevents Gemini API calls unless cooldown, spread, news blackout, and
 * liquidity-zone proximity filters all pass mathematically.
 */
export class LocalAIGatekeeper {
  private lastAiCallTimeMs = 0;
  private fallbackUntilMs = 0;

  constructor(
    public readonly minCallIntervalSec: number = 60,
    public readonly proximityThreshold: number = 0.06
  ) {}

  public isFallbackActive(nowMs: number = Date.now()): boolean {
    return nowMs < this.fallbackUntilMs;
  }

  public getFallbackUntilMs(): number {
    return this.fallbackUntilMs;
  }

  public triggerFallback(durationSeconds: number = 3600, nowMs: number = Date.now()): number {
    this.fallbackUntilMs = nowMs + durationSeconds * 1000;
    return this.fallbackUntilMs;
  }

  public resetCooldownForTests(): void {
    this.lastAiCallTimeMs = 0;
    this.fallbackUntilMs = 0;
  }

  public shouldCallAi(
    context: SkillMarketContext,
    maxSpreadPips: number = context.maxSpreadPips || 5.5,
    nowMs: number = Date.now()
  ): { allowed: boolean; reason: string } {
    // 0. Fallback circuit active (e.g., 1-hour switch after 429)
    if (this.isFallbackActive(nowMs)) {
      const minsLeft = Math.max(1, Math.ceil((this.fallbackUntilMs - nowMs) / 60_000));
      return {
        allowed: false,
        reason: `Local Fallback active (${minsLeft}m remaining) — routing via ATIE Deterministic Quant.`,
      };
    }

    // 1. Cooldown filter: max 1 AI call per minCallIntervalSec (default 60s)
    if (this.lastAiCallTimeMs > 0) {
      const elapsedSec = (nowMs - this.lastAiCallTimeMs) / 1000;
      if (elapsedSec < this.minCallIntervalSec) {
        const remaining = Math.max(1, Math.ceil(this.minCallIntervalSec - elapsedSec));
        return {
          allowed: false,
          reason: `Local cooldown active: awaiting bar close (${remaining}s remaining) — AI quota preserved.`,
        };
      }
    }

    // 2. Local spread filter (5.5 Pips default ceiling for USOIL)
    if (context.spreadPips > maxSpreadPips) {
      return {
        allowed: false,
        reason: `Local filter stand-down: spread (${context.spreadPips.toFixed(1)}p) exceeds cap (${maxSpreadPips}p).`,
      };
    }

    // 3. News blackout filter (never spend tokens during blocked macro events)
    if (context.isNewsWindow) {
      return {
        allowed: false,
        reason: 'Local filter stand-down: high-impact macro news window active — AI quota preserved.',
      };
    }

    // 4. Liquidity-zone proximity filter (Swing Pivots / Order Blocks / FVG)
    const currentPrice = context.smc.currentPrice || (context.bid + context.ask) / 2;
    const isOil = context.epic.toUpperCase().includes('OIL');
    const effectiveThreshold = isOil
      ? this.proximityThreshold
      : Math.max(this.proximityThreshold, currentPrice * 0.0015);

    const swingHigh = context.smc.pivots.lastSwingHigh;
    const swingLow = context.smc.pivots.lastSwingLow;

    let nearPivot = false;
    if (swingHigh !== null && Math.abs(swingHigh - currentPrice) <= effectiveThreshold) {
      nearPivot = true;
    }
    if (swingLow !== null && Math.abs(currentPrice - swingLow) <= effectiveThreshold) {
      nearPivot = true;
    }

    let nearZone = false;
    for (const ob of context.smc.orderBlocks) {
      if (
        currentPrice >= ob.low - effectiveThreshold &&
        currentPrice <= ob.high + effectiveThreshold
      ) {
        nearZone = true;
        break;
      }
    }
    if (!nearZone) {
      for (const fvg of context.smc.fvgs) {
        if (
          !fvg.isMitigated &&
          currentPrice >= fvg.bottom - effectiveThreshold &&
          currentPrice <= fvg.top + effectiveThreshold
        ) {
          nearZone = true;
          break;
        }
      }
    }

    if (!nearPivot && !nearZone) {
      return {
        allowed: false,
        reason:
          'Local pre-filter stand-down: price is mid-range away from liquidity reversal zones (AI quota preserved).',
      };
    }

    this.lastAiCallTimeMs = nowMs;
    return {
      allowed: true,
      reason: 'Price entered liquidity proximity zone — consulting ATHEER Cognitive Brain...',
    };
  }
}

/**
 * Gemini 4 Hydrogen Skill Brain Adapter.
 * Uses server-side GEMINI_API_KEY and feeds runtime Markdown skill instructions
 * paired with compact SMC JSON context and ThinkingLevel.LOW.
 */
export class GeminiSkillBrainAdapter implements BaseAIBrain {
  public readonly modelName = 'gemini-4-hydrogen';

  constructor(private readonly skillRepo: SkillRepository) {}

  public isConfigured(): boolean {
    return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
  }

  public async evaluateMarket(context: SkillMarketContext): Promise<SkillEvaluationDecision> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not configured on the server.');
    }
    const skill = this.skillRepo.getSkill(context.skillId);

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const compactedContext = {
      skill_id: context.skillId,
      symbol: context.epic,
      lot_mode: context.lotMode,
      market_data: {
        bid: context.bid,
        ask: context.ask,
        spread_pips: context.spreadPips,
        max_spread_pips: context.maxSpreadPips,
      },
      smc_signals: {
        current_price: context.smc.currentPrice,
        fvgs: context.smc.fvgs.map((f) => ({
          dir: f.direction,
          top: f.top,
          bottom: f.bottom,
          mitigated: f.isMitigated,
        })),
        order_blocks: context.smc.orderBlocks.map((o) => ({
          dir: o.direction,
          high: o.high,
          low: o.low,
          strength: o.strength,
        })),
        pivots: context.smc.pivots,
      },
      account_state: context.account,
      open_position: context.openPosition,
      is_news_window: context.isNewsWindow,
    };

    const response = await withGeminiRetry(this.modelName, () =>
      ai.models.generateContent({
        model: this.modelName,
        contents: `Analyze the structured market data below and return a strictly JSON execution decision in English:\n${JSON.stringify(
          compactedContext
        )}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction: skill.content,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              skill_id: { type: Type.STRING },
              symbol: { type: Type.STRING },
              wave_direction: { type: Type.STRING, enum: ['GO_LONG', 'RETURN_SHORT', 'WAIT'] },
              action: {
                type: Type.STRING,
                enum: ['BUY', 'SELL', 'FLIP_TO_BUY', 'FLIP_TO_SELL', 'HOLD'],
              },
              lot_mode: { type: Type.STRING, enum: ['FIXED_MIN_LOT', 'COMPOUNDING'] },
              confidence_score: { type: Type.INTEGER },
              levels: {
                type: Type.OBJECT,
                properties: {
                  entry_price: { type: Type.NUMBER },
                  stop_loss: { type: Type.NUMBER },
                  take_profit: { type: Type.NUMBER },
                  expected_pips: { type: Type.INTEGER },
                  sl_pips: { type: Type.INTEGER },
                },
                required: ['entry_price', 'stop_loss', 'take_profit', 'expected_pips', 'sl_pips'],
              },
              rationale: { type: Type.STRING },
            },
            required: ['wave_direction', 'action', 'confidence_score', 'levels', 'rationale'],
          },
        },
      })
    );

    const parsedRaw = JSON.parse(response.text || '{}');
    const parsed = geminiSkillDecisionSchema.parse(parsedRaw);
    const rationale =
      parsed.rationale ??
      parsed.reasoning_ar ??
      'Market structure evaluated — awaiting directional confirmation.';

    return {
      skillId: context.skillId,
      symbol: context.epic,
      waveDirection: parsed.wave_direction,
      action: parsed.action,
      lotMode: context.lotMode,
      confidenceScore: parsed.confidence_score,
      levels: {
        entryPrice:
          parsed.levels.entry_price || (parsed.action.includes('BUY') ? context.ask : context.bid),
        stopLoss: parsed.levels.stop_loss,
        takeProfit: parsed.levels.take_profit,
        expectedPips: parsed.levels.expected_pips,
        slPips: parsed.levels.sl_pips,
      },
      filtersStatus: {
        spreadPips: context.spreadPips,
        isSpreadValid: context.spreadPips <= context.maxSpreadPips,
        isTrendExplosion: context.smc.pivots.isTrendExplosion,
        isNewsWindow: context.isNewsWindow,
        marginLevelPct: context.account.marginLevelPct,
      },
      rationale,
      providerUsed: `GEMINI:${this.modelName}`,
      evaluatedAt: new Date().toISOString(),
    };
  }
}

/**
 * Generates an English canonical Markdown skill draft from natural-language
 * trader intent using Gemini 4 Hydrogen when available, falling back to
 * deterministic institutional specification templates.
 */
export async function architectSkillDraft(params: {
  prompt: string;
  skillId?: string;
  targetAsset?: string;
  horizon?: 'SCALP' | 'INTRADAY' | 'SWING';
}): Promise<{ skillId: string; content: string; usedGemini: boolean }> {
  const cleanId =
    params.skillId?.trim().replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase() ||
    `custom_${Date.now().toString(36)}`;
  const target = (params.targetAsset || 'OIL_CRUDE').toUpperCase();
  const horizon = params.horizon || 'INTRADAY';
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (apiKey) {
    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const response = await withGeminiRetry('gemini-4-hydrogen', () =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Convert this trading strategy requirement into an institutional ATHEER Markdown Skill Profile in strict English.
Include metadata headers:
# Skill Profile: <Title>
**Skill ID:** \`${cleanId}\`
**Target Asset:** \`${target}\`
**Horizon:** \`${horizon}\`
**Autonomy Mode:** \`CO_PILOT\`
**Lot Mode:** \`COMPOUNDING\`
**Max Daily Trades:** \`10\`
**Max Spread:** \`5.5\` Pips
**Break-Even:** \`15\` Pips
**Risk Per Trade:** \`1.0\`%
**Time Exit:** \`60\` minutes

Never reference future bars or lookahead prices. User brief: ${params.prompt}`,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        })
      );
      if (response.text && response.text.trim().length > 80) {
        return { skillId: cleanId, content: response.text.trim(), usedGemini: true };
      }
    } catch {
      // Graceful fallback to deterministic template
    }
  }

  const lotMode = horizon === 'SCALP' ? 'FIXED_MIN_LOT' : 'COMPOUNDING';
  const maxTrades = horizon === 'SCALP' ? 35 : horizon === 'INTRADAY' ? 8 : 4;
  const maxSpread = target.includes('OIL') ? 5.5 : 6.0;
  const bePips = horizon === 'SCALP' ? 10 : 18;
  const timeExit = horizon === 'SCALP' ? 20 : 120;

  const content = `# Skill Profile: ${params.prompt.slice(0, 56).trim() || 'Custom Quantitative Strategy'}
**Skill ID:** \`${cleanId}\`
**Target Asset:** \`${target}\`
**Horizon:** \`${horizon}\`
**Autonomy Mode:** \`CO_PILOT\`
**Lot Mode:** \`${lotMode}\`
**Max Daily Trades:** \`${maxTrades}\`
**Max Spread:** \`${maxSpread}\` Pips
**Break-Even:** \`${bePips}\` Pips
**Risk Per Trade:** \`1.0\`%
**Time Exit:** \`${timeExit}\` minutes

## 1. Strategic Objective
${params.prompt.trim()}

## 2. Entry & Liquidity Rules (Strict Completed-Bar Only)
- Evaluate only completed historical bars and live bid/ask quotes; never use future bar information.
- Confirm Order Block or unmitigated Fair Value Gap alignment before triggering directional conviction.
- Suppress entries whenever spread exceeds \`${maxSpread}\` Pips or macro news blackout is active.

## 3. Capital Protection & Exit Protocol
- Move stop-loss to entry plus spread automatically once unrealized profit reaches \`+${bePips}\` Pips.
- Apply RiskWarden 2-loss circuit breaker (60-minute cooldown) and hard daily drawdown cap.

## 4. Mandatory JSON Decision Contract
Return strictly JSON containing \`wave_direction\`, \`action\`, \`confidence_score\`, \`levels\`, and concise English \`rationale\`.
`;
  return { skillId: cleanId, content, usedGemini: false };
}

/**
 * Zero-API Quantitative Fallback & Deterministic SMC Brain (ATIE Quant).
 * Runs offline / with zero LLM tokens for Ping-Pong waves & 429 Auto-Fallback.
 */
export class ATIEDeterministicQuant {
  public static evaluate(
    context: SkillMarketContext,
    options?: { providerTag?: string; reasonPrefix?: string }
  ): SkillEvaluationDecision {
    const nowIso = new Date().toISOString();
    const { smc, bid, ask, spreadPips, maxSpreadPips, openPosition, isNewsWindow, account } = context;
    const isSpreadValid = spreadPips <= maxSpreadPips;
    const isTrendExplosion = smc.pivots.isTrendExplosion;
    const decimals = smc.decimalPlaces;
    const round = (n: number) => Number(n.toFixed(Math.min(6, Math.max(0, decimals))));
    const providerUsed = options?.providerTag ?? 'ATIE_DETERMINISTIC_QUANT';
    const prefix = options?.reasonPrefix ?? '';

    const holdDecision = (reason: string): SkillEvaluationDecision => ({
      skillId: context.skillId,
      symbol: context.epic,
      waveDirection: 'WAIT',
      action: 'HOLD',
      lotMode: context.lotMode,
      confidenceScore: 0,
      levels: { entryPrice: 0, stopLoss: 0, takeProfit: 0, expectedPips: 0, slPips: 0 },
      filtersStatus: {
        spreadPips,
        isSpreadValid,
        isTrendExplosion,
        isNewsWindow,
        marginLevelPct: account.marginLevelPct,
      },
      rationale: `${prefix}${reason}`,
      providerUsed,
      evaluatedAt: nowIso,
    });

    if (isNewsWindow) {
      return holdDecision('Precautionary stand-down: high-impact macro news window active.');
    }
    if (!isSpreadValid) {
      return holdDecision(
        `Current spread (${spreadPips.toFixed(1)} Pips) exceeds maximum allowed ceiling (${maxSpreadPips} Pips).`
      );
    }

    const latestBullOb = [...smc.orderBlocks].reverse().find((o) => o.direction === 'BULLISH');
    const latestBearOb = [...smc.orderBlocks].reverse().find((o) => o.direction === 'BEARISH');
    const latestBullFvg = [...smc.fvgs].reverse().find((f) => f.direction === 'BULLISH' && !f.isMitigated);
    const latestBearFvg = [...smc.fvgs].reverse().find((f) => f.direction === 'BEARISH' && !f.isMitigated);

    const swingLow = smc.pivots.lastSwingLow;
    const swingHigh = smc.pivots.lastSwingHigh;
    const range = swingHigh && swingLow ? Math.max(0, swingHigh - swingLow) : 0;

    // Ping-pong wave step for USOIL (SL 0.150 / TP 0.220) vs broader multi-asset range
    const isOil = context.epic.toUpperCase().includes('OIL');
    const slDist = isOil ? 0.15 : Math.max(range * 0.25, bid * 0.003);
    const tpDist = isOil ? 0.22 : Math.max(slDist * 2.0, range * 0.55);

    const nearOilLow = isOil && swingLow !== null && Math.abs(bid - swingLow) <= 0.045;
    const nearOilHigh = isOil && swingHigh !== null && Math.abs(swingHigh - ask) <= 0.045;

    const nearBottomZone =
      nearOilLow ||
      (latestBullOb && bid <= latestBullOb.high * 1.0015 && bid >= latestBullOb.low * 0.9985) ||
      (latestBullFvg && bid <= latestBullFvg.top * 1.0015) ||
      (swingLow !== null && range > 0 && bid <= swingLow + range * 0.28);

    const nearTopZone =
      nearOilHigh ||
      (latestBearOb && ask >= latestBearOb.low * 0.9985 && ask <= latestBearOb.high * 1.0015) ||
      (latestBearFvg && ask >= latestBearFvg.bottom * 0.9985) ||
      (swingHigh !== null && range > 0 && ask >= swingHigh - range * 0.28);

    let action: SkillActionType = 'HOLD';
    let waveDirection: 'GO_LONG' | 'RETURN_SHORT' | 'WAIT' = 'WAIT';
    let rationale = 'ATIE Quant: price remains mid-channel outside actionable liquidity boundaries.';
    let confidence = 45;

    if (openPosition) {
      if (
        openPosition.direction === 'BUY' &&
        nearTopZone &&
        openPosition.currentPips >= 12 &&
        !isTrendExplosion
      ) {
        action = context.skillId === 'usoil_pingpong' ? 'FLIP_TO_SELL' : 'HOLD';
        waveDirection = action === 'FLIP_TO_SELL' ? 'RETURN_SHORT' : 'WAIT';
        rationale =
          action === 'FLIP_TO_SELL'
            ? `ATIE Quant: outbound BUY wave reached upper liquidity at ${ask} (+${openPosition.currentPips} Pips) — executing atomic flip to SELL wave.`
            : `ATIE Quant: holding open BUY position (+${openPosition.currentPips} Pips).`;
        confidence = 82;
      } else if (
        openPosition.direction === 'SELL' &&
        nearBottomZone &&
        openPosition.currentPips >= 12 &&
        !isTrendExplosion
      ) {
        action = context.skillId === 'usoil_pingpong' ? 'FLIP_TO_BUY' : 'HOLD';
        waveDirection = action === 'FLIP_TO_BUY' ? 'GO_LONG' : 'WAIT';
        rationale =
          action === 'FLIP_TO_BUY'
            ? `ATIE Quant: return SELL wave tapped lower liquidity at ${bid} (+${openPosition.currentPips} Pips) — executing atomic flip to BUY wave.`
            : `ATIE Quant: holding open SELL position (+${openPosition.currentPips} Pips).`;
        confidence = 82;
      } else if (isTrendExplosion) {
        rationale =
          'ATIE Quant: momentum trend explosion detected — locking counter-trend flip to protect capital.';
      } else {
        rationale = `ATIE Quant: active ${openPosition.direction} position (${
          openPosition.currentPips >= 0 ? '+' : ''
        }${openPosition.currentPips} Pips) under active supervision.`;
      }
    } else if (nearBottomZone && !(isTrendExplosion && smc.pivots.consecutiveDirection === 'BEAR')) {
      action = 'BUY';
      waveDirection = 'GO_LONG';
      confidence = latestBullOb && latestBullFvg ? 86 : 76;
      rationale =
        swingLow !== null
          ? `ATIE Quant: outbound BUY rebound from liquidity swing low ${swingLow} near ${round(bid)}.`
          : `ATIE Quant: outbound BUY setup at bullish Order Block / FVG demand near ${round(bid)}.`;
    } else if (nearTopZone && !(isTrendExplosion && smc.pivots.consecutiveDirection === 'BULL')) {
      action = 'SELL';
      waveDirection = 'RETURN_SHORT';
      confidence = latestBearOb && latestBearFvg ? 86 : 76;
      rationale =
        swingHigh !== null
          ? `ATIE Quant: return SELL fade from liquidity swing high ${swingHigh} near ${round(ask)}.`
          : `ATIE Quant: return SELL setup at bearish Order Block / FVG supply near ${round(ask)}.`;
    } else if (isTrendExplosion) {
      rationale =
        'ATIE Quant: accelerating directional impulse detected — waiting for fresh structural swing pivots.';
    }

    const isBuySide = action === 'BUY' || action === 'FLIP_TO_BUY';
    const entryPrice = action === 'HOLD' ? 0 : round(isBuySide ? ask : bid);
    const stopLoss =
      action === 'HOLD' ? 0 : round(isBuySide ? entryPrice - slDist : entryPrice + slDist);
    const takeProfit =
      action === 'HOLD' ? 0 : round(isBuySide ? entryPrice + tpDist : entryPrice - tpDist);

    const expectedPips =
      action === 'HOLD'
        ? 0
        : Math.round(
            Math.abs(
              calculatePipsBetweenPrices(
                context.epic,
                entryPrice,
                takeProfit,
                isBuySide ? 'BUY' : 'SELL'
              )
            )
          );
    const slPips =
      action === 'HOLD'
        ? 0
        : Math.round(
            Math.abs(
              calculatePipsBetweenPrices(
                context.epic,
                entryPrice,
                stopLoss,
                isBuySide ? 'BUY' : 'SELL'
              )
            )
          );

    return {
      skillId: context.skillId,
      symbol: context.epic,
      waveDirection,
      action,
      lotMode: context.lotMode,
      confidenceScore: confidence,
      levels: {
        entryPrice,
        stopLoss,
        takeProfit,
        expectedPips,
        slPips,
      },
      filtersStatus: {
        spreadPips,
        isSpreadValid,
        isTrendExplosion,
        isNewsWindow,
        marginLevelPct: account.marginLevelPct,
      },
      rationale: `${prefix}${rationale}`,
      providerUsed,
      evaluatedAt: nowIso,
    };
  }
}

export class DeterministicSkillBrainAdapter implements BaseAIBrain {
  public async evaluateMarket(context: SkillMarketContext): Promise<SkillEvaluationDecision> {
    return ATIEDeterministicQuant.evaluate(context);
  }
}
