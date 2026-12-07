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
  Instrument,
  MarketQuote,
  OrderCommand,
  OrderDirection,
  PortfolioRiskMetrics,
  Position,
  PositionSupervisionConfig,
  PositionSupervisionEvent,
  RiskPreflightRequest,
  RiskPreflightResult,
  StrategyDefinition,
  StrategyLifecycleStage,
  StrategyParameterAuditEntry,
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
      >
    >
  ) =>
    apiFetch<{ atieConfig: AtieAutonomousConfig }>('/api/v1/ai/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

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
};

export function playAudioCue(
  kind: 'INFO' | 'FILL' | 'ALERT' | 'CRITICAL',
  volumePct = 65
): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const vol = Math.min(1, Math.max(0.02, volumePct / 100)) * 0.14;
    gain.gain.setValueAtTime(vol, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
    osc.type = kind === 'CRITICAL' ? 'sawtooth' : 'sine';
    osc.frequency.setValueAtTime(
      kind === 'FILL' ? 740 : kind === 'CRITICAL' ? 320 : kind === 'ALERT' ? 520 : 620,
      ctx.currentTime
    );
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
  } catch {
    // Ignore audio context block before user gesture
  }
}
