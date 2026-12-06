import { GoogleGenAI, Type } from '@google/genai';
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
  public readonly label = 'Google Gemini (Quant Decision-Support)';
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

    const response = await ai.models.generateContent({
      model: this.modelName,
      contents: `You are an institutional quantitative risk & portfolio advisor reviewing live Capital.com telemetry. Analyze this deterministic ATIE snapshot concisely, highlight uncertainty honestly, never invent prices, and never override a NO_TRADE_WAIT or risk veto:\n${JSON.stringify(promptPayload)}`,
      config: {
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
    });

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
