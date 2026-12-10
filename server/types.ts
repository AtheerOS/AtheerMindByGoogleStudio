export type BrokerEnvironment = 'PAPER' | 'DEMO' | 'LIVE';
export type CapitalEnvironment = 'DEMO' | 'LIVE';
export type BrokerConnectionMode = 'PAPER_SIM' | 'CAPITAL_DEMO' | 'CAPITAL_LIVE';

export type AssetClass =
  | 'CURRENCY'
  | 'COMMODITY'
  | 'INDEX'
  | 'EQUITY'
  | 'ETF'
  | 'CRYPTO'
  | 'BOND'
  | 'INTEREST_RATE';

export type ContractType = 'CFD' | 'ROLLING_CASH' | 'DATED_CFD';

export type MarketStatus = 'TRADEABLE' | 'CLOSE_ONLY' | 'CLOSED' | 'SUSPENDED' | 'UNKNOWN';
export type DataQualityState = 'VALID' | 'STALE' | 'GAP' | 'UNKNOWN';
export type EligibilityState = 'ELIGIBLE' | 'RESTRICTED' | 'INELIGIBLE' | 'UNKNOWN';
export type VolumeSemantics = 'VOLUME_UNCLASSIFIED' | 'EXCHANGE_VERIFIED' | 'UNAVAILABLE';

export type OrderDirection = 'BUY' | 'SELL';
export type OrderType = 'MARKET' | 'LIMIT' | 'STOP';

export type OrderLifecycleState =
  | 'DRAFT'
  | 'RISK_PENDING'
  | 'RISK_REJECTED'
  | 'RISK_APPROVED'
  | 'SUBMISSION_PENDING'
  | 'SUBMITTED'
  | 'CONFIRMED'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'REJECTED'
  | 'CANCEL_PENDING'
  | 'CANCELLED'
  | 'AMEND_PENDING'
  | 'CLOSE_PENDING'
  | 'UNKNOWN'
  | 'RECONCILIATION_REQUIRED'
  | 'RECONCILED'
  | 'CLOSED';

export type ExecutionOrigin = 'MANUAL' | 'STRATEGY' | 'ATIE_AUTONOMOUS' | 'AI_AGENT';

export type AuthorizationStatus = 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED';

export type RevocationPolicy =
  | 'BLOCK_NEW_AND_KEEP_EXISTING'
  | 'BLOCK_NEW_AND_CANCEL_PENDING'
  | 'HALT_ALL';

export interface OwnerAuthorizationScope {
  enabledEnvironments: BrokerEnvironment[];
  authorizedAccountIds: string[];
  allowedAssetClasses: AssetClass[];
  allowedEpics: string[]; // empty array = all Capital.com broker-eligible CFD epics
  allowManualTrading: boolean;
  allowAutomatedTrading: boolean;
  allowAiAutonomousExecution: boolean;
  allowedOrderTypes: OrderType[];
  allowPositionManagement: boolean;
  allowStopLossTakeProfitAdjustments: boolean;
  allowOrderModificationCancellation: boolean;
  maxOrderQuantity: number;
  maxDailyTrades: number;
  revocationPolicy: RevocationPolicy;
}

export interface AuthorizationHistoryEvent {
  eventId: string;
  timestamp: string;
  action: 'CREATED' | 'ACCEPTED' | 'SCOPE_MODIFIED' | 'SUSPENDED' | 'REVOKED' | 'REINSTATED';
  actor: string;
  policyRevision: number;
  summary: string;
  scopeSnapshot: OwnerAuthorizationScope;
}

export interface OwnerAuthorizationAgreement {
  agreementId: string;
  agreementVersion: string;
  title: string;
  ownerIdentity: string;
  status: AuthorizationStatus;
  acceptedAt: string | null;
  revokedAt: string | null;
  suspendedAt: string | null;
  lastModifiedAt: string;
  applicableRiskPolicyRevision: Record<BrokerEnvironment, number>;
  maskedAccountRefs: { environment: BrokerEnvironment; accountRefMasked: string }[];
  scope: OwnerAuthorizationScope;
  legalDisclosuresAcknowledged: boolean;
  disclosureText: string;
  history: AuthorizationHistoryEvent[];
}

export interface InstrumentSpec {
  specVersion: string;
  tickSize: number;
  lotSize: number;
  contractSize: number;
  minDealSize: number;
  maxDealSize: number;
  sizeIncrement: number;
  minStopDistancePct: number;
  minStopDistanceValue?: number;
  decimalPlacesFactor?: number;
  leverageMax: number;
  marginFactorPct: number;
  supportsMarket: boolean;
  supportsLimit: boolean;
  supportsStop: boolean;
  supportsStopLoss: boolean;
  supportsTakeProfit: boolean;
  supportsPartialClose: boolean;
  supportsGuaranteedStop: boolean;
  sessionHours: string;
  timezone: string;
  overnightFeeLongPct: number;
  overnightFeeShortPct: number;
  commissionPerLot: number;
  verifiedAt: string;
}

export interface Instrument {
  instrumentId: string;
  provider: 'CAPITAL_COM';
  brokerEpic: string;
  displayName: string;
  normalizedSymbol: string;
  assetClass: AssetClass;
  underlyingKind: string;
  contractType: ContractType;
  brokerCategory?: string;
  instrumentTypeRaw?: string;
  marketRegion: string;
  baseCurrency: string;
  quoteCurrency: string;
  marketStatus: MarketStatus;
  accountEligibility: EligibilityState;
  eligibilityReason: string;
  inWatchlist: boolean;
  spec: InstrumentSpec;
}

export interface MarketQuote {
  quoteId: string;
  instrumentId: string;
  brokerEpic: string;
  bid: number;
  ask: number;
  bidQty?: number | null;
  askQty?: number | null;
  spread: number;
  changePct24h: number;
  high24h: number;
  low24h: number;
  source: BrokerConnectionMode;
  quality: DataQualityState;
  volumeSemantics: VolumeSemantics;
  lastTradedVolume: number | null;
  timestamp: string;
  ingestedAt: string;
}

export type CandleResolution =
  | 'MINUTE'
  | 'MINUTE_5'
  | 'MINUTE_15'
  | 'HOUR'
  | 'HOUR_4'
  | 'DAY';

export interface Candle {
  timestamp: string;
  openBid: number;
  highBid: number;
  lowBid: number;
  closeBid: number;
  openAsk: number;
  highAsk: number;
  lowAsk: number;
  closeAsk: number;
  lastTradedVolume: number | null;
  volumeSemantics: VolumeSemantics;
  source: BrokerConnectionMode;
  gapFlag?: boolean;
}

