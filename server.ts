import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { defaultAiRegistry, GeminiApiError } from './server/aiProvider.ts';
import {
  computeStrategyHealth,
  runAtieAnalysis,
  runChiefIntelligenceCycle,
} from './server/atieEngine.ts';
import { CapitalComAdapter, defaultLeverageForAssetClass } from './server/capitalAdapter.ts';
import { computeTrialBalance, verifyLedgerIntegrity } from './server/doubleEntryLedger.ts';
import { ExecutionOrchestrator } from './server/executionOrchestrator.ts';
import { MarketFeedStore } from './server/marketFeed.ts';
import { PaperExecutionAdapter } from './server/paperAdapter.ts';
import { computePortfolioPerformanceSummary } from './server/performanceLedger.ts';
import { PositionSupervisionEngine } from './server/positionManager.ts';
import { ReferenceFeedService } from './server/referenceFeeds.ts';
import { RiskAndOmsEngine } from './server/riskAndOms.ts';
import {
  createRateLimiter,
  extractBearerToken,
  hashPasscode,
  PersistentSessionManager,
  verifyAuditChain,
  verifyPasscode,
} from './server/security.ts';
import { architectSkillDraft } from './server/skillRepository.ts';
import { SkillRuntimeEngine } from './server/skillRuntime.ts';
import { StateStore } from './server/store.ts';
import { TelegramNotifier } from './server/telegramNotifier.ts';
import {
  createDefaultQualification,
  evaluateLiveSignal,
  evaluateStrategyCompatibility,
  runDeterministicBacktest,
  transitionStrategyLifecycle,
  validateAndClampStrategyParameters,
} from './server/strategies.ts';
import type {
  AssetClass,
  BrokerEnvironment,
  CandleResolution,
  CapitalEnvironment,
  ConfigRevisionRecord,
  Instrument,
  MarketQuote,
  PersistedSessionRecord,
  WorkstationSnapshot,
} from './server/types.ts';
import {
  activePositionActionSchema,
  aiProposeOrderSchema,
  amendPositionSchema,
  atieAnalyzeSchema,
  atieConfigUpdateSchema,
  authPasscodeSchema,
  automatedUniverseSchema,
  backtestRunSchema,
  closePositionSchema,
  conflictPolicySchema,
  coPilotResolveSchema,
  demoTopUpSchema,
  emergencyActionSchema,
  environmentSwitchSchema,
  laserFocusSchema,
  paperCashflowSchema,
  parseRequestBody,
  partialCloseSchema,
  positionSupervisionConfigSchema,
  quickCalcSchema,
  referenceFeedToggleSchema,
  riskPreflightSchema,
  skillArchitectSchema,
  skillAutonomySchema,
  skillEvaluateSchema,
  skillSaveSchema,
  skillSelectSchema,
  skillToggleSchema,
  strategyLifecycleTransitionSchema,
  strategyToggleSchema,
  submitOrderSchema,
  telegramCommandSchema,
  vaultCredentialsSchema,
} from './server/validation.ts';

dotenv.config();

const PORT = 3000;

const store = new StateStore();
const sessionManager = new PersistentSessionManager({
  getSessions: () => store.state.activeSessions ?? [],
  setSessions: (next) => {
    store.state.activeSessions = next;
  },
});
const marketFeed = new MarketFeedStore();
const capitalAdapter = new CapitalComAdapter();
const paperAdapter = new PaperExecutionAdapter(store, marketFeed);
const riskOms = new RiskAndOmsEngine(store, marketFeed, capitalAdapter, paperAdapter);
const executionOrchestrator = new ExecutionOrchestrator(store, riskOms);
const positionSupervision = new PositionSupervisionEngine(store, marketFeed, riskOms);
const telegramNotifier = new TelegramNotifier();
const skillRuntime = new SkillRuntimeEngine(
  store,
  marketFeed,
  riskOms,
  executionOrchestrator,
  undefined,
  telegramNotifier
);
const aiRegistry = defaultAiRegistry;
const referenceFeeds = new ReferenceFeedService(marketFeed);
skillRuntime.setReferenceFeedProvider(() => referenceFeeds.getQuotes());

function mergeBrokerInstruments(incoming: Instrument[]): void {
  const cfdIncoming = incoming.filter(
    (i) => i.contractType === 'CFD' || i.contractType === 'ROLLING_CASH' || i.contractType === 'DATED_CFD'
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
      const incomingIsAuthoritativeDetail = inst.eligibilityReason.startsWith('Verified dealing rules');
      const existingIsAuthoritativeDetail = existing.eligibilityReason.startsWith('Verified dealing rules');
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
      const bars = marketFeed.getCandles(env, inst.brokerEpic, strat.resolution, 300_000)?.length ?? 0;
      list.push(
        evaluateStrategyCompatibility(strat, inst, env, bars, quotes[inst.brokerEpic])
      );
    }
  }
  return list;
}

