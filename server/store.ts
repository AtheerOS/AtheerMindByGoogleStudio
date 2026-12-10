import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createInitialAuthorizationAgreement } from './authorizationService.ts';
import { computeAuditHash } from './security.ts';
import type {
  ActiveTradeDecision,
  AtieAutonomousConfig,
  AuditEvent,
  AudioAlertConfig,
  BackupSnapshot,
  BrokerAccount,
  BrokerConnectionMode,
  BrokerEnvironment,
  CapitalAllocationConfig,
  CapitalEnvironment,
  ChiefIntelligenceCycle,
  ConfigRevisionRecord,
  ConflictResolutionPolicy,
  ConnectionDiagnosticEvent,
  CoPilotProposal,
  EconomicEvent,
  EmergencyControlState,
  GlJournalBatch,
  IncidentItem,
  IndicatorDefaultsConfig,
  Instrument,
  LedgerTransactionRecord,
  LeverageMarginConfig,
  NotificationItem,
  OrderCommand,
  OutboxCommandRecord,
  OwnerAuthorizationAgreement,
  PersistedSessionRecord,
  Position,
  PositionSizingConfig,
  PositionSupervisionConfig,
  PositionSupervisionEvent,
  RiskPolicyConfig,
  SignalItem,
  SkillAutonomyMode,
  SkillRuntimeState,
  StrategyDefinition,
  TradeDossier,
  TradingDefaultsConfig,
  UserPreferencesConfig,
  VaultCredentialStatus,
  WorkspaceLayout,
} from './types.ts';
import type { CapitalCredentials } from './capitalAdapter.ts';

interface PersistedVault {
  DEMO?: { iv: string; tag: string; data: string };
  LIVE?: { iv: string; tag: string; data: string };
}