export interface BrokerSubAccount {
  accountId: string;
  accountName: string;
  currency: string;
  balance: number;
  deposit: number;
  profitLoss: number;
  available: number;
  preferred?: boolean;
  equity?: number;
  usedMargin?: number;
  openPositionCount?: number;
  workingOrderCount?: number;
  lastReconciledAt?: string;
}

export interface BrokerAccount {
  accountId: string;
  accountName: string;
  environment: BrokerEnvironment;
  mode: BrokerConnectionMode;
  currency: string;
  balance: number;
  equity: number;
  availableMargin: number;
  usedMargin: number;
  unrealizedPnl: number;
  realizedPnlToday: number;
  peakEquity: number;
  connected: boolean;
  liveArmed: boolean;
  lastReconciledAt: string;
  apiHost: string;
  subAccounts?: BrokerSubAccount[];
}

export interface VaultCredentialStatus {
  environment: BrokerEnvironment;
  hasCredentials: boolean;
  label: string;
  identifierMasked: string;
  apiHost: string;
  lastTestedAt: string | null;
  sessionActive: boolean;
  capabilities: {
    readAccount: 'ENABLED' | 'DISABLED' | 'NOT_TESTED';
    readMarketData: 'ENABLED' | 'DISABLED' | 'NOT_TESTED';
    createOrder: 'ENABLED' | 'DISABLED' | 'NOT_TESTED';
    amendCancel: 'ENABLED' | 'DISABLED' | 'NOT_TESTED';
    readDealsPositions: 'ENABLED' | 'DISABLED' | 'NOT_TESTED';
  };
  lastError: string | null;
}

export interface RiskPolicyConfig {
  revision: number;
  updatedAt: string;
  updatedBy: string;
  maxRiskPerTradePct: number;
  dailyLossCapPct: number;
  weeklyLossCapPct: number;
  maxDrawdownPct: number;
  maxPortfolioExposurePct: number;
  marginReserveMinPct: number;
  maxConcurrentPositions: number;
  maxOrdersPerMinute: number;
  maxQuoteAgeMs: number;
  requireStopLoss: boolean;
  allowAutomatedTrading: boolean;
  blockDuringHighImpactNews: boolean;
  liveSafetyCapMultiplier: number;
}

export interface TradingDefaultsConfig {
  revision: number;
  defaultSizeMode: 'FIXED_FRACTIONAL' | 'FIXED_LOT';
  defaultQuantity: number;
  defaultOrderType: OrderType;
  defaultStopAtrMultiplier: number;
  defaultTakeProfitRMultiple: number;
  slippageToleranceBps: number;
  confirmBeforeSubmit: boolean;
}

export type CapitalAllocationMode = 'FLEXIBLE_POOL' | 'ASSET_CLASS_BUDGETS';

export interface CapitalAllocationConfig {
  revision: number;
  allocationMode?: CapitalAllocationMode;
  totalAllocatedPct: number;
  commodityBudgetPct: number;
  fxBudgetPct: number;
  indexBudgetPct: number;
  equityCryptoBudgetPct: number;
  reserveCashPct: number;
}

export interface PositionSizingConfig {
  revision: number;
  sizingModel: 'FIXED_FRACTIONAL_RISK' | 'VOLATILITY_ATR' | 'FIXED_UNITS';
  roundingMode: 'FLOOR_TO_STEP';
  includeEstimatedCosts: boolean;
  neverRoundUpToMinimum: boolean;
}

export interface LeverageMarginConfig {
  revision: number;
  preferredLeverageCap: number;
  marginCallWarningPct: number;
  autoReduceMarginBufferPct: number;
  respectBrokerMaxLeverage: boolean;
}

export interface IndicatorDefaultsConfig {
  revision: number;
  smaPeriod: number;
  emaFast: number;
  emaSlow: number;
  rsiPeriod: number;
  rsiOverbought: number;
  rsiOversold: number;
  atrPeriod: number;
  bbPeriod: number;
  bbStdDev: number;
}

export interface AudioAlertConfig {
  masterVolume: number;
  muted: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  bypassQuietForCritical: boolean;
  orderFilledSound: boolean;
  orderRejectedSound: boolean;
  riskViolationSound: boolean;
  brokerDisconnectSound: boolean;
  signalGeneratedSound: boolean;
}

export interface UserPreferencesConfig {
  displayName: string;
  timezone: string;
  language: string;
  baseCurrency: string;
  numberFormat: '1,234.56' | '1 234.56';
  theme: 'dark' | 'light';
  density: 'compact' | 'comfortable';
  restoreLastWorkspace: boolean;
  clipboardExcludeSecrets: boolean;
  clipboardAllowTableExport: boolean;
}

export interface ConfigRevisionRecord {
  revisionId: string;
  scope:
    | 'RISK_POLICY'
    | 'TRADING_DEFAULTS'
    | 'CAPITAL_ALLOCATION'
    | 'POSITION_SIZING'
    | 'LEVERAGE_MARGIN'
    | 'INDICATORS'
    | 'STRATEGY_PARAMS'
    | 'AUDIO_ALERTS'
    | 'USER_PREFS'
    | 'AUTOMATED_UNIVERSE';
  environment: BrokerEnvironment | 'GLOBAL';
  version: number;
  summary: string;
  changedKeys: string[];
  previousSnapshot: Record<string, unknown>;
  nextSnapshot: Record<string, unknown>;
  appliedBy: string;
  appliedAt: string;
}

export interface RiskPreflightRequest {
  environment: BrokerEnvironment;
  accountId: string;
  instrumentId: string;
  origin: ExecutionOrigin;
  strategyId?: string;
  direction: OrderDirection;
  orderType: OrderType;
  requestedSize: number;
  limitOrStopPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  idempotencyKey?: string;
  strictMaxQuoteAgeMs?: number;
}

export interface RiskCheckItem {
  code: string;
  label: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  detail: string;
}

export interface RiskSizingDiagnostics {
  maxByRisk: number;
  maxByExposure: number;
  maxByMargin: number;
  maxByAllocation: number;
  bindingConstraint: string;
  minDealSize: number;
  sizeIncrement: number;
  minDealMargin: number;
  minDealNotional: number;
  minDealRiskCash: number;
  minimumEquityForMinDealPolicy: number;
  smallAccountFeasible: boolean;
  diagnosticMessage: string;
}

