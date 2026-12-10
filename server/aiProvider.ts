import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import type {
  AIProviderStatus,
  AtieAnalysisSnapshot,
  GeminiExecutiveBrief,
} from './types.ts';

const geminiBriefResponseSchema = z.object({
  executiveSummary: z.string().min(1),
  regimeInterpretation: z.string().min(1),
  keyRisks: z.array(z.string()).default([]),
  suggestedAction: z.enum([
    'PROCEED_WITH_RISK_PREFLIGHT',
    'WAIT_AND_OBSERVE',
    'STAND_DOWN',
  ]),
});

export class GeminiApiError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number,
    public readonly geminiStatus: string,
    public readonly retryDelay?: string
  ) {
    super(message);
    this.name = 'GeminiApiError';
  }
}

export function classifyGeminiApiError(err: unknown, modelName: string): GeminiApiError {
  if (err instanceof GeminiApiError) return err;

  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : JSON.stringify(err ?? '');

  let parsedCode: number | undefined;
  let parsedStatus: string | undefined;
  let parsedMessage = rawMsg;
  let retryDelay: string | undefined;

  const jsonStart = rawMsg.indexOf('{');
  if (jsonStart >= 0) {
    try {
      const obj = JSON.parse(rawMsg.slice(jsonStart)) as {
        error?: {
          code?: number;
          status?: string;
          message?: string;
          details?: Array<{ retryDelay?: string }>;
        };
      };
      if (obj?.error) {
        parsedCode = obj.error.code;
        parsedStatus = obj.error.status;
        if (obj.error.message) parsedMessage = obj.error.message;
        const retryDetail = obj.error.details?.find((d) => typeof d.retryDelay === 'string');
        if (retryDetail?.retryDelay) retryDelay = retryDetail.retryDelay;
      }
    } catch {
      // Keep regex extraction below
    }
  }

  if (!retryDelay) {
    const retryMatch = parsedMessage.match(/Please retry in\s+([0-9hms.]+)/i);
    if (retryMatch) retryDelay = retryMatch[1];
  }

  const upper = `${parsedStatus ?? ''} ${parsedMessage}`.toUpperCase();

  if (parsedCode === 429 || upper.includes('RESOURCE_EXHAUSTED') || upper.includes('QUOTA EXCEEDED')) {
    const retryNote = retryDelay ? ` Retry after ${retryDelay}.` : '';
    return new GeminiApiError(
      `Gemini API quota exceeded (429 RESOURCE_EXHAUSTED) for ${modelName}.${retryNote} Upgrade to a paid tier or select a billing-enabled API key in Settings > Secrets, or switch AI Provider to ATIE Deterministic Quant.`,
      429,
      'RESOURCE_EXHAUSTED',
      retryDelay
    );
  }

  if (parsedCode === 403 || upper.includes('PERMISSION_DENIED')) {
    return new GeminiApiError(
      `Gemini API permission denied (403) for ${modelName}. Check your GEMINI_API_KEY in Settings > Secrets.`,
      403,
      'PERMISSION_DENIED'
    );
  }

  if (parsedCode === 400 || upper.includes('API_KEY_INVALID')) {
    return new GeminiApiError(
      `Gemini API request/key error (400) for ${modelName}: ${parsedMessage}`,
      400,
      parsedStatus ?? 'INVALID_ARGUMENT'
    );
  }

  if (parsedCode === 404 || upper.includes('NOT_FOUND')) {
    return new GeminiApiError(
      `Gemini model ${modelName} was not found (404). Verify the active model configuration.`,
      404,
      'NOT_FOUND'
    );
  }

  return new GeminiApiError(
    parsedMessage || `Gemini API request failed for ${modelName}`,
    502,
    parsedStatus ?? 'UPSTREAM_ERROR'
  );
}

export async function withGeminiRetry<T>(
  modelName: string,
  operation: () => Promise<T>
): Promise<T> {
  const maxAttempts = 2;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      const classified = classifyGeminiApiError(err, modelName);
      lastError = classified;
      const isTransient = classified.httpStatus >= 500 && attempt < maxAttempts;
      if (!isTransient) {
        throw classified;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
    }
  }
  throw classifyGeminiApiError(lastError, modelName);
}

/**
 * Provider-Independent AI Abstraction Layer.
 * Decouples ATHEER ATIE decision-support, explainability, and regime briefs
 * from any single LLM vendor so Gemini or local macOS / custom quantized models
 * can operate behind one strict validated contract.
 */
export interface AIProvider {
  readonly providerId: string;
  readonly label: string;
  readonly modelName: string;
  isConfigured(): boolean;
  generateExecutiveBrief(analysis: AtieAnalysisSnapshot): Promise<GeminiExecutiveBrief>;
}

export class GeminiAIProvider implements AIProvider {
  public readonly providerId = 'GEMINI_SDK';
  public readonly label = 'Google Gemini 4 (Quant Decision-Support)';
  public readonly modelName = 'gemini-4-hydrogen';

  public isConfigured(): boolean {
    return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
  }