function buildSnapshot(): WorkstationSnapshot {
  riskOms.refreshAccountMarkToMarket();
  const state = store.state;
  const nowIso = new Date().toISOString();
  const activeEnv = state.activeEnvironment;
  const demoConnected = capitalAdapter.hasActiveSession('DEMO');
  const liveConnected = capitalAdapter.hasActiveSession('LIVE');
  const activeQuotes = marketFeed.getAllQuotes(activeEnv);
  const quoteCount = Object.keys(activeQuotes).length;
  const streamLive =
    activeEnv === 'PAPER'
      ? capitalAdapter.isStreamConnected('DEMO')
      : capitalAdapter.isStreamConnected(activeEnv);
  const liveArmed = Boolean(state.accounts.find((a) => a.environment === 'LIVE')?.liveArmed);

  return {
    authRequired: true,
    passcodeClaimed: Boolean(process.env.ATHEER_ADMIN_PASSCODE || state.operatorPasscodeHash),
    activeEnvironment: activeEnv,
    activeMode: state.activeMode,
    accounts: state.accounts,
    brokerPreferences: {
      DEMO: capitalAdapter.getCachedPreferences('DEMO'),
      LIVE: capitalAdapter.getCachedPreferences('LIVE'),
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
    ledgerTransactions: state.ledgerTransactions ?? [],
    performanceSummaries: {
      PAPER: computePortfolioPerformanceSummary(state, 'PAPER', nowIso),
      DEMO: computePortfolioPerformanceSummary(state, 'DEMO', nowIso),
      LIVE: computePortfolioPerformanceSummary(state, 'LIVE', nowIso),
    },
    outboxCommands: state.outboxCommands ?? [],
    portfolioRisk: riskOms.computePortfolioRiskMetrics(activeEnv),
    intelligenceCycle: state.lastIntelligenceCycle ?? null,
    skills: skillRuntime.listSkills(),
    skillRuntime: skillRuntime.getRuntimeState(),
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
    syntheticFlow: marketFeed.getAllSyntheticFlow(activeEnv),
    referenceFeeds: referenceFeeds.getQuotes(),
    glBatches: state.glBatches ?? [],
    trialBalance: computeTrialBalance(state.glBatches ?? []),
    ledgerIntegral: verifyLedgerIntegrity(state.glBatches ?? []).balanced,
    tradeDossiers: state.tradeDossiers ?? [],
    coPilotProposals: state.coPilotProposals ?? [],
    telegramStatus: telegramNotifier.getStatus(),
    aiProviderStatus: aiRegistry.getStatus(),
    serviceHealth: [
      {
        service: 'Backend API & Realtime Gateway',
        status: 'HEALTHY',
        latencyMs: 3,
        detail: 'Express + WebSocket active on port 3000',
        lastCheckedAt: nowIso,
      },
      {
        service: 'Paper Simulation Ledger',
        status: 'HEALTHY',
        latencyMs: 1,
        detail: `Isolated local $100k paper ledger (${
          demoConnected ? 'fed by live Capital.com Demo quotes' : 'awaiting live quote feed'
        })`,
        lastCheckedAt: nowIso,
      },
      {
        service: 'Capital.com Demo Adapter',
        status: demoConnected ? 'HEALTHY' : 'DEGRADED',
        latencyMs: demoConnected ? 45 : null,
        detail: demoConnected
          ? `Connected to demo-api-capital.backend-capital.com (${
              capitalAdapter.isStreamConnected('DEMO') ? 'WebSocket streaming' : 'REST authenticated'
            })`
          : 'Awaiting Capital.com Demo credentials in API Vault',
        lastCheckedAt: nowIso,
      },
      {
        service: 'Capital.com Live Adapter',
        status: !liveConnected ? 'DEGRADED' : liveArmed ? 'HEALTHY' : 'DISARMED',
        latencyMs: liveConnected ? 48 : null,
        detail: liveConnected
          ? `Connected to api-capital.backend-capital.com · ${liveArmed ? 'ARMED' : 'DISARMED'}`
          : 'Disconnected · Awaiting Live credentials in API Vault',
        lastCheckedAt: nowIso,
      },
      {
        service: 'Capital.com Market Feed',
        status: quoteCount > 0 ? 'HEALTHY' : 'DEGRADED',
        latencyMs: streamLive ? 12 : null,
        detail:
          quoteCount > 0
            ? `${quoteCount} real broker quotes (${streamLive ? 'WS Live' : 'REST Polled'})`
            : `No quotes ingested for ${activeEnv} — connect Capital.com session`,
        lastCheckedAt: nowIso,
      },
      {
        service: 'Central Risk Authority',
        status: state.emergency.globalNewEntriesBlocked ? 'DEGRADED' : 'HEALTHY',
        latencyMs: 4,
        detail: state.emergency.globalNewEntriesBlocked
          ? 'Global entry halt active'
          : `Policy rev ${state.riskPolicy[activeEnv].revision} enforcing`,
        lastCheckedAt: nowIso,
      },
      {
        service: 'OMS & Outbox Recovery',
        status: state.orders.some((o) => o.state === 'UNKNOWN') ? 'DEGRADED' : 'HEALTHY',
        latencyMs: 5,
        detail: state.orders.some((o) => o.state === 'UNKNOWN')
          ? 'UNKNOWN order awaiting read-only /confirms reconciliation'
          : 'All orders & outbox commands reconciled',
        lastCheckedAt: nowIso,
      },
      {
        service: 'Strategy Runtime',
        status:
          (activeEnv === 'PAPER' || capitalAdapter.hasActiveSession(activeEnv)) &&
          state.riskPolicy[activeEnv].allowAutomatedTrading
            ? 'HEALTHY'
            : 'DISARMED',
        latencyMs: 8,
        detail: `${
          state.strategies.filter((s) => s.armedEnvironments.includes(activeEnv)).length
        } strategies armed in ${activeEnv}`,
        lastCheckedAt: nowIso,
      },
    ],
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  await riskOms.recoverPendingCommands();

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    handleProtocols: (protocols) => {
      if (protocols.has('atheer-auth')) return 'atheer-auth';
      for (const proto of protocols) {
        if (proto.startsWith('atheer-token.')) return proto;
      }
      return false;
    },
  });

  function broadcast(payload: unknown): void {
    const serialized = JSON.stringify(payload);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    }
  }

  referenceFeeds.start(30_000);
  telegramNotifier.registerCommandHandlers({
    getStatusSummary: () => {
      const env = store.state.activeEnvironment;
      const acc = store.state.accounts.find((a) => a.environment === env);
      const openPos = store.state.positions.filter(
        (p) => p.environment === env && p.status === 'OPEN'
      );
      const rt = skillRuntime.getRuntimeState();
      const integrity = verifyLedgerIntegrity(store.state.glBatches ?? []).balanced;
      return [
        `<b>ATHEER PRO [${env}] — LIVE STATUS</b>`,
        `Equity: <b>$${(acc?.equity ?? 0).toFixed(2)}</b> · Cash: $${(acc?.balance ?? 0).toFixed(2)}`,
        `Open Positions: <b>${openPos.length}</b> · Daily Pips: <b>${rt.dailyPipsCollected >= 0 ? '+' : ''}${rt.dailyPipsCollected.toFixed(1)}</b>`,
        `Active Skill: <code>${rt.activeSkillId}</code> (${rt.targetEpic}) · Bot: <b>${rt.isBotActive ? 'RUNNING' : 'PAUSED'}</b>`,
        `GL Double-Entry Integrity: <b>${integrity ? 'BALANCED (10^8)' : 'REVIEW'}</b>`,
      ].join('\n');
    },
    pauseAllAutomation: async (actor: string) => {
      skillRuntime.setBotActive(false, actor);
      store.state.atieConfig.enabled = false;
      store.state.atieConfig.autoExecute = false;
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      return `Automation PAUSED by ${actor}. All skill & ATIE loops disarmed.`;
    },
    flattenAllPositions: async (actor: string) => {
      const env = store.state.activeEnvironment;
      const open = store.state.positions.filter((p) => p.environment === env && p.status === 'OPEN');
      let closedCount = 0;
      for (const p of open) {
        try {
          await riskOms.closePosition(p.positionId, actor);
          closedCount += 1;
        } catch {
          // Continue flattening remaining exposure
        }
      }
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      return `Emergency flatten executed by ${actor}: closed ${closedCount}/${open.length} open position(s) in ${env}.`;
    },
    topUpDemoAccount: async (amount: number, actor: string) => {
      const env = store.state.activeEnvironment === 'PAPER' ? 'PAPER' : 'DEMO';
      const { account, batch } = riskOms.postDemoTopUp({
        environment: env,
        amountUsd: amount,
        actor,
      });
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      return `Credited +$${amount.toFixed(2)} to ${account.accountName} (GL Batch ${batch.batchId}, Equity $${account.equity.toFixed(2)}).`;
    },
    resolveCoPilotProposal: async (proposalId, decision, actor) => {
      const mapped = decision === 'HALF' ? 'APPROVE_HALF' : decision;
      const res = await skillRuntime.resolveCoPilotProposal(proposalId, mapped, actor);
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      if (res.executed) {
        return `Co-Pilot proposal ${proposalId} (${mapped}) executed successfully.`;
      }
      return res.error
        ? `Co-Pilot proposal ${proposalId}: ${res.error}`
        : `Co-Pilot proposal ${proposalId} updated to ${res.proposal.status}.`;
    },
  });

  wss.on('connection', (ws, req) => {
    const protocolHeader = req.headers['sec-websocket-protocol'];
    let protoToken: string | undefined;
    if (typeof protocolHeader === 'string') {
      const parts = protocolHeader.split(',').map((p) => p.trim()).filter(Boolean);
      const authIdx = parts.indexOf('atheer-auth');
      if (authIdx >= 0 && parts[authIdx + 1]) {
        protoToken = parts[authIdx + 1];
      } else {
        const legacyProto = parts.find((p) => p.startsWith('atheer-token.'));
        if (legacyProto) {
          protoToken = legacyProto.slice('atheer-token.'.length);
        }
      }
    }
    const session = sessionManager.verifyToken(protoToken);
    if (!session) {
      ws.close(4001, 'Operator authentication required via Sec-WebSocket-Protocol');
      return;
    }
    ws.send(
      JSON.stringify({
        type: 'CONNECTED',
        actor: session.actor,
        timestamp: new Date().toISOString(),
      })
    );
  });

  const reauthInFlight: Partial<Record<CapitalEnvironment, Promise<boolean>>> = {};
  capitalAdapter.setReauthHandler(async (environment) => {
    if (environment === 'PAPER') return false;
    const creds = store.loadCredentials(environment);
    if (!creds) return false;
    if (!reauthInFlight[environment]) {
      reauthInFlight[environment] = capitalAdapter
        .authenticate(environment, creds)
        .then(() => {
          store.state.vaultStatus[environment].sessionActive = true;
          store.state.vaultStatus[environment].lastError = null;
          store.state.diagnostics.unshift({
            id: `diag-${Date.now()}`,
            timestamp: new Date().toISOString(),
            environment,
            channel: 'REST',
            event: `Auto-renewed Capital.com ${environment} session token`,
            status: 'CONNECTED',
            latencyMs: 0,
          });
          if (store.state.diagnostics.length > 100) store.state.diagnostics.length = 100;
          return true;
        })
        .catch(() => {
          store.state.vaultStatus[environment].sessionActive = false;
          return false;
        })
        .finally(() => {
          delete reauthInFlight[environment];
        });
    }
    return reauthInFlight[environment]!;
  });

  capitalAdapter.setStreamEventHandler((environment, status, event) => {
    store.state.diagnostics.unshift({
      id: `diag-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      timestamp: new Date().toISOString(),
      environment,
      channel: 'WEBSOCKET',
      event,
      status,
      latencyMs: 0,
    });
    if (store.state.diagnostics.length > 100) store.state.diagnostics.length = 100;
    broadcast({ type: 'SNAPSHOT_UPDATED' });
  });

  function startCapitalStream(environment: CapitalEnvironment): string[] {
    const activeOrderEpics = store.state.orders
      .filter((o) => o.environment === environment && o.state === 'CONFIRMED')
      .map((o) => o.brokerEpic);
    const openPosEpics = store.state.positions
      .filter((p) => p.environment === environment && p.status === 'OPEN')
      .map((p) => p.brokerEpic);
    const strategyEpics = store.state.strategies.flatMap((s) => s.assignedEpics);
    const watchlistEpics = store.state.instruments
      .filter((i) => i.inWatchlist)
      .map((i) => i.brokerEpic);

    const classes: AssetClass[] = [
      'COMMODITY',
      'CURRENCY',
      'INDEX',
      'CRYPTO',
      'EQUITY',
      'BOND',
      'INTEREST_RATE',
      'ETF',
    ];
    const balancedEpics: string[] = [];
    for (let round = 0; round < 5; round++) {
      for (const cls of classes) {
        const list = store.state.instruments.filter((i) => i.assetClass === cls);
        if (list[round]) balancedEpics.push(list[round].brokerEpic);
      }
    }

    const epics = Array.from(
      new Set([
        ...watchlistEpics,
        ...openPosEpics,
        ...activeOrderEpics,
        ...strategyEpics,
        ...balancedEpics,
        ...store.state.instruments.map((i) => i.brokerEpic),
      ])
    ).slice(0, 120);
    if (epics.length === 0) return [];

    capitalAdapter.connectStreaming(environment, epics, (tick) => {
      const inst = store.state.instruments.find((i) => i.brokerEpic === tick.brokerEpic);
      const updated = marketFeed.applyStreamingTick(
        environment,
        inst?.instrumentId ?? `cap-${tick.brokerEpic.toLowerCase()}`,
        tick
      );
      if (!updated) return;

      if (environment === 'DEMO') {
        const paperTick: MarketQuote = { ...updated, source: 'PAPER_SIM' };
        marketFeed.upsertQuote('PAPER', paperTick);
        paperAdapter.evaluateTick(paperTick);
      }

      if (
        store.state.activeEnvironment === environment ||
        (environment === 'DEMO' && store.state.activeEnvironment === 'PAPER')
      ) {
        riskOms.refreshAccountMarkToMarket();
        positionSupervision
          .evaluatePositionTick(store.state.activeEnvironment, tick.brokerEpic)
          .catch(() => {});
        skillRuntime
          .monitorPingPongTick(store.state.activeEnvironment, tick.brokerEpic)
          .catch(() => {});
        broadcast({
          type: 'TICK',
          quotes: [updated],
          accounts: store.state.accounts,
          positions: store.state.positions.filter((p) => p.status === 'OPEN'),
          timestamp: tick.timestamp,
        });
      }
    });

    return epics;
  }

  async function hydrateCapitalSession(
    environment: CapitalEnvironment,
    explicitCreds?: { apiKey: string; identifier: string; password: string }
  ): Promise<{ latencyMs: number; epicsCount: number }> {
    const creds = explicitCreds ?? store.loadCredentials(environment);
    if (!creds) {
      throw new Error(`No credentials staged for Capital.com ${environment}`);
    }

    const authRes = await capitalAdapter.authenticate(environment, creds);
    const vault = store.state.vaultStatus[environment];
    vault.hasCredentials = true;
    vault.sessionActive = true;
    vault.lastTestedAt = new Date().toISOString();
    vault.lastError = null;
    vault.capabilities = {
      readAccount: 'ENABLED',
      readMarketData: 'ENABLED',
      createOrder: 'ENABLED',
      amendCancel: 'ENABLED',
      readDealsPositions: 'ENABLED',
    };

    // Hydrate Capital.com account leverage & hedging preferences before fetching instruments
    try {
      await capitalAdapter.fetchAccountPreferences(environment);
    } catch {
      // Non-fatal; asset-class defaults match Capital.com 200:1 / 20:1 schedule
    }

    const { instruments, quotes } = await capitalAdapter.fetchMarkets(environment);
    mergeBrokerInstruments(instruments);
    for (const q of quotes) {
      marketFeed.upsertQuote(environment, q);
      if (environment === 'DEMO') {
        marketFeed.upsertQuote('PAPER', { ...q, source: 'PAPER_SIM' });
      }
    }

    const missingQuoteEpics = store.state.instruments
      .filter((i) => !marketFeed.getQuote(environment, i.brokerEpic))
      .map((i) => i.brokerEpic)
      .slice(0, 80);
    if (missingQuoteEpics.length > 0) {
      try {
        const extra = await capitalAdapter.fetchMarkets(environment, undefined, missingQuoteEpics);
        mergeBrokerInstruments(extra.instruments);
        for (const q of extra.quotes) {
          marketFeed.upsertQuote(environment, q);
          if (environment === 'DEMO') {
            marketFeed.upsertQuote('PAPER', { ...q, source: 'PAPER_SIM' });
          }
        }
      } catch {
        // Ignore partial batch quote fill errors
      }
    }

    // Hydrate authoritative /markets/{epic} dealing rules (exact broker leverage & margin) for core & watchlist epics
    const detailSeedEpics = Array.from(
      new Set([
        'GOLD',
        'BTCUSD',
        'EURUSD',
        'US500',
        'OIL_CRUDE',
        'AAPL',
        ...store.state.instruments.filter((i) => i.inWatchlist).map((i) => i.brokerEpic),
        ...store.state.strategies.flatMap((s) => s.assignedEpics),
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
            if (environment === 'DEMO') {
              marketFeed.upsertQuote('PAPER', { ...detail.quote, source: 'PAPER_SIM' });
            }
          }
        })
      );
    }

    const prevSelectedId = store.state.accounts.find((a) => a.environment === environment)?.accountId;
    const preferredAccountId =
      prevSelectedId && authRes.accounts.some((sa) => sa.accountId === prevSelectedId)
        ? prevSelectedId
        : authRes.currentAccountId ?? undefined;

    if (preferredAccountId && capitalAdapter.getCurrentAccountId(environment) !== preferredAccountId) {
      try {
        await capitalAdapter.switchSubAccount(environment, preferredAccountId);
      } catch {
        // Fallback to broker default if sub-account switch fails
      }
    }

    await riskOms.reconcileBrokerState(environment, {
      fullSubAccountSweep: true,
      preferredAccountId,
    });
    const subscribedEpics = startCapitalStream(environment);

    store.state.diagnostics.unshift({
      id: `diag-${Date.now()}`,
      timestamp: new Date().toISOString(),
      environment,
      channel: 'REST',
      event: `Capital.com ${environment} authenticated, synced ${authRes.accounts.length} account(s) & ${instruments.length} markets (${subscribedEpics.length} WS streams)`,
      status: 'CONNECTED',
      latencyMs: authRes.latencyMs,
    });
    if (store.state.diagnostics.length > 100) {
      store.state.diagnostics.length = 100;
    }

    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    return { latencyMs: authRes.latencyMs, epicsCount: subscribedEpics.length };
  }

  // Rate limiters on authentication, risk/order execution, and AI analysis
  app.use(
    '/api/v1/auth/',
    createRateLimiter({ windowMs: 60_000, maxRequests: 30, bucketPrefix: 'auth' })
  );
  app.use(
    '/api/v1/risk/',
    createRateLimiter({ windowMs: 60_000, maxRequests: 80, bucketPrefix: 'risk' })
  );
  app.use(
    '/api/v1/orders',
    createRateLimiter({ windowMs: 60_000, maxRequests: 60, bucketPrefix: 'orders' })
  );
  app.use(
    '/api/v1/ai/',
    createRateLimiter({ windowMs: 60_000, maxRequests: 60, bucketPrefix: 'ai' })
  );

  // Require operator Bearer session on protected endpoints
  function requireOperatorAuth(req: Request, res: Response, next: NextFunction): void {
    const token = extractBearerToken(req);
    const session = sessionManager.verifyToken(token);
    if (!session) {
      res.status(401).json({
        error: 'Operator authentication required to access trading workstation endpoints',
        code: 'OPERATOR_AUTH_REQUIRED',
      });
      return;
    }
    (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession = session;
    next();
  }

  app.get('/api/v1/health', (_req, res) => {
    res.json({
      status: 'OK',
      service: 'ATHEER Trading Pro Control Plane',
      timestamp: new Date().toISOString(),
    });
  });

  // --- Auth Routes ---
  app.get('/api/v1/auth/status', (_req, res) => {
    const envConfigured = Boolean(process.env.ATHEER_ADMIN_PASSCODE);
    res.json({
      envPasscodeConfigured: envConfigured,
      passcodeClaimed: Boolean(envConfigured || store.state.operatorPasscodeHash),
    });
  });

  app.post('/api/v1/auth/claim', (req, res) => {
    if (process.env.ATHEER_ADMIN_PASSCODE || store.state.operatorPasscodeHash) {
      res.status(409).json({ error: 'Operator passcode already configured' });
      return;
    }
    const parsed = parseRequestBody(authPasscodeSchema, req, res);
    if (!parsed) return;
    store.state.operatorPasscodeHash = hashPasscode(parsed.passcode);
    const { token, session } = sessionManager.issueSession({
      actor: store.state.preferences.displayName || 'Project Owner',
      role: 'OWNER',
      device: req.headers['user-agent']?.slice(0, 60) || 'Workstation Browser',
    });
    store.appendAudit({
      actor: session.actor,
      domain: 'AUTH',
      environment: 'GLOBAL',
      action: 'OPERATOR_PASSCODE_CLAIMED',
      correlationId: session.sessionId,
      summary: 'Initial operator passcode claimed and persistent session issued',
    });
    store.save();
    res.json({ token, session });
  });

  app.post('/api/v1/auth/login', (req, res) => {
    const parsed = parseRequestBody(authPasscodeSchema, req, res);
    if (!parsed) return;
    const envPasscode = process.env.ATHEER_ADMIN_PASSCODE;
    let valid = false;
    if (envPasscode) {
      const a = Buffer.from(parsed.passcode);
      const b = Buffer.from(envPasscode);
      valid = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else if (store.state.operatorPasscodeHash) {
      valid = verifyPasscode(parsed.passcode, store.state.operatorPasscodeHash);
    }
    if (!valid) {
      res.status(401).json({ error: 'Invalid operator passcode' });
      return;
    }
    const { token, session } = sessionManager.issueSession({
      actor: store.state.preferences.displayName || 'Project Owner',
      role: 'OWNER',
      device: req.headers['user-agent']?.slice(0, 60) || 'Workstation Browser',
    });
    store.appendAudit({
      actor: session.actor,
      domain: 'AUTH',
      environment: 'GLOBAL',
      action: 'OPERATOR_LOGIN',
      correlationId: session.sessionId,
      summary: 'Operator authenticated to workstation control plane',
    });
    store.save();
    res.json({ token, session });
  });

  app.post('/api/v1/auth/logout', requireOperatorAuth, (req, res) => {
    const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
    if (sess) {
      sessionManager.revokeSession(sess.sessionId);
      store.save();
    }
    res.json({ ok: true });
  });

  app.get('/api/v1/sessions', requireOperatorAuth, (_req, res) => {
    res.json({ sessions: sessionManager.listActiveSessions() });
  });

  app.delete('/api/v1/sessions/:sessionId', requireOperatorAuth, (req, res) => {
    sessionManager.revokeSession(String(req.params.sessionId));
    store.save();
    res.json({ ok: true });
  });

  // --- Protected Read Queries ---
  app.get('/api/v1/snapshot', requireOperatorAuth, (_req, res) => {
    res.json(buildSnapshot());
  });

  app.get('/api/v1/candles', requireOperatorAuth, async (req, res) => {
    const epic = String(req.query.epic || store.state.instruments[0]?.brokerEpic || '');
    const resolution = String(req.query.resolution || 'MINUTE_15') as CandleResolution;
    const activeEnv = store.state.activeEnvironment;
    const feedEnv: CapitalEnvironment = activeEnv === 'LIVE' ? 'LIVE' : 'DEMO';

    if (!epic || !capitalAdapter.hasActiveSession(feedEnv)) {
      res.json({
        epic,
        resolution,
        source: 'DISCONNECTED',
        candles: [],
        error: `Authenticate Capital.com ${feedEnv} credentials in API Vault to stream real market bars.`,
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
      if (activeEnv === 'PAPER') {
        marketFeed.setCandles('PAPER', epic, resolution, candles);
      }
      const latestBar = candles[candles.length - 1];
      const existingQ = marketFeed.getQuote(activeEnv, epic);
      if (latestBar && existingQ && latestBar.lastTradedVolume !== null) {
        marketFeed.upsertQuote(activeEnv, {
          ...existingQ,
          lastTradedVolume: latestBar.lastTradedVolume,
        });
      }
      res.json({ epic, resolution, source: store.state.activeMode, candles });
    } catch (err) {
      const fallbackCache = marketFeed.getCandles(feedEnv, epic, resolution, 120_000);
      if (fallbackCache && fallbackCache.length > 0) {
        res.json({ epic, resolution, source: store.state.activeMode, candles: fallbackCache });
        return;
      }
      res.json({
        epic,
        resolution,
        source: 'DISCONNECTED',
        candles: [],
        error: err instanceof Error ? err.message : 'Unable to fetch Capital.com market history',
      });
    }
  });

  app.get('/api/v1/markets/search', requireOperatorAuth, async (req, res) => {
    const env = store.state.activeEnvironment;
    const feedEnv: CapitalEnvironment = env === 'LIVE' ? 'LIVE' : 'DEMO';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const categoryRaw = typeof req.query.category === 'string' ? req.query.category.trim().toUpperCase() : 'ALL';
    const validCategories = new Set([
      'ALL',
      'CFD',
      'COMMODITY',
      'INDEX',
      'CURRENCY',
      'CRYPTO',
      'EQUITY',
      'ETF',
      'BOND',
      'INTEREST_RATE',
    ]);
    const category = (validCategories.has(categoryRaw) ? categoryRaw : 'ALL') as AssetClass | 'CFD' | 'ALL';

    const localMatches = store.state.instruments.filter((inst) => {
      if (category !== 'ALL' && category !== 'CFD' && inst.assetClass !== category) return false;
      if (!q) return true;
      const needle = q.toLowerCase();
      return (
        inst.brokerEpic.toLowerCase().includes(needle) ||
        inst.normalizedSymbol.toLowerCase().includes(needle) ||
        inst.displayName.toLowerCase().includes(needle) ||
        inst.underlyingKind.toLowerCase().includes(needle) ||
        inst.assetClass.toLowerCase().includes(needle)
      );
    });

    if (!capitalAdapter.hasActiveSession(feedEnv)) {
      const quoteMap: Record<string, ReturnType<typeof marketFeed.getQuote>> = {};
      for (const inst of localMatches.slice(0, 120)) {
        quoteMap[inst.brokerEpic] = marketFeed.getQuote(env, inst.brokerEpic);
      }
      res.json({
        environment: env,
        source: 'CACHED',
        query: q,
        category,
        instruments: localMatches.slice(0, 120),
        quotes: quoteMap,
      });
      return;
    }

    try {
      const shouldQueryBroker = q.length > 0 || category !== 'ALL' || localMatches.length < 25;
      let brokerInstruments: Instrument[] = [];
      if (shouldQueryBroker) {
        const fetched = await capitalAdapter.fetchMarkets(
          feedEnv,
          q || undefined,
          undefined,
          category
        );
        mergeBrokerInstruments(fetched.instruments);
        for (const quote of fetched.quotes) {
          marketFeed.upsertQuote(feedEnv, quote);
          if (env === 'PAPER') {
            marketFeed.upsertQuote('PAPER', { ...quote, source: 'PAPER_SIM' });
          }
        }
        brokerInstruments = fetched.instruments;
      }

      const mergedMap = new Map<string, Instrument>();
      for (const inst of brokerInstruments) {
        if (category === 'ALL' || category === 'CFD' || inst.assetClass === category) {
          mergedMap.set(inst.brokerEpic, inst);
        }
      }
      for (const inst of localMatches) {
        if (!mergedMap.has(inst.brokerEpic)) {
          mergedMap.set(inst.brokerEpic, inst);
        }
      }
      const results = Array.from(mergedMap.values()).slice(0, 150);
      const quoteMap: Record<string, ReturnType<typeof marketFeed.getQuote>> = {};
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
        quotes: quoteMap,
      });
    } catch (err) {
      const quoteMap: Record<string, ReturnType<typeof marketFeed.getQuote>> = {};
      for (const inst of localMatches.slice(0, 120)) {
        quoteMap[inst.brokerEpic] = marketFeed.getQuote(env, inst.brokerEpic);
      }
      res.json({
        environment: env,
        source: 'CACHED_FALLBACK',
        query: q,
        category,
        instruments: localMatches.slice(0, 120),
        quotes: quoteMap,
        warning: err instanceof Error ? err.message : 'Live Capital.com search temporarily unavailable',
      });
    }
  });

  app.get('/api/v1/instruments/:epic/details', requireOperatorAuth, async (req, res) => {
    const env = store.state.activeEnvironment;
    const feedEnv: CapitalEnvironment = env === 'LIVE' ? 'LIVE' : 'DEMO';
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
        if (env === 'PAPER') {
          marketFeed.upsertQuote('PAPER', { ...detail.quote, source: 'PAPER_SIM' });
        }
      }
      startCapitalStream(feedEnv);
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json(detail);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load market detail' });
    }
  });

  // --- Watchlist & Instrument Discovery ---
  app.post('/api/v1/instruments/:instrumentId/watchlist', requireOperatorAuth, (req, res) => {
    const inst = store.state.instruments.find((i) => i.instrumentId === req.params.instrumentId);
    if (!inst) {
      res.status(404).json({ error: 'Instrument not found' });
      return;
    }
    inst.inWatchlist = !inst.inWatchlist;
    const env = store.state.activeEnvironment;
    const feedEnv: CapitalEnvironment = env === 'LIVE' ? 'LIVE' : 'DEMO';
    if (capitalAdapter.hasActiveSession(feedEnv)) {
      startCapitalStream(feedEnv);
    }
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ instrument: inst });
  });

  app.get('/api/v1/instruments/navigation', requireOperatorAuth, async (_req, res) => {
    const env = store.state.activeEnvironment;
    const feedEnv: CapitalEnvironment = env === 'LIVE' ? 'LIVE' : 'DEMO';
    if (!capitalAdapter.hasActiveSession(feedEnv)) {
      res.status(400).json({ error: `Capital.com ${feedEnv} session is disconnected` });
      return;
    }
    try {
      const nodes = await capitalAdapter.fetchNavigationNodes(feedEnv);
      res.json({ environment: env, nodes });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch Capital.com navigation',
      });
    }
  });

  app.post('/api/v1/instruments/sync', requireOperatorAuth, async (req, res) => {
    const env = store.state.activeEnvironment;
    const feedEnv: CapitalEnvironment = env === 'LIVE' ? 'LIVE' : 'DEMO';
    if (!capitalAdapter.hasActiveSession(feedEnv)) {
      res.status(400).json({
        error: `Capital.com ${feedEnv} session is disconnected. Authenticate credentials in API Vault first.`,
      });
      return;
    }

    const { searchTerm, category } = (req.body ?? {}) as {
      searchTerm?: string;
      category?: AssetClass | 'CFD' | 'ALL';
    };
    try {
      const { instruments, quotes } = await capitalAdapter.fetchMarkets(
        feedEnv,
        searchTerm,
        undefined,
        category
      );
      mergeBrokerInstruments(instruments);
      for (const q of quotes) {
        marketFeed.upsertQuote(feedEnv, q);
        if (env === 'PAPER') {
          marketFeed.upsertQuote('PAPER', { ...q, source: 'PAPER_SIM' });
        }
      }
      startCapitalStream(feedEnv);
      await riskOms.reconcileBrokerState(feedEnv);

      store.appendAudit({
        actor: 'Operator',
        domain: 'BROKER',
        environment: env,
        action: 'CFD_MARKETS_SYNCED',
        correlationId: `sync-${Date.now()}`,
        summary: `Synced ${instruments.length} Capital.com CFD markets (${feedEnv})${
          searchTerm ? ` (query: "${searchTerm}")` : category && category !== 'ALL' ? ` (${category})` : ''
        }`,
      });
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ synced: instruments.length, total: store.state.instruments.length, source: `CAPITAL_${feedEnv}` });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Capital.com CFD sync failed',
      });
    }
  });

  // --- Broker Credential Vault & Environment Switching ---
  app.post('/api/v1/accounts/switch', requireOperatorAuth, async (req, res) => {
    const { environment, accountId } = req.body as {
      environment: BrokerEnvironment;
      accountId: string;
    };
    if ((environment !== 'DEMO' && environment !== 'LIVE') || !accountId) {
      res.status(400).json({ error: 'Valid Capital.com environment (DEMO/LIVE) and accountId required' });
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
        preferredAccountId: accountId,
      });
      store.appendAudit({
        actor: 'Owner',
        domain: 'BROKER',
        environment,
        action: 'SUB_ACCOUNT_SWITCHED',
        correlationId: accountId,
        summary: `Switched active Capital.com ${environment} sub-account to ${accountId}`,
      });
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ ok: true, accountId });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Sub-account switch failed' });
    }
  });

  app.get('/api/v1/accounts/preferences', requireOperatorAuth, async (_req, res) => {
    const env: CapitalEnvironment = store.state.activeEnvironment === 'LIVE' ? 'LIVE' : 'DEMO';
    if (!capitalAdapter.hasActiveSession(env)) {
      res.status(400).json({ error: `Capital.com ${env} session is not authenticated` });
      return;
    }
    try {
      const preferences = await capitalAdapter.fetchAccountPreferences(env);
      res.json({ environment: env, preferences });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch Capital.com account preferences',
      });
    }
  });

  app.put('/api/v1/accounts/preferences', requireOperatorAuth, async (req, res) => {
    const env: CapitalEnvironment = store.state.activeEnvironment === 'LIVE' ? 'LIVE' : 'DEMO';
    if (!capitalAdapter.hasActiveSession(env)) {
      res.status(400).json({ error: `Capital.com ${env} session is not authenticated` });
      return;
    }
    const { hedgingMode, leverages } = (req.body ?? {}) as {
      hedgingMode?: boolean;
      leverages?: Record<string, number>;
    };
    const sanitizedLeverages: Record<string, number> = {};
    if (leverages && typeof leverages === 'object') {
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
        ...(typeof hedgingMode === 'boolean' ? { hedgingMode } : {}),
        ...(Object.keys(sanitizedLeverages).length > 0 ? { leverages: sanitizedLeverages } : {}),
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
        actor: 'Owner',
        domain: 'CONFIG',
        environment: env,
        action: 'BROKER_PREFERENCES_UPDATED',
        correlationId: `prefs-${Date.now()}`,
        summary: `Updated Capital.com ${env} preferences (hedging=${preferences.hedgingMode})`,
      });
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ environment: env, preferences });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update Capital.com preferences',
      });
    }
  });

  app.post('/api/v1/vault/credentials', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(vaultCredentialsSchema, req, res);
    if (!parsed) return;
    const { environment, label, apiKey, identifier, password } = parsed;

    const creds = {
      apiKey: apiKey.trim(),
      identifier: identifier.trim(),
      password,
    };

    const vault = store.state.vaultStatus[environment];
    vault.lastTestedAt = new Date().toISOString();

    try {
      const { latencyMs, epicsCount } = await hydrateCapitalSession(environment, creds);
      store.saveCredentials(environment, creds);
      vault.hasCredentials = true;
      vault.label = label?.trim() || `Capital.com ${environment}`;
      vault.identifierMasked =
        creds.identifier.length > 4
          ? `${creds.identifier.slice(0, 2)}***${creds.identifier.slice(-3)}`
          : '***';
      if (environment === 'DEMO') {
        store.state.activeEnvironment = 'DEMO';
        store.state.activeMode = 'CAPITAL_DEMO';
      }
      store.appendAudit({
        actor: 'Operator',
        domain: 'BROKER',
        environment,
        action: 'CAPITAL_CREDENTIALS_VERIFIED',
        correlationId: `vault-${Date.now()}`,
        summary: `Verified Capital.com ${environment} session & subscribed ${epicsCount} live streams (${latencyMs}ms)`,
      });
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ verified: true, latencyMs, vaultStatus: vault });
    } catch (err) {
      vault.sessionActive = false;
      vault.lastError = err instanceof Error ? err.message : 'Authentication failed';
      vault.capabilities = {
        readAccount: 'DISABLED',
        readMarketData: 'DISABLED',
        createOrder: 'NOT_TESTED',
        amendCancel: 'NOT_TESTED',
        readDealsPositions: 'NOT_TESTED',
      };
      const failAcc = store.state.accounts.find((a) => a.environment === environment);
      if (failAcc && !capitalAdapter.hasActiveSession(environment)) {
        failAcc.connected = false;
        if (environment === 'LIVE') failAcc.liveArmed = false;
      }
      store.state.diagnostics.unshift({
        id: `diag-${Date.now()}`,
        timestamp: new Date().toISOString(),
        environment,
        channel: 'REST',
        event: `Capital.com ${environment} authentication failed`,
        status: 'DEGRADED',
        latencyMs: 0,
      });
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.status(400).json({ verified: false, error: vault.lastError, vaultStatus: vault });
    }
  });

  app.post('/api/v1/vault/test', requireOperatorAuth, async (req, res) => {
    const { environment } = req.body as { environment: BrokerEnvironment };
    if (environment !== 'DEMO' && environment !== 'LIVE') {
      res.status(400).json({ error: 'Invalid environment' });
      return;
    }
    const vault = store.state.vaultStatus[environment];
    vault.lastTestedAt = new Date().toISOString();

    // If a live Capital.com session token is already active, verify it via /ping + reconciliation
    // rather than tearing down or spamming a redundant POST /session request.
    if (capitalAdapter.hasActiveSession(environment)) {
      const start = Date.now();
      const pingOk = await capitalAdapter.ping(environment);
      if (pingOk) {
        try {
          await riskOms.reconcileBrokerState(environment, { fullSubAccountSweep: true });
        } catch {
          // Non-fatal; /ping already confirmed live session
        }
        vault.sessionActive = true;
        vault.lastError = null;
        vault.capabilities = {
          readAccount: 'ENABLED',
          readMarketData: 'ENABLED',
          createOrder: 'ENABLED',
          amendCancel: 'ENABLED',
          readDealsPositions: 'ENABLED',
        };
        store.save();
        broadcast({ type: 'SNAPSHOT_UPDATED' });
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
      vault.lastError = err instanceof Error ? err.message : 'Test failed';
      vault.capabilities = {
        readAccount: 'DISABLED',
        readMarketData: 'DISABLED',
        createOrder: 'NOT_TESTED',
        amendCancel: 'NOT_TESTED',
        readDealsPositions: 'NOT_TESTED',
      };
      const failAcc = store.state.accounts.find((a) => a.environment === environment);
      if (failAcc) {
        failAcc.connected = false;
        if (environment === 'LIVE') failAcc.liveArmed = false;
      }
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.status(400).json({ verified: false, error: vault.lastError });
    }
  });

  app.delete('/api/v1/vault/credentials/:environment', requireOperatorAuth, (req, res) => {
    const envRaw = String(req.params.environment);
    if (envRaw !== 'DEMO' && envRaw !== 'LIVE') {
      res.status(400).json({ error: 'Invalid environment' });
      return;
    }
    const env: CapitalEnvironment = envRaw;
    store.deleteCredentials(env);
    capitalAdapter.clearSession(env);
    marketFeed.clearEnvironment(env);

    const vault = store.state.vaultStatus[env];
    vault.hasCredentials = false;
    vault.sessionActive = false;
    vault.identifierMasked = 'Not staged (Disconnected)';
    vault.lastError = null;
    vault.capabilities = {
      readAccount: 'NOT_TESTED',
      readMarketData: 'NOT_TESTED',
      createOrder: 'NOT_TESTED',
      amendCancel: 'NOT_TESTED',
      readDealsPositions: 'NOT_TESTED',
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
      if (env === 'LIVE') {
        acc.liveArmed = false;
      }
    }

    store.state.positions = store.state.positions.filter(
      (p) => p.environment !== env || p.status === 'CLOSED'
    );

    store.appendAudit({
      actor: 'Operator',
      domain: 'BROKER',
      environment: env,
      action: 'CREDENTIALS_REVOKED',
      correlationId: `rev-${Date.now()}`,
      summary: `Revoked ${env} Capital.com credentials and cleared session & quotes`,
    });
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ ok: true });
  });

  app.post('/api/v1/environment', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(environmentSwitchSchema, req, res);
    if (!parsed) return;
    const { environment, armLive } = parsed;
    const liveAcc = store.state.accounts.find((a) => a.environment === 'LIVE');
    if (armLive === true && liveAcc) {
      if (!capitalAdapter.hasActiveSession('LIVE')) {
        const liveCreds = store.loadCredentials('LIVE');
        if (liveCreds) {
          try {
            await hydrateCapitalSession('LIVE', liveCreds);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Live session authentication failed';
            store.state.vaultStatus.LIVE.sessionActive = false;
            store.state.vaultStatus.LIVE.lastError = msg;
            store.save();
            broadcast({ type: 'SNAPSHOT_UPDATED' });
            res.status(400).json({ error: msg });
            return;
          }
        }
      }
      if (!capitalAdapter.hasActiveSession('LIVE')) {
        res.status(400).json({
          error: 'Cannot arm LIVE execution without an authenticated Capital.com Live session in Vault',
        });
        return;
      }
      liveAcc.liveArmed = true;
      store.state.emergency.liveNewEntriesBlocked = false;
      store.appendAudit({
        actor: 'Operator',
        domain: 'EMERGENCY',
        environment: 'LIVE',
        action: 'LIVE_WRITER_ARMED',
        correlationId: `live-arm-${Date.now()}`,
        summary: 'Owner explicitly armed Capital.com LIVE execution path',
      });
    } else if (armLive === false && liveAcc) {
      liveAcc.liveArmed = false;
      store.state.emergency.liveNewEntriesBlocked = true;
      store.appendAudit({
        actor: 'Operator',
        domain: 'EMERGENCY',
        environment: 'LIVE',
        action: 'LIVE_WRITER_DISARMED',
        correlationId: `live-disarm-${Date.now()}`,
        summary: 'Owner disarmed Capital.com LIVE execution path',
      });
    }

    store.state.activeEnvironment = environment;
    store.state.activeMode =
      environment === 'LIVE' ? 'CAPITAL_LIVE' : environment === 'PAPER' ? 'PAPER_SIM' : 'CAPITAL_DEMO';
    if (!store.state.atieConfig.automatedEpicsByEnv) {
      store.state.atieConfig.automatedEpicsByEnv = { PAPER: [], DEMO: [], LIVE: [] };
    }
    store.state.atieConfig.monitoredEpics = [
      ...(store.state.atieConfig.automatedEpicsByEnv[environment] ?? []),
    ];
    const feedEnv: CapitalEnvironment = environment === 'LIVE' ? 'LIVE' : 'DEMO';
    if (capitalAdapter.hasActiveSession(feedEnv)) {
      try {
        try {
          await capitalAdapter.fetchAccountPreferences(feedEnv);
        } catch {
          // Non-fatal
        }
        const existingQuotes = Object.keys(marketFeed.getAllQuotes(feedEnv)).length;
        if (existingQuotes < 5 || store.state.instruments.length === 0) {
          const { instruments, quotes } = await capitalAdapter.fetchMarkets(feedEnv);
          mergeBrokerInstruments(instruments);
          for (const q of quotes) {
            marketFeed.upsertQuote(feedEnv, q);
            if (feedEnv === 'DEMO') {
              marketFeed.upsertQuote('PAPER', { ...q, source: 'PAPER_SIM' });
            }
          }
        }
        if (environment === 'PAPER') {
          for (const q of Object.values(marketFeed.getAllQuotes('DEMO'))) {
            if (!marketFeed.getQuote('PAPER', q.brokerEpic)) {
              marketFeed.upsertQuote('PAPER', { ...q, source: 'PAPER_SIM' });
            }
          }
        }
        startCapitalStream(feedEnv);
        await riskOms.reconcileBrokerState(environment);
      } catch {
        // Keep switch responsive even if transient network lag
      }
    }
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ activeEnvironment: store.state.activeEnvironment, activeMode: store.state.activeMode });
  });

  app.post('/api/v1/paper/reset', requireOperatorAuth, (req, res) => {
    const rawBalance = Number((req.body as { balance?: number })?.balance ?? 100_000);
    if (!Number.isFinite(rawBalance) || rawBalance < 100 || rawBalance > 100_000_000) {
      res.status(400).json({ error: 'Paper account balance must be between $100 and $100,000,000' });
      return;
    }
    const account = paperAdapter.resetPaperAccount(rawBalance);
    store.appendAudit({
      actor: 'Operator',
      domain: 'OMS',
      environment: 'PAPER',
      action: 'PAPER_ACCOUNT_RESET',
      correlationId: `paper-reset-${Date.now()}`,
      summary: `Reset Paper simulation account to $${rawBalance.toFixed(2)}`,
    });
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ account });
  });

  app.post('/api/v1/paper/cashflow', requireOperatorAuth, (req, res) => {
    const parsed = parseRequestBody(paperCashflowSchema, req, res);
    if (!parsed) return;
    try {
      const { account, record } = paperAdapter.applyCashflow(parsed.type, parsed.amount, parsed.note);
      const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
      store.appendAudit({
        actor: sess?.actor || 'Owner',
        domain: 'OMS',
        environment: 'PAPER',
        action: parsed.type === 'DEPOSIT' ? 'PAPER_DEPOSIT' : 'PAPER_WITHDRAWAL',
        correlationId: record.txId,
        summary: `${parsed.type} $${parsed.amount.toFixed(2)} on PAPER (${record.note})`,
      });
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ account, record });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Paper cashflow failed' });
    }
  });

  app.post('/api/v1/ledger/sync', requireOperatorAuth, async (_req, res) => {
    const env = store.state.activeEnvironment;
    if (env === 'PAPER') {
      await riskOms.reconcileBrokerState('PAPER');
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ ok: true, environment: env, inserted: 0 });
      return;
    }
    if (!capitalAdapter.hasActiveSession(env)) {
      res.status(400).json({ error: `Capital.com ${env} session inactive` });
      return;
    }
    try {
      const result = await riskOms.syncBrokerLedgerTransactions(env);
      await riskOms.reconcileBrokerState(env);
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ ok: true, environment: env, inserted: result.inserted });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Ledger sync failed' });
    }
  });

  // --- Historical Audit Only: Internal Authorization Agreements Retired (ADR-001) ---
  app.get('/api/v1/authorization', requireOperatorAuth, (_req, res) => {
    res.json({ agreement: store.state.authorizationAgreement ?? null, retired: true });
  });

  const retiredAuthHandler = (_req: Request, res: Response) => {
    res.status(410).json({
      error: 'Internal platform authorization agreements and approval queues are retired per ADR-001.',
      code: 'AUTHORIZATION_LAYER_RETIRED',
    });
  };
  app.post('/api/v1/authorization/accept', requireOperatorAuth, retiredAuthHandler);
  app.put('/api/v1/authorization/scope', requireOperatorAuth, retiredAuthHandler);
  app.post('/api/v1/authorization/suspend', requireOperatorAuth, retiredAuthHandler);
  app.post('/api/v1/authorization/revoke', requireOperatorAuth, retiredAuthHandler);

  app.get('/api/v1/audit/verify', requireOperatorAuth, (_req, res) => {
    const oldestFirst = [...store.state.auditLog].reverse();
    const verification = verifyAuditChain(oldestFirst);
    res.json({
      ...verification,
      totalAuditEntries: store.state.auditLog.length,
      verifiedAt: new Date().toISOString(),
    });
  });

  app.put('/api/v1/positions/supervision/config', requireOperatorAuth, (req, res) => {
    const parsed = parseRequestBody(positionSupervisionConfigSchema, req, res);
    if (!parsed) return;
    const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
    const current = positionSupervision.getConfig();
    const updated = positionSupervision.updateConfig(
      { ...current, ...parsed },
      sess?.actor || 'Owner'
    );
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ config: updated });
  });

  app.post('/api/v1/positions/supervision/run', requireOperatorAuth, async (_req, res) => {
    const env = store.state.activeEnvironment;
    const events = await positionSupervision.runSupervisionSweep(env, true);
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ evaluatedPositions: events.length, events });
  });

  app.post('/api/v1/risk/evaluate', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(riskPreflightSchema, req, res);
    if (!parsed) return;
    try {
      const result = await riskOms.evaluatePreflight(parsed);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Preflight failed' });
    }
  });

  app.get('/api/v1/risk/portfolio', requireOperatorAuth, (_req, res) => {
    res.json(riskOms.computePortfolioRiskMetrics(store.state.activeEnvironment));
  });

  app.post('/api/v1/orders', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(submitOrderSchema, req, res);
    if (!parsed) return;
    try {
      const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
      const command = await riskOms.submitDirectOrder(
        parsed,
        sess?.actor || 'Owner',
        parsed.idempotencyKey
      );
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ order: command });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Order submission failed' });
    }
  });

  app.post('/api/v1/orders/:commandId/reconcile', requireOperatorAuth, async (req, res) => {
    try {
      const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
      const command = await riskOms.reconcileUnknownOrder(
        String(req.params.commandId),
        sess?.actor || 'Owner'
      );
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ order: command });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Reconciliation failed' });
    }
  });

  app.post('/api/v1/oms/reconcile', requireOperatorAuth, async (req, res) => {
    try {
      const env = store.state.activeEnvironment;
      let totalClosed = 0;
      let anyChanged = false;
      const syncedEnvs: BrokerEnvironment[] = [];

      if (env === 'PAPER') {
        const resPaper = await riskOms.reconcileBrokerState('PAPER');
        totalClosed += resPaper.closedPositions.length;
        anyChanged = resPaper.changed;
        syncedEnvs.push('PAPER');
      }

      const demoOrLive = env === 'LIVE' ? (['LIVE', 'DEMO'] as const) : (['DEMO', 'LIVE'] as const);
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

      const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
      store.appendAudit({
        actor: sess?.actor || 'Owner',
        domain: 'OMS',
        environment: env,
        action: 'MANUAL_BROKER_RECONCILE',
        correlationId: `recon-${Date.now()}`,
        summary: `Synced ${syncedEnvs.join(' & ')} accounts, positions, and working orders`,
      });
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ ok: true, closedPositions: totalClosed, changed: anyChanged });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Broker sync failed' });
    }
  });

  app.post('/api/v1/orders/:commandId/cancel', requireOperatorAuth, async (req, res) => {
    try {
      const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
      const order = await riskOms.cancelWorkingOrder(
        String(req.params.commandId),
        sess?.actor || 'Owner'
      );
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ order });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cancel failed' });
    }
  });

  app.post('/api/v1/positions/:positionId/close', requireOperatorAuth, async (req, res) => {
    const bodyObj = req.body && typeof req.body === 'object' ? req.body : {};
    const parsed = closePositionSchema.safeParse(bodyObj);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid close request' });
      return;
    }
    try {
      const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
      const pos = await riskOms.closePosition(
        String(req.params.positionId),
        sess?.actor || 'Owner',
        { idempotencyKey: parsed.data.idempotencyKey }
      );
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ position: pos });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Close failed' });
    }
  });

  app.put('/api/v1/positions/:positionId', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(amendPositionSchema, req, res);
    if (!parsed) return;
    try {
      const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
      const pos = await riskOms.amendPosition(
        String(req.params.positionId),
        parsed.stopLoss,
        parsed.takeProfit,
        sess?.actor || 'Owner',
        { idempotencyKey: parsed.idempotencyKey }
      );
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ position: pos });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Amend failed' });
    }
  });

  app.post('/api/v1/positions/:positionId/partial-close', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(partialCloseSchema, req, res);
    if (!parsed) return;
    try {
      const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
      const result = await riskOms.partialClosePosition(
        String(req.params.positionId),
        parsed,
        sess?.actor || 'Owner'
      );
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Partial close failed' });
    }
  });

  app.post('/api/v1/positions/:positionId/active-action', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(activePositionActionSchema, req, res);
    if (!parsed) return;
    try {
      const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
      const result = await positionSupervision.executeActiveAction(
        String(req.params.positionId),
        parsed.action,
        sess?.actor || 'Owner'
      );
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Active trade action failed' });
    }
  });

  // --- Strategies, Signals & Backtesting ---
  app.post('/api/v1/strategies/:strategyId/toggle', requireOperatorAuth, (req, res) => {
    const strat = store.state.strategies.find((s) => s.strategyId === req.params.strategyId);
    if (!strat) {
      res.status(404).json({ error: 'Strategy not found' });
      return;
    }
    const parsed = parseRequestBody(strategyToggleSchema, req, res);
    if (!parsed) return;
    const { environment } = parsed;
    const idx = strat.armedEnvironments.indexOf(environment);
    if (idx < 0 && environment === 'LIVE' && !strat.qualification?.liveQualified) {
      res.status(400).json({
        error: 'Strategy must complete explicit LIVE qualification before arming in LIVE',
      });
      return;
    }
    if (idx >= 0) {
      strat.armedEnvironments.splice(idx, 1);
    } else {
      strat.armedEnvironments.push(environment);
    }
    strat.runtimeActivation = strat.armedEnvironments.length > 0 ? 'ENABLED' : 'DISABLED';
    store.appendAudit({
      actor: 'Operator',
      domain: 'STRATEGY',
      environment,
      action: idx >= 0 ? 'STRATEGY_DISARMED' : 'STRATEGY_ARMED',
      correlationId: strat.strategyId,
      summary: `${strat.strategyId} v${strat.version} ${idx >= 0 ? 'disarmed' : 'armed'} in ${environment}`,
    });
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ strategy: strat });
  });

  app.post('/api/v1/strategies/:strategyId/lifecycle', requireOperatorAuth, (req, res) => {
    const strat = store.state.strategies.find((s) => s.strategyId === req.params.strategyId);
    if (!strat) {
      res.status(404).json({ error: 'Strategy not found' });
      return;
    }
    const parsed = parseRequestBody(strategyLifecycleTransitionSchema, req, res);
    if (!parsed) return;
    try {
      const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
      const { strategy, auditEntry } = transitionStrategyLifecycle({
        strategy: strat,
        targetStage: parsed.targetStage,
        actor: sess?.actor || 'Owner',
        reason: parsed.reason,
        ownerApprovedLive: parsed.approveLiveByOwner,
      });
      store.appendAudit({
        actor: sess?.actor || 'Owner',
        domain: 'STRATEGY',
        environment: 'GLOBAL',
        action: `STRATEGY_LIFECYCLE_${parsed.targetStage}`,
        correlationId: strategy.strategyId,
        summary: `${strategy.strategyId} transitioned to ${parsed.targetStage}: ${parsed.reason}`,
      });
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ strategy, auditEntry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Lifecycle transition failed' });
    }
  });

  app.post('/api/v1/strategies/:strategyId/auto-execute', requireOperatorAuth, (req, res) => {
    const strat = store.state.strategies.find((s) => s.strategyId === req.params.strategyId);
    if (!strat) {
      res.status(404).json({ error: 'Strategy not found' });
      return;
    }
    const { enabled } = (req.body ?? {}) as { enabled?: boolean };
    const nextVal = typeof enabled === 'boolean' ? enabled : !strat.autoExecute;
    strat.autoExecute = nextVal;
    store.appendAudit({
      actor: 'Operator',
      domain: 'STRATEGY',
      environment: store.state.activeEnvironment,
      action: nextVal ? 'STRATEGY_AUTO_EXEC_ENABLED' : 'STRATEGY_AUTO_EXEC_DISABLED',
      correlationId: strat.strategyId,
      summary: `${strat.strategyId} v${strat.version} automated order routing ${nextVal ? 'ENABLED' : 'DISABLED'}`,
    });
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ strategy: strat });
  });

  app.put('/api/v1/strategies/:strategyId/parameters', requireOperatorAuth, (req, res) => {
    const strat = store.state.strategies.find((s) => s.strategyId === req.params.strategyId);
    if (!strat) {
      res.status(404).json({ error: 'Strategy not found' });
      return;
    }
    const { parameters, assignedEpics, resolution } = req.body as {
      parameters?: Record<string, number | string | boolean>;
      assignedEpics?: string[];
      resolution?: CandleResolution;
    };
    const prev = {
      parameters: { ...strat.parameters },
      assignedEpics: [...strat.assignedEpics],
      resolution: strat.resolution,
    };

    if (parameters && Object.keys(parameters).length > 0) {
      const validated = validateAndClampStrategyParameters(strat, parameters);
      if (validated.rejected.length > 0) {
        res.status(400).json({ error: validated.rejected.join('; ') });
        return;
      }
      strat.parameters = validated.parameters;
    }

    const validResolutions: CandleResolution[] = [
      'MINUTE',
      'MINUTE_5',
      'MINUTE_15',
      'HOUR',
      'HOUR_4',
      'DAY',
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
        res.status(400).json({ error: 'At least one Capital.com epic must remain assigned to the strategy' });
        return;
      }
      strat.assignedEpics = cleaned;
      epicsUpdated = true;
    }

    if (
      epicsUpdated &&
      store.state.activeEnvironment !== 'PAPER' &&
      capitalAdapter.hasActiveSession(store.state.activeEnvironment)
    ) {
      startCapitalStream(store.state.activeEnvironment);
    }

    if (!strat.parameterAuditHistory) strat.parameterAuditHistory = [];
    strat.parameterAuditHistory.unshift({
      auditId: `sp-aud-${crypto.randomBytes(4).toString('hex')}`,
      timestamp: new Date().toISOString(),
      actor: 'Owner',
      strategyVersion: strat.version,
      reason: 'Operator strategy parameter/epic configuration update',
      approvalPolicy: 'OWNER_PARAMETER_GOVERNANCE',
      previousParameters: prev.parameters,
      newParameters: { ...strat.parameters },
      supportingData: `epics=${strat.assignedEpics.join(',')}; resolution=${strat.resolution}`,
      resultingExpectancyR: null,
    });

    store.state.configRevisions.unshift({
      revisionId: `cfg-${crypto.randomBytes(4).toString('hex')}`,
      scope: 'STRATEGY_PARAMS',
      environment: 'GLOBAL',
      version: store.state.configRevisions.length + 1,
      summary: `Updated config for ${strat.strategyId} v${strat.version} (${strat.resolution}, ${strat.assignedEpics.join(', ')})`,
      changedKeys: [
        ...Object.keys(parameters ?? {}),
        ...(epicsUpdated ? ['assignedEpics'] : []),
        ...(resolution ? ['resolution'] : []),
      ],
      previousSnapshot: prev,
      nextSnapshot: {
        parameters: strat.parameters,
        assignedEpics: strat.assignedEpics,
        resolution: strat.resolution,
      },
      appliedBy: 'Operator',
      appliedAt: new Date().toISOString(),
    });
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ strategy: strat });
  });

  app.post('/api/v1/strategies/:strategyId/reset', requireOperatorAuth, (req, res) => {
    const strat = store.state.strategies.find((s) => s.strategyId === req.params.strategyId);
    if (!strat) {
      res.status(404).json({ error: 'Strategy not found' });
      return;
    }
    if (!strat.defaultParameters) {
      res.status(400).json({ error: 'No default parameter profile recorded for this strategy' });
      return;
    }
    const prev = { ...strat.parameters };
    strat.parameters = { ...strat.defaultParameters };
    if (!strat.parameterAuditHistory) strat.parameterAuditHistory = [];
    strat.parameterAuditHistory.unshift({
      auditId: `sp-aud-${crypto.randomBytes(4).toString('hex')}`,
      timestamp: new Date().toISOString(),
      actor: 'Owner',
      strategyVersion: strat.version,
      reason: 'Reset parameters to baseline defaults',
      approvalPolicy: 'OWNER_PARAMETER_GOVERNANCE',
      previousParameters: prev,
      newParameters: { ...strat.parameters },
      supportingData: 'baseline default profile',
      resultingExpectancyR: null,
    });
    store.state.configRevisions.unshift({
      revisionId: `cfg-${crypto.randomBytes(4).toString('hex')}`,
      scope: 'STRATEGY_PARAMS',
      environment: 'GLOBAL',
      version: store.state.configRevisions.length + 1,
      summary: `Reset ${strat.strategyId} parameters to professional defaults`,
      changedKeys: Object.keys(strat.parameters),
      previousSnapshot: prev,
      nextSnapshot: { ...strat.parameters },
      appliedBy: 'Operator',
      appliedAt: new Date().toISOString(),
    });
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ strategy: strat });
  });

  app.post('/api/v1/backtests/run', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(backtestRunSchema, req, res);
    if (!parsed) return;
    const { strategyId, epic, resolution, initialCapital, riskPerTradePct } = parsed;
    const cap = initialCapital ?? 25_000;
    const riskPct = riskPerTradePct ?? 1.0;
    const env = store.state.activeEnvironment;
    const feedEnv: CapitalEnvironment = env === 'LIVE' ? 'LIVE' : 'DEMO';
    if (!capitalAdapter.hasActiveSession(feedEnv)) {
      res.status(400).json({
        error: `Authenticate Capital.com ${feedEnv} credentials in API Vault to backtest on real historical market bars.`,
      });
      return;
    }
    const strat = store.state.strategies.find((s) => s.strategyId === strategyId);
    const inst = store.state.instruments.find((i) => i.brokerEpic === epic);
    if (!strat || !inst) {
      res.status(404).json({ error: 'Strategy or CFD instrument not found in Capital.com markets' });
      return;
    }
    try {
      const candles = await capitalAdapter.fetchPrices(
        feedEnv,
        epic,
        resolution || 'MINUTE_15',
        500
      );
      if (candles.length < 60) {
        res.status(400).json({
          error: `Insufficient authentic Capital.com historical bars for ${epic} (${candles.length} bars returned)`,
        });
        return;
      }
      const result = runDeterministicBacktest(
        strat,
        inst,
        candles,
        resolution || 'MINUTE_15',
        cap,
        riskPct
      );
      if (result.certification) {
        strat.certification = result.certification;
        const q = strat.qualification ?? createDefaultQualification(strat);
        if (!strat.requiresMultiVenue) {
          if (result.certification.certified) {
            q.demoQualified = true;
            q.demoQualifiedAt = q.demoQualifiedAt ?? new Date().toISOString();
            if (q.stage === 'RESEARCH' || q.stage === 'BACKTESTED') {
              q.stage = 'DEMO_QUALIFIED';
              strat.lifecycleStage = 'DEMO_QUALIFIED';
            }
            q.lastTransitionReason = `Backtest ${result.backtestId} certified (${result.certification.score}/100); LIVE qualification remains independent`;
          } else if (q.stage === 'RESEARCH') {
            q.stage = 'BACKTESTED';
            strat.lifecycleStage = 'BACKTESTED';
            q.lastTransitionReason = `Backtest ${result.backtestId} recorded (${result.certification.score}/100); awaiting DEMO qualification`;
          }
          q.updatedAt = new Date().toISOString();
          strat.qualification = q;
        }
        store.save();
        broadcast({ type: 'SNAPSHOT_UPDATED' });
      }
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch Capital.com historical prices',
      });
    }
  });

  // --- Atheer AI Adaptive Trading Intelligence Engine (ATIE) & Broker Leverage Sync ---
  app.post('/api/v1/ai/analyze', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(atieAnalyzeSchema, req, res);
    if (!parsed) return;
    const { epic, resolution } = parsed;
    const env = store.state.activeEnvironment;
    const feedEnv: CapitalEnvironment = env === 'LIVE' ? 'LIVE' : 'DEMO';
    const targetEpic = epic || store.state.instruments[0]?.brokerEpic || '';
    const resChoice: CandleResolution = resolution || 'MINUTE_15';
    const inst = store.state.instruments.find((i) => i.brokerEpic === targetEpic);

    if (!capitalAdapter.hasActiveSession(feedEnv)) {
      res.status(400).json({
        error: `Authenticate Capital.com ${feedEnv} credentials in API Vault to run ATIE analysis on live market data.`,
      });
      return;
    }
    if (!inst) {
      res.status(404).json({ error: `CFD instrument ${targetEpic || 'N/A'} not found in Capital.com markets` });
      return;
    }

    try {
      const higherRes: CandleResolution =
        resChoice === 'MINUTE' || resChoice === 'MINUTE_5'
          ? 'HOUR'
          : resChoice === 'MINUTE_15'
          ? 'HOUR'
          : 'DAY';
      const [candles, higherCandles] = await Promise.all([
        capitalAdapter.fetchPrices(feedEnv, inst.brokerEpic, resChoice, 160),
        capitalAdapter.fetchPrices(feedEnv, inst.brokerEpic, higherRes, 80).catch(() => []),
      ]);
      if (candles.length < 30) {
        res.status(400).json({
          error: `Insufficient Capital.com historical candles for ${inst.brokerEpic} (${candles.length} bars)`,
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
        account,
      });
      res.json(analysis);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'ATIE failed to analyze Capital.com market feed',
      });
    }
  });

  app.post('/api/v1/ai/propose-order', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(aiProposeOrderSchema, req, res);
    if (!parsed) return;
    const { epic, direction, size, stopLoss, takeProfit, executeImmediately, idempotencyKey } = parsed;
    const env = store.state.activeEnvironment;
    const account = store.state.accounts.find((a) => a.environment === env);
    const inst = store.state.instruments.find((i) => i.brokerEpic === epic);
    if (!account || !inst) {
      res.status(400).json({ error: 'Valid epic and active account required' });
      return;
    }
    const requestedSize = size ?? store.state.tradingDefaults.defaultQuantity;
    const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;

    if (executeImmediately) {
      const outcome = await executionOrchestrator.submitIntent({
        environment: env,
        accountId: account.accountId,
        instrumentId: inst.instrumentId,
        origin: 'AI_AGENT',
        strategyId: 'ATIE-DECISION-SUPPORT',
        direction,
        orderType: 'MARKET',
        requestedSize,
        stopLoss,
        takeProfit,
        idempotencyKey,
        actor: sess?.actor || 'ATIE-DECISION-SUPPORT',
        autoResizeToRecommended: false,
      });
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json(outcome);
      return;
    }

    const preflight = await riskOms.evaluatePreflight({
      environment: env,
      accountId: account.accountId,
      instrumentId: inst.instrumentId,
      origin: 'AI_AGENT',
      strategyId: 'ATIE-DECISION-SUPPORT',
      direction,
      orderType: 'MARKET',
      requestedSize,
      stopLoss,
      takeProfit,
      idempotencyKey,
    });
    res.json({ preflight });
  });

  app.put('/api/v1/ai/provider', requireOperatorAuth, (req, res) => {
    const { providerId } = (req.body ?? {}) as { providerId?: string };
    if (typeof providerId !== 'string' || !providerId) {
      res.status(400).json({ error: 'providerId is required' });
      return;
    }
    try {
      const status = aiRegistry.setActiveProvider(providerId);
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ aiProviderStatus: status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to switch AI provider' });
    }
  });

  app.post('/api/v1/ai/gemini-brief', requireOperatorAuth, async (req, res) => {
    const { epic, resolution } = (req.body ?? {}) as {
      epic?: string;
      resolution?: CandleResolution;
    };
    const env = store.state.activeEnvironment;
    const feedEnv: CapitalEnvironment = env === 'LIVE' ? 'LIVE' : 'DEMO';
    const targetEpic = epic || store.state.instruments[0]?.brokerEpic || '';
    const resChoice: CandleResolution = resolution || 'MINUTE_15';
    const inst = store.state.instruments.find((i) => i.brokerEpic === targetEpic);
    if (!capitalAdapter.hasActiveSession(feedEnv) || !inst) {
      res.status(400).json({ error: 'Active Capital.com session and valid instrument required' });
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
        account,
      });
      const brief = await aiRegistry.generateBrief(analysis);
      res.json({ brief, analysisId: analysis.analysisId });
    } catch (err) {
      if (err instanceof GeminiApiError) {
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.geminiStatus,
          retryDelay: err.retryDelay,
        });
        return;
      }
      const message = err instanceof Error ? err.message : 'AI brief generation failed';
      res.status(message.includes('GEMINI_API_KEY') ? 400 : 502).json({ error: message });
    }
  });

  app.post('/api/v1/ai/intelligence-cycle', requireOperatorAuth, async (req, res) => {
    const { epic, resolution } = (req.body ?? {}) as {
      epic?: string;
      resolution?: CandleResolution;
    };
    const env = store.state.activeEnvironment;
    const feedEnv: CapitalEnvironment = env === 'LIVE' ? 'LIVE' : 'DEMO';
    const targetEpic = epic || store.state.instruments[0]?.brokerEpic || '';
    const resChoice: CandleResolution = resolution || 'MINUTE_15';
    const inst = store.state.instruments.find((i) => i.brokerEpic === targetEpic);
    if (!capitalAdapter.hasActiveSession(feedEnv) || !inst) {
      res.status(400).json({ error: `Active Capital.com ${feedEnv} session and valid instrument required` });
      return;
    }
    try {
      const higherRes: CandleResolution =
        resChoice === 'MINUTE' || resChoice === 'MINUTE_5' || resChoice === 'MINUTE_15'
          ? 'HOUR'
          : 'DAY';
      const [candles, higherCandles] = await Promise.all([
        capitalAdapter.fetchPrices(feedEnv, inst.brokerEpic, resChoice, 160),
        capitalAdapter.fetchPrices(feedEnv, inst.brokerEpic, higherRes, 80).catch(() => []),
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
        includeExecutiveBrief: true,
      });
      store.state.lastIntelligenceCycle = cycle;
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ cycle });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to run Chief Intelligence Cycle',
      });
    }
  });

  app.put('/api/v1/ai/universe', requireOperatorAuth, (req, res) => {
    const parsed = parseRequestBody(automatedUniverseSchema, req, res);
    if (!parsed) return;
    const cfg = store.state.atieConfig;
    if (!cfg.automatedEpicsByEnv) {
      cfg.automatedEpicsByEnv = { PAPER: [], DEMO: [], LIVE: [] };
    }
    const targetEnv = parsed.environment ?? store.state.activeEnvironment;
    const prevEpics = [...(cfg.automatedEpicsByEnv[targetEnv] ?? [])];
    const nextEpics = [...parsed.epics];
    cfg.automatedEpicsByEnv[targetEnv] = nextEpics;
    if (targetEnv === store.state.activeEnvironment) {
      cfg.monitoredEpics = [...nextEpics];
    }
    if (
      targetEnv !== 'PAPER' &&
      targetEnv === store.state.activeEnvironment &&
      capitalAdapter.hasActiveSession(targetEnv)
    ) {
      startCapitalStream(targetEnv);
    }

    const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
    const actor = sess?.actor || 'Owner';
    store.appendAudit({
      actor,
      domain: 'CONFIG',
      environment: targetEnv,
      action: 'AUTOMATED_UNIVERSE_UPDATED',
      correlationId: `univ-${Date.now()}`,
      summary: `${targetEnv} Automated Trading Universe updated (${nextEpics.length} epics: ${
        nextEpics.length > 0 ? nextEpics.join(', ') : 'EMPTY — automated new entries paused'
      })`,
    });
    store.state.configRevisions.unshift({
      revisionId: `cfg-${crypto.randomBytes(4).toString('hex')}`,
      scope: 'AUTOMATED_UNIVERSE',
      environment: targetEnv,
      version: store.state.configRevisions.length + 1,
      summary: `${targetEnv} Automated Universe set to ${
        nextEpics.length > 0 ? `${nextEpics.length} instruments (${nextEpics.join(', ')})` : '0 instruments (paused)'
      }`,
      changedKeys: [`automatedEpicsByEnv.${targetEnv}`],
      previousSnapshot: { epics: prevEpics },
      nextSnapshot: { epics: nextEpics },
      appliedBy: actor,
      appliedAt: new Date().toISOString(),
    });
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ environment: targetEnv, epics: nextEpics, atieConfig: cfg });
  });

  app.put('/api/v1/ai/config', requireOperatorAuth, (req, res) => {
    const parsed = parseRequestBody(atieConfigUpdateSchema, req, res);
    if (!parsed) return;
    const cfg = store.state.atieConfig;
    if (!cfg.automatedEpicsByEnv) {
      cfg.automatedEpicsByEnv = { PAPER: [], DEMO: [], LIVE: [] };
    }
    if (typeof parsed.enabled === 'boolean') cfg.enabled = parsed.enabled;
    if (typeof parsed.autoExecute === 'boolean') cfg.autoExecute = parsed.autoExecute;
    if (typeof parsed.activeTradeManagementEnabled === 'boolean') {
      cfg.activeTradeManagementEnabled = parsed.activeTradeManagementEnabled;
    }
    if (parsed.resolution) cfg.resolution = parsed.resolution;
    if (typeof parsed.maxConcurrentPositions === 'number') {
      cfg.maxConcurrentPositions = parsed.maxConcurrentPositions;
    }
    if (typeof parsed.cooldownMinutes === 'number') {
      cfg.cooldownMinutes = Math.round(parsed.cooldownMinutes);
    }
    if (parsed.automatedEpicsByEnv) {
      for (const envKey of ['PAPER', 'DEMO', 'LIVE'] as const) {
        const list = parsed.automatedEpicsByEnv[envKey];
        if (Array.isArray(list)) {
          cfg.automatedEpicsByEnv[envKey] = Array.from(
            new Set(list.map((e) => String(e).trim().toUpperCase()).filter(Boolean))
          );
        }
      }
    }
    if (Array.isArray(parsed.monitoredEpics)) {
      const targetEnv = parsed.environment ?? store.state.activeEnvironment;
      cfg.automatedEpicsByEnv[targetEnv] = Array.from(
        new Set(parsed.monitoredEpics.map((e) => String(e).trim().toUpperCase()).filter(Boolean))
      );
    }
    cfg.monitoredEpics = [...(cfg.automatedEpicsByEnv[store.state.activeEnvironment] ?? [])];

    store.appendAudit({
      actor: 'Owner',
      domain: 'CONFIG',
      environment: store.state.activeEnvironment,
      action: 'ATIE_AUTONOMOUS_CONFIG_UPDATED',
      correlationId: `atie-cfg-${Date.now()}`,
      summary: `ATIE autonomous engine ${cfg.enabled ? 'ENABLED' : 'PAUSED'} · Auto-Trade ${
        cfg.autoExecute ? 'ON' : 'OFF'
      } · ActiveMgmt ${cfg.activeTradeManagementEnabled !== false ? 'ON' : 'OFF'} · ${cfg.resolution} · Max concurrent ${cfg.maxConcurrentPositions} · ${store.state.activeEnvironment} Universe (${cfg.monitoredEpics.length})`,
    });
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ atieConfig: cfg });
  });

  app.get('/api/v1/ai/active-management', requireOperatorAuth, async (_req, res) => {
    try {
      const env = store.state.activeEnvironment;
      const decisions = await positionSupervision.evaluateActivePortfolio(env, true);
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ environment: env, decisions });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to evaluate active trade management',
      });
    }
  });

  app.post('/api/v1/ai/run-cycle', requireOperatorAuth, async (_req, res) => {
    try {
      const result = await runAtieAutonomousCycle('MANUAL_TRIGGER');
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ATIE autonomous cycle failed' });
    }
  });

  // --- Plug-and-Play Skills & Ping-Pong Wave Engine ---
  app.get('/api/v1/skills', requireOperatorAuth, (_req, res) => {
    res.json({
      skills: skillRuntime.listSkills(),
      runtime: skillRuntime.getRuntimeState(),
    });
  });

  app.get('/api/v1/skills/:skillId', requireOperatorAuth, (req, res) => {
    try {
      const skill = skillRuntime.getSkill(req.params.skillId);
      res.json({ skill });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Skill not found' });
    }
  });

  app.put('/api/v1/skills/:skillId', requireOperatorAuth, (req, res) => {
    const parsed = parseRequestBody(skillSaveSchema, req, res);
    if (!parsed) return;
    try {
      const skill = skillRuntime.saveSkill(req.params.skillId, parsed.content, 'Owner');
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ skill, skills: skillRuntime.listSkills() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save skill' });
    }
  });

  app.post('/api/v1/skills/select', requireOperatorAuth, (req, res) => {
    const parsed = parseRequestBody(skillSelectSchema, req, res);
    if (!parsed) return;
    try {
      const runtime = skillRuntime.selectSkill(parsed, 'Owner');
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ runtime });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to select skill' });
    }
  });

  app.post('/api/v1/skills/toggle', requireOperatorAuth, (req, res) => {
    const parsed = parseRequestBody(skillToggleSchema, req, res);
    if (!parsed) return;
    const runtime = skillRuntime.setBotActive(parsed.isBotActive, 'Owner');
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ runtime });
  });

  app.post('/api/v1/skills/evaluate', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(skillEvaluateSchema, req, res);
    if (!parsed) return;
    try {
      const env = store.state.activeEnvironment;
      const feedEnv: CapitalEnvironment = env === 'LIVE' ? 'LIVE' : 'DEMO';
      const rt = skillRuntime.getRuntimeState();
      const targetEpic = (parsed.epic ?? rt.targetEpic ?? 'OIL_CRUDE').toUpperCase();
      const resTf: CandleResolution =
        parsed.resolution ?? (rt.activeSkillId === 'usoil_pingpong' ? 'MINUTE' : 'MINUTE_15');

      if (capitalAdapter.hasActiveSession(feedEnv)) {
        try {
          const detail = await capitalAdapter.fetchMarketDetail(feedEnv, targetEpic);
          mergeBrokerInstruments([detail.instrument]);
          if (detail.quote) {
            marketFeed.upsertQuote(feedEnv, detail.quote);
            if (env === 'PAPER') {
              marketFeed.upsertQuote('PAPER', { ...detail.quote, source: 'PAPER_SIM' });
            }
          }
          const fetchedCandles = await capitalAdapter.fetchPrices(feedEnv, targetEpic, resTf, 60);
          fetchedCandles.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
          marketFeed.setCandles(feedEnv, targetEpic, resTf, fetchedCandles);
        } catch {
          // Proceed with cached feed if transient broker poll error occurs
        }
      }

      const preferGemini =
        parsed.preferGemini ?? aiRegistry.getActiveProvider().providerId === 'GEMINI_SDK';
      const result = await skillRuntime.evaluateCycle({
        environment: env,
        epic: targetEpic,
        resolution: resTf,
        executeSignal: Boolean(parsed.executeSignal),
        preferGemini,
        actor: 'Owner',
      });
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json(result);
    } catch (err) {
      if (err instanceof GeminiApiError) {
        res.status(err.httpStatus).json({
          error: err.message,
          code: err.geminiStatus,
          retryDelay: err.retryDelay,
        });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Skill evaluation failed' });
    }
  });

  // --- v4.0.0 Institutional Workstation Controls, GL, Dossiers & Telegram Gateway ---
  app.post('/api/v1/accounts/demo-topup', requireOperatorAuth, (req, res) => {
    const parsed = parseRequestBody(demoTopUpSchema, req, res);
    if (!parsed) return;
    try {
      const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
      const result = riskOms.postDemoTopUp({
        environment: parsed.environment,
        amountUsd: parsed.amountUsd,
        accountId: parsed.accountId,
        note: parsed.note,
        actor: sess?.actor || 'Owner',
      });
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Demo top-up failed' });
    }
  });

  app.post('/api/v1/risk/quickcalc', requireOperatorAuth, (req, res) => {
    const parsed = parseRequestBody(quickCalcSchema, req, res);
    if (!parsed) return;
    try {
      const env = parsed.environment ?? store.state.activeEnvironment;
      const accountId =
        parsed.accountId ??
        store.state.accounts.find((a) => a.environment === env)?.accountId ??
        '';
      const preview = riskOms.computeQuickCalcPreview({
        environment: env,
        accountId,
        epic: parsed.epic.toUpperCase(),
        direction: parsed.direction,
        riskMode: parsed.riskMode,
        riskValue: parsed.riskValue,
        entryPrice: parsed.entryPrice,
        stopLoss: parsed.stopLoss,
        takeProfit: parsed.takeProfit,
      });
      res.json({ preview });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'QuickCalc failed' });
    }
  });

  app.post('/api/v1/skills/architect', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(skillArchitectSchema, req, res);
    if (!parsed) return;
    try {
      const draft = await architectSkillDraft(parsed);
      res.json(draft);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Skill Architect failed' });
    }
  });

  app.post('/api/v1/skills/autonomy', requireOperatorAuth, (req, res) => {
    const parsed = parseRequestBody(skillAutonomySchema, req, res);
    if (!parsed) return;
    try {
      const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
      const skill = skillRuntime.setSkillAutonomy(
        parsed.skillId,
        parsed.autonomyMode,
        sess?.actor || 'Owner'
      );
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json({ skill, skills: skillRuntime.listSkills() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Autonomy update failed' });
    }
  });

  app.post('/api/v1/skills/conflict-policy', requireOperatorAuth, (req, res) => {
    const parsed = parseRequestBody(conflictPolicySchema, req, res);
    if (!parsed) return;
    const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
    const runtime = skillRuntime.setConflictPolicy(parsed.conflictPolicy, sess?.actor || 'Owner');
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ runtime });
  });

  app.post('/api/v1/skills/laser-focus', requireOperatorAuth, (req, res) => {
    const parsed = parseRequestBody(laserFocusSchema, req, res);
    if (!parsed) return;
    const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
    const runtime = skillRuntime.setLaserFocus(
      parsed.enabled,
      parsed.epic,
      sess?.actor || 'Owner'
    );
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ runtime });
  });

  app.post('/api/v1/copilot/:proposalId/resolve', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(coPilotResolveSchema, req, res);
    if (!parsed) return;
    try {
      const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
      const result = await skillRuntime.resolveCoPilotProposal(
        String(req.params.proposalId),
        parsed.decision,
        sess?.actor || 'Owner'
      );
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Co-Pilot resolve failed' });
    }
  });

  app.post('/api/v1/telegram/command', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(telegramCommandSchema, req, res);
    if (!parsed) return;
    try {
      const sess = (req as Request & { operatorSession?: PersistedSessionRecord }).operatorSession;
      const result = await telegramNotifier.handleIncomingCommand(
        parsed.command,
        sess?.actor || 'Owner'
      );
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Telegram command failed' });
    }
  });

  app.post('/api/v1/telegram/webhook', async (req, res) => {
    const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
    const headerSecret = String(req.headers['x-telegram-bot-api-secret-token'] ?? '');
    if (webhookSecret) {
      const a = Buffer.from(headerSecret);
      const b = Buffer.from(webhookSecret);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(401).json({ error: 'Invalid Telegram webhook secret token' });
        return;
      }
    } else {
      const configuredChatId = process.env.TELEGRAM_CHAT_ID?.trim();
      const bodyObj = (req.body ?? {}) as {
        message?: { chat?: { id?: number | string }; text?: string };
        callback_query?: { message?: { chat?: { id?: number | string } }; data?: string };
      };
      const incomingChatId = String(
        bodyObj.callback_query?.message?.chat?.id ?? bodyObj.message?.chat?.id ?? ''
      );
      if (!configuredChatId || incomingChatId !== configuredChatId) {
        res.status(403).json({ error: 'Unauthorized Telegram webhook chat context' });
        return;
      }
    }

    const update = (req.body ?? {}) as {
      message?: { text?: string; from?: { username?: string } };
      callback_query?: { data?: string; from?: { username?: string } };
    };
    const rawCmd = update.callback_query?.data ?? update.message?.text ?? '';
    const actor = update.callback_query?.from?.username ?? update.message?.from?.username ?? 'TelegramWebhook';
    if (!rawCmd) {
      res.json({ ok: true, ignored: true });
      return;
    }
    const result = await telegramNotifier.handleIncomingCommand(rawCmd, actor);
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json(result);
  });

  app.get('/api/v1/ledger/trial-balance', requireOperatorAuth, (_req, res) => {
    const batches = store.state.glBatches ?? [];
    res.json({
      trialBalance: computeTrialBalance(batches),
      integrity: verifyLedgerIntegrity(batches),
      batches,
    });
  });

  app.get('/api/v1/dossiers', requireOperatorAuth, (_req, res) => {
    res.json({ dossiers: store.state.tradeDossiers ?? [] });
  });

  app.post('/api/v1/reference-feeds/toggle', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(referenceFeedToggleSchema, req, res);
    if (!parsed) return;
    referenceFeeds.setEnabled(parsed.enabled);
    const quotes = await referenceFeeds.refreshFeeds(store.state.activeEnvironment);
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ enabled: referenceFeeds.isEnabled(), quotes });
  });

  app.post('/api/v1/reference-feeds/refresh', requireOperatorAuth, async (_req, res) => {
    const quotes = await referenceFeeds.refreshFeeds(store.state.activeEnvironment);
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ enabled: referenceFeeds.isEnabled(), quotes });
  });

  app.post('/api/v1/leverage/sync-broker', requireOperatorAuth, async (_req, res) => {
    const env = store.state.activeEnvironment;
    const feedEnv: CapitalEnvironment = env === 'LIVE' ? 'LIVE' : 'DEMO';
    if (!capitalAdapter.hasActiveSession(feedEnv)) {
      res.status(400).json({ error: `Capital.com ${feedEnv} session required to sync broker leverage rules` });
      return;
    }
    try {
      await capitalAdapter.fetchAccountPreferences(feedEnv);
    } catch {
      // Non-fatal if endpoint temporarily unavailable
    }
    const targetEpics = Array.from(
      new Set([
        'EURUSD',
        'GOLD',
        'US500',
        'OIL_CRUDE',
        'AAPL',
        'BTCUSD',
        ...store.state.instruments.filter((i) => i.inWatchlist).map((i) => i.brokerEpic),
      ])
    ).slice(0, 16);
    let synced = 0;
    for (let i = 0; i < targetEpics.length; i += 4) {
      const batch = targetEpics.slice(i, i + 4);
      const results = await Promise.allSettled(
        batch.map((epic) => capitalAdapter.fetchMarketDetail(feedEnv, epic))
      );
      for (const r of results) {
        if (r.status === 'fulfilled') {
          mergeBrokerInstruments([r.value.instrument]);
          if (r.value.quote) {
            marketFeed.upsertQuote(feedEnv, r.value.quote);
            if (env === 'PAPER') {
              marketFeed.upsertQuote('PAPER', { ...r.value.quote, source: 'PAPER_SIM' });
            }
          }
          synced++;
        }
      }
    }
    for (const inst of store.state.instruments) {
      if (!inst.eligibilityReason.startsWith('Verified dealing rules')) {
        const acctLev = capitalAdapter.getPreferredLeverageForAssetClass(feedEnv, inst.assetClass);
        const lev = defaultLeverageForAssetClass(inst.assetClass, inst.brokerEpic, acctLev);
        inst.spec.leverageMax = lev.leverageMax;
        inst.spec.marginFactorPct = lev.marginFactorPct;
      }
    }
    await riskOms.reconcileBrokerState(env);
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ synced, totalEpics: targetEpics.length });
  });

  app.post('/api/v1/signals/:signalId/execute', requireOperatorAuth, async (req, res) => {
    const sig = store.state.signals.find((s) => s.signalId === req.params.signalId);
    if (!sig) {
      res.status(404).json({ error: 'Signal not found' });
      return;
    }
    const account = store.state.accounts.find((a) => a.environment === sig.environment);
    if (!account) {
      res.status(400).json({ error: 'No account for signal environment' });
      return;
    }
    const outcome = await executionOrchestrator.submitIntent({
      environment: sig.environment,
      accountId: account.accountId,
      instrumentId: sig.instrumentId,
      origin: 'STRATEGY',
      strategyId: sig.strategyId,
      direction: sig.direction,
      orderType: 'MARKET',
      requestedSize: store.state.tradingDefaults.defaultQuantity,
      stopLoss: sig.suggestedStop,
      takeProfit: sig.suggestedTarget,
      idempotencyKey: `sig-${sig.signalId}`,
      actor: sig.strategyId,
      autoResizeToRecommended: false,
    });
    if (!outcome.command) {
      sig.status = 'RISK_BLOCKED';
      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      res.status(400).json({ error: outcome.rejectedReasons.join('; '), preflight: outcome.preflight });
      return;
    }
    sig.status = 'EXECUTED';
    sig.linkedCommandId = outcome.command.commandId;
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ signal: sig, order: outcome.command });
  });

  app.post('/api/v1/signals/:signalId/dismiss', requireOperatorAuth, (req, res) => {
    const sig = store.state.signals.find((s) => s.signalId === req.params.signalId);
    if (!sig) {
      res.status(404).json({ error: 'Signal not found' });
      return;
    }
    sig.status = 'DISMISSED';
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ signal: sig });
  });

  // --- Configuration Governance (ATP-CONFIG-001) ---
  app.post('/api/v1/config/apply', requireOperatorAuth, (req, res) => {
    const { scope, environment, payload, summary } = req.body as {
      scope: ConfigRevisionRecord['scope'];
      environment?: BrokerEnvironment | 'GLOBAL';
      payload: Record<string, unknown>;
      summary?: string;
    };
    const env: BrokerEnvironment =
      environment === 'LIVE' || environment === 'DEMO' || environment === 'PAPER'
        ? environment
        : 'DEMO';
    let previousSnapshot: Record<string, unknown> = {};
    let nextSnapshot: Record<string, unknown> = {};
    let newVersion = 1;

    if (scope === 'RISK_POLICY') {
      const current = store.state.riskPolicy[env];
      previousSnapshot = { ...current };
      const updated = {
        ...current,
        ...payload,
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
        updatedBy: 'Owner',
      };
      const maxRisk = Number(updated.maxRiskPerTradePct);
      const dailyCap = Number(updated.dailyLossCapPct);
      const weeklyCap = Number(updated.weeklyLossCapPct);
      const maxDd = Number(updated.maxDrawdownPct);
      const maxExp = Number(updated.maxPortfolioExposurePct);
      const minReserve = Number(updated.marginReserveMinPct);
      const maxPos = Number(updated.maxConcurrentPositions);

      if (!Number.isFinite(maxRisk) || maxRisk < 0.05 || maxRisk > 25) {
        res.status(400).json({ error: 'Max Risk / Trade (%) must be between 0.05% and 25%' });
        return;
      }
      if (!Number.isFinite(dailyCap) || dailyCap < 0.1 || dailyCap > 80) {
        res.status(400).json({ error: 'Daily Loss Cap (%) must be between 0.1% and 80%' });
        return;
      }
      if (!Number.isFinite(weeklyCap) || weeklyCap < 0.1 || weeklyCap > 90) {
        res.status(400).json({ error: 'Weekly Loss Cap (%) must be between 0.1% and 90%' });
        return;
      }
      if (!Number.isFinite(maxDd) || maxDd < 0.5 || maxDd > 95) {
        res.status(400).json({ error: 'Max Drawdown (%) must be between 0.5% and 95%' });
        return;
      }
      if (!Number.isFinite(maxExp) || maxExp < 1 || maxExp > 2000) {
        res.status(400).json({ error: 'Max Portfolio Exposure (%) must be between 1% and 2000%' });
        return;
      }
      if (!Number.isFinite(minReserve) || minReserve < 0 || minReserve > 95) {
        res.status(400).json({
          error:
            'Margin Reserve Minimum (%) measures free equity remaining post-trade and must be between 0% and 95% (e.g. 25%).',
        });
        return;
      }
      if (!Number.isInteger(maxPos) || maxPos < 1 || maxPos > 100) {
        res.status(400).json({ error: 'Max Concurrent Positions must be an integer between 1 and 100' });
        return;
      }
      store.state.riskPolicy[env] = updated;
      nextSnapshot = { ...updated };
      newVersion = updated.revision;
    } else if (scope === 'TRADING_DEFAULTS') {
      previousSnapshot = { ...store.state.tradingDefaults };
      const updated = {
        ...store.state.tradingDefaults,
        ...payload,
        revision: store.state.tradingDefaults.revision + 1,
      };
      if (!Number.isFinite(Number(updated.defaultQuantity)) || Number(updated.defaultQuantity) <= 0) {
        res.status(400).json({ error: 'Default quantity must be greater than 0' });
        return;
      }
      if (!Number.isFinite(Number(updated.slippageToleranceBps)) || Number(updated.slippageToleranceBps) < 0 || Number(updated.slippageToleranceBps) > 500) {
        res.status(400).json({ error: 'Slippage tolerance (bps) must be between 0 and 500' });
        return;
      }
      store.state.tradingDefaults = updated;
      nextSnapshot = { ...updated };
      newVersion = updated.revision;
    } else if (scope === 'CAPITAL_ALLOCATION') {
      previousSnapshot = { ...store.state.capitalAllocation };
      const updated = {
        ...store.state.capitalAllocation,
        ...payload,
        allocationMode:
          payload.allocationMode === 'ASSET_CLASS_BUDGETS'
            ? 'ASSET_CLASS_BUDGETS'
            : payload.allocationMode === 'FLEXIBLE_POOL'
            ? 'FLEXIBLE_POOL'
            : store.state.capitalAllocation.allocationMode ?? 'FLEXIBLE_POOL',
        revision: store.state.capitalAllocation.revision + 1,
      };
      if (
        payload.allocationMode !== undefined &&
        payload.allocationMode !== 'FLEXIBLE_POOL' &&
        payload.allocationMode !== 'ASSET_CLASS_BUDGETS'
      ) {
        res.status(400).json({ error: 'allocationMode must be FLEXIBLE_POOL or ASSET_CLASS_BUDGETS' });
        return;
      }
      const parts = [
        Number(updated.commodityBudgetPct),
        Number(updated.fxBudgetPct),
        Number(updated.indexBudgetPct),
        Number(updated.equityCryptoBudgetPct),
        Number(updated.reserveCashPct),
      ];
      if (parts.some((n) => !Number.isFinite(n) || n < 0 || n > 100)) {
        res.status(400).json({ error: 'Allocation percentages must be between 0% and 100%' });
        return;
      }
      const totalSum = parts.reduce((a, b) => a + b, 0);
      if (Math.abs(totalSum - 100) > 0.01) {
        res.status(400).json({
          error: `Capital allocation budgets plus reserve cash must total 100% (currently ${totalSum.toFixed(1)}%)`,
        });
        return;
      }
      updated.totalAllocatedPct = Number((100 - Number(updated.reserveCashPct)).toFixed(1));
      store.state.capitalAllocation = updated;
      nextSnapshot = { ...updated };
      newVersion = updated.revision;
    } else if (scope === 'POSITION_SIZING') {
      previousSnapshot = { ...store.state.positionSizing };
      store.state.positionSizing = {
        ...store.state.positionSizing,
        ...payload,
        revision: store.state.positionSizing.revision + 1,
      };
      nextSnapshot = { ...store.state.positionSizing };
      newVersion = store.state.positionSizing.revision;
    } else if (scope === 'LEVERAGE_MARGIN') {
      previousSnapshot = { ...store.state.leverageMargin };
      const updated = {
        ...store.state.leverageMargin,
        ...payload,
        revision: store.state.leverageMargin.revision + 1,
      };
      if (!Number.isFinite(Number(updated.preferredLeverageCap)) || Number(updated.preferredLeverageCap) < 1 || Number(updated.preferredLeverageCap) > 500) {
        res.status(400).json({ error: 'Preferred leverage cap must be between 1x and 500x' });
        return;
      }
      store.state.leverageMargin = updated;
      nextSnapshot = { ...updated };
      newVersion = updated.revision;
    } else if (scope === 'INDICATORS') {
      previousSnapshot = { ...store.state.indicatorDefaults };
      const updated = {
        ...store.state.indicatorDefaults,
        ...payload,
        revision: store.state.indicatorDefaults.revision + 1,
      };
      if (
        !Number.isFinite(Number(updated.smaPeriod)) ||
        updated.smaPeriod < 2 ||
        updated.smaPeriod > 400 ||
        !Number.isFinite(Number(updated.emaFast)) ||
        updated.emaFast < 2 ||
        updated.emaFast > 400 ||
        !Number.isFinite(Number(updated.emaSlow)) ||
        updated.emaSlow < 2 ||
        updated.emaSlow > 400
      ) {
        res.status(400).json({ error: 'Indicator periods must be between 2 and 400 bars' });
        return;
      }
      store.state.indicatorDefaults = updated;
      nextSnapshot = { ...updated };
      newVersion = updated.revision;
    } else if (scope === 'AUDIO_ALERTS') {
      previousSnapshot = { ...store.state.audioAlerts };
      const updated = { ...store.state.audioAlerts, ...payload };
      updated.masterVolume = Math.max(0, Math.min(100, Number(updated.masterVolume)));
      store.state.audioAlerts = updated;
      nextSnapshot = { ...updated };
    } else if (scope === 'USER_PREFS') {
      previousSnapshot = { ...store.state.preferences };
      store.state.preferences = { ...store.state.preferences, ...payload };
      nextSnapshot = { ...store.state.preferences };
    } else {
      res.status(400).json({ error: `Unsupported configuration scope: ${String(scope)}` });
      return;
    }

    const rev: ConfigRevisionRecord = {
      revisionId: `cfg-${crypto.randomBytes(4).toString('hex')}`,
      scope,
      environment: scope === 'RISK_POLICY' ? env : 'GLOBAL',
      version: newVersion,
      summary: summary || `Applied ${scope} revision v${newVersion}`,
      changedKeys: Object.keys(payload),
      previousSnapshot,
      nextSnapshot,
      appliedBy: 'Owner',
      appliedAt: new Date().toISOString(),
    };
    store.state.configRevisions.unshift(rev);
    store.appendAudit({
      actor: 'Owner',
      domain: 'CONFIG',
      environment: rev.environment,
      action: `CONFIG_${scope}_APPLIED`,
      correlationId: rev.revisionId,
      summary: rev.summary,
    });
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ revision: rev });
  });

  app.post('/api/v1/config/rollback/:revisionId', requireOperatorAuth, (req, res) => {
    const target = store.state.configRevisions.find(
      (r) => r.revisionId === req.params.revisionId
    );
    if (!target) {
      res.status(404).json({ error: 'Revision not found' });
      return;
    }
    if (!target.previousSnapshot || Object.keys(target.previousSnapshot).length === 0) {
      res.status(400).json({ error: 'No previous snapshot available to roll back' });
      return;
    }
    if (
      target.scope === 'RISK_POLICY' &&
      (target.environment === 'PAPER' || target.environment === 'DEMO' || target.environment === 'LIVE')
    ) {
      const current = store.state.riskPolicy[target.environment];
      store.state.riskPolicy[target.environment] = {
        ...(target.previousSnapshot as unknown as typeof current),
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
        updatedBy: 'Rollback',
      };
    } else if (target.scope === 'TRADING_DEFAULTS') {
      store.state.tradingDefaults = {
        ...(target.previousSnapshot as unknown as typeof store.state.tradingDefaults),
        revision: store.state.tradingDefaults.revision + 1,
      };
    } else if (target.scope === 'CAPITAL_ALLOCATION') {
      store.state.capitalAllocation = {
        ...(target.previousSnapshot as unknown as typeof store.state.capitalAllocation),
        revision: store.state.capitalAllocation.revision + 1,
      };
    } else if (target.scope === 'POSITION_SIZING') {
      store.state.positionSizing = {
        ...(target.previousSnapshot as unknown as typeof store.state.positionSizing),
        revision: store.state.positionSizing.revision + 1,
      };
    } else if (target.scope === 'LEVERAGE_MARGIN') {
      store.state.leverageMargin = {
        ...(target.previousSnapshot as unknown as typeof store.state.leverageMargin),
        revision: store.state.leverageMargin.revision + 1,
      };
    } else if (target.scope === 'INDICATORS') {
      store.state.indicatorDefaults = {
        ...(target.previousSnapshot as unknown as typeof store.state.indicatorDefaults),
        revision: store.state.indicatorDefaults.revision + 1,
      };
    } else if (target.scope === 'AUDIO_ALERTS') {
      store.state.audioAlerts = target.previousSnapshot as unknown as typeof store.state.audioAlerts;
    } else if (target.scope === 'USER_PREFS') {
      store.state.preferences = target.previousSnapshot as unknown as typeof store.state.preferences;
    }
    store.appendAudit({
      actor: 'Owner',
      domain: 'CONFIG',
      environment: target.environment,
      action: 'CONFIG_ROLLBACK',
      correlationId: target.revisionId,
      summary: `Rolled back ${target.scope} from ${target.revisionId}`,
    });
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ ok: true });
  });

  // --- Emergency Controls, Notifications, Incidents, Backups ---
  app.post('/api/v1/emergency', requireOperatorAuth, async (req, res) => {
    const parsed = parseRequestBody(emergencyActionSchema, req, res);
    if (!parsed) return;
    const { action, epic, strategyId, reason } = parsed;

    const em = store.state.emergency;
    em.lastUpdatedAt = new Date().toISOString();

    if (action === 'SUSPEND_ALL') {
      em.globalNewEntriesBlocked = true;
      em.reason = reason || 'Manual Emergency Entry Halt';
    } else if (action === 'RESUME_ALL') {
      em.globalNewEntriesBlocked = false;
      em.demoNewEntriesBlocked = false;
      em.reason = null;
    } else if (action === 'TOGGLE_EPIC_BLOCK' && epic) {
      const i = em.blockedEpics.indexOf(epic);
      if (i >= 0) em.blockedEpics.splice(i, 1);
      else em.blockedEpics.push(epic);
    } else if (action === 'TOGGLE_STRATEGY_BLOCK' && strategyId) {
      const i = em.blockedStrategyIds.indexOf(strategyId);
      if (i >= 0) em.blockedStrategyIds.splice(i, 1);
      else em.blockedStrategyIds.push(strategyId);
    } else if (action === 'CANCEL_WORKING_ORDERS') {
      const working = store.state.orders.filter(
        (o) =>
          o.environment === store.state.activeEnvironment &&
          o.orderType !== 'MARKET' &&
          (o.state === 'CONFIRMED' || o.state === 'SUBMITTED')
      );
      for (const w of working) {
        await riskOms.cancelWorkingOrder(w.commandId, 'Emergency Control');
      }
    } else if (action === 'CLOSE_ALL_POSITIONS') {
      const env = store.state.activeEnvironment;
      const open = store.state.positions.filter(
        (p) => p.environment === env && p.status === 'OPEN'
      );
      for (const p of open) {
        await riskOms.closePosition(p.positionId, 'Emergency Flatten');
      }
    }

    store.appendAudit({
      actor: 'Owner',
      domain: 'EMERGENCY',
      environment: store.state.activeEnvironment,
      action: `EMERGENCY_${action}`,
      correlationId: `emg-${Date.now()}`,
      summary: `Executed emergency action ${action}${reason ? `: ${reason}` : ''}`,
    });
    store.pushNotification({
      category: 'RISK',
      severity: action === 'RESUME_ALL' ? 'INFO' : 'CRITICAL',
      environment: store.state.activeEnvironment,
      title: `Emergency Action: ${action}`,
      message: em.reason || 'Emergency control state updated and audited.',
    });
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ emergency: em });
  });

  app.post('/api/v1/notifications/ack-all', requireOperatorAuth, (_req, res) => {
    for (const n of store.state.notifications) {
      n.acknowledged = true;
    }
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ ok: true });
  });

  app.post('/api/v1/incidents/:incidentId/resolve', requireOperatorAuth, (req, res) => {
    const inc = store.state.incidents.find((i) => i.incidentId === req.params.incidentId);
    if (!inc) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }
    inc.status = 'RESOLVED';
    inc.blocksNewEntries = false;
    inc.resolvedAt = new Date().toISOString();
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ incident: inc });
  });

  app.post('/api/v1/backups', requireOperatorAuth, (_req, res) => {
    const snap = store.createBackup('Owner-Triggered Verified Snapshot');
    store.appendAudit({
      actor: 'Owner',
      domain: 'BACKUP',
      environment: 'GLOBAL',
      action: 'BACKUP_CREATED',
      correlationId: snap.snapshotId,
      summary: `Created verified snapshot ${snap.snapshotId} (${snap.sizeBytes} bytes)`,
    });
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ backup: snap });
  });

  // --- Workspaces (Drag & Dock Persistence) ---
  app.post('/api/v1/workspaces', requireOperatorAuth, (req, res) => {
    const { layout } = (req.body ?? {}) as { layout?: WorkstationSnapshot['workspaces'][number] };
    if (!layout || !layout.layoutId || !layout.name || !Array.isArray(layout.widgets)) {
      res.status(400).json({ error: 'Valid workspace layout object is required' });
      return;
    }
    const idx = store.state.workspaces.findIndex((w) => w.layoutId === layout.layoutId);
    const next = { ...layout, updatedAt: new Date().toISOString() };
    if (idx >= 0) {
      store.state.workspaces[idx] = next;
    } else {
      store.state.workspaces.push(next);
    }
    store.state.activeWorkspaceId = next.layoutId;
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ workspace: next });
  });

  app.post('/api/v1/workspaces/activate/:layoutId', requireOperatorAuth, (req, res) => {
    const found = store.state.workspaces.find((w) => w.layoutId === req.params.layoutId);
    if (!found) {
      res.status(404).json({ error: 'Workspace layout not found' });
      return;
    }
    store.state.activeWorkspaceId = found.layoutId;
    store.save();
    broadcast({ type: 'SNAPSHOT_UPDATED' });
    res.json({ activeWorkspaceId: found.layoutId });
  });

  // --- Capital.com Session Keepalive (4 min) & Authoritative Broker Reconciliation (15s) ---
  setInterval(async () => {
    for (const env of ['DEMO', 'LIVE'] as const) {
      if (capitalAdapter.hasActiveSession(env)) {
        await capitalAdapter.ping(env);
      }
    }
  }, 4 * 60_000);

  let isReconciling = false;
  let lastQuoteSweepMs = 0;
  let reconcileCycleCount = 0;
  const runReconcileCycle = async () => {
    if (isReconciling) return;
    isReconciling = true;
    reconcileCycleCount += 1;
    try {
      const env = store.state.activeEnvironment;
      const pollEnv: CapitalEnvironment = env === 'LIVE' ? 'LIVE' : 'DEMO';
      const otherEnv: CapitalEnvironment = pollEnv === 'DEMO' ? 'LIVE' : 'DEMO';
      const fullSubSweep = reconcileCycleCount % 4 === 1;

      if (env === 'PAPER') {
        const paperRes = await riskOms.reconcileBrokerState('PAPER');
        const supPaper = await positionSupervision.runSupervisionSweep('PAPER', false).catch(() => []);
        if (paperRes.changed || paperRes.closedPositions.length > 0 || supPaper.length > 0) {
          broadcast({ type: 'SNAPSHOT_UPDATED' });
        }
      }

      if (capitalAdapter.hasActiveSession(pollEnv)) {
        const { closedPositions, changed } = await riskOms.reconcileBrokerState(pollEnv, {
          fullSubAccountSweep: fullSubSweep,
        });
        const supervisionEvents = await positionSupervision
          .runSupervisionSweep(pollEnv, false)
          .catch(() => []);
        if (closedPositions.length > 0) {
          broadcast({
            type: 'POSITION_CLOSED',
            environment: pollEnv,
            positions: closedPositions,
            timestamp: new Date().toISOString(),
          });
        }
        if (changed || closedPositions.length > 0 || supervisionEvents.length > 0) {
          broadcast({ type: 'SNAPSHOT_UPDATED' });
        }
      }

      if (fullSubSweep && capitalAdapter.hasActiveSession(otherEnv)) {
        const secRes = await riskOms
          .reconcileBrokerState(otherEnv, { fullSubAccountSweep: true })
          .catch(() => ({ closedPositions: [], changed: false }));
        if (secRes.changed || secRes.closedPositions.length > 0) {
          broadcast({ type: 'SNAPSHOT_UPDATED' });
        }
      }

      if (!capitalAdapter.hasActiveSession(pollEnv)) return;

      const nowMs = Date.now();
      if (nowMs - lastQuoteSweepMs >= 10_000) {
        lastQuoteSweepMs = nowMs;
        const wsSubscribed = new Set(capitalAdapter.getSubscribedEpics(pollEnv));
        const streamLive = capitalAdapter.isStreamConnected(pollEnv);
        const priorityEpics = Array.from(
          new Set([
            ...store.state.instruments.filter((i) => i.inWatchlist).map((i) => i.brokerEpic),
            ...store.state.strategies.flatMap((s) => s.assignedEpics),
            ...store.state.positions
              .filter((p) => (p.environment === env || p.environment === pollEnv) && p.status === 'OPEN')
              .map((p) => p.brokerEpic),
          ])
        );
        const staleOrUnstreamed = priorityEpics.filter((epic) => {
          if (!streamLive || !wsSubscribed.has(epic)) return true;
          const q = marketFeed.getQuote(pollEnv, epic);
          return !q || nowMs - new Date(q.ingestedAt).getTime() > 12_000;
        });

        if (staleOrUnstreamed.length > 0) {
          const { quotes } = await capitalAdapter.fetchMarkets(
            pollEnv,
            undefined,
            staleOrUnstreamed.slice(0, 40)
          );
          for (const q of quotes) {
            marketFeed.upsertQuote(pollEnv, q);
            if (pollEnv === 'DEMO') {
              const paperQ: MarketQuote = { ...q, source: 'PAPER_SIM' };
              marketFeed.upsertQuote('PAPER', paperQ);
              paperAdapter.evaluateTick(paperQ);
            }
          }
          if (quotes.length > 0) {
            riskOms.refreshAccountMarkToMarket();
            broadcast({
              type: 'TICK',
              quotes,
              accounts: store.state.accounts,
              positions: store.state.positions.filter((p) => p.status === 'OPEN'),
              timestamp: new Date().toISOString(),
            });
          }
        }

        marketFeed.refreshFreshness(pollEnv, store.state.riskPolicy[pollEnv].maxQuoteAgeMs);
        if (pollEnv === 'DEMO') {
          marketFeed.refreshFreshness('PAPER', store.state.riskPolicy.PAPER.maxQuoteAgeMs);
        }
      }
    } catch {
      // Transient poll errors are tolerated
    } finally {
      isReconciling = false;
      const env = store.state.activeEnvironment;
      const hasActiveExposure =
        store.state.positions.some((p) => p.environment === env && p.status === 'OPEN') ||
        store.state.orders.some(
          (o) =>
            o.environment === env &&
            ((o.orderType !== 'MARKET' && o.state === 'CONFIRMED') ||
              o.state === 'UNKNOWN' ||
              o.state === 'SUBMISSION_PENDING')
        );
      setTimeout(runReconcileCycle, hasActiveExposure ? 2_500 : 10_000);
    }
  };
  setTimeout(runReconcileCycle, 3_000);

  // Strategy signal scan every 18 seconds ONLY on authentic Capital.com sessions & bars
  let isScanningSignals = false;
  setInterval(async () => {
    if (isScanningSignals) return;
    isScanningSignals = true;
    try {
      let stateChanged = false;
      const nowMs = Date.now();
      for (const sig of store.state.signals) {
        if (sig.status === 'ACTIVE' && nowMs > Date.parse(sig.expiresAt)) {
          sig.status = 'EXPIRED';
          stateChanged = true;
        }
      }

      const env = store.state.activeEnvironment;
      const feedEnv: CapitalEnvironment = env === 'LIVE' ? 'LIVE' : 'DEMO';
      const envEntryBlocked =
        store.state.emergency.globalNewEntriesBlocked ||
        (env === 'DEMO' && store.state.emergency.demoNewEntriesBlocked) ||
        (env === 'LIVE' && store.state.emergency.liveNewEntriesBlocked);

      if (!capitalAdapter.hasActiveSession(feedEnv)) {
        if (stateChanged) {
          store.save();
          broadcast({ type: 'SNAPSHOT_UPDATED' });
        }
        return;
      }
      if (!store.state.riskPolicy[env].allowAutomatedTrading || envEntryBlocked) {
        if (stateChanged) {
          store.save();
          broadcast({ type: 'SNAPSHOT_UPDATED' });
        }
        return;
      }

      const activeAccount = store.state.accounts.find((a) => a.environment === env);
      const allowedUniverse = store.state.atieConfig.automatedEpicsByEnv?.[env] ?? [];
      if (allowedUniverse.length === 0) {
        if (stateChanged) {
          store.save();
          broadcast({ type: 'SNAPSHOT_UPDATED' });
        }
        return;
      }

      for (const strat of store.state.strategies) {
        if (!strat.armedEnvironments.includes(env)) continue;
        for (const epic of strat.assignedEpics) {
          if (!allowedUniverse.includes(epic.toUpperCase())) continue;
          const inst = store.state.instruments.find((i) => i.brokerEpic === epic);
          const quote = marketFeed.getQuote(env, epic);
          if (!inst || !quote) continue;

          let candles = marketFeed.getCandles(feedEnv, epic, strat.resolution, 30_000);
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
          if (compat.result !== 'ELIGIBLE') continue;

          const existingActive = store.state.signals.find(
            (s) =>
              s.strategyId === strat.strategyId &&
              s.brokerEpic === epic &&
              s.status === 'ACTIVE'
          );
          if (existingActive) continue;

          const sig = evaluateLiveSignal(strat, inst, candles, quote, env);
          if (sig) {
            const opposing = store.state.signals.find(
              (s) =>
                s.brokerEpic === epic &&
                s.environment === env &&
                s.status === 'ACTIVE' &&
                s.direction !== sig.direction
            );
            if (opposing) {
              sig.status = 'CONFLICT_NETTED';
            }
            store.state.signals.unshift(sig);
            if (store.state.signals.length > 80) store.state.signals.length = 80;
            strat.lastSignalAt = sig.createdAt;
            strat.totalSignalsToday += 1;
            stateChanged = true;

            const canAutoTradeLive = env !== 'LIVE' || Boolean(activeAccount?.liveArmed);
            const hasOpenOnEpic = store.state.positions.some(
              (p) => p.environment === env && p.brokerEpic === epic && p.status === 'OPEN'
            );
            if (
              sig.status === 'ACTIVE' &&
              strat.autoExecute &&
              canAutoTradeLive &&
              activeAccount &&
              !hasOpenOnEpic
            ) {
              const initialQty = Math.max(
                inst.spec.minDealSize,
                Math.min(store.state.tradingDefaults.defaultQuantity, inst.spec.maxDealSize)
              );
              try {
                const outcome = await executionOrchestrator.submitIntent({
                  environment: env,
                  accountId: activeAccount.accountId,
                  instrumentId: inst.instrumentId,
                  origin: 'STRATEGY',
                  strategyId: strat.strategyId,
                  direction: sig.direction,
                  orderType: 'MARKET',
                  requestedSize: initialQty,
                  stopLoss: sig.suggestedStop,
                  takeProfit: sig.suggestedTarget,
                  idempotencyKey: `auto-sig-${sig.signalId}`,
                  actor: strat.strategyId,
                  autoResizeToRecommended: true,
                });
                if (outcome.command) {
                  sig.status = 'EXECUTED';
                  sig.linkedCommandId = outcome.command.commandId;
                  store.pushNotification({
                    category: 'STRATEGY',
                    severity: 'INFO',
                    environment: env,
                    title: `Auto-Executed ${strat.strategyId}`,
                    message: `${sig.direction} ${outcome.command.size} ${sig.brokerEpic} @ ${outcome.command.executedPrice ?? outcome.command.requestedPrice}`,
                  });
                } else {
                  sig.status = 'RISK_BLOCKED';
                }
              } catch {
                sig.status = 'RISK_BLOCKED';
              }
            }
          }
        }
      }
      if (stateChanged) {
        store.save();
        broadcast({ type: 'SNAPSHOT_UPDATED' });
      }
    } finally {
      isScanningSignals = false;
    }
  }, 18_000);

  // Atheer AI (ATIE) Autonomous Trading Cycle (every 25 seconds & manual trigger)
  let isRunningAtieCycle = false;
  async function runAtieAutonomousCycle(triggerSource: 'SCHEDULED' | 'MANUAL_TRIGGER') {
    if (isRunningAtieCycle) {
      return { executed: 0, evaluated: 0, skipped: 'Cycle already running' };
    }
    const cfg = store.state.atieConfig;
    const env = store.state.activeEnvironment;
    const feedEnv: CapitalEnvironment = env === 'LIVE' ? 'LIVE' : 'DEMO';
    if (!cfg.enabled && triggerSource === 'SCHEDULED') {
      return { executed: 0, evaluated: 0, skipped: 'ATIE autonomous engine paused' };
    }
    if (!capitalAdapter.hasActiveSession(feedEnv)) {
      if (triggerSource === 'MANUAL_TRIGGER') {
        throw new Error(`Authenticate Capital.com ${feedEnv} session in API Vault before running ATIE`);
      }
      return { executed: 0, evaluated: 0, skipped: `No active ${feedEnv} session` };
    }

    // Protective active position management precedes new-entry gates (ADR-001)
    if (cfg.activeTradeManagementEnabled !== false) {
      await positionSupervision
        .evaluateActivePortfolio(env, triggerSource === 'MANUAL_TRIGGER')
        .catch(() => []);
    }

    const emergencyBlocked =
      store.state.emergency.globalNewEntriesBlocked ||
      (env === 'DEMO' && store.state.emergency.demoNewEntriesBlocked) ||
      (env === 'LIVE' && store.state.emergency.liveNewEntriesBlocked);
    if (!store.state.riskPolicy[env].allowAutomatedTrading || emergencyBlocked) {
      return {
        executed: 0,
        evaluated: 0,
        skipped: emergencyBlocked ? 'Emergency entry halt active' : `Automated trading disabled in ${env} Risk Policy`,
      };
    }

    isRunningAtieCycle = true;
    let evaluated = 0;
    let executed = 0;
    try {
      const nowMs = Date.now();
      cfg.lastScanAt = new Date(nowMs).toISOString();
      const activeAccount = store.state.accounts.find((a) => a.environment === env);
      const canAutoTradeEnv = env !== 'LIVE' || Boolean(activeAccount?.liveArmed);

      const candidateEpics = Array.from(
        new Set(
          (cfg.automatedEpicsByEnv?.[env] ?? [])
            .map((e) => String(e).trim().toUpperCase())
            .filter(Boolean)
        )
      );

      if (candidateEpics.length === 0) {
        store.save();
        broadcast({ type: 'SNAPSHOT_UPDATED' });
        return {
          executed: 0,
          evaluated: 0,
          skipped: `Owner Automated Universe for ${env} is empty — no automated new entries permitted (open positions supervised)`,
        };
      }

      const higherRes: CandleResolution =
        cfg.resolution === 'MINUTE' || cfg.resolution === 'MINUTE_5' || cfg.resolution === 'MINUTE_15'
          ? 'HOUR'
          : 'DAY';

      for (const epic of candidateEpics) {
        const inst = store.state.instruments.find((i) => i.brokerEpic === epic);
        if (!inst) continue;

        const openAtiePositions = store.state.positions.filter(
          (p) => p.environment === env && p.status === 'OPEN' && p.strategyId === 'ATIE-AUTO'
        );
        if (openAtiePositions.length >= cfg.maxConcurrentPositions) {
          break;
        }

        const hasOpenOnEpic = store.state.positions.some(
          (p) => p.environment === env && p.brokerEpic === epic && p.status === 'OPEN'
        );
        if (hasOpenOnEpic) continue;

        const lastExec = cfg.recentDecisions.find(
          (d) =>
            d.environment === env &&
            d.epic === epic &&
            d.executionStatus === 'EXECUTED' &&
            nowMs - Date.parse(d.timestamp) < cfg.cooldownMinutes * 60_000
        );
        if (lastExec) continue;

        let quote = marketFeed.getQuote(env, epic);
        if (!quote || nowMs - Date.parse(quote.ingestedAt) > store.state.riskPolicy[env].maxQuoteAgeMs) {
          try {
            const detail = await capitalAdapter.fetchMarketDetail(feedEnv, epic);
            mergeBrokerInstruments([detail.instrument]);
            if (detail.quote) {
              marketFeed.upsertQuote(feedEnv, detail.quote);
              if (env === 'PAPER') {
                const paperQ: MarketQuote = { ...detail.quote, source: 'PAPER_SIM' };
                marketFeed.upsertQuote('PAPER', paperQ);
                quote = paperQ;
              } else {
                quote = detail.quote;
              }
            }
          } catch {
            // Keep existing quote if REST refresh fails
          }
        }
        if (!quote || quote.quality !== 'VALID') continue;

        let candles = marketFeed.getCandles(feedEnv, epic, cfg.resolution, 30_000);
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

        let higherCandles = marketFeed.getCandles(feedEnv, epic, higherRes, 120_000);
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
          account: activeAccount,
        });
        evaluated += 1;

        let executionStatus: 'EXECUTED' | 'RISK_BLOCKED' | 'DISARMED_WAIT' | 'SKIPPED' | 'SIGNAL_ONLY' =
          'SKIPPED';
        let linkedCommandId: string | null = null;
        let summary = analysis.verdictReason;
        let loggedSize: number | null = analysis.proposal?.suggestedSize ?? null;

        if (analysis.verdict === 'ACTIONABLE_PROPOSAL' && analysis.proposal) {
          if (!cfg.autoExecute) {
            executionStatus = 'SIGNAL_ONLY';
            summary = `Auto-Trade is OFF (Signal-Only mode). Enable Auto-Trade ON in ATIE Engine to route ${analysis.proposal.direction} ${analysis.proposal.suggestedSize} ${epic} (${analysis.proposal.rewardRiskRatio}R, est. ${
              analysis.proposal.expectedValueNetCostR >= 0 ? '+' : ''
            }${analysis.proposal.expectedValueNetCostR}R net EV) to market.`;
          } else if (!canAutoTradeEnv || !activeAccount) {
            executionStatus = 'DISARMED_WAIT';
            summary = 'Actionable ATIE setup waiting for owner LIVE arming confirmation.';
          } else {
            try {
              const outcome = await executionOrchestrator.submitIntent({
                environment: env,
                accountId: activeAccount.accountId,
                instrumentId: inst.instrumentId,
                origin: 'ATIE_AUTONOMOUS',
                strategyId: 'ATIE-AUTO',
                direction: analysis.proposal.direction,
                orderType: 'MARKET',
                requestedSize: analysis.proposal.suggestedSize,
                stopLoss: analysis.proposal.stopLoss,
                takeProfit: analysis.proposal.takeProfit,
                idempotencyKey: `atie-${analysis.analysisId}`,
                actor: 'ATIE-AUTO',
                autoResizeToRecommended: true,
              });
              if (outcome.command) {
                const order = outcome.command;
                executionStatus = 'EXECUTED';
                linkedCommandId = order.commandId;
                loggedSize = order.size;
                executed += 1;
                summary = `Executed ${order.direction} ${order.size} ${epic} @ ${order.executedPrice ?? order.requestedPrice} (${order.state})`;
                store.pushNotification({
                  category: 'STRATEGY',
                  severity: 'INFO',
                  environment: env,
                  title: `ATIE Auto-Trade: ${order.direction} ${epic}`,
                  message: summary,
                });
              } else {
                executionStatus = 'RISK_BLOCKED';
                summary = `Risk Preflight blocked: ${outcome.rejectedReasons.join('; ') || 'Risk limit'}`;
              }
            } catch (err) {
              executionStatus = 'RISK_BLOCKED';
              summary = err instanceof Error ? err.message : 'Broker order submission failed';
            }
          }
        }

        // Only log actionable events or manual trigger evaluations to avoid spamming identical WAIT rows
        if (analysis.verdict === 'ACTIONABLE_PROPOSAL' || triggerSource === 'MANUAL_TRIGGER') {
          cfg.recentDecisions.unshift({
            decisionId: `atiedec-${crypto.randomBytes(4).toString('hex')}`,
            timestamp: new Date().toISOString(),
            environment: env,
            epic,
            resolution: cfg.resolution,
            regime: analysis.regime,
            verdict: analysis.verdict,
            executionStatus,
            direction: analysis.proposal?.direction ?? null,
            size: loggedSize,
            linkedCommandId,
            summary,
          });
          if (cfg.recentDecisions.length > 40) cfg.recentDecisions.length = 40;
        }
      }

      store.save();
      broadcast({ type: 'SNAPSHOT_UPDATED' });
      return { executed, evaluated };
    } finally {
      isRunningAtieCycle = false;
    }
  }

  setInterval(() => {
    runAtieAutonomousCycle('SCHEDULED').catch(() => {
      // Tolerate transient poll failures
    });
  }, 25_000);

  // Plug-and-Play Skill Loop (runs when skillRuntime.isBotActive is enabled)
  let isRunningSkillLoop = false;
  setInterval(async () => {
    if (isRunningSkillLoop) return;
    const rt = skillRuntime.getRuntimeState();
    if (!rt.isBotActive) return;
    const env = store.state.activeEnvironment;
    const feedEnv: CapitalEnvironment = env === 'LIVE' ? 'LIVE' : 'DEMO';
    if (!capitalAdapter.hasActiveSession(feedEnv) && env !== 'PAPER') return;

    isRunningSkillLoop = true;
    try {
      const resTf: CandleResolution = rt.activeSkillId === 'usoil_pingpong' ? 'MINUTE' : 'MINUTE_15';
      if (capitalAdapter.hasActiveSession(feedEnv)) {
        try {
          const detail = await capitalAdapter.fetchMarketDetail(feedEnv, rt.targetEpic);
          mergeBrokerInstruments([detail.instrument]);
          if (detail.quote) {
            marketFeed.upsertQuote(feedEnv, detail.quote);
            if (env === 'PAPER') {
              marketFeed.upsertQuote('PAPER', { ...detail.quote, source: 'PAPER_SIM' });
            }
          }
          const candles = await capitalAdapter.fetchPrices(feedEnv, rt.targetEpic, resTf, 55);
          candles.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
          marketFeed.setCandles(feedEnv, rt.targetEpic, resTf, candles);
        } catch {
          // Continue with cached candles if rate limited
        }
      }
      await skillRuntime.monitorPingPongTick(env, rt.targetEpic);
      // Protected by LocalAIGatekeeper (60s cooldown + spread + OB/FVG/Pivot proximity + 1h 429 Auto-Fallback)
      const preferGemini = aiRegistry.getActiveProvider().providerId === 'GEMINI_SDK';
      await skillRuntime.evaluateCycle({
        environment: env,
        epic: rt.targetEpic,
        resolution: resTf,
        executeSignal: true,
        preferGemini,
        actor: `SKILL_BOT:${rt.activeSkillId}`,
      });
      broadcast({ type: 'SNAPSHOT_UPDATED' });
    } catch {
      // Preserve loop stability across transient errors
    } finally {
      isRunningSkillLoop = false;
    }
  }, 8_000);

  // Mount Vite middleware in development, static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const transformed = await vite.transformRequest('/@vite/client');
        if (!transformed?.code) {
          next();
          return;
        }
        const patched = transformed.code.replace(
          'await wsTransport.connect(handlers);',
          'return;'
        );
        res.setHeader('Cache-Control', 'no-cache');
        res.type('application/javascript').send(patched);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ATHEER Trading Pro workstation server listening on http://0.0.0.0:${PORT}`);

    // Synchronize transient session flags on boot and auto-hydrate any vaulted credentials
    for (const env of ['DEMO', 'LIVE'] as const) {
      const vault = store.state.vaultStatus[env];
      const acc = store.state.accounts.find((a) => a.environment === env);
      vault.sessionActive = false;
      if (acc) {
        acc.connected = false;
        if (env === 'LIVE') acc.liveArmed = false;
      }
      if (store.loadCredentials(env)) {
        hydrateCapitalSession(env).catch((err) => {
          vault.sessionActive = false;
          vault.lastError = err instanceof Error ? err.message : 'Boot authentication failed';
          vault.capabilities = {
            readAccount: 'DISABLED',
            readMarketData: 'DISABLED',
            createOrder: 'NOT_TESTED',
            amendCancel: 'NOT_TESTED',
            readDealsPositions: 'NOT_TESTED',
          };
          if (acc) {
            acc.connected = false;
            if (env === 'LIVE') acc.liveArmed = false;
          }
          store.save();
          broadcast({ type: 'SNAPSHOT_UPDATED' });
        });
      }
    }
    store.save();
  });
}

startServer().catch((err) => {
  console.error('Failed to start ATHEER Trading Pro server:', err);
  process.exit(1);
});