export interface RiskPreflightResult {
  approvalId: string | null;
  decision: 'APPROVE' | 'REJECT' | 'UNKNOWN';
  expiresAt: string | null;
  environment: BrokerEnvironment;
  accountId: string;
  instrumentId: string;
  specVersion: string;
  quoteId: string;
  quoteAgeMs: number;
  executablePrice: number;
  estimatedNotional: number;
  estimatedMargin: number;
  brokerEstimatedMargin?: number;
  brokerLeverageMax?: number;
  policyLeverageCap?: number;
  effectiveLeverage?: number;
  estimatedSpreadCost: number;
  worstCaseRiskCash: number;
  worstCaseRiskPct: number;
  recommendedSize: number;
  quoteToAccountRate?: number;
  sizingDiagnostics?: RiskSizingDiagnostics;
  checks: RiskCheckItem[];
  reasons: string[];
}

export interface OrderCommand {
  commandId: string;
  correlationId: string;
  idempotencyKey?: string;
  dealReference: string | null;
  dealId: string | null;
  environment: BrokerEnvironment;
  accountId: string;
  accountName?: string;
  instrumentId: string;
  brokerEpic: string;
  specVersion: string;
  origin: ExecutionOrigin;
  strategyId: string | null;
  strategyVersion: string | null;
  direction: OrderDirection;
  orderType: OrderType;
  size: number;
  filledSize?: number;
  remainingSize?: number;
  requestedPrice: number;
  executedPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  riskApprovalId: string | null;
  riskPolicyRevision: number;
  authorizationId?: string | null;
  state: OrderLifecycleState;
  rejectReason: string | null;
  brokerResponseSummary: string;
  createdAt: string;
  updatedAt: string;
}

export type OutboxCommandStatus =
  | 'PENDING_DISPATCH'
  | 'DISPATCHED'
  | 'CONFIRMED'
  | 'RECONCILIATION_REQUIRED'
  | 'FAILED';