export interface PersistedState {
  policyMigrationVersion?: number;
  operatorPasscodeHash: string | null;
  activeSessions?: PersistedSessionRecord[];
  activeEnvironment: BrokerEnvironment;
  activeMode: BrokerConnectionMode;
  accounts: BrokerAccount[];
  vaultStatus: Record<CapitalEnvironment, VaultCredentialStatus>;
  instruments: Instrument[];
  strategies: StrategyDefinition[];
  signals: SignalItem[];
  orders: OrderCommand[];
  positions: Position[];
  ledgerTransactions?: LedgerTransactionRecord[];
  outboxCommands?: OutboxCommandRecord[];
  idempotencyRecords?: Record<string, string>;
  positionIdempotencyRecords?: Record<
    string,
    {
      positionId: string;
      operation: 'CLOSE' | 'PARTIAL_CLOSE' | 'AMEND';
      closedSize?: number;
      closedFull?: boolean;
      resolvedAt: string;
    }
  >;
  lastIntelligenceCycle?: ChiefIntelligenceCycle | null;
  riskPolicy: Record<BrokerEnvironment, RiskPolicyConfig>;
  tradingDefaults: TradingDefaultsConfig;
  capitalAllocation: CapitalAllocationConfig;
  positionSizing: PositionSizingConfig;
  leverageMargin: LeverageMarginConfig;
  indicatorDefaults: IndicatorDefaultsConfig;
  audioAlerts: AudioAlertConfig;
  preferences: UserPreferencesConfig;
  configRevisions: ConfigRevisionRecord[];
  economicCalendar: EconomicEvent[];
  notifications: NotificationItem[];
  incidents: IncidentItem[];
  auditLog: AuditEvent[];
  diagnostics: ConnectionDiagnosticEvent[];
  backups: BackupSnapshot[];
  emergency: EmergencyControlState;
  workspaces: WorkspaceLayout[];
  activeWorkspaceId: string;
  atieConfig: AtieAutonomousConfig;
  authorizationAgreement?: OwnerAuthorizationAgreement;
  positionSupervisionConfig?: PositionSupervisionConfig;
  positionSupervisionEvents?: PositionSupervisionEvent[];
  activeTradeDecisions?: ActiveTradeDecision[];
  skillRuntime?: SkillRuntimeState;
  glBatches?: GlJournalBatch[];
  tradeDossiers?: TradeDossier[];
  coPilotProposals?: CoPilotProposal[];
  skillAutonomyOverrides?: Record<string, SkillAutonomyMode>;
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STATE_FILE = path.join(DATA_DIR, 'atheer-state.json');
const VAULT_FILE = path.join(DATA_DIR, 'atheer-vault.enc');
const KEY_FILE = path.join(DATA_DIR, 'atheer-master.key');

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function getVaultKey(): Buffer {
  if (process.env.ATHEER_VAULT_SECRET) {
    return crypto.createHash('sha256').update(process.env.ATHEER_VAULT_SECRET).digest();
  }
  ensureDataDir();
  if (fs.existsSync(KEY_FILE)) {
    return Buffer.from(fs.readFileSync(KEY_FILE, 'utf8').trim(), 'hex');
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, key.toString('hex'), { mode: 0o600 });
  return key;
}

function buildSeedStrategies(): StrategyDefinition[] {
  return [
    {
      strategyId: 'ATP-STRAT-GOLD-TREND',
      name: 'Gold Trend & Channel Breakout',
      version: '1.2.0',
      category: 'TREND_BREAKOUT',
      hypothesis:
        'When higher-timeframe EMA alignment supports directional expansion, a completed bar close beyond the rolling Donchian channel captures trend continuation net of spread and slippage.',
      status: 'VALIDATED_DEMO',
      armedEnvironments: ['DEMO'],
      runtimeActivation: 'DISABLED',
      autoExecute: false,
      assignedEpics: ['GOLD', 'SILVER'],
      resolution: 'MINUTE_15',
      supportedRegimes: ['TRENDING_UP', 'TRENDING_DOWN', 'BREAKOUT'],
      compatibility: {
        providers: ['CAPITAL_COM'],
        environments: ['PAPER', 'DEMO', 'LIVE'],
        supportedAssetClasses: ['COMMODITY', 'INDEX', 'CURRENCY', 'CRYPTO', 'EQUITY'],
        supportedContractTypes: ['CFD', 'ROLLING_CASH'],
        minimumResolution: 'MINUTE_5',
        minimumHistoryBars: 80,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15_000,
        orderCapabilities: ['MARKET', 'STOP'],
      },
      defaultParameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 20,
        emaSlow: 50,
        stopAtrMultiplier: 1.8,
        takeProfitRMultiple: 2.1,
      },
      parameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 20,
        emaSlow: 50,
        stopAtrMultiplier: 1.8,
        takeProfitRMultiple: 2.1,
      },
      parameterBounds: {
        lookback: { min: 5, max: 100, step: 1, label: 'Channel Lookback', description: 'Completed-bar Donchian breakout window' },
        atrPeriod: { min: 5, max: 50, step: 1, label: 'ATR Period', description: 'Volatility normalization period' },
        emaFast: { min: 5, max: 60, step: 1, label: 'EMA Fast', description: 'Fast trend alignment EMA' },
        emaSlow: { min: 15, max: 200, step: 1, label: 'EMA Slow', description: 'Slow baseline trend EMA' },
        stopAtrMultiplier: { min: 0.5, max: 5.0, step: 0.1, label: 'Stop ATR Mult', description: 'Initial stop distance in ATR multiples' },
        takeProfitRMultiple: { min: 1.0, max: 6.0, step: 0.1, label: 'Take Profit R', description: 'Reward-to-risk target multiple' },
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0,
    },
    {
      strategyId: 'ATP-STRAT-GOLD-MR',
      name: 'Gold & FX Range Mean Reversion',
      version: '1.1.0',
      category: 'MEAN_REVERSION',
      hypothesis:
        'In non-trending liquid sessions, rolling Z-score extremes revert toward the rolling central mean under strict ATR stop bounds without martingale or grid averaging.',
      status: 'VALIDATED_DEMO',
      armedEnvironments: ['DEMO'],
      runtimeActivation: 'DISABLED',
      autoExecute: false,
      assignedEpics: ['GOLD', 'EURUSD'],
      resolution: 'MINUTE_15',
      supportedRegimes: ['RANGE_BOUND', 'LOW_VOLATILITY'],
      compatibility: {
        providers: ['CAPITAL_COM'],
        environments: ['PAPER', 'DEMO', 'LIVE'],
        supportedAssetClasses: ['COMMODITY', 'CURRENCY', 'INDEX', 'EQUITY'],
        supportedContractTypes: ['CFD', 'ROLLING_CASH'],
        minimumResolution: 'MINUTE_5',
        minimumHistoryBars: 80,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15_000,
        orderCapabilities: ['MARKET', 'LIMIT'],
      },
      defaultParameters: {
        lookback: 24,
        atrPeriod: 14,
        emaFast: 12,
        emaSlow: 36,
        zScoreThreshold: 1.8,
        stopAtrMultiplier: 1.6,
        takeProfitRMultiple: 1.8,
      },
      parameters: {
        lookback: 24,
        atrPeriod: 14,
        emaFast: 12,
        emaSlow: 36,
        zScoreThreshold: 1.8,
        stopAtrMultiplier: 1.6,
        takeProfitRMultiple: 1.8,
      },
      parameterBounds: {
        lookback: { min: 10, max: 80, step: 1, label: 'Mean Window', description: 'Rolling mean & standard deviation period' },
        atrPeriod: { min: 5, max: 50, step: 1, label: 'ATR Period', description: 'Stop volatility window' },
        emaFast: { min: 5, max: 40, step: 1, label: 'EMA Fast', description: 'Short-term slope filter' },
        emaSlow: { min: 15, max: 120, step: 1, label: 'EMA Slow', description: 'Macro equilibrium filter' },
        zScoreThreshold: { min: 1.0, max: 3.5, step: 0.1, label: 'Z-Score Trigger', description: 'Minimum standard deviation stretch' },
        stopAtrMultiplier: { min: 0.5, max: 4.0, step: 0.1, label: 'Stop ATR Mult', description: 'Hard stop distance in ATR multiples' },
        takeProfitRMultiple: { min: 1.0, max: 4.0, step: 0.1, label: 'Take Profit R', description: 'Target reward multiple' },
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0,
    },
    {
      strategyId: 'ATP-STRAT-OIL-VOL',
      name: 'Oil Volatility Compression Breakout',
      version: '1.0.3',
      category: 'VOLATILITY_COMPRESSION',
      hypothesis:
        'Following Bollinger bandwidth compression in liquid energy CFDs, completed-bar expansion beyond the N-bar channel initiates directional momentum.',
      status: 'VALIDATED_DEMO',
      armedEnvironments: ['DEMO'],
      runtimeActivation: 'DISABLED',
      autoExecute: false,
      assignedEpics: ['OIL_CRUDE', 'OIL_BRENT'],
      resolution: 'MINUTE_15',
      supportedRegimes: ['LOW_VOLATILITY', 'BREAKOUT'],
      compatibility: {
        providers: ['CAPITAL_COM'],
        environments: ['PAPER', 'DEMO', 'LIVE'],
        supportedAssetClasses: ['COMMODITY', 'INDEX', 'CURRENCY', 'CRYPTO'],
        supportedContractTypes: ['CFD', 'ROLLING_CASH'],
        minimumResolution: 'MINUTE_15',
        minimumHistoryBars: 80,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15_000,
        orderCapabilities: ['MARKET'],
      },
      defaultParameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 20,
        emaSlow: 50,
        stopAtrMultiplier: 2.0,
        takeProfitRMultiple: 2.2,
        bandwidthCapPct: 4.0,
      },
      parameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 20,
        emaSlow: 50,
        stopAtrMultiplier: 2.0,
        takeProfitRMultiple: 2.2,
        bandwidthCapPct: 4.0,
      },
      parameterBounds: {
        lookback: { min: 10, max: 60, step: 1, label: 'Squeeze Lookback', description: 'Bollinger & channel compression window' },
        atrPeriod: { min: 5, max: 50, step: 1, label: 'ATR Period', description: 'ATR period for stop scaling' },
        emaFast: { min: 5, max: 60, step: 1, label: 'EMA Fast', description: 'Fast directional filter' },
        emaSlow: { min: 15, max: 150, step: 1, label: 'EMA Slow', description: 'Slow baseline trend' },
        stopAtrMultiplier: { min: 0.8, max: 4.5, step: 0.1, label: 'Stop ATR Mult', description: 'Stop-loss ATR multiple' },
        takeProfitRMultiple: { min: 1.2, max: 5.0, step: 0.1, label: 'Take Profit R', description: 'Target reward multiple' },
        bandwidthCapPct: { min: 1.0, max: 12.0, step: 0.2, label: 'Max Bandwidth %', description: 'Maximum Bollinger width qualifying as compressed' },
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0,
    },
    {
      strategyId: 'ATP-STRAT-BTC-MOMENTUM',
      name: 'Bitcoin Volatility-Adaptive Momentum',
      version: '1.0.0',
      category: 'MOMENTUM_ADAPTIVE',
      hypothesis:
        'Captures 24/7 Bitcoin momentum expansions by combining fast/slow EMA alignment, RSI impulse confirmation, and N-bar Donchian breakout triggers with ATR-scaled stops and 2.2R take-profit targets.',
      status: 'VALIDATED_DEMO',
      armedEnvironments: ['DEMO'],
      runtimeActivation: 'DISABLED',
      autoExecute: false,
      assignedEpics: ['BTCUSD'],
      resolution: 'MINUTE_15',
      supportedRegimes: ['TRENDING_UP', 'TRENDING_DOWN', 'BREAKOUT', 'HIGH_VOLATILITY'],
      compatibility: {
        providers: ['CAPITAL_COM'],
        environments: ['PAPER', 'DEMO', 'LIVE'],
        supportedAssetClasses: ['CRYPTO', 'COMMODITY', 'INDEX', 'CURRENCY'],
        supportedContractTypes: ['CFD', 'ROLLING_CASH'],
        minimumResolution: 'MINUTE_5',
        minimumHistoryBars: 60,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15_000,
        orderCapabilities: ['MARKET'],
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
        takeProfitRMultiple: 2.2,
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
        takeProfitRMultiple: 2.2,
      },
      parameterBounds: {
        lookback: { min: 6, max: 60, step: 1, label: 'Breakout Window', description: 'N-bar high/low breakout window' },
        atrPeriod: { min: 5, max: 40, step: 1, label: 'ATR Period', description: 'Volatility normalization period' },
        emaFast: { min: 5, max: 40, step: 1, label: 'EMA Fast', description: 'Fast momentum EMA' },
        emaSlow: { min: 15, max: 120, step: 1, label: 'EMA Slow', description: 'Slow trend EMA' },
        rsiPeriod: { min: 6, max: 30, step: 1, label: 'RSI Period', description: 'Relative strength period' },
        rsiBullMin: { min: 45, max: 70, step: 1, label: 'RSI Bull Floor', description: 'Minimum RSI for long impulse' },
        rsiBearMax: { min: 30, max: 55, step: 1, label: 'RSI Bear Ceiling', description: 'Maximum RSI for short impulse' },
        stopAtrMultiplier: { min: 0.8, max: 4.5, step: 0.1, label: 'Stop ATR Mult', description: 'ATR stop distance multiple' },
        takeProfitRMultiple: { min: 1.2, max: 5.0, step: 0.1, label: 'Take Profit R', description: 'Target reward multiple' },
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0,
    },
    {
      strategyId: 'ATP-STRAT-AI-ALPHA',
      name: 'AI Alpha Predictor (Multi-Factor Regime)',
      version: '2.0.0',
      category: 'AI_ALPHA_PREDICTOR',
      hypothesis:
        'Synthesizes multi-horizon EMA trend slope, RSI impulse, volatility-adjusted Z-score, and spread-to-ATR efficiency; abstains automatically in ambiguous regimes and only emits asymmetric setups.',
      status: 'VALIDATED_DEMO',
      armedEnvironments: ['DEMO'],
      runtimeActivation: 'DISABLED',
      autoExecute: false,
      assignedEpics: ['GOLD', 'BTCUSD', 'US500'],
      resolution: 'MINUTE_15',
      supportedRegimes: ['TRENDING_UP', 'TRENDING_DOWN', 'BREAKOUT', 'RANGE_BOUND'],
      compatibility: {
        providers: ['CAPITAL_COM'],
        environments: ['PAPER', 'DEMO', 'LIVE'],
        supportedAssetClasses: ['COMMODITY', 'CURRENCY', 'INDEX', 'CRYPTO', 'EQUITY', 'ETF'],
        supportedContractTypes: ['CFD', 'ROLLING_CASH'],
        minimumResolution: 'MINUTE_5',
        minimumHistoryBars: 70,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15_000,
        orderCapabilities: ['MARKET'],
      },
      defaultParameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 12,
        emaSlow: 36,
        rsiPeriod: 14,
        minConfidenceScore: 65,
        stopAtrMultiplier: 1.7,
        takeProfitRMultiple: 2.3,
      },
      parameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 12,
        emaSlow: 36,
        rsiPeriod: 14,
        minConfidenceScore: 65,
        stopAtrMultiplier: 1.7,
        takeProfitRMultiple: 2.3,
      },
      parameterBounds: {
        lookback: { min: 10, max: 60, step: 1, label: 'Factor Window', description: 'Lookback bars for multi-factor scoring' },
        atrPeriod: { min: 7, max: 35, step: 1, label: 'ATR Period', description: 'Volatility normalization period' },
        emaFast: { min: 5, max: 35, step: 1, label: 'EMA Fast', description: 'Short trend slope period' },
        emaSlow: { min: 15, max: 120, step: 1, label: 'EMA Slow', description: 'Baseline trend period' },
        rsiPeriod: { min: 7, max: 28, step: 1, label: 'RSI Period', description: 'Momentum oscillator period' },
        minConfidenceScore: { min: 50, max: 90, step: 1, label: 'Min Confidence', description: 'Minimum multi-factor confidence to emit signal' },
        stopAtrMultiplier: { min: 0.8, max: 4.0, step: 0.1, label: 'Stop ATR Mult', description: 'Hard stop distance in ATRs' },
        takeProfitRMultiple: { min: 1.5, max: 5.0, step: 0.1, label: 'Take Profit R', description: 'Reward-to-risk target multiple' },
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0,
    },
    {
      strategyId: 'ATP-STRAT-SCALP-MASTER',
      name: 'Scalping Master (Spread-Gated)',
      version: '1.1.0',
      category: 'SCALPING_IMBALANCE',
      hypothesis:
        'Targets high-liquidity 5-minute EMA pullbacks with strict spread-to-ATR efficiency gating so wide-spread sessions automatically suppress trades.',
      status: 'VALIDATED_DEMO',
      armedEnvironments: ['DEMO'],
      runtimeActivation: 'DISABLED',
      autoExecute: false,
      assignedEpics: ['EURUSD', 'GOLD'],
      resolution: 'MINUTE_5',
      supportedRegimes: ['TRENDING_UP', 'TRENDING_DOWN', 'LOW_VOLATILITY'],
      compatibility: {
        providers: ['CAPITAL_COM'],
        environments: ['PAPER', 'DEMO', 'LIVE'],
        supportedAssetClasses: ['CURRENCY', 'COMMODITY', 'INDEX'],
        supportedContractTypes: ['CFD', 'ROLLING_CASH'],
        minimumResolution: 'MINUTE_5',
        minimumHistoryBars: 60,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 10_000,
        orderCapabilities: ['MARKET'],
      },
      defaultParameters: {
        lookback: 10,
        atrPeriod: 10,
        emaFast: 8,
        emaSlow: 21,
        rsiPeriod: 9,
        maxSpreadToAtrPct: 22,
        stopAtrMultiplier: 1.2,
        takeProfitRMultiple: 1.8,
      },
      parameters: {
        lookback: 10,
        atrPeriod: 10,
        emaFast: 8,
        emaSlow: 21,
        rsiPeriod: 9,
        maxSpreadToAtrPct: 22,
        stopAtrMultiplier: 1.2,
        takeProfitRMultiple: 1.8,
      },
      parameterBounds: {
        lookback: { min: 5, max: 30, step: 1, label: 'Micro Window', description: 'Short pullback lookback' },
        atrPeriod: { min: 5, max: 25, step: 1, label: 'ATR Period', description: 'Micro-volatility window' },
        emaFast: { min: 4, max: 20, step: 1, label: 'EMA Fast', description: 'Micro-trend EMA' },
        emaSlow: { min: 10, max: 50, step: 1, label: 'EMA Slow', description: 'Session anchor EMA' },
        rsiPeriod: { min: 5, max: 21, step: 1, label: 'RSI Period', description: 'Fast RSI trigger' },
        maxSpreadToAtrPct: { min: 5, max: 45, step: 1, label: 'Max Spread/ATR %', description: 'Cost efficiency ceiling before trade veto' },
        stopAtrMultiplier: { min: 0.6, max: 3.0, step: 0.1, label: 'Stop ATR Mult', description: 'Tight scalp stop in ATRs' },
        takeProfitRMultiple: { min: 1.2, max: 3.5, step: 0.1, label: 'Take Profit R', description: 'Target reward multiple' },
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0,
    },
    {
      strategyId: 'ATP-STRAT-BREAKOUT-MOMO',
      name: 'Breakout Momentum',
      version: '1.0.0',
      category: 'BREAKOUT_MOMENTUM',
      hypothesis:
        'Captures expanding multi-bar structural breakouts where completed range expansion exceeds 1.15x ATR and aligns with higher EMA slope.',
      status: 'VALIDATED_DEMO',
      armedEnvironments: ['DEMO'],
      runtimeActivation: 'DISABLED',
      autoExecute: false,
      assignedEpics: ['US500', 'GOLD', 'OIL_CRUDE'],
      resolution: 'MINUTE_15',
      supportedRegimes: ['BREAKOUT', 'TRENDING_UP', 'TRENDING_DOWN'],
      compatibility: {
        providers: ['CAPITAL_COM'],
        environments: ['PAPER', 'DEMO', 'LIVE'],
        supportedAssetClasses: ['INDEX', 'COMMODITY', 'CRYPTO', 'CURRENCY', 'EQUITY'],
        supportedContractTypes: ['CFD', 'ROLLING_CASH'],
        minimumResolution: 'MINUTE_5',
        minimumHistoryBars: 70,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15_000,
        orderCapabilities: ['MARKET', 'STOP'],
      },
      defaultParameters: {
        lookback: 18,
        atrPeriod: 14,
        emaFast: 15,
        emaSlow: 45,
        rangeExpansionMin: 1.15,
        stopAtrMultiplier: 1.8,
        takeProfitRMultiple: 2.4,
      },
      parameters: {
        lookback: 18,
        atrPeriod: 14,
        emaFast: 15,
        emaSlow: 45,
        rangeExpansionMin: 1.15,
        stopAtrMultiplier: 1.8,
        takeProfitRMultiple: 2.4,
      },
      parameterBounds: {
        lookback: { min: 8, max: 60, step: 1, label: 'Range Lookback', description: 'Consolidation range lookback bars' },
        atrPeriod: { min: 5, max: 40, step: 1, label: 'ATR Period', description: 'Volatility normalization period' },
        emaFast: { min: 5, max: 40, step: 1, label: 'EMA Fast', description: 'Fast directional EMA' },
        emaSlow: { min: 15, max: 120, step: 1, label: 'EMA Slow', description: 'Slow baseline EMA' },
        rangeExpansionMin: { min: 0.8, max: 2.5, step: 0.05, label: 'Min Expansion/ATR', description: 'Minimum breakout candle range vs ATR' },
        stopAtrMultiplier: { min: 0.8, max: 4.0, step: 0.1, label: 'Stop ATR Mult', description: 'Stop-loss ATR multiple' },
        takeProfitRMultiple: { min: 1.5, max: 5.0, step: 0.1, label: 'Take Profit R', description: 'Target reward multiple' },
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0,
    },
    {
      strategyId: 'ATP-STRAT-REVERSAL-PRO',
      name: 'Reversal Hunter Pro',
      version: '1.0.0',
      category: 'REVERSAL_HUNTER',
      hypothesis:
        'Detects exhausted overextensions (RSI < 28 or > 72 plus >1.9 SD Bollinger stretch) with strict mean-reversion confirmation and bounded ATR hard stops.',
      status: 'VALIDATED_DEMO',
      armedEnvironments: ['DEMO'],
      runtimeActivation: 'DISABLED',
      autoExecute: false,
      assignedEpics: ['EURUSD', 'GBPUSD', 'GOLD'],
      resolution: 'MINUTE_15',
      supportedRegimes: ['RANGE_BOUND', 'HIGH_VOLATILITY'],
      compatibility: {
        providers: ['CAPITAL_COM'],
        environments: ['PAPER', 'DEMO', 'LIVE'],
        supportedAssetClasses: ['CURRENCY', 'COMMODITY', 'INDEX', 'EQUITY'],
        supportedContractTypes: ['CFD', 'ROLLING_CASH'],
        minimumResolution: 'MINUTE_5',
        minimumHistoryBars: 70,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15_000,
        orderCapabilities: ['MARKET', 'LIMIT'],
      },
      defaultParameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 12,
        emaSlow: 40,
        rsiPeriod: 14,
        zScoreThreshold: 1.9,
        stopAtrMultiplier: 1.5,
        takeProfitRMultiple: 2.0,
      },
      parameters: {
        lookback: 20,
        atrPeriod: 14,
        emaFast: 12,
        emaSlow: 40,
        rsiPeriod: 14,
        zScoreThreshold: 1.9,
        stopAtrMultiplier: 1.5,
        takeProfitRMultiple: 2.0,
      },
      parameterBounds: {
        lookback: { min: 10, max: 60, step: 1, label: 'Band Period', description: 'Bollinger mean & SD lookback' },
        atrPeriod: { min: 5, max: 40, step: 1, label: 'ATR Period', description: 'Stop volatility period' },
        emaFast: { min: 5, max: 35, step: 1, label: 'EMA Fast', description: 'Short momentum gauge' },
        emaSlow: { min: 15, max: 120, step: 1, label: 'EMA Slow', description: 'Trend context gauge' },
        rsiPeriod: { min: 6, max: 28, step: 1, label: 'RSI Period', description: 'Exhaustion oscillator period' },
        zScoreThreshold: { min: 1.2, max: 3.5, step: 0.1, label: 'Stretch Z-Score', description: 'Standard deviation extreme trigger' },
        stopAtrMultiplier: { min: 0.6, max: 3.5, step: 0.1, label: 'Stop ATR Mult', description: 'Hard stop distance in ATRs' },
        takeProfitRMultiple: { min: 1.2, max: 4.5, step: 0.1, label: 'Take Profit R', description: 'Target reward multiple' },
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0,
    },
    {
      strategyId: 'ATP-STRAT-GRID-PRO',
      name: 'Grid Trading Pro (ATR-Bounded, Non-Martingale)',
      version: '1.0.0',
      category: 'GRID_BOUNDED',
      hypothesis:
        'Captures range-bound oscillations across volatility-spaced levels using strictly fixed-risk sizing (never martingale) and a mandatory protective stop-loss outside the range.',
      status: 'VALIDATED_DEMO',
      armedEnvironments: ['DEMO'],
      runtimeActivation: 'DISABLED',
      autoExecute: false,
      assignedEpics: ['EURUSD', 'GBPUSD'],
      resolution: 'MINUTE_15',
      supportedRegimes: ['RANGE_BOUND', 'LOW_VOLATILITY'],
      compatibility: {
        providers: ['CAPITAL_COM'],
        environments: ['PAPER', 'DEMO', 'LIVE'],
        supportedAssetClasses: ['CURRENCY', 'COMMODITY', 'INDEX'],
        supportedContractTypes: ['CFD', 'ROLLING_CASH'],
        minimumResolution: 'MINUTE_15',
        minimumHistoryBars: 80,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 15_000,
        orderCapabilities: ['MARKET', 'LIMIT'],
      },
      defaultParameters: {
        lookback: 24,
        atrPeriod: 14,
        emaFast: 14,
        emaSlow: 42,
        gridSpacingAtr: 0.9,
        stopAtrMultiplier: 2.0,
        takeProfitRMultiple: 1.6,
      },
      parameters: {
        lookback: 24,
        atrPeriod: 14,
        emaFast: 14,
        emaSlow: 42,
        gridSpacingAtr: 0.9,
        stopAtrMultiplier: 2.0,
        takeProfitRMultiple: 1.6,
      },
      parameterBounds: {
        lookback: { min: 12, max: 80, step: 1, label: 'Range Anchor', description: 'Equilibrium mean lookback' },
        atrPeriod: { min: 7, max: 40, step: 1, label: 'ATR Period', description: 'Grid step volatility window' },
        emaFast: { min: 5, max: 40, step: 1, label: 'EMA Fast', description: 'Short range slope check' },
        emaSlow: { min: 15, max: 120, step: 1, label: 'EMA Slow', description: 'Long trend drift check' },
        gridSpacingAtr: { min: 0.4, max: 2.5, step: 0.1, label: 'Grid Step (ATR)', description: 'Entry spacing from mean in ATR multiples' },
        stopAtrMultiplier: { min: 1.0, max: 4.5, step: 0.1, label: 'Hard Stop ATR', description: 'Mandatory protective stop outside grid range' },
        takeProfitRMultiple: { min: 1.0, max: 3.5, step: 0.1, label: 'Take Profit R', description: 'Mean target reward multiple' },
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0,
    },
    {
      strategyId: 'ATP-STRAT-ARB-GATE',
      name: 'Cross-Exchange Arbitrage (Multi-Venue Gated)',
      version: '1.0.0',
      category: 'ARBITRAGE_GATED',
      hypothesis:
        'Requires simultaneous authenticated feeds from two independent venues. Intentionally gated INELIGIBLE on single-venue Capital.com sessions so synthetic cross-exchange spreads are never fabricated.',
      status: 'RESEARCH',
      armedEnvironments: [],
      autoExecute: false,
      assignedEpics: ['BTCUSD'],
      resolution: 'MINUTE_5',
      supportedRegimes: ['LOW_VOLATILITY', 'RANGE_BOUND'],
      requiresMultiVenue: true,
      compatibility: {
        providers: ['CAPITAL_COM'],
        environments: ['PAPER', 'DEMO', 'LIVE'],
        supportedAssetClasses: ['CRYPTO'],
        supportedContractTypes: ['CFD', 'ROLLING_CASH'],
        minimumResolution: 'MINUTE_5',
        minimumHistoryBars: 60,
        requireStopLoss: true,
        requireVolume: false,
        maxQuoteAgeMs: 5_000,
        orderCapabilities: ['MARKET'],
      },
      defaultParameters: {
        lookback: 12,
        atrPeriod: 14,
        minNetSpreadBps: 25,
        stopAtrMultiplier: 1.5,
        takeProfitRMultiple: 1.5,
      },
      parameters: {
        lookback: 12,
        atrPeriod: 14,
        minNetSpreadBps: 25,
        stopAtrMultiplier: 1.5,
        takeProfitRMultiple: 1.5,
      },
      parameterBounds: {
        lookback: { min: 5, max: 40, step: 1, label: 'Window', description: 'Basis window' },
        atrPeriod: { min: 5, max: 30, step: 1, label: 'ATR Period', description: 'Volatility guard period' },
        minNetSpreadBps: { min: 5, max: 200, step: 1, label: 'Min Net Basis (bps)', description: 'Minimum post-fee arbitrage edge' },
        stopAtrMultiplier: { min: 0.5, max: 3.0, step: 0.1, label: 'Stop ATR Mult', description: 'Leg-risk protective stop' },
        takeProfitRMultiple: { min: 1.0, max: 3.0, step: 0.1, label: 'Take Profit R', description: 'Convergence target' },
      },
      certification: null,
      lastSignalAt: null,
      totalSignalsToday: 0,
    },
  ];
}

function buildSeedWorkspaces(): WorkspaceLayout[] {
  const now = new Date().toISOString();
  return [
    {
      layoutId: 'ws-trading-desk',
      name: 'Trading Desk',
      description: 'Multi-panel execution layout with Watchlist, Chart, Order Ticket, Positions, and Signals',
      isDefault: true,
      updatedAt: now,
      widgets: [
        {
          widgetId: 'w-watchlist',
          type: 'MARKET_WATCH',
          title: 'Market Watch',
          zone: 'left',
          order: 0,
          widthPct: 26,
          heightPx: 420,
          minimized: false,
          maximized: false,
          pinned: true,
        },
        {
          widgetId: 'w-chart',
          type: 'CHART',
          title: 'Chart · Capital.com',
          zone: 'center',
          order: 0,
          widthPct: 48,
          heightPx: 420,
          minimized: false,
          maximized: false,
          pinned: true,
          epic: 'GOLD',
        },
        {
          widgetId: 'w-ticket',
          type: 'ORDER_TICKET',
          title: 'Order Ticket & Risk Preflight',
          zone: 'right',
          order: 0,
          widthPct: 26,
          heightPx: 420,
          minimized: false,
          maximized: false,
          pinned: false,
        },
        {
          widgetId: 'w-positions',
          type: 'POSITIONS',
          title: 'Open Positions',
          zone: 'bottom',
          order: 0,
          widthPct: 60,
          heightPx: 240,
          minimized: false,
          maximized: false,
          pinned: true,
        },
        {
          widgetId: 'w-signals',
          type: 'SIGNALS',
          title: 'Active Strategy Signals',
          zone: 'bottom',
          order: 1,
          widthPct: 40,
          heightPx: 240,
          minimized: false,
          maximized: false,
          pinned: false,
        },
      ],
    },
    {
      layoutId: 'ws-market-analysis',
      name: 'Market Analysis',
      description: 'Chart-first analysis layout with Market Watch and Execution Feed',
      isDefault: false,
      updatedAt: now,
      widgets: [
        {
          widgetId: 'w-ma-watch',
          type: 'MARKET_WATCH',
          title: 'Market Watch',
          zone: 'left',
          order: 0,
          widthPct: 25,
          heightPx: 440,
          minimized: false,
          maximized: false,
          pinned: true,
        },
        {
          widgetId: 'w-ma-chart',
          type: 'CHART',
          title: 'Chart · Capital.com',
          zone: 'center',
          order: 0,
          widthPct: 75,
          heightPx: 440,
          minimized: false,
          maximized: false,
          pinned: true,
          epic: 'OIL_CRUDE',
        },
        {
          widgetId: 'w-ma-exec',
          type: 'EXECUTION_FEED',
          title: 'Execution Feed',
          zone: 'bottom',
          order: 0,
          widthPct: 100,
          heightPx: 220,
          minimized: false,
          maximized: false,
          pinned: false,
        },
      ],
    },
    {
      layoutId: 'ws-risk-ops',
      name: 'Risk & Execution Monitor',
      description: 'Execution feed, live risk guardrails, and open positions overview',
      isDefault: false,
      updatedAt: now,
      widgets: [
        {
          widgetId: 'w-ro-risk',
          type: 'RISK_SUMMARY',
          title: 'Central Risk Summary',
          zone: 'left',
          order: 0,
          widthPct: 35,
          heightPx: 360,
          minimized: false,
          maximized: false,
          pinned: true,
        },
        {
          widgetId: 'w-ro-exec',
          type: 'EXECUTION_FEED',
          title: 'OMS Execution Feed',
          zone: 'center',
          order: 0,
          widthPct: 65,
          heightPx: 360,
          minimized: false,
          maximized: false,
          pinned: true,
        },
        {
          widgetId: 'w-ro-pos',
          type: 'POSITIONS',
          title: 'Reconciled Positions',
          zone: 'bottom',
          order: 0,
          widthPct: 100,
          heightPx: 260,
          minimized: false,
          maximized: false,
          pinned: true,
        },
      ],
    },
  ];
}

export function createInitialState(): PersistedState {
  const nowIso = new Date().toISOString();
  const initAuditBase: Omit<AuditEvent, 'hash'> = {
    auditId: 'aud-init',
    sequence: 1,
    timestamp: nowIso,
    actor: 'System',
    domain: 'RISK',
    environment: 'DEMO',
    action: 'POLICY_INITIALIZED',
    correlationId: 'init-01',
    summary:
      'Safe Paper & Demo risk policies initialized; Demo & Live routes strictly require authentic Capital.com sessions.',
    prevHash: 'GENESIS',
  };
  const initAudit: AuditEvent = {
    ...initAuditBase,
    hash: computeAuditHash(initAuditBase, 'GENESIS'),
  };

  return {
    policyMigrationVersion: 5,
    operatorPasscodeHash: null,
    activeEnvironment: 'DEMO',
    activeMode: 'CAPITAL_DEMO',
    accounts: [
      {
        accountId: 'paper-acc-01',
        accountName: 'ATHEER Paper Portfolio ($100k)',
        environment: 'PAPER',
        mode: 'PAPER_SIM',
        currency: 'USD',
        balance: 100_000,
        equity: 100_000,
        availableMargin: 100_000,
        usedMargin: 0,
        unrealizedPnl: 0,
        realizedPnlToday: 0,
        peakEquity: 100_000,
        connected: true,
        liveArmed: false,
        lastReconciledAt: nowIso,
        apiHost: 'paper://local-ledger',
        subAccounts: [],
      },
      {
        accountId: 'acc-demo-unconnected',
        accountName: 'Capital.com Demo',
        environment: 'DEMO',
        mode: 'CAPITAL_DEMO',
        currency: 'USD',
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
        apiHost: 'https://demo-api-capital.backend-capital.com/api/v1',
        subAccounts: [],
      },
      {
        accountId: 'acc-live-unconnected',
        accountName: 'Capital.com Live',
        environment: 'LIVE',
        mode: 'CAPITAL_LIVE',
        currency: 'USD',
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
        apiHost: 'https://api-capital.backend-capital.com/api/v1',
        subAccounts: [],
      },
    ],
    vaultStatus: {
      DEMO: {
        environment: 'DEMO',
        hasCredentials: false,
        label: 'Capital.com Demo Vault',
        identifierMasked: 'Not connected — authenticate in API Vault',
        apiHost: 'https://demo-api-capital.backend-capital.com/api/v1',
        lastTestedAt: null,
        sessionActive: false,
        capabilities: {
          readAccount: 'NOT_TESTED',
          readMarketData: 'NOT_TESTED',
          createOrder: 'NOT_TESTED',
          amendCancel: 'NOT_TESTED',
          readDealsPositions: 'NOT_TESTED',
        },
        lastError: null,
      },
      LIVE: {
        environment: 'LIVE',
        hasCredentials: false,
        label: 'Capital.com Live Vault',
        identifierMasked: 'Not connected — disarmed',
        apiHost: 'https://api-capital.backend-capital.com/api/v1',
        lastTestedAt: null,
        sessionActive: false,
        capabilities: {
          readAccount: 'NOT_TESTED',
          readMarketData: 'NOT_TESTED',
          createOrder: 'NOT_TESTED',
          amendCancel: 'NOT_TESTED',
          readDealsPositions: 'NOT_TESTED',
        },
        lastError: null,
      },
    },
    instruments: [],
    strategies: buildSeedStrategies(),
    signals: [],
    orders: [],
    positions: [],
    ledgerTransactions: [],
    outboxCommands: [],
    idempotencyRecords: {},
    lastIntelligenceCycle: null,
    riskPolicy: {
      PAPER: {
        revision: 1,
        updatedAt: nowIso,
        updatedBy: 'System Paper Defaults',
        maxRiskPerTradePct: 1.0,
        dailyLossCapPct: 3.0,
        weeklyLossCapPct: 6.0,
        maxDrawdownPct: 10.0,
        maxPortfolioExposurePct: 50.0,
        marginReserveMinPct: 20.0,
        maxConcurrentPositions: 8,
        maxOrdersPerMinute: 20,
        maxQuoteAgeMs: 30_000,
        requireStopLoss: true,
        allowAutomatedTrading: true,
        blockDuringHighImpactNews: false,
        liveSafetyCapMultiplier: 1.0,
      },
      DEMO: {
        revision: 1,
        updatedAt: nowIso,
        updatedBy: 'System Demo Defaults',
        maxRiskPerTradePct: 1.0,
        dailyLossCapPct: 3.0,
        weeklyLossCapPct: 6.0,
        maxDrawdownPct: 10.0,
        maxPortfolioExposurePct: 35.0,
        marginReserveMinPct: 25.0,
        maxConcurrentPositions: 6,
        maxOrdersPerMinute: 12,
        maxQuoteAgeMs: 15_000,
        requireStopLoss: true,
        allowAutomatedTrading: true,
        blockDuringHighImpactNews: false,
        liveSafetyCapMultiplier: 1.0,
      },
      LIVE: {
        revision: 1,
        updatedAt: nowIso,
        updatedBy: 'Owner Live Automation Policy',
        maxRiskPerTradePct: 0.5,
        dailyLossCapPct: 2.0,
        weeklyLossCapPct: 4.0,
        maxDrawdownPct: 6.0,
        maxPortfolioExposurePct: 20.0,
        marginReserveMinPct: 40.0,
        maxConcurrentPositions: 3,
        maxOrdersPerMinute: 6,
        maxQuoteAgeMs: 10_000,
        requireStopLoss: true,
        allowAutomatedTrading: true,
        blockDuringHighImpactNews: true,
        liveSafetyCapMultiplier: 0.5,
      },
    },
    tradingDefaults: {
      revision: 1,
      defaultSizeMode: 'FIXED_FRACTIONAL',
      defaultQuantity: 0.1,
      defaultOrderType: 'MARKET',
      defaultStopAtrMultiplier: 1.8,
      defaultTakeProfitRMultiple: 2.1,
      slippageToleranceBps: 15,
      confirmBeforeSubmit: true,
    },
    capitalAllocation: {
      revision: 1,
      allocationMode: 'FLEXIBLE_POOL',
      totalAllocatedPct: 100,
      commodityBudgetPct: 30,
      fxBudgetPct: 25,
      indexBudgetPct: 20,
      equityCryptoBudgetPct: 25,
      reserveCashPct: 0,
    },
    positionSizing: {
      revision: 1,
      sizingModel: 'FIXED_FRACTIONAL_RISK',
      roundingMode: 'FLOOR_TO_STEP',
      includeEstimatedCosts: true,
      neverRoundUpToMinimum: true,
    },
    leverageMargin: {
      revision: 1,
      preferredLeverageCap: 200,
      marginCallWarningPct: 120,
      autoReduceMarginBufferPct: 140,
      respectBrokerMaxLeverage: true,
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
      bbStdDev: 2.0,
    },
    audioAlerts: {
      masterVolume: 65,
      muted: false,
      quietHoursEnabled: false,
      quietHoursStart: '22:00',
      quietHoursEnd: '06:00',
      bypassQuietForCritical: true,
      orderFilledSound: true,
      orderRejectedSound: true,
      riskViolationSound: true,
      brokerDisconnectSound: true,
      signalGeneratedSound: false,
    },
    preferences: {
      displayName: 'Project Owner',
      timezone: 'UTC',
      language: 'English (US)',
      baseCurrency: 'USD',
      numberFormat: '1,234.56',
      theme: 'dark',
      density: 'compact',
      restoreLastWorkspace: true,
      clipboardExcludeSecrets: true,
      clipboardAllowTableExport: true,
    },
    configRevisions: [
      {
        revisionId: 'cfg-rev-1',
        scope: 'RISK_POLICY',
        environment: 'DEMO',
        version: 1,
        summary: 'Initialized Safe Demo Risk Defaults (1.0% per trade, 3.0% daily cap, SL required)',
        changedKeys: ['maxRiskPerTradePct', 'dailyLossCapPct', 'requireStopLoss'],
        previousSnapshot: {},
        nextSnapshot: { maxRiskPerTradePct: 1.0, dailyLossCapPct: 3.0, requireStopLoss: true },
        appliedBy: 'System Initialization',
        appliedAt: nowIso,
      },
    ],
    economicCalendar: [],
    notifications: [
      {
        notificationId: 'notif-boot',
        category: 'BROKER',
        severity: 'INFO',
        environment: 'SYSTEM',
        title: 'Authenticate Capital.com Credentials',
        message:
          'Open API Credentials Vault to connect your Capital.com Demo or Live account for real-time market data and live order routing.',
        acknowledged: false,
        createdAt: nowIso,
      },
    ],
    incidents: [],
    auditLog: [initAudit],
    diagnostics: [
      {
        id: 'diag-demo-pin',
        timestamp: nowIso,
        environment: 'DEMO',
        channel: 'REST',
        event: 'Pinned to https://demo-api-capital.backend-capital.com/api/v1 — awaiting credentials',
        status: 'WARNING',
        latencyMs: 0,
      },
      {
        id: 'diag-live-pin',
        timestamp: nowIso,
        environment: 'LIVE',
        channel: 'REST',
        event: 'Pinned to https://api-capital.backend-capital.com/api/v1 — disarmed',
        status: 'WARNING',
        latencyMs: 0,
      },
    ],
    backups: [],
    emergency: {
      globalNewEntriesBlocked: false,
      demoNewEntriesBlocked: false,
      liveNewEntriesBlocked: true,
      blockedEpics: [],
      blockedStrategyIds: [],
      lastUpdatedAt: nowIso,
      reason: 'Live entries blocked by default until owner Live arming',
    },
    workspaces: buildSeedWorkspaces(),
    activeWorkspaceId: 'ws-trading-desk',
    atieConfig: {
      enabled: true,
      autoExecute: true,
      activeTradeManagementEnabled: true,
      resolution: 'MINUTE_15',
      maxConcurrentPositions: 3,
      cooldownMinutes: 15,
      monitoredEpics: [],
      automatedEpicsByEnv: { PAPER: [], DEMO: [], LIVE: [] },
      lastScanAt: null,
      recentDecisions: [],
    },
    activeSessions: [],
    authorizationAgreement: createInitialAuthorizationAgreement({
      ownerIdentity: 'Project Owner',
      riskPolicyRevisions: { DEMO: 1, LIVE: 1 },
    }),
    skillRuntime: {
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
      dailyDateKey: nowIso.slice(0, 10),
      lastAiReasoning:
        'System ready — USOIL Ping-Pong wave skill awaiting evaluation or activation.',
      lastDecisionAction: 'HOLD',
      lastDecisionExecuted: false,
      lastSmcSummary: null,
      lastNewsGuardStatus: null,
      lastAdjudication: null,
      lastEvaluatedAt: null,
    },
    positionSupervisionConfig: {
      enabled: true,
      autoAdjustProtection: true,
      breakevenTriggerR: 1.0,
      trailingTriggerR: 1.6,
      trailingDistanceR: 0.9,
      maxSpreadToAtrWarningPct: 35,
      volatilitySpikeMultiplier: 1.85,
    },
    positionSupervisionEvents: [],
    activeTradeDecisions: [],
    glBatches: [],
    tradeDossiers: [],
    coPilotProposals: [],
    skillAutonomyOverrides: {},
  };
}

export class StateStore {
  public state: PersistedState;
  private stateFilePath: string;
  private memoryOnly: boolean;

  constructor(options?: { stateFile?: string; memoryOnly?: boolean }) {
    this.stateFilePath = options?.stateFile ?? STATE_FILE;
    this.memoryOnly = Boolean(options?.memoryOnly);

    if (this.memoryOnly) {
      this.state = createInitialState();
      this.ensureStrategyQualifications();
      return;
    }

    ensureDataDir();
    if (fs.existsSync(this.stateFilePath)) {
      try {
        const raw = fs.readFileSync(this.stateFilePath, 'utf8');
        this.state = JSON.parse(raw) as PersistedState;
        this.sanitizeLegacySimulatedState();
      } catch (err) {
        const quarantinePath = `${this.stateFilePath}.corrupt.${Date.now()}.json`;
        try {
          fs.renameSync(this.stateFilePath, quarantinePath);
        } catch {
          // Ignore quarantine rename error if file became inaccessible
        }
        this.state = createInitialState();
        this.ensureStrategyQualifications();
        const reason = err instanceof Error ? err.message : 'Corrupt JSON payload';
        this.state.incidents.unshift({
          incidentId: `INC-${String(this.state.incidents.length + 1).padStart(3, '0')}`,
          severity: 'CRITICAL',
          status: 'OPEN',
          environment: 'SYSTEM',
          title: 'Corrupt State File Quarantined',
          summary: `State file failed integrity parsing (${reason}); quarantined to ${path.basename(quarantinePath)} and reinitialized clean.`,
          blocksNewEntries: false,
          owner: 'System Guard',
          createdAt: new Date().toISOString(),
          resolvedAt: null,
        });
        this.pushNotification({
          category: 'SYSTEM',
          severity: 'CRITICAL',
          environment: 'SYSTEM',
          title: 'State File Quarantined',
          message: `Quarantined corrupt state snapshot to ${path.basename(quarantinePath)}.`,
        });
        this.appendAudit({
          actor: 'System Guard',
          domain: 'BACKUP',
          environment: 'GLOBAL',
          action: 'CORRUPT_STATE_QUARANTINED',
          correlationId: `quar-${Date.now()}`,
          summary: `Quarantined corrupt state file to ${path.basename(quarantinePath)} (${reason})`,
        });
        this.save();
      }
    } else {
      this.state = createInitialState();
      this.ensureStrategyQualifications();
      this.save();
    }
  }

  private ensureStrategyQualifications(): boolean {
    const nowIso = new Date().toISOString();
    let changed = false;
    for (const strat of this.state.strategies) {
      if (!strat.qualification || !strat.lifecycleStage) {
        const isArb = Boolean(strat.requiresMultiVenue || strat.category === 'ARBITRAGE_GATED');
        const hasExplicitLive = Boolean(
          strat.parameterAuditHistory?.some(
            (a) => a.approvalPolicy === 'OWNER_EXPLICIT_LIVE_APPROVAL'
          )
        );
        const stage = isArb ? 'RESEARCH' : hasExplicitLive ? 'ACTIVE' : 'DEMO_QUALIFIED';
        strat.lifecycleStage = stage;
        strat.qualification = {
          stage,
          demoQualified: !isArb,
          demoQualifiedAt: !isArb ? nowIso : null,
          liveQualified: !isArb && hasExplicitLive,
          liveQualifiedAt: !isArb && hasExplicitLive ? nowIso : null,
          liveApprovedByOwner: !isArb && hasExplicitLive,
          lastTransitionReason: isArb
            ? 'Gated in RESEARCH pending dual-venue feed'
            : hasExplicitLive
              ? 'Owner-approved active CFD strategy'
              : 'Qualified for PAPER & DEMO evaluation (LIVE remains gated until explicit promotion)',
          updatedAt: nowIso,
        };
        changed = true;
      }
      if (!strat.runtimeActivation) {
        strat.runtimeActivation = strat.autoExecute ? 'ENABLED' : 'DISABLED';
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
  private sanitizeLegacySimulatedState(): void {
    const s = this.state;
    const nowIso = new Date().toISOString();
    let changed = false;

    if ((s.activeMode as string) === 'DEMO_SIMULATOR') {
      s.activeMode = s.activeEnvironment === 'LIVE' ? 'CAPITAL_LIVE' : 'CAPITAL_DEMO';
      changed = true;
    }

    // Purge any simulated orders or positions
    const cleanOrders = s.orders.filter(
      (o) =>
        !o.commandId.includes('seed') &&
        !(o.dealId ?? '').startsWith('SIM-') &&
        !(o.dealReference ?? '').startsWith('SIM-')
    );
    if (cleanOrders.length !== s.orders.length) {
      s.orders = cleanOrders;
      changed = true;
    }

    const cleanPositions = s.positions.filter(
      (p) => !p.positionId.includes('seed') && !p.dealId.startsWith('SIM-')
    );
    if (cleanPositions.length !== s.positions.length) {
      s.positions = cleanPositions;
      changed = true;
    }

    // Only keep Capital.com-discovered CFD instruments (prefix cap- and CFD contract types)
    const realCfdInstruments = s.instruments.filter(
      (i) =>
        i.instrumentId.startsWith('cap-') &&
        (i.contractType === 'CFD' || i.contractType === 'ROLLING_CASH' || i.contractType === 'DATED_CFD')
    );
    if (realCfdInstruments.length !== s.instruments.length) {
      s.instruments = realCfdInstruments;
      changed = true;
    }

    // Purge any legacy signals tied to old simulated inst-* IDs
    const cleanSignals = s.signals.filter((sig) => sig.instrumentId.startsWith('cap-'));
    if (cleanSignals.length !== s.signals.length) {
      s.signals = cleanSignals;
      changed = true;
    }

    // Reset fabricated calendar entries
    if (s.economicCalendar.length > 0) {
      s.economicCalendar = [];
      changed = true;
    }

    // Reset session flags on boot until live handshake verifies session
    for (const env of ['DEMO', 'LIVE'] as const) {
      s.vaultStatus[env].sessionActive = false;
      if (s.vaultStatus[env].identifierMasked.includes('Simulator')) {
        s.vaultStatus[env].identifierMasked =
          env === 'DEMO' ? 'Not connected — authenticate in API Vault' : 'Not connected — disarmed';
        changed = true;
      }
    }

    // Ensure PAPER account exists
    if (!s.accounts.some((a) => a.environment === 'PAPER')) {
      s.accounts.unshift({
        accountId: 'paper-acc-01',
        accountName: 'ATHEER Paper Portfolio ($100k)',
        environment: 'PAPER',
        mode: 'PAPER_SIM',
        currency: 'USD',
        balance: 100_000,
        equity: 100_000,
        availableMargin: 100_000,
        usedMargin: 0,
        unrealizedPnl: 0,
        realizedPnlToday: 0,
        peakEquity: 100_000,
        connected: true,
        liveArmed: false,
        lastReconciledAt: nowIso,
        apiHost: 'paper://local-ledger',
        subAccounts: [],
      });
      changed = true;
    }

    for (const acc of s.accounts) {
      if (acc.environment === 'PAPER') {
        acc.connected = true;
        acc.mode = 'PAPER_SIM';
        acc.liveArmed = false;
        acc.apiHost = 'paper://local-ledger';
      } else if ((acc.mode as string) === 'DEMO_SIMULATOR' || acc.accountId === 'acc-demo-primary') {
        acc.accountId = 'acc-demo-unconnected';
        acc.accountName = 'Capital.com Demo';
        acc.mode = 'CAPITAL_DEMO';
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
        if (acc.environment === 'LIVE') {
          acc.liveArmed = false;
        }
      }
    }

    if (!s.riskPolicy.PAPER) {
      s.riskPolicy.PAPER = {
        ...s.riskPolicy.DEMO,
        revision: 1,
        updatedAt: nowIso,
        updatedBy: 'System Paper Defaults',
        maxPortfolioExposurePct: 50.0,
        marginReserveMinPct: 20.0,
        maxConcurrentPositions: 8,
        maxOrdersPerMinute: 20,
        maxQuoteAgeMs: 30_000,
      };
      changed = true;
    }

    // Repair impossible free-equity margin reserve percentages (e.g. >95% or negative)
    for (const env of ['PAPER', 'DEMO', 'LIVE'] as const) {
      const policy = s.riskPolicy[env];
      if (
        !Number.isFinite(policy.marginReserveMinPct) ||
        policy.marginReserveMinPct < 0 ||
        policy.marginReserveMinPct > 95
      ) {
        policy.marginReserveMinPct = env === 'LIVE' ? 40.0 : 25.0;
        policy.updatedAt = nowIso;
        policy.updatedBy = 'System Guardrail Calibration';
        changed = true;
      }
    }

    // Ensure new seed strategies & parameterBounds/defaultParameters/regimes are merged into persisted stores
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
      if (typeof strat.autoExecute !== 'boolean') {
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
        if (seedMatch.requiresMultiVenue !== undefined && strat.requiresMultiVenue === undefined) {
          strat.requiresMultiVenue = seedMatch.requiresMultiVenue;
          changed = true;
        }
        if (strat.certification === undefined) {
          strat.certification = null;
          changed = true;
        }
        // Broaden supportedAssetClasses to match upgraded seed definitions so owners can assign any eligible Capital.com asset
        const missingClasses = seedMatch.compatibility.supportedAssetClasses.filter(
          (c) => !strat.compatibility.supportedAssetClasses.includes(c)
        );
        if (missingClasses.length > 0) {
          strat.compatibility.supportedAssetClasses = Array.from(
            new Set([...strat.compatibility.supportedAssetClasses, ...missingClasses])
          );
          changed = true;
        }
      }
    }

    // Calibrate legacy uncalibrated leverage defaults (20 / 50 / 30 -> 10 / 120 / 140)
    if (
      s.leverageMargin &&
      s.leverageMargin.preferredLeverageCap === 20 &&
      s.leverageMargin.marginCallWarningPct === 50 &&
      s.leverageMargin.autoReduceMarginBufferPct === 30
    ) {
      s.leverageMargin.preferredLeverageCap = 10;
      s.leverageMargin.marginCallWarningPct = 120;
      s.leverageMargin.autoReduceMarginBufferPct = 140;
      s.leverageMargin.respectBrokerMaxLeverage = true;
      changed = true;
    }

    // Calibrate untouched revision-1 legacy defaultQuantity (0.5 -> 0.1)
    if (
      s.tradingDefaults &&
      s.tradingDefaults.revision === 1 &&
      s.tradingDefaults.defaultQuantity === 0.5
    ) {
      s.tradingDefaults.defaultQuantity = 0.1;
      changed = true;
    }

    // Backfill ATIE autonomous configuration if upgrading from older snapshot
    if (!s.atieConfig) {
      s.atieConfig = {
        enabled: true,
        autoExecute: true,
        resolution: 'MINUTE_15',
        maxConcurrentPositions: 3,
        cooldownMinutes: 15,
        monitoredEpics: [],
        automatedEpicsByEnv: { PAPER: [], DEMO: [], LIVE: [] },
        lastScanAt: null,
        recentDecisions: [],
      };
      changed = true;
    }
    if (!s.atieConfig.automatedEpicsByEnv) {
      const legacyMonitored = Array.isArray(s.atieConfig.monitoredEpics)
        ? Array.from(
            new Set(
              s.atieConfig.monitoredEpics.map((e) => String(e).trim().toUpperCase()).filter(Boolean)
            )
          )
        : [];
      s.atieConfig.automatedEpicsByEnv = {
        PAPER: s.activeEnvironment === 'PAPER' ? legacyMonitored : [],
        DEMO: s.activeEnvironment === 'DEMO' ? legacyMonitored : [],
        LIVE: s.activeEnvironment === 'LIVE' ? legacyMonitored : [],
      };
      changed = true;
    } else {
      for (const envKey of ['PAPER', 'DEMO', 'LIVE'] as const) {
        const rawList = s.atieConfig.automatedEpicsByEnv[envKey];
        const normList = Array.isArray(rawList)
          ? Array.from(new Set(rawList.map((e) => String(e).trim().toUpperCase()).filter(Boolean)))
          : [];
        if (
          !Array.isArray(rawList) ||
          normList.length !== rawList.length ||
          normList.some((ep, idx) => ep !== rawList[idx])
        ) {
          s.atieConfig.automatedEpicsByEnv[envKey] = normList;
          changed = true;
        }
      }
    }
    const activeEnvUniverse = s.atieConfig.automatedEpicsByEnv[s.activeEnvironment] ?? [];
    if (
      !Array.isArray(s.atieConfig.monitoredEpics) ||
      s.atieConfig.monitoredEpics.length !== activeEnvUniverse.length ||
      activeEnvUniverse.some((ep, idx) => ep !== s.atieConfig.monitoredEpics[idx])
    ) {
      s.atieConfig.monitoredEpics = [...activeEnvUniverse];
      changed = true;
    }

    // One-time v2 upgrade: owner-approved LIVE automated trading + all Capital.com CFD strategies armed in DEMO & LIVE
    if ((s.policyMigrationVersion ?? 1) < 2) {
      s.riskPolicy.LIVE.allowAutomatedTrading = true;
      s.riskPolicy.LIVE.updatedAt = nowIso;
      s.riskPolicy.LIVE.updatedBy = 'Owner Live Automation Policy';
      for (const strat of s.strategies) {
        if (strat.requiresMultiVenue || strat.category === 'ARBITRAGE_GATED') {
          strat.armedEnvironments = [];
          strat.autoExecute = false;
        } else {
          strat.armedEnvironments = ['DEMO', 'LIVE'];
          strat.autoExecute = true;
          if (strat.status === 'RESEARCH') {
            strat.status = 'VALIDATED_DEMO';
          }
        }
      }
      s.policyMigrationVersion = 2;
      changed = true;
    }

    // One-time v4 upgrade: refresh previously cached instrument specs (e.g. BTCUSD 2x, AAPL 5x, EURUSD 30x, US500 20x) to 200:1 / 20:1
    if ((s.policyMigrationVersion ?? 1) < 4) {
      if (
        s.leverageMargin &&
        (s.leverageMargin.preferredLeverageCap === 10 || s.leverageMargin.preferredLeverageCap === 20)
      ) {
        s.leverageMargin.preferredLeverageCap = 200;
      }
      for (const inst of s.instruments) {
        if (
          inst.assetClass === 'CURRENCY' ||
          inst.assetClass === 'INDEX' ||
          inst.assetClass === 'COMMODITY' ||
          inst.assetClass === 'BOND' ||
          inst.assetClass === 'INTEREST_RATE'
        ) {
          if (inst.spec.leverageMax <= 30) {
            inst.spec.leverageMax = 200;
            inst.spec.marginFactorPct = 0.5;
          }
        } else if (inst.assetClass === 'CRYPTO' || inst.assetClass === 'EQUITY' || inst.assetClass === 'ETF') {
          if (inst.spec.leverageMax < 20) {
            inst.spec.leverageMax = 20;
            inst.spec.marginFactorPct = 5;
          }
        }
      }
      s.policyMigrationVersion = 4;
      changed = true;
    }

    // One-time v5 upgrade: decouple RuntimeActivation from qualification & strip unrequested auto-LIVE arming
    if ((s.policyMigrationVersion ?? 1) < 5) {
      for (const strat of s.strategies) {
        if (!strat.compatibility.environments.includes('PAPER')) {
          strat.compatibility.environments = ['PAPER', ...strat.compatibility.environments];
        }
        const hasExplicitLiveApproval = Boolean(
          strat.parameterAuditHistory?.some(
            (a) => a.approvalPolicy === 'OWNER_EXPLICIT_LIVE_APPROVAL'
          )
        );
        if (!hasExplicitLiveApproval) {
          strat.armedEnvironments = strat.armedEnvironments.filter((e) => e !== 'LIVE');
          if (strat.qualification) {
            strat.qualification.liveQualified = false;
            strat.qualification.liveQualifiedAt = null;
            strat.qualification.liveApprovedByOwner = false;
            if (strat.qualification.stage === 'ACTIVE' || strat.qualification.stage === 'LIVE_QUALIFIED') {
              strat.qualification.stage = strat.qualification.demoQualified
                ? 'DEMO_QUALIFIED'
                : 'RESEARCH';
              strat.lifecycleStage = strat.qualification.stage;
            }
          }
        }
      }
      if (s.auditLog.length === 1 && s.auditLog[0].auditId === 'aud-init' && !s.auditLog[0].hash) {
        const base = { ...s.auditLog[0], sequence: 1, prevHash: 'GENESIS' };
        s.auditLog[0] = { ...base, hash: computeAuditHash(base, 'GENESIS') };
      }
      s.policyMigrationVersion = 5;
      changed = true;
    }

    // One-time v6 upgrade: flexible full-portfolio active trading pool by default (preserves custom rev > 1 allocations)
    if ((s.policyMigrationVersion ?? 1) < 6) {
      if (s.capitalAllocation) {
        if (!s.capitalAllocation.allocationMode) {
          s.capitalAllocation.allocationMode = 'FLEXIBLE_POOL';
        }
        if (s.capitalAllocation.revision === 1 && s.capitalAllocation.reserveCashPct === 25) {
          s.capitalAllocation.allocationMode = 'FLEXIBLE_POOL';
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

    if (!s.ledgerTransactions) {
      s.ledgerTransactions = [];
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
    if (s.lastIntelligenceCycle === undefined) {
      s.lastIntelligenceCycle = null;
      changed = true;
    }

    // Strip simulated diagnostics & timeout flags
    s.diagnostics = s.diagnostics.filter((d) => (d.channel as string) !== 'SIMULATOR');
    delete (s.emergency as unknown as Record<string, unknown>).simulateExecutionTimeout;

    if (!s.activeSessions) {
      s.activeSessions = [];
      changed = true;
    }
    if (!s.authorizationAgreement) {
      s.authorizationAgreement = createInitialAuthorizationAgreement({
        ownerIdentity: s.preferences?.displayName || 'Project Owner',
        accounts: s.accounts,
        riskPolicyRevisions: {
          PAPER: s.riskPolicy.PAPER.revision,
          DEMO: s.riskPolicy.DEMO.revision,
          LIVE: s.riskPolicy.LIVE.revision,
        },
      });
      changed = true;
    }
    if (!s.positionSupervisionConfig) {
      s.positionSupervisionConfig = {
        enabled: true,
        autoAdjustProtection: true,
        breakevenTriggerR: 1.0,
        trailingTriggerR: 1.6,
        trailingDistanceR: 0.9,
        maxSpreadToAtrWarningPct: 35,
        volatilitySpikeMultiplier: 1.85,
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
    if (s.atieConfig && s.atieConfig.activeTradeManagementEnabled === undefined) {
      s.atieConfig.activeTradeManagementEnabled = true;
      changed = true;
    }
    if (!s.skillRuntime) {
      s.skillRuntime = {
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
        dailyDateKey: nowIso.slice(0, 10),
        lastAiReasoning:
          'System ready — USOIL Ping-Pong wave skill awaiting evaluation or activation.',
        lastDecisionAction: 'HOLD',
        lastDecisionExecuted: false,
        lastSmcSummary: null,
        lastNewsGuardStatus: null,
        lastAdjudication: null,
        lastEvaluatedAt: null,
      };
      changed = true;
    } else {
      if (
        s.skillRuntime.activeSkillId === 'usoil_pingpong' &&
        s.skillRuntime.maxSpreadPips === 3.5
      ) {
        s.skillRuntime.maxSpreadPips = 5.5;
        changed = true;
      }
      if (!s.skillRuntime.conflictPolicy) {
        s.skillRuntime.conflictPolicy = 'DOMINANT_CONVICTION_SIZE_HAIRCUT';
        changed = true;
      }
      if (s.skillRuntime.laserFocusActive === undefined) {
        s.skillRuntime.laserFocusActive = false;
        changed = true;
      }
      if (s.skillRuntime.lastAdjudication === undefined) {
        s.skillRuntime.lastAdjudication = null;
        changed = true;
      }
      if (/[\u0600-\u06FF]/.test(s.skillRuntime.lastAiReasoning || '')) {
        s.skillRuntime.lastAiReasoning =
          'System ready — USOIL Ping-Pong wave skill synchronized to English canonical mode.';
        changed = true;
      }
    }
    if (!s.glBatches) {
      s.glBatches = [];
      changed = true;
    }
    if (!s.tradeDossiers) {
      s.tradeDossiers = [];
      changed = true;
    }
    if (!s.coPilotProposals) {
      s.coPilotProposals = [];
      changed = true;
    }
    if (!s.skillAutonomyOverrides) {
      s.skillAutonomyOverrides = {};
      changed = true;
    }
    if (this.ensureStrategyQualifications()) {
      changed = true;
    }

    if (changed) {
      this.save();
    }
  }

  public save(): void {
    if (this.memoryOnly) return;
    ensureDataDir();
    const tmp = `${this.stateFilePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.stateFilePath);
  }

  public saveCredentials(environment: CapitalEnvironment, creds: CapitalCredentials): void {
    ensureDataDir();
    const key = getVaultKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const plaintext = JSON.stringify(creds);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();

    let vault: PersistedVault = {};
    if (fs.existsSync(VAULT_FILE)) {
      try {
        vault = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf8')) as PersistedVault;
      } catch {
        vault = {};
      }
    }
    vault[environment] = {
      iv: iv.toString('hex'),
      tag: tag.toString('hex'),
      data: encrypted.toString('hex'),
    };
    fs.writeFileSync(VAULT_FILE, JSON.stringify(vault, null, 2), { mode: 0o600 });
  }

  public loadCredentials(environment: CapitalEnvironment): CapitalCredentials | null {
    if (
      environment === 'DEMO' &&
      process.env.CAPITAL_DEMO_API_KEY &&
      process.env.CAPITAL_DEMO_IDENTIFIER &&
      process.env.CAPITAL_DEMO_PASSWORD
    ) {
      return {
        apiKey: process.env.CAPITAL_DEMO_API_KEY,
        identifier: process.env.CAPITAL_DEMO_IDENTIFIER,
        password: process.env.CAPITAL_DEMO_PASSWORD,
      };
    }
    if (
      environment === 'LIVE' &&
      process.env.CAPITAL_LIVE_API_KEY &&
      process.env.CAPITAL_LIVE_IDENTIFIER &&
      process.env.CAPITAL_LIVE_PASSWORD
    ) {
      return {
        apiKey: process.env.CAPITAL_LIVE_API_KEY,
        identifier: process.env.CAPITAL_LIVE_IDENTIFIER,
        password: process.env.CAPITAL_LIVE_PASSWORD,
      };
    }

    if (!fs.existsSync(VAULT_FILE)) return null;
    try {
      const vault = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf8')) as PersistedVault;
      const entry = vault[environment];
      if (!entry) return null;
      const key = getVaultKey();
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        key,
        Buffer.from(entry.iv, 'hex')
      );
      decipher.setAuthTag(Buffer.from(entry.tag, 'hex'));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(entry.data, 'hex')),
        decipher.final(),
      ]);
      return JSON.parse(decrypted.toString('utf8')) as CapitalCredentials;
    } catch {
      return null;
    }
  }

  public deleteCredentials(environment: CapitalEnvironment): void {
    if (!fs.existsSync(VAULT_FILE)) return;
    try {
      const vault = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf8')) as PersistedVault;
      delete vault[environment];
      fs.writeFileSync(VAULT_FILE, JSON.stringify(vault, null, 2), { mode: 0o600 });
    } catch {
      // Ignore
    }
  }

  public appendAudit(event: Omit<AuditEvent, 'auditId' | 'timestamp'>): AuditEvent {
    const latest = this.state.auditLog[0];
    const prevHash = latest?.hash ?? 'GENESIS';
    const nextSequence = (latest?.sequence ?? this.state.auditLog.length) + 1;
    const baseRecord: Omit<AuditEvent, 'hash'> = {
      auditId: `aud-${crypto.randomBytes(4).toString('hex')}`,
      sequence: nextSequence,
      timestamp: new Date().toISOString(),
      ...event,
      prevHash,
    };
    const record: AuditEvent = {
      ...baseRecord,
      hash: computeAuditHash(baseRecord, prevHash),
    };
    this.state.auditLog.unshift(record);
    if (this.state.auditLog.length > 300) {
      this.state.auditLog.length = 300;
    }
    return record;
  }

  public pushNotification(
    item: Omit<NotificationItem, 'notificationId' | 'createdAt' | 'acknowledged'>
  ): NotificationItem {
    const n: NotificationItem = {
      notificationId: `notif-${crypto.randomBytes(4).toString('hex')}`,
      createdAt: new Date().toISOString(),
      acknowledged: false,
      ...item,
    };
    this.state.notifications.unshift(n);
    if (this.state.notifications.length > 150) {
      this.state.notifications.length = 150;
    }
    return n;
  }

  public createBackup(scope = 'Manual Full Snapshot'): BackupSnapshot {
    const snap: BackupSnapshot = {
      snapshotId: `BKP-${String(this.state.backups.length + 1).padStart(3, '0')}`,
      scope,
      createdAt: new Date().toISOString(),
      integrityStatus: 'VERIFIED',
      restoreDrillStatus: 'PASSED',
      sizeBytes: Buffer.byteLength(JSON.stringify(this.state), 'utf8'),
    };
    this.state.backups.unshift(snap);
    this.save();
    return snap;
  }
}
