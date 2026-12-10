import { playHarmonicCue, type AudioCueKind } from '../utils/audioSynthesizer.ts';
import type {
  ActiveTradeAction,
  ActiveTradeDecision,
  AIProviderStatus,
  AssetClass,
  AtieAnalysisSnapshot,
  AtieAutonomousConfig,
  BacktestResult,
  BrokerAccount,
  BrokerAccountPreferences,
  BrokerEnvironment,
  Candle,
  CandleResolution,
  CapitalEnvironment,
  ChiefIntelligenceCycle,
  ConfigRevisionRecord,
  ConflictResolutionPolicy,
  CoPilotProposal,
  GlJournalBatch,
  Instrument,
  LedgerTransactionRecord,
  MarketQuote,
  OrderCommand,
  OrderDirection,
  PortfolioRiskMetrics,
  Position,
  PositionSupervisionConfig,
  PositionSupervisionEvent,
  QuickCalcPreview,
  ReferenceFeedQuote,
  RiskPreflightRequest,
  RiskPreflightResult,
  SkillAutonomyMode,
  SkillEvaluationDecision,
  SkillExecutionMode,
  SkillProfileSummary,
  SkillRuntimeState,
  StrategyDefinition,
  StrategyLifecycleStage,
  StrategyParameterAuditEntry,
  TradeDossier,
  TrialBalanceRow,
  WorkspaceLayout,
  WorkstationSnapshot,
} from '../types/trading.ts';

// Operator Bearer token held strictly in JS memory (never localStorage/sessionStorage)
let operatorToken: string | null = null;

export function setOperatorToken(token: string | null): void {
  operatorToken = token;
}

export function getOperatorToken(): string | null {
  return operatorToken;
}