  public async generateExecutiveBrief(
    analysis: AtieAnalysisSnapshot
  ): Promise<GeminiExecutiveBrief> {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error(
        'GEMINI_API_KEY is not configured on the server. Deterministic quantitative ATIE analysis remains fully operational.'
      );
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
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
        detail: c.detail,
      })),
    };

    const response = await withGeminiRetry(this.modelName, () =>
      ai.models.generateContent({
        model: this.modelName,
        contents: `You are an institutional quantitative risk & portfolio advisor reviewing live Capital.com telemetry. Analyze this deterministic ATIE snapshot concisely, highlight uncertainty honestly, never invent prices, and never override a NO_TRADE_WAIT or risk veto:\n${JSON.stringify(promptPayload)}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              executiveSummary: { type: Type.STRING },
              regimeInterpretation: { type: Type.STRING },
              keyRisks: { type: Type.ARRAY, items: { type: Type.STRING } },
              suggestedAction: {
                type: Type.STRING,
                enum: ['PROCEED_WITH_RISK_PREFLIGHT', 'WAIT_AND_OBSERVE', 'STAND_DOWN'],
              },
            },
            required: ['executiveSummary', 'regimeInterpretation', 'keyRisks', 'suggestedAction'],
          },
        },
      })
    );

    const rawJson = JSON.parse(response.text || '{}');
    const parsed = geminiBriefResponseSchema.parse(rawJson);

    return {
      generatedAt: new Date().toISOString(),
      model: this.modelName,
      executiveSummary: parsed.executiveSummary,
      regimeInterpretation: parsed.regimeInterpretation,
      keyRisks: parsed.keyRisks.length > 0 ? parsed.keyRisks : analysis.uncertaintyNotes,
      suggestedAction:
        analysis.verdict === 'NO_TRADE_WAIT' &&
        parsed.suggestedAction === 'PROCEED_WITH_RISK_PREFLIGHT'
          ? 'WAIT_AND_OBSERVE'
          : parsed.suggestedAction,
      disclaimer:
        'Advisory decision-support only. Every order passes independently through Central Risk Authority preflight and the deterministic Execution Engine.',
    };
  }
}

export class DeterministicQuantAIProvider implements AIProvider {
  public readonly providerId = 'DETERMINISTIC_QUANT';
  public readonly label = 'ATIE Deterministic Quantitative Engine';
  public readonly modelName = 'atie-quant-v1';

  public isConfigured(): boolean {
    return true;
  }

  public async generateExecutiveBrief(
    analysis: AtieAnalysisSnapshot
  ): Promise<GeminiExecutiveBrief> {
    const suggestedAction =
      analysis.verdict === 'ACTIONABLE_PROPOSAL' && analysis.proposal
        ? 'PROCEED_WITH_RISK_PREFLIGHT'
        : analysis.uncertaintyNotes.length >= 3
          ? 'STAND_DOWN'
          : 'WAIT_AND_OBSERVE';

    return {
      generatedAt: new Date().toISOString(),
      model: this.modelName,
      executiveSummary: `${analysis.epic} (${analysis.environment}) verdict is ${analysis.verdict}: ${analysis.verdictReason}`,
      regimeInterpretation: `${analysis.regime} (${analysis.regimeConfidencePct}% confidence) — ${analysis.regimeRationale}`,
      keyRisks:
        analysis.uncertaintyNotes.length > 0
          ? analysis.uncertaintyNotes
          : ['Standard market spread, slippage, and regime-transition risks apply.'],
      suggestedAction,
      disclaimer:
        'Deterministic quantitative brief. Orders remain strictly governed by Central Risk Policy and the unified Execution Engine.',
    };
  }
}

export class AIProviderRegistry {
  private providers: Map<string, AIProvider> = new Map();
  private activeProviderId: string = 'GEMINI_SDK';

  constructor() {
    const gemini = new GeminiAIProvider();
    const deterministic = new DeterministicQuantAIProvider();
    this.providers.set(gemini.providerId, gemini);
    this.providers.set(deterministic.providerId, deterministic);
    if (!gemini.isConfigured()) {
      this.activeProviderId = deterministic.providerId;
    }
  }

  public getStatus(): AIProviderStatus {
    const active = this.getActiveProvider();
    return {
      activeProviderId: active.providerId,
      modelName: active.modelName,
      configured: active.isConfigured(),
      availableProviders: Array.from(this.providers.values()).map((p) => ({
        providerId: p.providerId,
        label: p.label,
        configured: p.isConfigured(),
      })),
    };
  }

  public setActiveProvider(providerId: string): AIProviderStatus {
    if (!this.providers.has(providerId)) {
      throw new Error(`Unknown AI provider: ${providerId}`);
    }
    this.activeProviderId = providerId;
    return this.getStatus();
  }

  public getActiveProvider(): AIProvider {
    return (
      this.providers.get(this.activeProviderId) ??
      this.providers.get('DETERMINISTIC_QUANT')!
    );
  }

  public async generateBrief(
    analysis: AtieAnalysisSnapshot,
    preferProviderId?: string
  ): Promise<GeminiExecutiveBrief> {
    const provider = preferProviderId
      ? this.providers.get(preferProviderId) ?? this.getActiveProvider()
      : this.getActiveProvider();
    return provider.generateExecutiveBrief(analysis);
  }
}

export const defaultAiRegistry = new AIProviderRegistry();
