export type {
  ActiveTradeAction,
  ActiveTradeDecision,
  AIProviderStatus,
  AssetClass,
  AssetClassActiveSpec,
  AtieAgentName,
  AtieAgentReport,
  AtieAnalysisSnapshot,
  AtieAutonomousConfig,
  AtieAutonomousDecision,
  AtieOpportunityCheck,
  AudioAlertConfig,
  AuditEvent,
  AuthorizationHistoryEvent,
  AuthorizationStatus,
  BacktestResult,
  BacktestTrade,
  BackupSnapshot,
  BrokerAccount,
  BrokerAccountPreferences,
  BrokerConnectionMode,
  BrokerEnvironment,
  BrokerLeverageOption,
  CalibrationBucket,
  Candle,
  CandleResolution,
  CandlestickMicrostructure,
  CapitalAllocationConfig,
  CapitalAllocationMode,
  CapitalEnvironment,
  ChiefIntelligenceCycle,
  ConfigRevisionRecord,
  ConflictAdjudicationResult,
  ConflictResolutionPolicy,
  ConnectionDiagnosticEvent,
  ContractType,
  CoPilotProposal,
  DataQualityState,
  DoubleEntryAccountCode,
  EconomicEvent,
  EligibilityState,
  EmergencyControlState,
  ExecutionOrigin,
  GeminiExecutiveBrief,
  GlJournalBatch,
  GlJournalEntry,
  IncidentItem,
  IndicatorDefaultsConfig,
  Instrument,
  InstrumentSpec,
  IntelligenceSkillId,
  LedgerTransactionRecord,
  LedgerTransactionType,
  LeverageMarginConfig,
  MarketQuote,
  MarketRegime,
  MarketStatus,
  MonteCarloSummary,
  NewsGuardStatus,
  NotificationItem,
  OrderCommand,
  OrderDirection,
  OrderLifecycleState,
  OrderType,
  OutboxCommandRecord,
  OutboxCommandStatus,
  OwnerAuthorizationAgreement,
  OwnerAuthorizationScope,
  ParameterSensitivityPoint,
  PortfolioPerformanceSummary,
  PortfolioRiskMetrics,
  Position,
  PositionReconciliationStatus,
  PositionRiskBreakdown,
  PositionSizingConfig,
  PositionSupervisionConfig,
  PositionSupervisionEvent,
  ProbabilityCalibrationMetrics,
  QuickCalcPreview,
  ReferenceFeedQuote,
  RegimePerformanceSlice,
  RevocationPolicy,
  RiskCheckItem,
  RiskPolicyConfig,
  RiskPreflightRequest,
  RiskPreflightResult,
  RiskSizingDiagnostics,
  RuntimeActivationState,
  ServiceHealthItem,
  SignalItem,
  SkillActionType,
  SkillAutonomyMode,
  SkillEvaluationDecision,
  SkillExecutionMode,
  SkillProfileSummary,
  SkillRunRecord,
  SkillRuntimeState,
  SmcAnalysisSummary,
  SpreadSlippageStressResult,
  StrategyCategory,
  StrategyCertificationGate,
  StrategyCertificationRecord,
  StrategyCompatibilityManifest,
  StrategyDefinition,
  StrategyEligibilityResult,
  StrategyHealthRecord,
  StrategyLifecycleStage,
  StrategyParameterAuditEntry,
  StrategyParameterBound,
  StrategyQualificationRecord,
  SuppressedThesis,
  TradeDossier,
  TradingDefaultsConfig,
  TrialBalanceRow,
  UserPreferencesConfig,
  VaultCredentialStatus,
  VolumeSemantics,
  WalkForwardWindowMetric,
  WorkspaceLayout,
  WorkspaceWidgetConfig,
  WorkstationSnapshot,
} from '../../server/types.ts';