export interface OutboxCommandRecord {
  outboxId: string;
  commandId: string;
  idempotencyKey: string;
  environment: BrokerEnvironment;
  accountId: string;
  operation:
    | 'CREATE_ORDER'
    | 'CLOSE_POSITION'
    | 'PARTIAL_CLOSE_POSITION'
    | 'AMEND_POSITION'
    | 'CANCEL_ORDER';
  payload: Record<string, unknown>;
  status: OutboxCommandStatus;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExecutionAuthorizationGateResult {
  authorized: boolean;
  checkedAt: string;
  checks: RiskCheckItem[];
  reasons: string[];
}

export type PositionReconciliationStatus =
  | 'CONFIRMED'
  | 'CLOSE_PENDING'
  | 'PARTIAL_CLOSE_PENDING'
  | 'RECONCILIATION_REQUIRED';

export interface Position {
  positionId: string;
  dealId: string;
  environment: BrokerEnvironment;
  accountId: string;
  accountName?: string;
  instrumentId: string;
  brokerEpic: string;
  direction: OrderDirection;
  size: number;
  initialSize?: number;
  entryPrice: number;
  currentBid: number;
  currentAsk: number;
  stopLoss: number | null;
  takeProfit: number | null;
  marginUsed: number;
  leverageUsed?: number;
  unrealizedPnl: number;
  financingCost: number;
  commissionPaid?: number;
  weightedAvgEntryPrice?: number;
  realizedPartialPnl?: number;
  partialCloseCount?: number;
  lastPartialCloseAt?: string | null;
  maxFavorablePrice?: number;
  maxAdversePrice?: number;
  mfeR?: number;
  maeR?: number;
  reconciliationStatus?: PositionReconciliationStatus;
  pendingCloseOutboxId?: string | null;
  lastManagedAt?: string | null;
  lastManagementAction?: ActiveTradeAction | null;
  origin: 'MANUAL' | 'STRATEGY';
  strategyId: string | null;
  openedAt: string;
  lastReconciledAt: string;
  status: 'OPEN' | 'CLOSED';
  closedAt?: string;
  closePrice?: number;
  realizedPnl?: number;
}

export type LedgerTransactionType =
  | 'TRADE_OPEN'
  | 'PARTIAL_CLOSE'
  | 'TRADE_CLOSE'
  | 'COMMISSION'
  | 'FINANCING'
  | 'DEPOSIT'
  | 'WITHDRAWAL'
  | 'ADJUSTMENT';

export interface LedgerTransactionRecord {
  txId: string;
  externalRef: string;
  environment: BrokerEnvironment;
  accountId: string;
  brokerEpic?: string;
  dealId?: string;
  positionId?: string;
  type: LedgerTransactionType;
  size?: number;
  price?: number;
  grossAmount: number;
  commission: number;
  financing: number;
  netAmount: number;
  currency: string;
  executedAt: string;
  source: 'PAPER_SIM' | 'CAPITAL_COM' | 'OWNER_CASHFLOW';
  note: string;
}

export interface PortfolioPerformanceSummary {
  environment: BrokerEnvironment;
  accountId: string;
  timezone: string;
  todayDateKey: string;
  realizedPnlToday: number;
  realizedTradingPnlTotal: number;
  grossTradingPnlTotal: number;
  totalCommissions: number;
  totalFinancing: number;
  depositsTotal: number;
  withdrawalsTotal: number;
  netExternalCashflow: number;
  twrReturnPct: number;
  modifiedDietzReturnPct: number;
  unrealizedPnl: number;
  closedTradeCount: number;
  partialCloseCount: number;
  winRatePct: number;
  dataCoverageNote: string;
}

export type MarketRegime =
  | 'TRENDING_UP'
  | 'TRENDING_DOWN'
  | 'RANGE_BOUND'
  | 'HIGH_VOLATILITY'
  | 'LOW_VOLATILITY'
  | 'BREAKOUT'
  | 'TRANSITIONAL_UNCERTAIN'
  | 'EVENT_DRIVEN';

export type StrategyCategory =
  | 'TREND_BREAKOUT'
  | 'MEAN_REVERSION'
  | 'VOLATILITY_COMPRESSION'
  | 'MOMENTUM_ADAPTIVE'
  | 'AI_ALPHA_PREDICTOR'
  | 'SCALPING_IMBALANCE'
  | 'BREAKOUT_MOMENTUM'
  | 'REVERSAL_HUNTER'
  | 'GRID_BOUNDED'
  | 'ARBITRAGE_GATED';

export interface StrategyParameterBound {
  min: number;
  max: number;
  step: number;
  label: string;
  description: string;
}

export interface StrategyCertificationGate {
  gate: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface StrategyCertificationRecord {
  certified: boolean;
  certifiedAt: string;
  instrumentEpic: string;
  resolution: CandleResolution;
  backtestId: string;
  score: number;
  gates: StrategyCertificationGate[];
  summary: string;
}

export interface StrategyHealthRecord {
  strategyId: string;
  rollingWinRatePct: number;
  rollingExpectancyR: number;
  consecutiveLosses: number;
  driftStatus: 'NOMINAL' | 'WARNING' | 'THROTTLED' | 'PAUSED';
  note: string;
  updatedAt: string;
}

export interface StrategyCompatibilityManifest {
  providers: ['CAPITAL_COM'];
  environments: BrokerEnvironment[];
  supportedAssetClasses: AssetClass[];
  supportedContractTypes: ContractType[];
  minimumResolution: CandleResolution;
  minimumHistoryBars: number;
  requireStopLoss: boolean;
  requireVolume: boolean;
  maxQuoteAgeMs: number;
  orderCapabilities: OrderType[];
}

export type StrategyLifecycleStage =
  | 'RESEARCH'
  | 'BACKTESTED'
  | 'DEMO_QUALIFIED'
  | 'LIVE_QUALIFIED'
  | 'ACTIVE'
  | 'SUSPENDED'
  | 'REJECTED'
  | 'RETIRED';

export interface StrategyParameterAuditEntry {
  auditId: string;
  timestamp: string;
  actor: string;
  strategyVersion: string;
  reason: string;
  approvalPolicy: string;
  previousParameters: Record<string, number | string | boolean>;
  newParameters: Record<string, number | string | boolean>;
  supportingData: string;
  resultingExpectancyR?: number | null;
}

export interface StrategyQualificationRecord {
  stage: StrategyLifecycleStage;
  demoQualified: boolean;
  demoQualifiedAt: string | null;
  liveQualified: boolean;
  liveQualifiedAt: string | null;
  liveApprovedByOwner: boolean;
  lastTransitionReason: string;
  updatedAt: string;
}

export interface CalibrationBucket {
  bucketLabel: string;
  predictedMeanProb: number;
  empiricalWinRate: number;
  sampleCount: number;
}

export interface ProbabilityCalibrationMetrics {
  brierScore: number;
  expectedCalibrationError: number;
  sampleSize: number;
  outOfSampleWinRatePct: number;
  buckets: CalibrationBucket[];
  calibrationQuality: 'GOOD' | 'MODERATE' | 'POOR' | 'INSUFFICIENT_SAMPLE';
}

export interface ParameterSensitivityPoint {
  parameterKey: string;
  variantLabel: string;
  parameterValue: number;
  netReturnPct: number;
  profitFactor: number;
  maxDrawdownPct: number;
}

export interface SpreadSlippageStressResult {
  scenarioName: string;
  spreadMultiplier: number;
  slippageMultiplier: number;
  netReturnPct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  survived: boolean;
}

export type RuntimeActivationState = 'DISABLED' | 'ENABLED' | 'PAUSED' | 'ERROR';

export interface StrategyDefinition {
  strategyId: string;
  name: string;
  version: string;
  category: StrategyCategory;
  hypothesis: string;
  status: 'VALIDATED_DEMO' | 'RESEARCH' | 'ARCHIVED';
  lifecycleStage?: StrategyLifecycleStage;
  qualification?: StrategyQualificationRecord;
  runtimeActivation?: RuntimeActivationState;
  armedEnvironments: BrokerEnvironment[];
  autoExecute?: boolean;
  assignedEpics: string[];
  resolution: CandleResolution;
  supportedRegimes?: MarketRegime[];
  requiresMultiVenue?: boolean;
  compatibility: StrategyCompatibilityManifest;
  parameters: Record<string, number | string | boolean>;
  defaultParameters?: Record<string, number | string | boolean>;
  parameterBounds?: Record<string, StrategyParameterBound>;
  parameterAuditHistory?: StrategyParameterAuditEntry[];
  certification?: StrategyCertificationRecord | null;
  lastSignalAt: string | null;
  totalSignalsToday: number;
}

export interface StrategyEligibilityResult {
  strategyId: string;
  strategyVersion: string;
  instrumentId: string;
  brokerEpic: string;
  specVersion: string;
  result: EligibilityState;
  reasons: string[];
  evaluatedAt: string;
}

export interface SignalItem {
  signalId: string;
  strategyId: string;
  strategyVersion: string;
  environment: BrokerEnvironment;
  instrumentId: string;
  brokerEpic: string;
  direction: OrderDirection;
  triggerPrice: number;
  suggestedStop: number;
  suggestedTarget: number;
  rationale: string;
  status: 'ACTIVE' | 'EXECUTED' | 'RISK_BLOCKED' | 'EXPIRED' | 'DISMISSED' | 'CONFLICT_NETTED';
  createdAt: string;
  expiresAt: string;
  linkedCommandId: string | null;
}

export interface BacktestTrade {
  entryTime: string;
  exitTime: string;
  direction: OrderDirection;
  entryPrice: number;
  exitPrice: number;
  size: number;
  grossPnl: number;
  spreadAndSlippageCost: number;
  financingCost: number;
  netPnl: number;
  rMultiple: number;
  barsHeld?: number;
  regime?: MarketRegime;
  split: 'IN_SAMPLE' | 'OUT_OF_SAMPLE';
}

export interface WalkForwardWindowMetric {
  windowIndex: number;
  splitLabel: string;
  bars: number;
  trades: number;
  netReturnPct: number;
  profitFactor: number;
  maxDrawdownPct: number;
}

export interface MonteCarloSummary {
  runs: number;
  p5ReturnPct: number;
  medianReturnPct: number;
  p95ReturnPct: number;
  p95MaxDrawdownPct: number;
  ruinProbabilityPct: number;
  profitableProbabilityPct: number;
}

export interface RegimePerformanceSlice {
  regime: MarketRegime;
  trades: number;
  winRatePct: number;
  netPnl: number;
  expectancyR: number;
}

export interface BacktestResult {
  backtestId: string;
  strategyId: string;
  strategyVersion: string;
  instrumentId: string;
  brokerEpic: string;
  resolution: CandleResolution;
  barsTested: number;
  inSampleBars: number;
  outOfSampleBars: number;
  initialCapital: number;
  finalCapital: number;
  netReturnPct: number;
  inSampleReturnPct: number;
  outOfSampleReturnPct: number;
  profitFactor: number;
  winRatePct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  expectancyCash: number;
  expectancyR: number;
  avgWinCash: number;
  avgLossCash: number;
  maxConsecutiveLosses: number;
  avgTradeDurationBars: number;
  exposurePct: number;
  turnoverNotional: number;
  riskOfRuinPct: number;
  totalTrades: number;
  totalSpreadCost: number;
  totalSlippageCost: number;
  totalFinancingCost: number;
  walkForwardWindows: WalkForwardWindowMetric[];
  monteCarlo: MonteCarloSummary;
  regimeBreakdown: RegimePerformanceSlice[];
  calibration?: ProbabilityCalibrationMetrics;
  stressTests?: SpreadSlippageStressResult[];
  parameterSensitivity?: ParameterSensitivityPoint[];
  certification?: StrategyCertificationRecord;
  equityCurve: { timestamp: string; equity: number; split: 'IN_SAMPLE' | 'OUT_OF_SAMPLE' }[];
  trades: BacktestTrade[];
  runAt: string;
}

export interface PositionSupervisionConfig {
  enabled: boolean;
  autoAdjustProtection: boolean;
  breakevenTriggerR: number;
  trailingTriggerR: number;
  trailingDistanceR: number;
  maxSpreadToAtrWarningPct: number;
  volatilitySpikeMultiplier: number;
}

export type ActiveTradeAction =
  | 'HOLD'
  | 'PROTECT_PROFIT'
  | 'TRAIL_STOP'
  | 'PARTIAL_CLOSE'
  | 'EARLY_EXIT'
  | 'STRUCTURAL_EXIT'
  | 'OPPORTUNITY_ROTATION'
  | 'EMERGENCY_EXIT';

export interface AssetClassActiveSpec {
  assetClass: AssetClass;
  atrTrailMultiplier: number;
  defaultCloseFraction: number;
  maxSpreadToAtr: number;
  minStopImprovementAtr: number;
  minProfitForTrailingR: number;
  oppCostSwitchThresholdR: number;
}

export interface CandlestickMicrostructure {
  timestamp: string;
  bodyRatio: number;
  upperWickRatio: number;
  lowerWickRatio: number;
  closePosInRange: number;
  signedBodyAtr: number;
  spreadToAtr: number;
  ret1Atr: number;
  ret5Atr: number;
  atrNorm: number;
  battleVerdict:
    | 'BUYER_DOMINANCE'
    | 'SELLER_DOMINANCE'
    | 'BUYER_ABSORPTION'
    | 'SELLER_ABSORPTION'
    | 'BALANCED_CONTEST'
    | 'DOJI_INDECISION';
  liquiditySweep: 'BULL_SWEEP_REJECT' | 'BEAR_SWEEP_REJECT' | 'NONE';
  absorptionDetected: boolean;
  momentumScore: number;
  summary: string;
}

export interface ActiveTradeDecision {
  decisionId: string;
  positionId: string;
  dealId: string;
  environment: BrokerEnvironment;
  brokerEpic: string;
  assetClass: AssetClass;
  direction: OrderDirection;
  action: ActiveTradeAction;
  executed: boolean;
  probTargetHit: number;
  probStopHit: number;
  estimateBasis?: 'HEURISTIC_ESTIMATE' | 'CALIBRATED';
  calibrationNote?: string;
  unrealizedR: number;
  mfeR?: number;
  maeR?: number;
  remainingTargetR?: number;
  downsideRiskR?: number;
  remainingCostR?: number;
  realizedPartialPnl?: number;
  marginUsed?: number;
  holdingBars: number;
  timeInPositionMinutes?: number;
  spreadToAtrPct?: number;
  higherTfTrend?: 'UP' | 'DOWN' | 'FLAT' | 'UNAVAILABLE';
  regime?: MarketRegime;
  expectedValueHoldR: number;
  bestAlternativeEpic: string | null;
  bestAlternativeEvR: number;
  opportunityCostR: number;
  suggestedStopLevel: number | null;
  suggestedCloseFraction: number;
  suggestedCloseSize: number | null;
  microstructureVerdict: CandlestickMicrostructure['battleVerdict'];
  rationale: string;
  evaluatedAt: string;
}

export interface PositionSupervisionEvent {
  eventId: string;
  timestamp: string;
  environment: BrokerEnvironment;
  positionId: string;
  dealId: string;
  brokerEpic: string;
  action:
    | 'HOLD'
    | 'PROTECT_PROFIT'
    | 'MOVE_SL_BREAKEVEN'
    | 'TRAIL_STOP_LOSS'
    | 'PARTIAL_CLOSE'
    | 'EARLY_EXIT'
    | 'STRUCTURAL_EXIT'
    | 'OPPORTUNITY_ROTATION'
    | 'EMERGENCY_EXIT'
    | 'TAKE_PROFIT_NOW'
    | 'EXIT_FLAT'
    | 'ALERT_VOLATILITY_SPIKE'
    | 'ALERT_SPREAD_EXPANSION'
    | 'ALERT_STALE_QUOTE'
    | 'ALERT_MARGIN_PRESSURE'
    | 'ALERT_STRATEGY_DRIFT';
  executed: boolean;
  previousStopLoss: number | null;
  newStopLoss: number | null;
  currentRMultiple: number;
  spreadToAtrPct: number;
  volatilityRatio: number;
  rationale: string;
}

export interface AIProviderStatus {
  activeProviderId: string;
  modelName: string;
  configured: boolean;
  availableProviders: { providerId: string; label: string; configured: boolean }[];
}

export interface PersistedSessionRecord {
  sessionId: string;
  actor: string;
  role: 'OWNER' | 'OPERATOR';
  device: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAtMs: number;
}

export type AtieAgentName =
  | 'MarketAnalysis'
  | 'QuantResearch'
  | 'StrategyEvaluation'
  | 'TradingDecisionSupport'
  | 'PortfolioAnalysis'
  | 'RiskAnalysis'
  | 'ExecutionAnalysis'
  | 'ModelMonitoring'
  | 'CriticalReview';

export interface AtieAgentReport {
  agent: AtieAgentName;
  status: 'READY' | 'CAUTION' | 'VETO' | 'DEGRADED';
  confidencePct: number;
  headline: string;
  findings: string[];
  dataSources: string[];
}

export interface AtieOpportunityCheck {
  step: number;
  name: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  detail: string;
}

export interface AtieAnalysisSnapshot {
  analysisId: string;
  generatedAt: string;
  environment: BrokerEnvironment;
  epic: string;
  instrumentId: string;
  resolution: CandleResolution;
  regime: MarketRegime;
  regimeConfidencePct: number;
  regimeRationale: string;
  uncertaintyNotes: string[];
  multiTimeframeSummary: {
    primaryBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    higherTfTrend: 'UP' | 'DOWN' | 'FLAT' | 'UNAVAILABLE';
    atrPct: number;
    rsi: number;
    spreadToAtrPct: number;
    adxProxy: number;
  };
  microstructure?: CandlestickMicrostructure;
  verdict: 'ACTIONABLE_PROPOSAL' | 'NO_TRADE_WAIT';
  verdictReason: string;
  proposal: {
    direction: OrderDirection;
    orderType: OrderType;
    entryPrice: number;
    stopLoss: number;
    takeProfit: number;
    rewardRiskRatio: number;
    expectedValueNetCostR: number;
    suggestedSize: number;
    invalidationConditions: string[];
  } | null;
  twelvePointChecklist: AtieOpportunityCheck[];
  agentReports: AtieAgentReport[];
  strategyHealth: StrategyHealthRecord[];
  dataProvenance: string[];
}

export interface AtieAutonomousDecision {
  decisionId: string;
  timestamp: string;
  environment: BrokerEnvironment;
  epic: string;
  resolution: CandleResolution;
  regime: MarketRegime;
  verdict: 'ACTIONABLE_PROPOSAL' | 'NO_TRADE_WAIT';
  executionStatus: 'EXECUTED' | 'RISK_BLOCKED' | 'DISARMED_WAIT' | 'SKIPPED' | 'SIGNAL_ONLY';
  direction: OrderDirection | null;
  size: number | null;
  linkedCommandId: string | null;
  summary: string;
}

export interface AtieAutonomousConfig {
  enabled: boolean;
  autoExecute: boolean;
  activeTradeManagementEnabled?: boolean;
  resolution: CandleResolution;
  maxConcurrentPositions: number;
  cooldownMinutes: number;
  monitoredEpics: string[];
  automatedEpicsByEnv: Record<BrokerEnvironment, string[]>;
  lastScanAt: string | null;
  recentDecisions: AtieAutonomousDecision[];
}

export interface EconomicEvent {
  eventId: string;
  scheduledAt: string;
  currency: string;
  title: string;
  impact: 'HIGH' | 'MEDIUM' | 'LOW';
  status: 'SCHEDULED' | 'RELEASED';
  previous: string;
  consensus: string | null;
  actual: string | null;
  source: string;
  affectedEpics: string[];
}

export interface NotificationItem {
  notificationId: string;
  category: 'ORDER' | 'POSITION' | 'RISK' | 'STRATEGY' | 'BROKER' | 'SYSTEM';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  environment: BrokerEnvironment | 'SYSTEM';
  title: string;
  message: string;
  acknowledged: boolean;
  createdAt: string;
}

export interface IncidentItem {
  incidentId: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  status: 'OPEN' | 'MITIGATED' | 'RESOLVED';
  environment: BrokerEnvironment | 'SYSTEM';
  title: string;
  summary: string;
  blocksNewEntries: boolean;
  owner: string;
  createdAt: string;
  resolvedAt: string | null;
}

export interface AuditEvent {
  auditId: string;
  sequence?: number;
  timestamp: string;
  actor: string;
  domain:
    | 'AUTH'
    | 'AUTHORIZATION'
    | 'BROKER'
    | 'RISK'
    | 'OMS'
    | 'POSITION_SUPERVISION'
    | 'STRATEGY'
    | 'CONFIG'
    | 'EMERGENCY'
    | 'BACKUP';
  environment: BrokerEnvironment | 'GLOBAL';
  action: string;
  correlationId: string;
  summary: string;
  prevHash?: string;
  hash?: string;
}

export interface ConnectionDiagnosticEvent {
  id: string;
  timestamp: string;
  environment: BrokerEnvironment;
  channel: 'REST' | 'WEBSOCKET';
  event: string;
  status: 'CONNECTED' | 'WARNING' | 'DEGRADED';
  latencyMs: number;
}

export interface BackupSnapshot {
  snapshotId: string;
  scope: string;
  createdAt: string;
  integrityStatus: 'VERIFIED' | 'PENDING';
  restoreDrillStatus: 'PASSED' | 'NOT_RUN';
  sizeBytes: number;
}

export interface EmergencyControlState {
  globalNewEntriesBlocked: boolean;
  demoNewEntriesBlocked: boolean;
  liveNewEntriesBlocked: boolean;
  blockedEpics: string[];
  blockedStrategyIds: string[];
  lastUpdatedAt: string;
  reason: string | null;
}

export interface WorkspaceWidgetConfig {
  widgetId: string;
  type:
    | 'MARKET_WATCH'
    | 'CHART'
    | 'ORDER_TICKET'
    | 'POSITIONS'
    | 'SIGNALS'
    | 'RISK_SUMMARY'
    | 'EXECUTION_FEED'
    | 'CALENDAR';
  title: string;
  zone: 'left' | 'center' | 'right' | 'bottom' | 'floating';
  order: number;
  widthPct: number;
  heightPx: number;
  minimized: boolean;
  maximized: boolean;
  pinned: boolean;
  epic?: string;
}

export interface WorkspaceLayout {
  layoutId: string;
  name: string;
  description: string;
  isDefault: boolean;
  updatedAt: string;
  widgets: WorkspaceWidgetConfig[];
}

export interface ServiceHealthItem {
  service: string;
  status: 'HEALTHY' | 'DEGRADED' | 'DISARMED' | 'UNKNOWN';
  latencyMs: number | null;
  detail: string;
  lastCheckedAt: string;
}

export interface BrokerLeverageOption {
  current: number;
  available: number[];
}

export interface BrokerAccountPreferences {
  hedgingMode: boolean;
  leverages: Partial<Record<string, BrokerLeverageOption>>;
  fetchedAt: string;
}

export interface PositionRiskBreakdown {
  positionId: string;
  brokerEpic: string;
  direction: OrderDirection;
  notionalUsd: number;
  marginUsed: number;
  annualizedVolPct: number;
  var95ContributionUsd: number;
  weightPct: number;
}

export interface PortfolioRiskMetrics {
  environment: BrokerEnvironment;
  computedAt: string;
  equity: number;
  grossNotionalUsd: number;
  netNotionalUsd: number;
  grossLeverage: number;
  marginUtilizationPct: number;
  currentDrawdownPct: number;
  historicalVar95Usd: number;
  historicalVar99Usd: number;
  parametricVar95Usd: number;
  parametricVar99Usd: number;
  expectedShortfall95Usd: number;
  historicalVar95Pct: number;
  expectedShortfall95Pct: number;
  diversificationBenefitPct: number;
  openPositionCount: number;
  positions: PositionRiskBreakdown[];
  dataCoverageNote: string;
}

export type IntelligenceSkillId =
  | 'MARKET_REGIME_SKILL'
  | 'CORRELATION_EXPOSURE_SKILL'
  | 'EXECUTION_COST_SKILL'
  | 'EVENT_RISK_SKILL'
  | 'SIGNAL_QUALITY_SKILL';

export interface SkillRunRecord {
  skillId: IntelligenceSkillId;
  name: string;
  status: 'PASS' | 'WARN' | 'BLOCK' | 'DEGRADED';
  score: number;
  summary: string;
  metrics: Record<string, string | number | boolean>;
  ranAt: string;
}

export interface ChiefIntelligenceCycle {
  cycleId: string;
  generatedAt: string;
  environment: BrokerEnvironment;
  epic: string;
  resolution: CandleResolution;
  overallPosture: 'FAVORABLE' | 'SELECTIVE' | 'DEFENSIVE';
  confidencePct: number;
  skillRuns: SkillRunRecord[];
  analysis: AtieAnalysisSnapshot;
  executiveBrief: GeminiExecutiveBrief | null;
  activeStrategyCount: number;
}

export type SkillExecutionMode = 'FIXED_MIN_LOT' | 'COMPOUNDING';

export type SkillActionType = 'BUY' | 'SELL' | 'FLIP_TO_BUY' | 'FLIP_TO_SELL' | 'HOLD';

export interface SmcFairValueGap {
  direction: 'BULLISH' | 'BEARISH';
  top: number;
  bottom: number;
  gapSize: number;
  isMitigated: boolean;
}

export interface SmcOrderBlock {
  direction: 'BULLISH' | 'BEARISH';
  high: number;
  low: number;
  strength: number;
}

export interface SmcPivots {
  lastSwingHigh: number | null;
  lastSwingLow: number | null;
  isTrendExplosion: boolean;
  consecutiveDirection: 'BULL' | 'BEAR' | 'MIXED';
  recentMoveMagnitude: number;
}

export interface SmcAnalysisSummary {
  epic: string;
  currentPrice: number;
  decimalPlaces: number;
  spreadPips: number;
  fvgs: SmcFairValueGap[];
  orderBlocks: SmcOrderBlock[];
  pivots: SmcPivots;
  computedAt: string;
}

export interface NewsGuardStatus {
  isBlocked: boolean;
  reason: string | null;
  nextEventTitle: string | null;
  minutesToEvent: number | null;
}

export type ConflictResolutionPolicy =
  | 'DOMINANT_CONVICTION_SIZE_HAIRCUT'
  | 'STRICT_CONSENSUS_FLAT'
  | 'HEDGED_SUBACCOUNT_ISOLATION';

export type SkillAutonomyMode = 'OFF' | 'SHADOW' | 'CO_PILOT' | 'AUTO';

export type DoubleEntryAccountCode =
  | '1010' // Cash
  | '1020' // Encumbered Margin
  | '1030' // Unrealized PnL
  | '3010' // Capital / Demo Top-Up
  | '4010' // Realized Gain
  | '5010' // Realized Loss
  | '5020' // Overnight Swap
  | '5030'; // Spread & Commission

export interface GlJournalEntry {
  entryId: string;
  batchId: string;
  accountCode: DoubleEntryAccountCode;
  accountName: string;
  debitScaled: number; // Scaled by 10^8 (exact integer)
  creditScaled: number; // Scaled by 10^8 (exact integer)
  currency: string;
  memo: string;
}

export interface GlJournalBatch {
  batchId: string;
  externalRef: string;
  environment: BrokerEnvironment;
  accountId: string;
  eventType:
    | 'OPEN_MARGIN_ENCUMBRANCE'
    | 'CLOSE_REALIZED_SETTLEMENT'
    | 'PARTIAL_CLOSE_SETTLEMENT'
    | 'DEMO_TOPUP'
    | 'DEPOSIT'
    | 'WITHDRAWAL'
    | 'OVERNIGHT_SWAP'
    | 'COMMISSION_FEE'
    | 'BASELINE_INIT';
  dealId?: string;
  positionId?: string;
  brokerEpic?: string;
  totalDebitScaled: number;
  totalCreditScaled: number;
  isBalanced: boolean;
  entries: GlJournalEntry[];
  createdAt: string;
  note: string;
}

export interface TrialBalanceRow {
  accountCode: DoubleEntryAccountCode;
  accountName: string;
  debitTotal: number;
  creditTotal: number;
  netBalance: number;
}

export interface SuppressedThesis {
  thesisId: string;
  skillId: string;
  agentName: string;
  direction: OrderDirection;
  rawConfidence: number;
  regimeWeightedScore: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  suppressionReason: string;
  createdAt: string;
}

export interface ConflictAdjudicationResult {
  adjudicationId: string;
  epic: string;
  environment: BrokerEnvironment;
  policyApplied: ConflictResolutionPolicy;
  policyOverriddenReason: string | null;
  regime: MarketRegime;
  winningAction: SkillActionType;
  winningSkillId: string | null;
  dominantScore: number;
  opposingScore: number;
  sizeMultiplier: number;
  deadbandBlocked: boolean;
  stageNotes: {
    stage1HorizonTriage: string;
    stage2RegimeWeighting: string;
    stage3CrossAssetCritique: string;
    stage4PolicyResolution: string;
  };
  suppressedTheses: SuppressedThesis[];
  decidedAt: string;
}

export interface TradeDossier {
  dossierId: string;
  positionId: string;
  dealId: string;
  environment: BrokerEnvironment;
  accountId: string;
  brokerEpic: string;
  direction: OrderDirection;
  origin: ExecutionOrigin;
  skillId: string;
  conflictPolicy: ConflictResolutionPolicy;
  sizeMultiplier: number;
  requestedSize: number;
  executedPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  maeScaled: number;
  mfeScaled: number;
  maxFavorablePips: number;
  maxAdversePips: number;
  slippagePips: number;
  entrySpreadPips: number;
  realizedPnlScaled: number;
  realizedPips: number;
  status: 'OPEN' | 'CLOSED';
  entryRationale: string;
  adjudicationSnapshot: ConflictAdjudicationResult | null;
  suppressedTheses: SuppressedThesis[];
  riskChecksSummary: Array<{ name: string; status: 'PASS' | 'WARN' | 'FAIL'; detail: string }>;
  supervisionTimeline: Array<{ timestamp: string; action: string; detail: string }>;
  openedAt: string;
  closedAt: string | null;
}

export interface CoPilotProposal {
  proposalId: string;
  environment: BrokerEnvironment;
  accountId: string;
  epic: string;
  skillId: string;
  direction: OrderDirection;
  recommendedSize: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  confidenceScore: number;
  rationale: string;
  status: 'PENDING' | 'APPROVED' | 'APPROVED_HALF' | 'DISMISSED' | 'EXPIRED';
  telegramMessageId?: number | null;
  createdAt: string;
  resolvedAt?: string | null;
}

export interface ReferenceFeedQuote {
  source: 'REF_FUTURES' | 'REF_CRYPTO';
  symbol: string;
  mappedEpic: string;
  lastPrice: number;
  changePct24h: number;
  volume24h: number;
  orderFlowImbalance: number; // -1 to +1
  basisBps: number;
  status: 'LIVE' | 'DEGRADED' | 'OFFLINE';
  updatedAt: string;
}

export interface QuickCalcPreview {
  epic: string;
  environment: BrokerEnvironment;
  direction: OrderDirection;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  riskMode: 'PCT' | 'CASH';
  riskValue: number;
  riskAmountUsd: number;
  stopDistancePrice: number;
  stopDistancePips: number;
  rewardToRisk: number;
  calculatedSize: number;
  estimatedMarginUsd: number;
  pipValuePerLotUsd: number;
  withinBrokerBounds: boolean;
  warnings: string[];
}

export interface SkillProfileSummary {
  skillId: string;
  title: string;
  targetAsset: string;
  lotMode: SkillExecutionMode;
  maxDailyTrades: number;
  autonomyMode: SkillAutonomyMode;
  horizon: 'SCALP' | 'INTRADAY' | 'SWING';
  quarantined: boolean;
  quarantineReason?: string | null;
  antiLookaheadPassed: boolean;
  antiLookaheadIssues: string[];
  parameters: {
    maxSpreadPips: number;
    breakEvenPips: number;
    riskPerTradePct: number;
    timeExitMinutes: number;
  };
  updatedAt: string;
  content: string;
}

export interface SkillEvaluationDecision {
  skillId: string;
  symbol: string;
  waveDirection: 'GO_LONG' | 'RETURN_SHORT' | 'WAIT';
  action: SkillActionType;
  lotMode: SkillExecutionMode;
  confidenceScore: number;
  levels: {
    entryPrice: number;
    stopLoss: number;
    takeProfit: number;
    expectedPips: number;
    slPips: number;
  };
  filtersStatus: {
    spreadPips: number;
    isSpreadValid: boolean;
    isTrendExplosion: boolean;
    isNewsWindow: boolean;
    marginLevelPct: number | null;
  };
  rationale: string;
  providerUsed: string;
  evaluatedAt: string;
}

export interface SkillRuntimeState {
  activeSkillId: string;
  targetEpic: string;
  lotMode: SkillExecutionMode;
  isBotActive: boolean;
  laserFocusActive?: boolean;
  conflictPolicy?: ConflictResolutionPolicy;
  dailyPipsCollected: number;
  dailyTradesCount: number;
  consecutiveLosses: number;
  cooldownUntilMs: number;
  maxDailyTrades: number;
  maxSpreadPips: number;
  minMarginLevelPct: number;
  dailyLossCapPct: number;
  dailyDateKey: string;
  lastAiReasoning: string;
  lastDecisionAction: SkillActionType;
  lastDecisionExecuted: boolean;
  lastSmcSummary: SmcAnalysisSummary | null;
  lastNewsGuardStatus: NewsGuardStatus | null;
  lastAdjudication?: ConflictAdjudicationResult | null;
  lastEvaluatedAt: string | null;
  aiGatekeeperMode?: 'GEMINI_ARMED' | 'LOCAL_PREFILTER' | 'FALLBACK_QUANT';
  aiFallbackUntilMs?: number;
  lastProviderUsed?: string | null;
}

export interface WorkstationSnapshot {
  authRequired: boolean;
  passcodeClaimed: boolean;
  activeEnvironment: BrokerEnvironment;
  activeMode: BrokerConnectionMode;
  accounts: BrokerAccount[];
  brokerPreferences?: Record<CapitalEnvironment, BrokerAccountPreferences | null>;
  vaultStatus: Record<CapitalEnvironment, VaultCredentialStatus>;
  instruments: Instrument[];
  quotes: Record<string, MarketQuote>;
  syntheticFlow?: Record<
    string,
    {
      tickArrivalIntensity: number;
      synthCvd: number;
      spreadAdjustedStress: number;
      lastTickImpulse: number;
      updatedAt: string;
    }
  >;
  referenceFeeds?: ReferenceFeedQuote[];
  strategies: StrategyDefinition[];
  strategyEligibilities: StrategyEligibilityResult[];
  strategyHealth?: StrategyHealthRecord[];
  signals: SignalItem[];
  orders: OrderCommand[];
  positions: Position[];
  ledgerTransactions?: LedgerTransactionRecord[];
  glBatches?: GlJournalBatch[];
  trialBalance?: TrialBalanceRow[];
  ledgerIntegral?: boolean;
  tradeDossiers?: TradeDossier[];
  coPilotProposals?: CoPilotProposal[];
  performanceSummaries?: Partial<Record<BrokerEnvironment, PortfolioPerformanceSummary>>;
  outboxCommands?: OutboxCommandRecord[];
  portfolioRisk?: PortfolioRiskMetrics;
  intelligenceCycle?: ChiefIntelligenceCycle | null;
  skills?: SkillProfileSummary[];
  skillRuntime?: SkillRuntimeState;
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
  aiProviderStatus?: AIProviderStatus;
  telegramStatus?: {
    enabled: boolean;
    lastSentAt: string | null;
    lastCommandAt: string | null;
    lastCommandText: string | null;
  };
  serviceHealth: ServiceHealthItem[];
}

export interface GeminiExecutiveBrief {
  generatedAt: string;
  model: string;
  executiveSummary: string;
  regimeInterpretation: string;
  keyRisks: string[];
  suggestedAction: 'PROCEED_WITH_RISK_PREFLIGHT' | 'WAIT_AND_OBSERVE' | 'STAND_DOWN';
  disclaimer: string;
}