export class ApiAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiAuthError';
  }
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) ?? {}),
  };
  if (operatorToken) {
    headers['Authorization'] = `Bearer ${operatorToken}`;
  }
  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  let data: { error?: string; code?: string } = {};
  if (text) {
    try {
      data = JSON.parse(text) as { error?: string; code?: string };
    } catch {
      if (res.ok) {
        throw new Error(`Invalid JSON response from ${url}`);
      }
    }
  }
  if (res.status === 401 && data.code === 'OPERATOR_AUTH_REQUIRED') {
    throw new ApiAuthError(data.error || 'Operator authentication required');
  }
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getAuthStatus: () =>
    apiFetch<{ envPasscodeConfigured: boolean; passcodeClaimed: boolean }>('/api/v1/auth/status'),

  claimPasscode: async (passcode: string) => {
    const res = await apiFetch<{ token: string }>('/api/v1/auth/claim', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
    setOperatorToken(res.token);
    return res;
  },

  login: async (passcode: string) => {
    const res = await apiFetch<{ token: string }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
    setOperatorToken(res.token);
    return res;
  },

  logout: async () => {
    await apiFetch('/api/v1/auth/logout', { method: 'POST' });
    setOperatorToken(null);
  },

  getSessions: () =>
    apiFetch<{
      sessions: Array<{
        sessionId: string;
        actor: string;
        device: string;
        createdAt: string;
        lastActiveAt: string;
      }>;
    }>('/api/v1/sessions'),

  revokeSession: (sessionId: string) =>
    apiFetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }),

  getSnapshot: () => apiFetch<WorkstationSnapshot>('/api/v1/snapshot'),

  getCandles: (epic: string, resolution: CandleResolution) =>
    apiFetch<{
      epic: string;
      resolution: CandleResolution;
      source: string;
      candles: Candle[];
      error?: string;
    }>(
      `/api/v1/candles?epic=${encodeURIComponent(epic)}&resolution=${encodeURIComponent(resolution)}`
    ),

  getInstrumentDetails: (epic: string) =>
    apiFetch<{ instrument: Instrument; quote: MarketQuote | null }>(
      `/api/v1/instruments/${encodeURIComponent(epic)}/details`
    ),

  searchMarkets: (q: string, category: AssetClass | 'CFD' | 'ALL' = 'ALL') =>
    apiFetch<{
      environment: BrokerEnvironment;
      source: string;
      query: string;
      category: string;
      instruments: Instrument[];
      quotes: Record<string, MarketQuote | undefined>;
      warning?: string;
    }>(
      `/api/v1/markets/search?q=${encodeURIComponent(q)}&category=${encodeURIComponent(category)}`
    ),

  toggleWatchlist: (instrumentId: string) =>
    apiFetch(`/api/v1/instruments/${encodeURIComponent(instrumentId)}/watchlist`, {
      method: 'POST',
    }),

  syncInstruments: (searchTerm?: string, category?: AssetClass | 'CFD' | 'ALL') =>
    apiFetch<{ synced: number; total?: number; source: string }>('/api/v1/instruments/sync', {
      method: 'POST',
      body: JSON.stringify({ searchTerm, category }),
    }),

  switchSubAccount: (environment: BrokerEnvironment, accountId: string) =>
    apiFetch<{ ok: boolean; accountId: string }>('/api/v1/accounts/switch', {
      method: 'POST',
      body: JSON.stringify({ environment, accountId }),
    }),

  getAccountPreferences: () =>
    apiFetch<{ environment: BrokerEnvironment; preferences: BrokerAccountPreferences }>(
      '/api/v1/accounts/preferences'
    ),

  updateAccountPreferences: (payload: {
    hedgingMode?: boolean;
    leverages?: Record<string, number>;
  }) =>
    apiFetch<{ environment: BrokerEnvironment; preferences: BrokerAccountPreferences }>(
      '/api/v1/accounts/preferences',
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),

  saveVaultCredentials: (payload: {
    environment: CapitalEnvironment;
    label: string;
    apiKey: string;
    identifier: string;
    password: string;
  }) =>
    apiFetch('/api/v1/vault/credentials', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  testVaultCredentials: (environment: CapitalEnvironment) =>
    apiFetch<{ verified: boolean; latencyMs: number }>('/api/v1/vault/test', {
      method: 'POST',
      body: JSON.stringify({ environment }),
    }),

  revokeVaultCredentials: (environment: CapitalEnvironment) =>
    apiFetch(`/api/v1/vault/credentials/${environment}`, { method: 'DELETE' }),

  switchEnvironment: (payload: {
    environment: BrokerEnvironment;
    armLive?: boolean;
    confirmPhrase?: string;
  }) =>
    apiFetch('/api/v1/environment', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resetPaperAccount: (balance?: number) =>
    apiFetch<{ ok: boolean; account: BrokerAccount }>('/api/v1/paper/reset', {
      method: 'POST',
      body: JSON.stringify({ balance }),
    }),

  applyPaperCashflow: (payload: { type: 'DEPOSIT' | 'WITHDRAWAL'; amount: number; note?: string }) =>
    apiFetch<{ account: BrokerAccount; record: LedgerTransactionRecord }>('/api/v1/paper/cashflow', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  syncLedger: () =>
    apiFetch<{ ok: boolean; environment: BrokerEnvironment; inserted: number }>('/api/v1/ledger/sync', {
      method: 'POST',
    }),

  evaluateRisk: (req: RiskPreflightRequest) =>
    apiFetch<RiskPreflightResult>('/api/v1/risk/evaluate', {
      method: 'POST',
      body: JSON.stringify(req),
    }),

  fetchPortfolioRisk: () =>
    apiFetch<{ risk: PortfolioRiskMetrics }>('/api/v1/risk/portfolio'),

  submitOrder: (req: RiskPreflightRequest) =>
    apiFetch<{ order: OrderCommand }>('/api/v1/orders', {
      method: 'POST',
      body: JSON.stringify(req),
    }),

  reconcileOrder: (commandId: string) =>
    apiFetch<{ order: OrderCommand }>(`/api/v1/orders/${encodeURIComponent(commandId)}/reconcile`, {
      method: 'POST',
    }),

  reconcileBrokerNow: () =>
    apiFetch<{ ok: boolean; closedPositions: number; changed: boolean }>('/api/v1/oms/reconcile', {
      method: 'POST',
    }),

  cancelOrder: (commandId: string) =>
    apiFetch<{ order: OrderCommand }>(`/api/v1/orders/${encodeURIComponent(commandId)}/cancel`, {
      method: 'POST',
    }),

  closePosition: (positionId: string) =>
    apiFetch<{ position: Position }>(`/api/v1/positions/${encodeURIComponent(positionId)}/close`, {
      method: 'POST',
    }),

  amendPosition: (positionId: string, stopLoss: number | null, takeProfit: number | null) =>
    apiFetch<{ position: Position }>(`/api/v1/positions/${encodeURIComponent(positionId)}`, {
      method: 'PUT',
      body: JSON.stringify({ stopLoss, takeProfit }),
    }),

  partialClosePosition: (
    positionId: string,
    payload: { closeFraction?: number; closeSize?: number; allowFullFallback?: boolean }
  ) =>
    apiFetch<{ position: Position; closedSize: number; closedFull: boolean }>(
      `/api/v1/positions/${encodeURIComponent(positionId)}/partial-close`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  executeActivePositionAction: (
    positionId: string,
    action: Exclude<ActiveTradeAction, 'HOLD'>
  ) =>
    apiFetch<{ decision: ActiveTradeDecision; position: Position }>(
      `/api/v1/positions/${encodeURIComponent(positionId)}/active-action`,
      {
        method: 'POST',
        body: JSON.stringify({ action }),
      }
    ),

  toggleStrategy: (strategyId: string, environment: BrokerEnvironment) =>
    apiFetch(`/api/v1/strategies/${encodeURIComponent(strategyId)}/toggle`, {
      method: 'POST',
      body: JSON.stringify({ environment }),
    }),

  toggleStrategyAutoExecute: (strategyId: string, enabled?: boolean) =>
    apiFetch(`/api/v1/strategies/${encodeURIComponent(strategyId)}/auto-execute`, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),

  updateStrategyParams: (
    strategyId: string,
    parameters: Record<string, number | string | boolean>,
    assignedEpics?: string[],
    resolution?: CandleResolution
  ) =>
    apiFetch<{ strategy: StrategyDefinition }>(
      `/api/v1/strategies/${encodeURIComponent(strategyId)}/parameters`,
      {
        method: 'PUT',
        body: JSON.stringify({ parameters, assignedEpics, resolution }),
      }
    ),

  resetStrategyParams: (strategyId: string) =>
    apiFetch<{ strategy: StrategyDefinition }>(
      `/api/v1/strategies/${encodeURIComponent(strategyId)}/reset`,
      { method: 'POST' }
    ),

  analyzeAtie: (epic: string, resolution: CandleResolution) =>
    apiFetch<AtieAnalysisSnapshot>('/api/v1/ai/analyze', {
      method: 'POST',
      body: JSON.stringify({ epic, resolution }),
    }),

  runIntelligenceCycle: (epic: string, resolution: CandleResolution) =>
    apiFetch<{ cycle: ChiefIntelligenceCycle }>('/api/v1/ai/intelligence-cycle', {
      method: 'POST',
      body: JSON.stringify({ epic, resolution }),
    }),

  proposeAtieOrder: (payload: {
    epic: string;
    direction: OrderDirection;
    size: number;
    stopLoss?: number;
    takeProfit?: number;
  }) =>
    apiFetch<{ preflight: RiskPreflightResult }>('/api/v1/ai/propose-order', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateGeminiBrief: (epic: string, resolution: CandleResolution) =>
    apiFetch<{ brief: string; analysisId: string }>('/api/v1/ai/gemini-brief', {
      method: 'POST',
      body: JSON.stringify({ epic, resolution }),
    }),

  updateAtieConfig: (
    payload: Partial<
      Pick<
        AtieAutonomousConfig,
        | 'enabled'
        | 'autoExecute'
        | 'activeTradeManagementEnabled'
        | 'resolution'
        | 'maxConcurrentPositions'
        | 'cooldownMinutes'
        | 'monitoredEpics'
        | 'automatedEpicsByEnv'
      >
    >
  ) =>
    apiFetch<{ atieConfig: AtieAutonomousConfig }>('/api/v1/ai/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  updateAutomatedUniverse: (environment: BrokerEnvironment, epics: string[]) =>
    apiFetch<{ environment: BrokerEnvironment; epics: string[]; atieConfig: AtieAutonomousConfig }>(
      '/api/v1/ai/universe',
      {
        method: 'PUT',
        body: JSON.stringify({ environment, epics }),
      }
    ),

  getActiveTradeDecisions: () =>
    apiFetch<{ environment: BrokerEnvironment; decisions: ActiveTradeDecision[] }>(
      '/api/v1/ai/active-management'
    ),

  runAtieAutoCycle: () =>
    apiFetch<{ executed: number; evaluated: number; skipped?: string }>('/api/v1/ai/run-cycle', {
      method: 'POST',
    }),

  syncBrokerLeverage: () =>
    apiFetch<{ synced: number; totalEpics: number }>('/api/v1/leverage/sync-broker', {
      method: 'POST',
    }),

  runBacktest: (payload: {
    strategyId: string;
    epic: string;
    resolution: CandleResolution;
    initialCapital?: number;
    riskPerTradePct?: number;
  }) =>
    apiFetch<BacktestResult>('/api/v1/backtests/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  executeSignal: (signalId: string) =>
    apiFetch(`/api/v1/signals/${encodeURIComponent(signalId)}/execute`, { method: 'POST' }),

  dismissSignal: (signalId: string) =>
    apiFetch(`/api/v1/signals/${encodeURIComponent(signalId)}/dismiss`, { method: 'POST' }),

  applyConfig: (payload: {
    scope: ConfigRevisionRecord['scope'];
    environment?: BrokerEnvironment | 'GLOBAL';
    payload: Record<string, unknown>;
    summary?: string;
  }) =>
    apiFetch('/api/v1/config/apply', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  rollbackConfig: (revisionId: string) =>
    apiFetch(`/api/v1/config/rollback/${encodeURIComponent(revisionId)}`, { method: 'POST' }),

  triggerEmergency: (payload: {
    action:
      | 'SUSPEND_ALL'
      | 'RESUME_ALL'
      | 'CANCEL_WORKING_ORDERS'
      | 'CLOSE_ALL_POSITIONS'
      | 'TOGGLE_EPIC_BLOCK'
      | 'TOGGLE_STRATEGY_BLOCK';
    epic?: string;
    strategyId?: string;
    reason?: string;
  }) =>
    apiFetch('/api/v1/emergency', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  ackAllNotifications: () => apiFetch('/api/v1/notifications/ack-all', { method: 'POST' }),

  resolveIncident: (incidentId: string) =>
    apiFetch(`/api/v1/incidents/${encodeURIComponent(incidentId)}/resolve`, { method: 'POST' }),

  createBackup: () => apiFetch('/api/v1/backups', { method: 'POST' }),

  saveWorkspace: (layout: WorkspaceLayout) =>
    apiFetch('/api/v1/workspaces', {
      method: 'POST',
      body: JSON.stringify({ layout }),
    }),

  activateWorkspace: (layoutId: string) =>
    apiFetch(`/api/v1/workspaces/activate/${encodeURIComponent(layoutId)}`, { method: 'POST' }),

  verifyAuditChain: () =>
    apiFetch<{
      valid: boolean;
      checkedCount: number;
      brokenAtAuditId?: string;
      reason?: string;
      totalAuditEntries: number;
      verifiedAt: string;
    }>('/api/v1/audit/verify'),

  updateSupervisionConfig: (cfg: Partial<PositionSupervisionConfig>) =>
    apiFetch<{ config: PositionSupervisionConfig }>('/api/v1/positions/supervision/config', {
      method: 'PUT',
      body: JSON.stringify(cfg),
    }),

  runSupervisionSweep: () =>
    apiFetch<{ evaluatedPositions: number; events: PositionSupervisionEvent[] }>(
      '/api/v1/positions/supervision/run',
      { method: 'POST' }
    ),

  transitionStrategyLifecycle: (
    strategyId: string,
    payload: {
      targetStage: StrategyLifecycleStage;
      reason: string;
      approveLiveByOwner?: boolean;
    }
  ) =>
    apiFetch<{ strategy: StrategyDefinition; auditEntry: StrategyParameterAuditEntry }>(
      `/api/v1/strategies/${encodeURIComponent(strategyId)}/lifecycle`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  setAiProvider: (providerId: string) =>
    apiFetch<{ aiProviderStatus: AIProviderStatus }>('/api/v1/ai/provider', {
      method: 'PUT',
      body: JSON.stringify({ providerId }),
    }),

  getSkills: () =>
    apiFetch<{ skills: SkillProfileSummary[]; runtime: SkillRuntimeState }>('/api/v1/skills'),

  getSkill: (skillId: string) =>
    apiFetch<{ skill: SkillProfileSummary }>(`/api/v1/skills/${encodeURIComponent(skillId)}`),

  saveSkill: (skillId: string, content: string) =>
    apiFetch<{ skill: SkillProfileSummary; skills: SkillProfileSummary[] }>(
      `/api/v1/skills/${encodeURIComponent(skillId)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ content }),
      }
    ),

  selectSkill: (payload: {
    skillId: string;
    targetEpic?: string;
    lotMode?: SkillExecutionMode;
    maxDailyTrades?: number;
    maxSpreadPips?: number;
  }) =>
    apiFetch<{ runtime: SkillRuntimeState }>('/api/v1/skills/select', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toggleSkillBot: (isBotActive: boolean) =>
    apiFetch<{ runtime: SkillRuntimeState }>('/api/v1/skills/toggle', {
      method: 'POST',
      body: JSON.stringify({ isBotActive }),
    }),

  evaluateSkill: (payload: {
    epic?: string;
    resolution?: CandleResolution;
    executeSignal?: boolean;
    preferGemini?: boolean;
  }) =>
    apiFetch<{
      decision: SkillEvaluationDecision;
      firewall: { allowed: boolean; reason: string; approvedSize: number };
      executed: boolean;
      executionError: string | null;
      runtime: SkillRuntimeState;
    }>('/api/v1/skills/evaluate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  demoTopUp: (payload: {
    environment: 'PAPER' | 'DEMO';
    amountUsd: number;
    accountId?: string;
    note?: string;
  }) =>
    apiFetch<{ account: BrokerAccount; batch: GlJournalBatch }>('/api/v1/accounts/demo-topup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  quickCalcPreview: (payload: {
    environment?: BrokerEnvironment;
    epic: string;
    direction: OrderDirection;
    riskMode: 'PCT' | 'CASH';
    riskValue: number;
    entryPrice?: number;
    stopLoss: number;
    takeProfit: number;
  }) =>
    apiFetch<{ preview: QuickCalcPreview }>('/api/v1/risk/quickcalc', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  architectSkillDraft: (payload: {
    prompt: string;
    skillId?: string;
    targetAsset?: string;
    horizon?: 'SCALP' | 'INTRADAY' | 'SWING';
  }) =>
    apiFetch<{ skillId: string; content: string; usedGemini: boolean }>('/api/v1/skills/architect', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  setSkillAutonomy: (skillId: string, autonomyMode: SkillAutonomyMode) =>
    apiFetch<{ skill: SkillProfileSummary; skills: SkillProfileSummary[] }>(
      '/api/v1/skills/autonomy',
      {
        method: 'POST',
        body: JSON.stringify({ skillId, autonomyMode }),
      }
    ),

  setConflictPolicy: (conflictPolicy: ConflictResolutionPolicy) =>
    apiFetch<{ runtime: SkillRuntimeState }>('/api/v1/skills/conflict-policy', {
      method: 'POST',
      body: JSON.stringify({ conflictPolicy }),
    }),

  setLaserFocus: (enabled: boolean, epic?: string) =>
    apiFetch<{ runtime: SkillRuntimeState }>('/api/v1/skills/laser-focus', {
      method: 'POST',
      body: JSON.stringify({ enabled, epic }),
    }),

  resolveCoPilotProposal: (
    proposalId: string,
    decision: 'APPROVE' | 'APPROVE_HALF' | 'DISMISS'
  ) =>
    apiFetch<{ proposal: CoPilotProposal; executed: boolean; error: string | null }>(
      `/api/v1/copilot/${encodeURIComponent(proposalId)}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify({ decision }),
      }
    ),

  sendTelegramCommand: (command: string) =>
    apiFetch<{ ok: boolean; reply: string }>('/api/v1/telegram/command', {
      method: 'POST',
      body: JSON.stringify({ command }),
    }),

  getTrialBalance: () =>
    apiFetch<{
      trialBalance: TrialBalanceRow[];
      integrity: {
        balanced: boolean;
        totalDebitScaled: number;
        totalCreditScaled: number;
        unbalancedBatchIds: string[];
      };
      batches: GlJournalBatch[];
    }>('/api/v1/ledger/trial-balance'),

  getDossiers: () => apiFetch<{ dossiers: TradeDossier[] }>('/api/v1/dossiers'),

  toggleReferenceFeeds: (enabled: boolean) =>
    apiFetch<{ enabled: boolean; quotes: ReferenceFeedQuote[] }>('/api/v1/reference-feeds/toggle', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),

  refreshReferenceFeeds: () =>
    apiFetch<{ enabled: boolean; quotes: ReferenceFeedQuote[] }>('/api/v1/reference-feeds/refresh', {
      method: 'POST',
    }),
};

export function playAudioCue(
  kind: AudioCueKind,
  volumePct = 65
): void {
  playHarmonicCue(kind, volumePct);
}