export type ScreenId =
  | 'overview'
  | 'trading_workspace'
  | 'market_watch'
  | 'charting'
  | 'order_entry'
  | 'orders_execution'
  | 'positions'
  | 'portfolio'
  | 'ai_intelligence'
  | 'strategies'
  | 'strategy_research'
  | 'signals_center'
  | 'risk_center'
  | 'calendar_news'
  | 'notifications'
  | 'broker_connections'
  | 'api_credentials'
  | 'environment_selector'
  | 'connection_diagnostics'
  | 'system_health'
  | 'data_quality'
  | 'execution_monitor'
  | 'incident_center'
  | 'audit_security'
  | 'active_sessions'
  | 'emergency_controls'
  | 'backup_recovery'
  | 'workspace_manager'
  | 'workspace_editor'
  | 'settings_profile'
  | 'settings_application'
  | 'settings_trading'
  | 'settings_automation'
  | 'settings_strategies'
  | 'settings_indicators'
  | 'settings_risk'
  | 'settings_capital'
  | 'settings_sizing'
  | 'settings_leverage'
  | 'settings_accounts'
  | 'settings_clipboard'
  | 'audio_alerts'
  | 'config_history'
  | 'platform_manual';

export interface NavItemDef {
  id: ScreenId;
  label: string;
  specRef: string;
  group: 'WORKSPACE' | 'TRADING' | 'INTELLIGENCE' | 'OPERATIONS' | 'PREFERENCES';
  keywords: string[];
}

export const NAV_ITEMS: NavItemDef[] = [
  { id: 'overview', label: 'Overview', specRef: 'ATP-UI-001/002', group: 'WORKSPACE', keywords: ['dashboard', 'summary', 'equity'] },
  { id: 'trading_workspace', label: 'Trading Workspace', specRef: 'ATP-UI-003', group: 'WORKSPACE', keywords: ['desk', 'dock', 'panels'] },
  { id: 'market_watch', label: 'Capital.com CFDs', specRef: 'ATP-UI-005', group: 'WORKSPACE', keywords: ['cfds', 'quotes', 'watchlist', 'spread'] },
  { id: 'charting', label: 'Advanced Charting', specRef: 'ATP-UI-004', group: 'WORKSPACE', keywords: ['candles', 'indicators', 'ohlc'] },
  { id: 'workspace_manager', label: 'Workspace Manager', specRef: 'ATP-UI-041', group: 'WORKSPACE', keywords: ['presets', 'layouts'] },
  { id: 'workspace_editor', label: 'Workspace Editor', specRef: 'ATP-UI-042', group: 'WORKSPACE', keywords: ['drag', 'dock', 'customize'] },

  { id: 'order_entry', label: 'Order Entry', specRef: 'ATP-UI-007', group: 'TRADING', keywords: ['buy', 'sell', 'ticket', 'preflight'] },
  { id: 'orders_execution', label: 'Orders & Execution', specRef: 'ATP-UI-008', group: 'TRADING', keywords: ['oms', 'history', 'working', 'outbox'] },
  { id: 'positions', label: 'Positions', specRef: 'ATP-UI-009', group: 'TRADING', keywords: ['open', 'pnl', 'close', 'supervision'] },
  { id: 'portfolio', label: 'Portfolio & Capital', specRef: 'ATP-UI-010', group: 'TRADING', keywords: ['margin', 'balance', 'accounts', 'paper'] },

  { id: 'ai_intelligence', label: 'Atheer AI (ATIE)', specRef: 'ATP-AI-001', group: 'INTELLIGENCE', keywords: ['ai', 'regime', 'agents', 'atie', 'gemini', 'skills'] },
  { id: 'strategies', label: 'Strategies', specRef: 'ATP-UI-011', group: 'INTELLIGENCE', keywords: ['algo', 'compatibility', 'arm', 'qualification'] },
  { id: 'strategy_research', label: 'Research & Backtest', specRef: 'ATP-UI-012', group: 'INTELLIGENCE', keywords: ['walk-forward', 'quant', 'calibration'] },
  { id: 'signals_center', label: 'Signals Center', specRef: 'ATP-MOD-012', group: 'INTELLIGENCE', keywords: ['signals', 'triggers'] },
  { id: 'risk_center', label: 'Risk & VaR Analytics', specRef: 'ATP-UI-013', group: 'INTELLIGENCE', keywords: ['limits', 'drawdown', 'exposure', 'var'] },
  { id: 'calendar_news', label: 'Calendar & Events', specRef: 'ATP-UI-015', group: 'INTELLIGENCE', keywords: ['macro', 'eia', 'fomc'] },

  { id: 'notifications', label: 'Notifications', specRef: 'ATP-UI-021', group: 'OPERATIONS', keywords: ['alerts', 'inbox'] },
  { id: 'broker_connections', label: 'Broker & Accounts', specRef: 'ATP-UI-016', group: 'OPERATIONS', keywords: ['capital.com', 'accounts', 'paper'] },
  { id: 'api_credentials', label: 'API Credentials Vault', specRef: 'ATP-UI-017', group: 'OPERATIONS', keywords: ['key', 'vault', 'permissions'] },
  { id: 'environment_selector', label: 'Paper / Demo / Live', specRef: 'ATP-UI-018', group: 'OPERATIONS', keywords: ['paper', 'demo', 'live', 'arm'] },
  { id: 'connection_diagnostics', label: 'Connection Diagnostics', specRef: 'ATP-UI-019', group: 'OPERATIONS', keywords: ['latency', 'websocket'] },
  { id: 'system_health', label: 'System Health', specRef: 'ATP-UI-033', group: 'OPERATIONS', keywords: ['services', 'uptime'] },
  { id: 'data_quality', label: 'Data Quality Monitor', specRef: 'ATP-UI-034', group: 'OPERATIONS', keywords: ['freshness', 'gaps'] },
  { id: 'execution_monitor', label: 'Execution Monitor', specRef: 'ATP-UI-035', group: 'OPERATIONS', keywords: ['reconcile', 'unknown', 'outbox'] },
  { id: 'incident_center', label: 'Incident Center', specRef: 'ATP-UI-036', group: 'OPERATIONS', keywords: ['errors', 'incidents'] },
  { id: 'audit_security', label: 'Audit & Security', specRef: 'ATP-UI-037', group: 'OPERATIONS', keywords: ['trail', 'events', 'hash'] },
  { id: 'active_sessions', label: 'Active Sessions', specRef: 'ATP-UI-038', group: 'OPERATIONS', keywords: ['sessions', 'auth'] },
  { id: 'emergency_controls', label: 'Emergency Controls', specRef: 'ATP-UI-039', group: 'OPERATIONS', keywords: ['kill', 'halt', 'flatten'] },
  { id: 'backup_recovery', label: 'Backup & Recovery', specRef: 'ATP-UI-040', group: 'OPERATIONS', keywords: ['snapshot', 'restore'] },

  { id: 'settings_risk', label: 'Risk Policy Settings', specRef: 'ATP-UI-028', group: 'PREFERENCES', keywords: ['settings', 'policy'] },
  { id: 'settings_sizing', label: 'Position Sizing', specRef: 'ATP-UI-046', group: 'PREFERENCES', keywords: ['sizing', 'fractional'] },
  { id: 'settings_trading', label: 'Trading & Automation', specRef: 'ATP-UI-024/025', group: 'PREFERENCES', keywords: ['defaults', 'automation'] },
  { id: 'settings_application', label: 'App, Profile & Sync', specRef: 'ATP-UI-020/023', group: 'PREFERENCES', keywords: ['theme', 'profile', 'audio', 'cloud', 'journal'] },
  { id: 'config_history', label: 'Configuration & History', specRef: 'ATP-UI-032', group: 'PREFERENCES', keywords: ['revisions', 'rollback'] },
  { id: 'settings_clipboard', label: 'Clipboard & Transfer', specRef: 'ATP-UI-047', group: 'PREFERENCES', keywords: ['export', 'csv', 'copy'] },
  { id: 'platform_manual', label: 'Platform Manual', specRef: 'ATP-DOC-001', group: 'PREFERENCES', keywords: ['manual', 'guide', 'docs', 'help', 'troubleshooting', 'allocation', 'minimum'] },
];
