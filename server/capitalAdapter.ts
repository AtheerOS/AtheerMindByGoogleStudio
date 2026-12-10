import { AsyncLocalStorage } from 'async_hooks';
import crypto from 'crypto';
import WebSocket from 'ws';
import type {
  AssetClass,
  BrokerAccountPreferences,
  BrokerEnvironment,
  BrokerSubAccount,
  Candle,
  CandleResolution,
  CapitalEnvironment,
  ContractType,
  Instrument,
  MarketQuote,
  MarketStatus,
  OrderCommand,
  OrderDirection,
  OrderType,
  Position,
} from './types.ts';

const CAPITAL_HOSTS: Record<CapitalEnvironment, string> = {
  DEMO: 'https://demo-api-capital.backend-capital.com/api/v1',
  LIVE: 'https://api-capital.backend-capital.com/api/v1',
};

const CAPITAL_WS_URL = 'wss://api-streaming-capital.backend-capital.com/connect';

interface CapitalSessionTokens {
  cst: string;
  securityToken: string;
  apiKey: string;
  obtainedAt: number;
  lastUsedAt: number;
  currentAccountId: string | null;
}

export interface CapitalCredentials {
  apiKey: string;
  identifier: string;
  password: string;
}

export interface CapitalOrderSubmission {
  epic: string;
  direction: OrderDirection;
  size: number;
  orderType: OrderType;
  level?: number;
  stopLevel?: number | null;
  profitLevel?: number | null;
}

export interface CapitalConfirmResponse {
  dealReference: string;
  dealId?: string;
  affectedDeals?: Array<{ dealId?: string; status?: string }>;
  dealStatus: 'ACCEPTED' | 'REJECTED' | string;
  status?: string;
  reason?: string;
  level?: number;
  size?: number;
  direction?: OrderDirection;
  epic?: string;
}

interface RawCapitalMarket {
  epic: string;
  instrumentName?: string;
  symbol?: string;
  instrumentType?: string;
  marketStatus?: string;
  lotSize?: number;
  bid?: number;
  offer?: number;
  percentageChange?: number;
  high?: number;
  low?: number;
  scalingFactor?: number;
  streamingPricesAvailable?: boolean;
  updateTimeUTC?: string;
  _navCategory?: string;
}

interface RawCapitalNavNode {
  id: string;
  name: string;
}

interface RawCapitalNavResponse {
  nodes?: RawCapitalNavNode[];
  markets?: RawCapitalMarket[];
}

interface RawCapitalMarketDetail {
  instrument?: {
    epic?: string;
    name?: string;
    symbol?: string;
    type?: string;
    currency?: string;
    lotSize?: number;
    marginFactor?: number;
    marginFactorUnit?: string;
    currencies?: Array<{ code?: string; name?: string; isDefault?: boolean }>;
    overnightFee?: { longRate?: number; shortRate?: number };
    openingHours?: Record<string, string[]>;
    marketId?: string;
  };
  dealingRules?: {
    minDealSize?: { unit?: string; value?: number };
    maxDealSize?: { unit?: string; value?: number };
    minSizeIncrement?: { unit?: string; value?: number };
    minStopOrProfitDistance?: { unit?: string; value?: number };
    minGuaranteedStopDistance?: { unit?: string; value?: number };
  };
  snapshot?: {
    marketStatus?: string;
    bid?: number;
    offer?: number;
    high?: number;
    low?: number;
    percentageChange?: number;
    scalingFactor?: number;
    decimalPlacesFactor?: number;
    updateTimeUTC?: string;
  };
}

function normalizeNavCategory(navCategory: string | undefined, fallback: string): string {
  if (!navCategory) return fallback;
  const lower = navCategory.toLowerCase();
  if (lower.includes('commons')) return fallback;
  if (lower.includes('oil_markets')) return 'Commodities · Oil';
  if (lower.includes('commod')) return 'Commodities';
  if (lower.includes('interest_rate')) return 'Interest Rates';
  if (lower.includes('bond')) return 'Bonds';
  if (lower.includes('indic')) return 'Indices';
  if (lower.includes('forex') || lower.includes('currenc')) return 'Currencies';
  if (lower.includes('crypto')) return 'Crypto';
  if (lower.includes('share')) return 'Shares';
  if (lower.includes('etf')) return 'ETFs';
  if (lower.includes('pre_ipo')) return 'Pre-IPO Shares';
  return fallback;
}

function mapCapitalAssetClass(
  rawType: string | undefined,
  navCategory?: string,
  instrumentName?: string,
  epic?: string
): {
  assetClass: AssetClass;
  contractType: ContractType;
  underlyingKind: string;
  brokerCategory: string;
} {
  const upper = (rawType ?? '').toUpperCase();
  const navLower = (navCategory ?? '').toLowerCase();
  const nameLower = `${instrumentName ?? ''} ${epic ?? ''}`.toLowerCase();

  const looksLikeBond =
    upper.includes('BOND') ||
    navLower.includes('bond') ||
    /\b(bond|treasury|t-note|t-bond|bund|bobl|schatz|gilt|oat|btp|jgb|10y|30y|5y|2y)\b/.test(
      nameLower
    );

  const looksLikeInterestRate =
    upper.includes('INTEREST_RATE') ||
    upper === 'RATES' ||
    navLower.includes('interest_rate') ||
    navLower.includes('interest rate') ||
    /\b(euribor|sofr|sonia|estr|libor|shibor|bbsw|corra|saron|tonar|fed funds|short sterling|interest rate|swap rate|3m|30-day|overnight rate)\b/.test(
      nameLower
    );

  if (looksLikeInterestRate && !looksLikeBond) {
    return {
      assetClass: 'INTEREST_RATE',
      contractType: 'CFD',
      underlyingKind: 'Interest Rate CFD',
      brokerCategory: normalizeNavCategory(navCategory, 'Interest Rates'),
    };
  }
  if (looksLikeBond) {
    return {
      assetClass: 'BOND',
      contractType: 'CFD',
      underlyingKind: 'Bond CFD',
      brokerCategory: normalizeNavCategory(navCategory, 'Bonds'),
    };
  }
  if (upper.includes('RATE') || navLower.includes('rate')) {
    return {
      assetClass: 'INTEREST_RATE',
      contractType: 'CFD',
      underlyingKind: 'Interest Rate CFD',
      brokerCategory: normalizeNavCategory(navCategory, 'Interest Rates'),
    };
  }
  if (upper.includes('CRYPTO') || navLower.includes('crypto')) {
    return {
      assetClass: 'CRYPTO',
      contractType: 'CFD',
      underlyingKind: 'Crypto CFD',
      brokerCategory: normalizeNavCategory(navCategory, 'Crypto'),
    };
  }
  if (upper.includes('ETF') || navLower.includes('etf') || /\b(etf|ucits)\b/.test(nameLower)) {
    return {
      assetClass: 'ETF',
      contractType: 'CFD',
      underlyingKind: 'ETF CFD',
      brokerCategory: normalizeNavCategory(navCategory, 'ETFs'),
    };
  }
  if (
    upper.includes('COMMOD') ||
    (!upper.includes('SHARE') &&
      (navLower.includes('commod') ||
        navLower.includes('oil_markets') ||
        navLower.includes('metal') ||
        navLower.includes('energ') ||
        navLower.includes('agricult')))
  ) {
    return {
      assetClass: 'COMMODITY',
      contractType: 'CFD',
      underlyingKind: 'Commodity CFD',
      brokerCategory: normalizeNavCategory(navCategory, 'Commodities'),
    };
  }
  if (
    upper.includes('CURR') ||
    upper.includes('FX') ||
    upper.includes('FOREX') ||
    (!upper.includes('SHARE') && (navLower.includes('currenc') || navLower.includes('forex')))
  ) {
    return {
      assetClass: 'CURRENCY',
      contractType: 'ROLLING_CASH',
      underlyingKind: 'FX Currency CFD',
      brokerCategory: normalizeNavCategory(navCategory, 'Currencies'),
    };
  }
  if (
    upper.includes('IND') ||
    (!upper.includes('SHARE') && (navLower.includes('indic') || navLower.includes('index')))
  ) {
    return {
      assetClass: 'INDEX',
      contractType: 'CFD',
      underlyingKind: 'Index CFD',
      brokerCategory: normalizeNavCategory(navCategory, 'Indices'),
    };
  }
  return {
    assetClass: 'EQUITY',
    contractType: 'CFD',
    underlyingKind: 'Share CFD',
    brokerCategory: normalizeNavCategory(navCategory, 'Shares'),
  };
}

export function isCapitalCfdInstrument(
  rawType: string | undefined,
  navCategory?: string,
  instrumentName?: string
): boolean {
  const upper = (rawType ?? '').toUpperCase();
  const navLower = (navCategory ?? '').toLowerCase();
  const nameLower = (instrumentName ?? '').toLowerCase();

  // Reject non-CFD physical / share-dealing / cash spot equity wrappers if Capital.com returns any
  if (
    upper.includes('SHARE_DEALING') ||
    upper.includes('SHARES_CASH') ||
    upper.includes('PHYSICAL') ||
    upper.includes('STOCK_DEALING') ||
    navLower.includes('share dealing') ||
    navLower.includes('physical') ||
    nameLower.includes('(share dealing)')
  ) {
    return false;
  }
  return true;
}

function categoryKeysForAssetClass(assetClass: AssetClass): string[] {
  switch (assetClass) {
    case 'CURRENCY':
      return ['CURRENCIES'];
    case 'INDEX':
      return ['INDICES'];
    case 'COMMODITY':
      return ['COMMODITIES'];
    case 'CRYPTO':
      return ['CRYPTOCURRENCIES', 'CRYPTO'];
    case 'EQUITY':
    case 'ETF':
      return ['SHARES'];
    case 'BOND':
      return ['BONDS', 'INDICES'];
    case 'INTEREST_RATE':
      return ['INTEREST_RATES', 'BONDS'];
  }
}

export function inferQuoteCurrency(
  epic: string,
  assetClass: AssetClass,
  rawCurrency?: string
): string {
  if (rawCurrency && /^[A-Za-z]{3}$/.test(rawCurrency.trim())) {
    return rawCurrency.trim().toUpperCase();
  }
  const upper = epic.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if ((assetClass === 'CURRENCY' || assetClass === 'CRYPTO') && upper.length === 6) {
    return upper.slice(3, 6);
  }
  if (assetClass === 'INDEX') {
    if (/^(DE40|FR40|EU50|ES35|IT40|NL25)/.test(upper)) return 'EUR';
    if (/^UK100/.test(upper)) return 'GBP';
    if (/^JP225/.test(upper)) return 'JPY';
    if (/^CH20/.test(upper)) return 'CHF';
    if (/^AU200/.test(upper)) return 'AUD';
    if (/^HK50/.test(upper)) return 'HKD';
  }
  return 'USD';
}

function defaultDealingRulesForAssetClass(
  assetClass: AssetClass,
  epic: string
): { minDealSize: number; maxDealSize: number; sizeIncrement: number } {
  const upper = epic.toUpperCase();
  switch (assetClass) {
    case 'CRYPTO':
      if (upper.startsWith('BTC') || upper.startsWith('ETH')) {
        return { minDealSize: 0.0001, maxDealSize: 500, sizeIncrement: 0.0001 };
      }
      return { minDealSize: 0.01, maxDealSize: 10_000, sizeIncrement: 0.01 };
    case 'CURRENCY':
      return { minDealSize: 100, maxDealSize: 5_000_000, sizeIncrement: 100 };
    case 'COMMODITY':
      if (upper.includes('GOLD')) {
        return { minDealSize: 0.01, maxDealSize: 2_000, sizeIncrement: 0.01 };
      }
      return { minDealSize: 0.1, maxDealSize: 5_000, sizeIncrement: 0.1 };
    case 'INDEX':
      return { minDealSize: 0.1, maxDealSize: 5_000, sizeIncrement: 0.1 };
    case 'EQUITY':
    case 'ETF':
      return { minDealSize: 0.1, maxDealSize: 50_000, sizeIncrement: 0.1 };
    case 'BOND':
    case 'INTEREST_RATE':
      return { minDealSize: 0.1, maxDealSize: 5_000, sizeIncrement: 0.1 };
  }
}

export function defaultLeverageForAssetClass(
  assetClass: AssetClass,
  _epic: string,
  accountPrefLev?: number | null
): {
  leverageMax: number;
  marginFactorPct: number;
} {
  if (typeof accountPrefLev === 'number' && accountPrefLev >= 1) {
    return {
      leverageMax: Number(accountPrefLev.toFixed(2)),
      marginFactorPct: Number((100 / accountPrefLev).toFixed(4)),
    };
  }
  switch (assetClass) {
    case 'CRYPTO':
      return { leverageMax: 20, marginFactorPct: 5 };
    case 'EQUITY':
    case 'ETF':
      return { leverageMax: 20, marginFactorPct: 5 };
    case 'CURRENCY':
    case 'INDEX':
    case 'COMMODITY':
    case 'BOND':
    case 'INTEREST_RATE':
      return { leverageMax: 200, marginFactorPct: 0.5 };
  }
}

function mapCapitalMarketStatus(raw: string | undefined): MarketStatus {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'TRADEABLE') return 'TRADEABLE';
  if (upper === 'CLOSES_ONLY' || upper === 'CLOSE_ONLY') return 'CLOSE_ONLY';
  if (upper === 'CLOSED' || upper === 'EDITS_ONLY') return 'CLOSED';
  if (upper === 'SUSPENDED') return 'SUSPENDED';
  return 'UNKNOWN';
}

function inferTickSize(bid?: number, decimalPlacesFactor?: number): number {
  if (typeof decimalPlacesFactor === 'number' && decimalPlacesFactor > 0 && decimalPlacesFactor <= 6) {
    return Number(Math.pow(10, -decimalPlacesFactor).toFixed(decimalPlacesFactor));
  }
  if (typeof bid === 'number') {
    if (bid < 5) return 0.0001;
    if (bid < 200) return 0.01;
    return 0.1;
  }
  return 0.01;
}

export type BrokerRequestPriority = 'P0_RISK_EXIT' | 'P1_ENTRY' | 'P2_MAINTENANCE';

/**
 * Priority token-bucket scheduler protecting Capital.com API rate ceilings.
 * P0 (Risk exits / SL tightening / Close) always preempts P1 (Entries) and P2 (Discovery / Telemetry).
 */
export class PriorityRateLimiter {
  private queues: Record<BrokerRequestPriority, Array<() => void>> = {
    P0_RISK_EXIT: [],
    P1_ENTRY: [],
    P2_MAINTENANCE: [],
  };
  private recentTimestampsMs: number[] = [];
  private draining = false;

  constructor(
    private readonly maxPerSecond = 8,
    private readonly windowMs = 1000
  ) {}

  public async schedule<T>(priority: BrokerRequestPriority, task: () => Promise<T>): Promise<T> {
    await this.acquireSlot(priority);
    return task();
  }

  private acquireSlot(priority: BrokerRequestPriority): Promise<void> {
    const now = Date.now();
    this.recentTimestampsMs = this.recentTimestampsMs.filter((t) => now - t < this.windowMs);
    if (this.recentTimestampsMs.length < this.maxPerSecond && !this.hasHigherPending(priority)) {
      this.recentTimestampsMs.push(now);
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.queues[priority].push(resolve);
      this.scheduleDrain();
    });
  }

  private hasHigherPending(priority: BrokerRequestPriority): boolean {
    if (priority === 'P0_RISK_EXIT') return false;
    if (priority === 'P1_ENTRY') return this.queues.P0_RISK_EXIT.length > 0;
    return this.queues.P0_RISK_EXIT.length > 0 || this.queues.P1_ENTRY.length > 0;
  }

  private scheduleDrain(): void {
    if (this.draining) return;
    this.draining = true;
    setTimeout(() => {
      this.draining = false;
      this.drain();
    }, 60);
  }

  private drain(): void {
    const now = Date.now();
    this.recentTimestampsMs = this.recentTimestampsMs.filter((t) => now - t < this.windowMs);
    while (this.recentTimestampsMs.length < this.maxPerSecond) {
      const next =
        this.queues.P0_RISK_EXIT.shift() ??
        this.queues.P1_ENTRY.shift() ??
        this.queues.P2_MAINTENANCE.shift();
      if (!next) break;
      this.recentTimestampsMs.push(Date.now());
      next();
    }
    if (
      this.queues.P0_RISK_EXIT.length > 0 ||
      this.queues.P1_ENTRY.length > 0 ||
      this.queues.P2_MAINTENANCE.length > 0
    ) {
      this.scheduleDrain();
    }
  }
}

const MAX_EPICS_PER_SOCKET = 40;
const REST_KEEP_ALIVE_MS = 240_000; // 4 minutes

export class CapitalComAdapter {
  private sessions: Partial<Record<BrokerEnvironment, CapitalSessionTokens>> = {};
  private preferencesCache: Partial<Record<BrokerEnvironment, BrokerAccountPreferences>> = {};
  private wsShards: Partial<Record<BrokerEnvironment, WebSocket[]>> = {};
  private wsPingTimers: Partial<Record<BrokerEnvironment, NodeJS.Timeout[]>> = {};
  private wsReconnectTimers: Partial<Record<BrokerEnvironment, NodeJS.Timeout>> = {};
  private keepAliveTimers: Partial<Record<BrokerEnvironment, NodeJS.Timeout>> = {};
  private wsManualClose: Partial<Record<BrokerEnvironment, boolean>> = {};
  private wsReconnectAttempt: Partial<Record<BrokerEnvironment, number>> = {};
  private subscribedEpics: Partial<Record<BrokerEnvironment, string[]>> = {};
  private accountLocks: Partial<Record<BrokerEnvironment, Promise<void>>> = {};
  private heldLocksAls = new AsyncLocalStorage<Set<BrokerEnvironment>>();
  private readonly rateLimiter = new PriorityRateLimiter(8, 1000);
  private onQuoteHandlers: Partial<
    Record<
      BrokerEnvironment,
      (tick: {
        brokerEpic: string;
        bid: number;
        ask: number;
        bidQty: number | null;
        askQty: number | null;
        timestamp: string;
      }) => void
    >
  > = {};
  private reauthHandler?: (environment: BrokerEnvironment) => Promise<boolean>;
  private streamEventHandler?: (
    environment: BrokerEnvironment,
    status: 'CONNECTED' | 'WARNING' | 'DEGRADED',
    event: string
  ) => void;

  public setReauthHandler(handler: (environment: BrokerEnvironment) => Promise<boolean>): void {
    this.reauthHandler = handler;
  }

  public setStreamEventHandler(
    handler: (
      environment: BrokerEnvironment,
      status: 'CONNECTED' | 'WARNING' | 'DEGRADED',
      event: string
    ) => void
  ): void {
    this.streamEventHandler = handler;
  }

  public getSubscribedEpics(environment: BrokerEnvironment): string[] {
    return this.subscribedEpics[environment] ?? [];
  }

  public getApiHost(environment: BrokerEnvironment): string {
    if (environment === 'PAPER') {
      return 'paper://local-ledger';
    }
    return CAPITAL_HOSTS[environment];
  }

  public getCurrentAccountId(environment: BrokerEnvironment): string | null {
    return this.sessions[environment]?.currentAccountId ?? null;
  }

  public hasActiveSession(environment: BrokerEnvironment): boolean {
    const s = this.sessions[environment];
    if (!s) return false;
    // Capital.com sessions expire after 10 minutes of inactivity
    return Date.now() - s.lastUsedAt < 9 * 60_000;
  }

  public clearSession(environment: BrokerEnvironment): void {
    delete this.sessions[environment];
    delete this.subscribedEpics[environment];
    const ka = this.keepAliveTimers[environment];
    if (ka) {
      clearInterval(ka);
      delete this.keepAliveTimers[environment];
    }
    this.clearStreamOnly(environment);
  }

  private startKeepAliveLoop(environment: BrokerEnvironment): void {
    const existing = this.keepAliveTimers[environment];
    if (existing) clearInterval(existing);
    const timer = setInterval(() => {
      if (this.sessions[environment]) {
        void this.ping(environment).then((ok) => {
          if (!ok && this.reauthHandler) {
            void this.reauthHandler(environment);
          }
        });
      }
    }, REST_KEEP_ALIVE_MS);
    timer.unref?.();
    this.keepAliveTimers[environment] = timer;
  }

  public async authenticate(
    environment: BrokerEnvironment,
    creds: CapitalCredentials
  ): Promise<{
    accounts: BrokerSubAccount[];
    currentAccountId: string | null;
    latencyMs: number;
  }> {
    const baseUrl = this.getApiHost(environment);
    const cleanApiKey = creds.apiKey.trim();
    const cleanIdentifier = creds.identifier.trim();
    const start = Date.now();

    const postSession = async (passwordPayload: string, encryptedPassword: boolean) =>
      fetch(`${baseUrl}/session`, {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: {
          'Content-Type': 'application/json',
          'X-CAP-API-KEY': cleanApiKey,
        },
        body: JSON.stringify({
          identifier: cleanIdentifier,
          password: passwordPayload,
          encryptedPassword,
        }),
      });

    let res = await postSession(creds.password, false);
    let errBody = !res.ok ? await res.text().catch(() => '') : '';

    // If plaintext /session fails with 401, probe /session/encryptionKey to:
    // (1) distinguish an invalid/mismatched X-CAP-API-KEY vs identifier/password mismatch, and
    // (2) automatically retry using Capital.com's RSA-PKCS1 encryptedPassword handshake.
    if (res.status === 401) {
      let encProbeOk = false;
      let encProbeError = '';
      try {
        const encRes = await fetch(`${baseUrl}/session/encryptionKey`, {
          method: 'GET',
          signal: AbortSignal.timeout(10_000),
          headers: {
            'X-CAP-API-KEY': cleanApiKey,
          },
        });
        if (encRes.ok) {
          encProbeOk = true;
          const encData = (await encRes.json().catch(() => ({}))) as {
            encryptionKey?: string;
            timeStamp?: number | string;
          };
          if (encData.encryptionKey && encData.timeStamp !== undefined) {
            const wrapped = encData.encryptionKey.match(/.{1,64}/g)?.join('\n') ?? encData.encryptionKey;
            const pemPublicKey = `-----BEGIN PUBLIC KEY-----\n${wrapped}\n-----END PUBLIC KEY-----`;
            const encryptedPayload = crypto
              .publicEncrypt(
                {
                  key: pemPublicKey,
                  padding: crypto.constants.RSA_PKCS1_PADDING,
                },
                Buffer.from(`${creds.password}|${encData.timeStamp}`, 'utf8')
              )
              .toString('base64');

            // Respect Capital.com 1 req/s rate limit on POST /session
            await new Promise((resolve) => setTimeout(resolve, 1050));
            const encRetryRes = await postSession(encryptedPayload, true);
            if (encRetryRes.ok) {
              res = encRetryRes;
              errBody = '';
            } else {
              errBody = (await encRetryRes.text().catch(() => '')) || errBody;
              res = encRetryRes;
            }
          }
        } else {
          encProbeError = await encRes.text().catch(() => '');
        }
      } catch {
        // Keep original Capital.com auth error if diagnostic probe fails
      }

      if (!res.ok) {
        const rawMsg = `Capital.com ${environment} auth failed (${res.status}): ${errBody.slice(0, 180)}`;
        if (encProbeOk) {
          throw new Error(
            `${rawMsg} — Your X-CAP-API-KEY is valid for ${environment}, so verify your Capital.com login email (identifier) and your API Key Custom Password (set under Settings -> API integrations, not your main account login password).`
          );
        }
        if (encProbeError) {
          throw new Error(
            `${rawMsg} — Capital.com ${environment} rejected the X-CAP-API-KEY (${encProbeError.slice(0, 120)}). Ensure this API key was created in ${environment} mode with 2FA enabled.`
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

    const cst = res.headers.get('CST') ?? res.headers.get('cst');
    const securityToken =
      res.headers.get('X-SECURITY-TOKEN') ?? res.headers.get('x-security-token');
    if (!cst || !securityToken) {
      throw new Error(
        `Capital.com ${environment} session missing CST or X-SECURITY-TOKEN headers`
      );
    }

    const body = (await res.json().catch(() => ({}))) as {
      currentAccountId?: string;
      accounts?: Array<{
        accountId: string;
        accountName?: string;
        currency?: string;
        preferred?: boolean;
        balance?: {
          balance?: number;
          deposit?: number;
          profitLoss?: number;
          available?: number;
        };
      }>;
    };

    this.sessions[environment] = {
      cst,
      securityToken,
      apiKey: cleanApiKey,
      obtainedAt: Date.now(),
      lastUsedAt: Date.now(),
      currentAccountId: body.currentAccountId ?? null,
    };
    this.startKeepAliveLoop(environment);

    const accounts: BrokerSubAccount[] = (body.accounts ?? []).map((a) => ({
      accountId: a.accountId,
      accountName: a.accountName ?? `${environment} Account`,
      currency: a.currency ?? 'USD',
      balance: a.balance?.balance ?? 0,
      deposit: a.balance?.deposit ?? 0,
      profitLoss: a.balance?.profitLoss ?? 0,
      available: a.balance?.available ?? 0,
      preferred: Boolean(a.preferred || a.accountId === body.currentAccountId),
    }));

    return {
      accounts,
      currentAccountId: body.currentAccountId ?? accounts[0]?.accountId ?? null,
      latencyMs,
    };
  }

  private async request<T>(
    environment: BrokerEnvironment,
    path: string,
    init: RequestInit = {},
    allowReauthRetry = true,
    priority: BrokerRequestPriority = 'P2_MAINTENANCE'
  ): Promise<T> {
    return this.rateLimiter.schedule(priority, async () => {
      let session = this.sessions[environment];
      if (!session) {
        if (allowReauthRetry && this.reauthHandler && (await this.reauthHandler(environment))) {
          session = this.sessions[environment];
        }
        if (!session) {
          throw new Error(`No active Capital.com ${environment} session`);
        }
      }
      const baseUrl = this.getApiHost(environment);
      const res = await fetch(`${baseUrl}${path}`, {
        ...init,
        signal: init.signal ?? AbortSignal.timeout(15_000),
        headers: {
          'Content-Type': 'application/json',
          'X-CAP-API-KEY': session.apiKey,
          CST: session.cst,
          'X-SECURITY-TOKEN': session.securityToken,
          ...(init.headers ?? {}),
        },
      });
      session.lastUsedAt = Date.now();
      if (res.status === 401) {
        delete this.sessions[environment];
        if (allowReauthRetry && this.reauthHandler && (await this.reauthHandler(environment))) {
          return this.request<T>(environment, path, init, false, priority);
        }
        throw new Error(`Capital.com ${environment} session expired (401)`);
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Capital.com ${environment} API error ${res.status}: ${text.slice(0, 220)}`);
      }
      return (await res.json()) as T;
    });
  }

  public async ping(environment: BrokerEnvironment): Promise<boolean> {
    if (!this.sessions[environment]) return false;
    try {
      await this.request<{ status?: string }>(environment, '/ping');
      return true;
    } catch {
      return false;
    }
  }

  private async withAccountLock<T>(
    environment: BrokerEnvironment,
    fn: () => Promise<T>
  ): Promise<T> {
    const held = this.heldLocksAls.getStore();
    if (held?.has(environment)) {
      return fn();
    }
    const prev = this.accountLocks[environment] ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const nextChain = prev.then(() => gate, () => gate);
    this.accountLocks[environment] = nextChain;
    await prev.catch(() => {});
    const nextHeld = new Set(held);
    nextHeld.add(environment);
    try {
      return await this.heldLocksAls.run(nextHeld, fn);
    } finally {
      release();
    }
  }

  private async switchSubAccountInternal(
    environment: BrokerEnvironment,
    accountId: string
  ): Promise<void> {
    if (this.sessions[environment]?.currentAccountId === accountId) {
      return;
    }
    await this.request(environment, '/session', {
      method: 'PUT',
      body: JSON.stringify({ accountId }),
    });
    if (this.sessions[environment]) {
      this.sessions[environment]!.currentAccountId = accountId;
    }
  }

  private async withAccountContext<T>(
    environment: BrokerEnvironment,
    targetAccountId: string | undefined,
    fn: () => Promise<T>
  ): Promise<T> {
    return this.withAccountLock(environment, async () => {
      if (targetAccountId && this.sessions[environment]?.currentAccountId !== targetAccountId) {
        await this.switchSubAccountInternal(environment, targetAccountId);
      }
      return fn();
    });
  }

  public async switchSubAccount(environment: BrokerEnvironment, accountId: string): Promise<void> {
    await this.withAccountLock(environment, async () => {
      await this.switchSubAccountInternal(environment, accountId);
    });
  }

  public async fetchAllSubAccountsActivity(
    environment: BrokerEnvironment,
    targetSubAccounts: BrokerSubAccount[],
    restoreAccountId?: string | null
  ): Promise<{
    positionsByAccount: Map<string, Position[]>;
    ordersByAccount: Map<string, OrderCommand[]>;
    quotes: MarketQuote[];
    queriedAccountIds: string[];
  }> {
    return this.withAccountLock(environment, async () => {
      const positionsByAccount = new Map<string, Position[]>();
      const ordersByAccount = new Map<string, OrderCommand[]>();
      const allQuotes: MarketQuote[] = [];
      const queriedAccountIds: string[] = [];

      const activeRestore =
        restoreAccountId && targetSubAccounts.some((s) => s.accountId === restoreAccountId)
          ? restoreAccountId
          : this.sessions[environment]?.currentAccountId ??
            targetSubAccounts.find((s) => s.preferred)?.accountId ??
            targetSubAccounts[0]?.accountId ??
            null;

      for (const sub of targetSubAccounts) {
        if (this.sessions[environment]?.currentAccountId !== sub.accountId) {
          await this.switchSubAccountInternal(environment, sub.accountId);
        }
        const [posRes, woRes] = await Promise.all([
          this.fetchPositions(environment, sub.accountId),
          this.fetchWorkingOrders(environment, sub.accountId),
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
        queriedAccountIds,
      };
    });
  }

  public async fetchAccounts(environment: BrokerEnvironment): Promise<BrokerSubAccount[]> {
    const data = await this.request<{
      accounts?: Array<{
        accountId: string;
        accountName?: string;
        currency?: string;
        preferred?: boolean;
        balance?: {
          balance?: number;
          deposit?: number;
          profitLoss?: number;
          available?: number;
        };
      }>;
    }>(environment, '/accounts');
    return (data.accounts ?? []).map((a) => ({
      accountId: a.accountId,
      accountName: a.accountName ?? `${environment} Account`,
      currency: a.currency ?? 'USD',
      balance: a.balance?.balance ?? 0,
      deposit: a.balance?.deposit ?? 0,
      profitLoss: a.balance?.profitLoss ?? 0,
      available: a.balance?.available ?? 0,
      preferred: Boolean(a.preferred),
    }));
  }

  public getCachedPreferences(environment: BrokerEnvironment): BrokerAccountPreferences | null {
    return this.preferencesCache[environment] ?? null;
  }

  public getPreferredLeverageForAssetClass(
    environment: BrokerEnvironment,
    assetClass: AssetClass
  ): number | null {
    const prefs = this.preferencesCache[environment];
    if (!prefs?.leverages) return null;
    for (const key of categoryKeysForAssetClass(assetClass)) {
      const entry = prefs.leverages[key];
      if (entry && typeof entry.current === 'number' && entry.current >= 1) {
        return entry.current;
      }
    }
    return null;
  }

  public async fetchAccountPreferences(
    environment: BrokerEnvironment
  ): Promise<BrokerAccountPreferences> {
    const raw = await this.request<{
      hedgingMode?: boolean;
      leverages?: Record<string, { current?: number; available?: number[] }>;
    }>(environment, '/accounts/preferences');

    const leverages: BrokerAccountPreferences['leverages'] = {};
    for (const [k, v] of Object.entries(raw.leverages ?? {})) {
      if (v && typeof v.current === 'number') {
        leverages[k.toUpperCase()] = {
          current: v.current,
          available: Array.isArray(v.available) ? v.available : [v.current],
        };
      }
    }

    const prefs: BrokerAccountPreferences = {
      hedgingMode: Boolean(raw.hedgingMode),
      leverages,
      fetchedAt: new Date().toISOString(),
    };
    this.preferencesCache[environment] = prefs;
    return prefs;
  }

  public async updateAccountPreferences(
    environment: BrokerEnvironment,
    patch: { hedgingMode?: boolean; leverages?: Record<string, number> }
  ): Promise<BrokerAccountPreferences> {
    const body: Record<string, unknown> = {};
    if (typeof patch.hedgingMode === 'boolean') {
      body.hedgingMode = patch.hedgingMode;
    }
    if (patch.leverages && Object.keys(patch.leverages).length > 0) {
      body.leverages = patch.leverages;
    }
    await this.request(environment, '/accounts/preferences', {
      method: 'PUT',
      body: JSON.stringify(body),
    });
    return this.fetchAccountPreferences(environment);
  }

  private mapRawMarket(
    m: RawCapitalMarket,
    environment: BrokerEnvironment,
    preserveWatchlist = false
  ): { instrument: Instrument; quote: MarketQuote | null } {
    const mapped = mapCapitalAssetClass(
      m.instrumentType,
      m._navCategory,
      m.instrumentName,
      m.epic
    );
    const status = mapCapitalMarketStatus(m.marketStatus);
    const tickSize = inferTickSize(m.bid);
    const nowIso = new Date().toISOString();
    const quoteTs = m.updateTimeUTC ? new Date(`${m.updateTimeUTC}Z`).toISOString() : nowIso;
    const source = environment === 'LIVE' ? 'CAPITAL_LIVE' : 'CAPITAL_DEMO';
    const instrumentId = `cap-${m.epic.toLowerCase()}`;

    const instrument: Instrument = {
      instrumentId,
      provider: 'CAPITAL_COM',
      brokerEpic: m.epic,
      displayName: m.instrumentName ?? m.epic,
      normalizedSymbol: m.symbol ?? m.epic,
      assetClass: mapped.assetClass,
      underlyingKind: mapped.underlyingKind,
      contractType: mapped.contractType,
      brokerCategory: mapped.brokerCategory,
      instrumentTypeRaw: m.instrumentType,
      marketRegion: 'Capital.com',
      baseCurrency: m.epic.slice(0, 3),
      quoteCurrency: inferQuoteCurrency(m.epic, mapped.assetClass),
      marketStatus: status,
      accountEligibility: status === 'TRADEABLE' ? 'ELIGIBLE' : 'RESTRICTED',
      eligibilityReason:
        status === 'TRADEABLE'
          ? `Live-verified on Capital.com ${environment}`
          : `Broker market status: ${status}`,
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
          sessionHours: 'Broker Verified Schedule',
          timezone: 'UTC',
          overnightFeeLongPct: 0,
          overnightFeeShortPct: 0,
          commissionPerLot: 0,
          verifiedAt: nowIso,
        };
      })(),
    };

    const quote: MarketQuote | null =
      typeof m.bid === 'number' && typeof m.offer === 'number'
        ? {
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
            quality: status === 'TRADEABLE' ? 'VALID' : 'STALE',
            volumeSemantics: 'VOLUME_UNCLASSIFIED',
            lastTradedVolume: null,
            timestamp: Number.isNaN(Date.parse(quoteTs)) ? nowIso : quoteTs,
            ingestedAt: nowIso,
          }
        : null;

    return { instrument, quote };
  }

  public async fetchNavigationNodes(environment: BrokerEnvironment): Promise<RawCapitalNavNode[]> {
    const data = await this.request<RawCapitalNavResponse>(environment, '/marketnavigation');
    return data.nodes ?? [];
  }

  public async fetchMarkets(
    environment: BrokerEnvironment,
    searchTerm?: string,
    epics?: string[],
    categoryFilter?: AssetClass | 'CFD' | 'ALL'
  ): Promise<{ instruments: Instrument[]; quotes: MarketQuote[]; navigationNodes?: RawCapitalNavNode[] }> {
    const rawMarkets: RawCapitalMarket[] = [];
    const byEpic = new Map<string, RawCapitalMarket>();
    let rootNodes: RawCapitalNavNode[] = [];

    const collect = (list?: RawCapitalMarket[], navCategory?: string) => {
      for (const m of list ?? []) {
        if (!m.epic) continue;
        if (!isCapitalCfdInstrument(m.instrumentType, navCategory ?? m._navCategory, m.instrumentName)) {
          continue;
        }
        const existing = byEpic.get(m.epic);
        if (!existing) {
          const item: RawCapitalMarket = navCategory ? { ...m, _navCategory: navCategory } : m;
          byEpic.set(m.epic, item);
          rawMarkets.push(item);
        } else if (navCategory && !existing._navCategory) {
          existing._navCategory = navCategory;
        }
      }
    };

    if (epics && epics.length > 0) {
      // Capital.com allows up to 50 epics comma-separated
      for (let i = 0; i < epics.length; i += 40) {
        const chunk = epics.slice(i, i + 40);
        try {
          const data = await this.request<{ markets?: RawCapitalMarket[] }>(
            environment,
            `/markets?epics=${encodeURIComponent(chunk.join(','))}`
          );
          collect(data.markets);
        } catch {
          // Ignore invalid chunk errors
        }
      }
    } else if (searchTerm && searchTerm.trim()) {
      const data = await this.request<{ markets?: RawCapitalMarket[] }>(
        environment,
        `/markets?searchTerm=${encodeURIComponent(searchTerm.trim())}`
      );
      collect(data.markets);
    } else {
      // Discover multi-asset catalog directly from Capital.com /marketnavigation hierarchy
      try {
        rootNodes = await this.fetchNavigationNodes(environment);
      } catch {
        rootNodes = [];
      }

      const targetMatchesNode = (nodeName: string): boolean => {
        if (!categoryFilter || categoryFilter === 'ALL' || categoryFilter === 'CFD') return true;
        const n = nodeName.toLowerCase();
        switch (categoryFilter) {
          case 'COMMODITY':
            return n.includes('commod') || n.includes('metal') || n.includes('energ') || n.includes('agri');
          case 'CRYPTO':
            return n.includes('crypto');
          case 'CURRENCY':
            return n.includes('currenc') || n.includes('forex') || n.includes('fx');
          case 'INDEX':
            return n.includes('indic') || n.includes('index');
          case 'EQUITY':
            return n.includes('share') || n.includes('equit') || n.includes('stock');
          case 'BOND':
            return n.includes('bond') || n.includes('rate');
          case 'INTEREST_RATE':
            return n.includes('rate') || n.includes('bond');
          case 'ETF':
            return n.includes('etf');
        }
      };

      const isTargetedCategory = Boolean(categoryFilter && categoryFilter !== 'ALL' && categoryFilter !== 'CFD');

      const walkNode = async (
        nodeId: string,
        rootName: string,
        depth: number,
        maxSubNodes: number
      ): Promise<void> => {
        try {
          const nav = await this.request<RawCapitalNavResponse>(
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
                batch.map((child) =>
                  walkNode(child.id, rootName || child.name, depth + 1, isTargetedCategory ? 8 : 3)
                )
              );
            }
          }
        } catch {
          // Continue discovering other navigation branches
        }
      };

      const matchingRoots = rootNodes.filter((n) => targetMatchesNode(n.name));
      for (let i = 0; i < matchingRoots.length; i += 3) {
        const batch = matchingRoots.slice(i, i + 3);
        await Promise.allSettled(
          batch.map((node) => {
            const isShares = node.name.toLowerCase().includes('share');
            return walkNode(node.id, node.name, 0, isTargetedCategory ? 12 : isShares ? 3 : 8);
          })
        );
      }

      // Supplement any sparse categories via targeted /markets?searchTerm= lookups
      const fallbackQueriesByCategory: Array<{ cls: AssetClass; queries: string[] }> = [
        { cls: 'COMMODITY', queries: ['GOLD', 'SILVER', 'OIL', 'GAS'] },
        { cls: 'CURRENCY', queries: ['EURUSD', 'GBPUSD', 'USDJPY'] },
        { cls: 'INDEX', queries: ['US500', 'US100', 'DE40', 'UK100'] },
        { cls: 'CRYPTO', queries: ['BTCUSD', 'ETHUSD', 'SOLUSD'] },
        { cls: 'EQUITY', queries: ['AAPL', 'NVDA', 'TSLA', 'MSFT'] },
        { cls: 'BOND', queries: ['BOND', 'TREASURY', 'BUND', 'GILT', 'NOTE'] },
        { cls: 'INTEREST_RATE', queries: ['EURIBOR', 'SOFR', 'RATE', 'SONIA'] },
        { cls: 'ETF', queries: ['ETF', 'SPY', 'QQQ'] },
      ];

      const countByClass = (): Record<string, number> => {
        const counts: Record<string, number> = {};
        for (const m of rawMarkets) {
          const cls = mapCapitalAssetClass(
            m.instrumentType,
            m._navCategory,
            m.instrumentName,
            m.epic
          ).assetClass;
          counts[cls] = (counts[cls] || 0) + 1;
        }
        return counts;
      };

      const counts = countByClass();
      const extraQueries: string[] = [];
      for (const group of fallbackQueriesByCategory) {
        if (categoryFilter && categoryFilter !== 'ALL' && categoryFilter !== 'CFD' && group.cls !== categoryFilter) {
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
            const data = await this.request<{ markets?: RawCapitalMarket[] }>(
              environment,
              `/markets?searchTerm=${encodeURIComponent(q)}`
            );
            collect(data.markets);
          })
        );
      }
    }

    // Balance across asset classes so no single class (e.g. Shares) crowds out others,
    // and interleave top representatives first for multi-asset watchlist & stream coverage.
    const buckets = new Map<AssetClass, RawCapitalMarket[]>();
    const classOrder: AssetClass[] = [
      'COMMODITY',
      'CURRENCY',
      'INDEX',
      'CRYPTO',
      'EQUITY',
      'BOND',
      'INTEREST_RATE',
      'ETF',
    ];
    for (const c of classOrder) buckets.set(c, []);

    for (const m of rawMarkets) {
      const cls = mapCapitalAssetClass(
        m.instrumentType,
        m._navCategory,
        m.instrumentName,
        m.epic
      ).assetClass;
      const arr = buckets.get(cls)!;
      if (arr.length < 36) {
        arr.push(m);
      }
    }

    const balancedMarkets: RawCapitalMarket[] = [];
    if (searchTerm || (epics && epics.length > 0)) {
      balancedMarkets.push(...rawMarkets.slice(0, 150));
    } else {
      let round = 0;
      while (balancedMarkets.length < 280) {
        let addedInRound = false;
        for (const c of classOrder) {
          const arr = buckets.get(c)!;
          if (round < arr.length) {
            balancedMarkets.push(arr[round]);
            addedInRound = true;
          }
        }
        if (!addedInRound) break;
        round++;
      }
    }

    const instruments: Instrument[] = [];
    const quotes: MarketQuote[] = [];
    for (const m of balancedMarkets) {
      const mapped = this.mapRawMarket(m, environment, false);
      instruments.push(mapped.instrument);
      if (mapped.quote) quotes.push(mapped.quote);
    }

    return { instruments, quotes, navigationNodes: rootNodes };
  }

  public async fetchMarketDetail(
    environment: BrokerEnvironment,
    epic: string
  ): Promise<{ instrument: Instrument; quote: MarketQuote | null }> {
    const detail = await this.request<RawCapitalMarketDetail>(
      environment,
      `/markets/${encodeURIComponent(epic)}`
    );
    const instRaw = detail.instrument;
    const rules = detail.dealingRules;
    const snap = detail.snapshot;
    if (!isCapitalCfdInstrument(instRaw?.type, undefined, instRaw?.name)) {
      throw new Error(`Instrument ${epic} is not a Capital.com CFD contract`);
    }
    const mapped = mapCapitalAssetClass(
      instRaw?.type,
      undefined,
      instRaw?.name,
      epic
    );
    const status = mapCapitalMarketStatus(snap?.marketStatus);
    const nowIso = new Date().toISOString();
    const source = environment === 'LIVE' ? 'CAPITAL_LIVE' : 'CAPITAL_DEMO';
    const instrumentId = `cap-${epic.toLowerCase()}`;

    const acctCategoryLev = this.getPreferredLeverageForAssetClass(environment, mapped.assetClass);
    const fallbackLev = defaultLeverageForAssetClass(mapped.assetClass, epic, acctCategoryLev);
    const fallbackRules = defaultDealingRulesForAssetClass(mapped.assetClass, epic);
    let marginFactorPct = fallbackLev.marginFactorPct;
    if (typeof instRaw?.marginFactor === 'number' && instRaw.marginFactor > 0) {
      const unit = (instRaw.marginFactorUnit ?? '').toUpperCase();
      if (unit.includes('PERCENT')) {
        marginFactorPct = Number(instRaw.marginFactor.toFixed(4));
      } else if (instRaw.marginFactor < 0.05) {
        marginFactorPct = Number((instRaw.marginFactor * 100).toFixed(4));
      } else {
        marginFactorPct = Number(instRaw.marginFactor.toFixed(4));
      }
    }
    let leverageMax =
      marginFactorPct > 0
        ? Math.max(1, Number((100 / marginFactorPct).toFixed(2)))
        : fallbackLev.leverageMax;
    if (acctCategoryLev && acctCategoryLev >= 1) {
      leverageMax = acctCategoryLev;
      marginFactorPct = Number((100 / acctCategoryLev).toFixed(4));
    }

    const minDealSize = rules?.minDealSize?.value ?? fallbackRules.minDealSize;
    const maxDealSize = rules?.maxDealSize?.value ?? fallbackRules.maxDealSize;
    const sizeIncrement = rules?.minSizeIncrement?.value ?? minDealSize;
    const tickSize = inferTickSize(snap?.bid, snap?.decimalPlacesFactor);

    const minStopVal = rules?.minStopOrProfitDistance?.value ?? 0.05;
    const minStopDistPct =
      rules?.minStopOrProfitDistance?.unit === 'PERCENTAGE'
        ? minStopVal
        : snap?.bid && snap.bid > 0
        ? Number(((minStopVal / snap.bid) * 100).toFixed(4))
        : 0.05;

    const quoteCcy = inferQuoteCurrency(
      epic,
      mapped.assetClass,
      instRaw?.currency ??
        instRaw?.currencies?.find((c) => c.isDefault)?.code ??
        instRaw?.currencies?.[0]?.code
    );

    const instrument: Instrument = {
      instrumentId,
      provider: 'CAPITAL_COM',
      brokerEpic: epic,
      displayName: instRaw?.name ?? epic,
      normalizedSymbol: instRaw?.symbol ?? epic,
      assetClass: mapped.assetClass,
      underlyingKind: mapped.underlyingKind,
      contractType: mapped.contractType,
      brokerCategory: mapped.brokerCategory,
      instrumentTypeRaw: instRaw?.type,
      marketRegion: 'Capital.com',
      baseCurrency: epic.slice(0, 3),
      quoteCurrency: quoteCcy,
      marketStatus: status,
      accountEligibility: status === 'TRADEABLE' ? 'ELIGIBLE' : 'RESTRICTED',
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
        minStopDistanceValue: minStopVal,
        decimalPlacesFactor:
          typeof snap?.decimalPlacesFactor === 'number' ? snap.decimalPlacesFactor : undefined,
        leverageMax,
        marginFactorPct,
        supportsMarket: true,
        supportsLimit: true,
        supportsStop: true,
        supportsStopLoss: true,
        supportsTakeProfit: true,
        supportsPartialClose: true,
        supportsGuaranteedStop: Boolean(rules?.minGuaranteedStopDistance?.value),
        sessionHours: instRaw?.openingHours ? 'Broker Opening Hours Verified' : 'Broker Schedule',
        timezone: 'UTC',
        overnightFeeLongPct: instRaw?.overnightFee?.longRate ?? 0,
        overnightFeeShortPct: instRaw?.overnightFee?.shortRate ?? 0,
        commissionPerLot: 0,
        verifiedAt: nowIso,
      },
    };

    const quote: MarketQuote | null =
      typeof snap?.bid === 'number' && typeof snap?.offer === 'number'
        ? {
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
            quality: status === 'TRADEABLE' ? 'VALID' : 'STALE',
            volumeSemantics: 'VOLUME_UNCLASSIFIED',
            lastTradedVolume: null,
            timestamp: snap.updateTimeUTC
              ? new Date(`${snap.updateTimeUTC}Z`).toISOString()
              : nowIso,
            ingestedAt: nowIso,
          }
        : null;

    return { instrument, quote };
  }

  public async fetchPrices(
    environment: BrokerEnvironment,
    epic: string,
    resolution: CandleResolution,
    max = 180
  ): Promise<Candle[]> {
    const data = await this.request<{
      prices?: Array<{
        snapshotTimeUTC?: string;
        snapshotTime?: string;
        openPrice?: { bid?: number; ask?: number };
        highPrice?: { bid?: number; ask?: number };
        lowPrice?: { bid?: number; ask?: number };
        closePrice?: { bid?: number; ask?: number };
        lastTradedVolume?: number;
      }>;
    }>(
      environment,
      `/prices/${encodeURIComponent(epic)}?resolution=${encodeURIComponent(resolution)}&max=${max}`
    );

    const source = environment === 'LIVE' ? 'CAPITAL_LIVE' : 'CAPITAL_DEMO';
    return (data.prices ?? []).map((p) => {
      const ts = p.snapshotTimeUTC ?? p.snapshotTime ?? new Date().toISOString();
      const isoTs = ts.endsWith('Z') || ts.includes('+') ? ts : `${ts}Z`;
      return {
        timestamp: Number.isNaN(Date.parse(isoTs)) ? new Date().toISOString() : isoTs,
        openBid: p.openPrice?.bid ?? 0,
        highBid: p.highPrice?.bid ?? 0,
        lowBid: p.lowPrice?.bid ?? 0,
        closeBid: p.closePrice?.bid ?? 0,
        openAsk: p.openPrice?.ask ?? 0,
        highAsk: p.highPrice?.ask ?? 0,
        lowAsk: p.lowPrice?.ask ?? 0,
        closeAsk: p.closePrice?.ask ?? 0,
        lastTradedVolume: typeof p.lastTradedVolume === 'number' ? p.lastTradedVolume : null,
        volumeSemantics: 'VOLUME_UNCLASSIFIED',
        source,
      };
    });
  }

  public async fetchPositions(
    environment: BrokerEnvironment,
    accountId: string
  ): Promise<{ positions: Position[]; quotes: MarketQuote[] }> {
    const data = await this.request<{
      positions?: Array<{
        position?: {
          dealId?: string;
          dealReference?: string;
          direction?: OrderDirection;
          size?: number;
          level?: number;
          stopLevel?: number;
          profitLevel?: number;
          upl?: number;
          currency?: string;
          createdDateUTC?: string;
        };
        market?: RawCapitalMarket;
      }>;
    }>(environment, '/positions');

    const nowIso = new Date().toISOString();
    const positions: Position[] = [];
    const quotes: MarketQuote[] = [];

    for (const item of data.positions ?? []) {
      const pos = item.position;
      const mkt = item.market;
      if (!pos?.dealId || !mkt?.epic) continue;
      const bid = mkt.bid ?? pos.level ?? 0;
      const ask = mkt.offer ?? pos.level ?? 0;
      const direction: OrderDirection = pos.direction === 'SELL' ? 'SELL' : 'BUY';
      const entryPrice = pos.level ?? (direction === 'BUY' ? ask : bid);
      const size = pos.size ?? 0;
      const mark = direction === 'BUY' ? bid : ask;
      const upl =
        typeof pos.upl === 'number'
          ? pos.upl
          : direction === 'BUY'
          ? (mark - entryPrice) * size
          : (entryPrice - mark) * size;

      const mappedMkt = mapCapitalAssetClass(mkt.instrumentType, undefined, mkt.instrumentName, mkt.epic);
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
        stopLoss: typeof pos.stopLevel === 'number' ? pos.stopLevel : null,
        takeProfit: typeof pos.profitLevel === 'number' ? pos.profitLevel : null,
        marginUsed: Number((entryPrice * size * marginRate).toFixed(2)),
        leverageUsed: lev.leverageMax,
        unrealizedPnl: Number(upl.toFixed(2)),
        financingCost: 0,
        origin: 'MANUAL',
        strategyId: null,
        openedAt: pos.createdDateUTC ? new Date(`${pos.createdDateUTC}Z`).toISOString() : nowIso,
        lastReconciledAt: nowIso,
        status: 'OPEN',
      });

      const mapped = this.mapRawMarket(mkt, environment);
      if (mapped.quote) quotes.push(mapped.quote);
    }

    return { positions, quotes };
  }

  public async fetchWorkingOrders(
    environment: BrokerEnvironment,
    accountId: string
  ): Promise<{ orders: OrderCommand[]; quotes: MarketQuote[] }> {
    const data = await this.request<{
      workingOrders?: Array<{
        workingOrderData?: {
          dealId?: string;
          epic?: string;
          direction?: OrderDirection;
          orderSize?: number;
          orderLevel?: number;
          orderType?: OrderType;
          stopLevel?: number;
          profitLevel?: number;
          createdDateUTC?: string;
        };
        marketData?: RawCapitalMarket;
      }>;
    }>(environment, '/workingorders');

    const nowIso = new Date().toISOString();
    const orders: OrderCommand[] = [];
    const quotes: MarketQuote[] = [];

    for (const item of data.workingOrders ?? []) {
      const wo = item.workingOrderData;
      const mkt = item.marketData;
      const epic = wo?.epic ?? mkt?.epic;
      if (!wo?.dealId || !epic) continue;
      const createdIso = wo.createdDateUTC
        ? new Date(`${wo.createdDateUTC}Z`).toISOString()
        : nowIso;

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
        origin: 'MANUAL',
        strategyId: null,
        strategyVersion: null,
        direction: wo.direction === 'SELL' ? 'SELL' : 'BUY',
        orderType: wo.orderType === 'STOP' ? 'STOP' : 'LIMIT',
        size: wo.orderSize ?? 0,
        requestedPrice: wo.orderLevel ?? 0,
        executedPrice: null,
        stopLoss: typeof wo.stopLevel === 'number' ? wo.stopLevel : null,
        takeProfit: typeof wo.profitLevel === 'number' ? wo.profitLevel : null,
        riskApprovalId: null,
        riskPolicyRevision: 0,
        state: 'CONFIRMED',
        rejectReason: null,
        brokerResponseSummary: `Active working order on Capital.com ${environment}`,
        createdAt: createdIso,
        updatedAt: nowIso,
      });

      if (mkt) {
        const mapped = this.mapRawMarket(mkt, environment);
        if (mapped.quote) quotes.push(mapped.quote);
      }
    }

    return { orders, quotes };
  }

  public async fetchTransactions(
    environment: BrokerEnvironment,
    fromIso?: string,
    toIso?: string
  ): Promise<
    Array<{
      reference: string;
      dealId?: string;
      instrumentName?: string;
      transactionType: string;
      size?: number;
      currency: string;
      amount: number;
      dateUtc: string;
      status?: string;
      note?: string;
    }>
  > {
    const params = new URLSearchParams();
    if (fromIso) params.set('from', fromIso.slice(0, 19));
    if (toIso) params.set('to', toIso.slice(0, 19));
    const qs = params.toString();
    const data = await this.request<{
      transactions?: Array<{
        reference?: string;
        dealId?: string;
        instrumentName?: string;
        transactionType?: string;
        size?: string | number;
        currency?: string;
        amount?: string | number;
        dateUtc?: string;
        date?: string;
        status?: string;
        note?: string;
      }>;
    }>(environment, `/history/transactions${qs ? `?${qs}` : ''}`);

    return (data.transactions ?? [])
      .filter((t) => Boolean(t.reference || t.dealId || t.dateUtc || t.date))
      .map((t, idx) => {
        const rawDate = t.dateUtc ?? t.date ?? new Date().toISOString();
        const isoDate = rawDate.endsWith('Z') || rawDate.includes('+') ? rawDate : `${rawDate}Z`;
        const amount = Number(t.amount ?? 0);
        const sizeVal = t.size !== undefined ? Number(t.size) : undefined;
        return {
          reference: t.reference ?? `${t.dealId ?? 'tx'}-${rawDate}-${idx}`,
          dealId: t.dealId,
          instrumentName: t.instrumentName,
          transactionType: (t.transactionType ?? 'TRADE').toUpperCase(),
          size: Number.isFinite(sizeVal) ? sizeVal : undefined,
          currency: (t.currency ?? 'USD').toUpperCase(),
          amount: Number.isFinite(amount) ? amount : 0,
          dateUtc: Number.isNaN(Date.parse(isoDate)) ? new Date().toISOString() : isoDate,
          status: t.status,
          note: t.note,
        };
      });
  }

  public async fetchActivity(
    environment: BrokerEnvironment,
    fromIso?: string,
    toIso?: string
  ): Promise<
    Array<{
      dealId?: string;
      epic?: string;
      type: string;
      status: string;
      dateUtc: string;
      details?: Record<string, unknown>;
    }>
  > {
    const params = new URLSearchParams({ detailed: 'true' });
    if (fromIso) params.set('from', fromIso.slice(0, 19));
    if (toIso) params.set('to', toIso.slice(0, 19));
    const data = await this.request<{
      activities?: Array<{
        dealId?: string;
        epic?: string;
        type?: string;
        status?: string;
        dateUtc?: string;
        date?: string;
        details?: Record<string, unknown>;
      }>;
    }>(environment, `/history/activity?${params.toString()}`);

    return (data.activities ?? []).map((a) => {
      const rawDate = a.dateUtc ?? a.date ?? new Date().toISOString();
      const isoDate = rawDate.endsWith('Z') || rawDate.includes('+') ? rawDate : `${rawDate}Z`;
      return {
        dealId: a.dealId,
        epic: a.epic,
        type: (a.type ?? 'ACTIVITY').toUpperCase(),
        status: (a.status ?? 'UNKNOWN').toUpperCase(),
        dateUtc: Number.isNaN(Date.parse(isoDate)) ? new Date().toISOString() : isoDate,
        details: a.details,
      };
    });
  }

  private sanitizeNumeric(value: number): number {
    return Number(value.toFixed(6));
  }

  public async submitOrder(
    environment: BrokerEnvironment,
    order: CapitalOrderSubmission,
    targetAccountId?: string
  ): Promise<{ dealReference: string }> {
    // Ensure fresh session before order submission, and NEVER auto-retry order POSTs on failure
    if (!this.hasActiveSession(environment) && this.reauthHandler) {
      await this.reauthHandler(environment);
    }
    return this.withAccountContext(environment, targetAccountId, async () => {
      if (order.orderType === 'MARKET') {
        const payload: Record<string, unknown> = {
          epic: order.epic,
          direction: order.direction,
          size: this.sanitizeNumeric(order.size),
        };
        if (typeof order.stopLevel === 'number' && Number.isFinite(order.stopLevel)) {
          payload.stopLevel = this.sanitizeNumeric(order.stopLevel);
        }
        if (typeof order.profitLevel === 'number' && Number.isFinite(order.profitLevel)) {
          payload.profitLevel = this.sanitizeNumeric(order.profitLevel);
        }
        return this.request<{ dealReference: string }>(
          environment,
          '/positions',
          {
            method: 'POST',
            body: JSON.stringify(payload),
          },
          false,
          'P1_ENTRY'
        );
      }

      const payload: Record<string, unknown> = {
        epic: order.epic,
        direction: order.direction,
        size: this.sanitizeNumeric(order.size),
        type: order.orderType,
        level:
          typeof order.level === 'number' && Number.isFinite(order.level)
            ? this.sanitizeNumeric(order.level)
            : order.level,
      };
      if (typeof order.stopLevel === 'number' && Number.isFinite(order.stopLevel)) {
        payload.stopLevel = this.sanitizeNumeric(order.stopLevel);
      }
      if (typeof order.profitLevel === 'number' && Number.isFinite(order.profitLevel)) {
        payload.profitLevel = this.sanitizeNumeric(order.profitLevel);
      }
      return this.request<{ dealReference: string }>(
        environment,
        '/workingorders',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
        false,
        'P1_ENTRY'
      );
    });
  }

  public async getConfirmation(
    environment: BrokerEnvironment,
    dealReference: string,
    maxAttempts = 4
  ): Promise<CapitalConfirmResponse> {
    const delays = [0, 250, 500, 900];
    let lastError: unknown = null;
    for (let attempt = 0; attempt < Math.max(1, maxAttempts); attempt++) {
      const waitMs = delays[attempt] ?? 900;
      if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
      }
      try {
        const res = await this.request<CapitalConfirmResponse>(
          environment,
          `/confirms/${encodeURIComponent(dealReference)}`
        );
        if (
          res &&
          (res.dealStatus === 'ACCEPTED' || res.dealStatus === 'REJECTED' || attempt === maxAttempts - 1)
        ) {
          return res;
        }
        lastError = new Error(`Confirmation pending for ${dealReference} (${res?.dealStatus ?? 'PENDING'})`);
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : '';
        const isTransientConfirmMiss =
          msg.includes('404') ||
          msg.includes('429') ||
          msg.includes('502') ||
          msg.includes('503') ||
          msg.includes('timeout') ||
          msg.includes('TimeoutError');
        if (!isTransientConfirmMiss || attempt === maxAttempts - 1) {
          throw err;
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(`Confirmation unavailable for ${dealReference}`);
  }

  public async closePosition(
    environment: BrokerEnvironment,
    dealId: string,
    targetAccountId?: string
  ): Promise<{ dealReference?: string }> {
    return this.withAccountContext(environment, targetAccountId, () =>
      this.request<{ dealReference?: string }>(
        environment,
        `/positions/${encodeURIComponent(dealId)}`,
        { method: 'DELETE' },
        true,
        'P0_RISK_EXIT'
      )
    );
  }

  public async amendPosition(
    environment: BrokerEnvironment,
    dealId: string,
    stopLevel: number | null,
    profitLevel: number | null,
    targetAccountId?: string
  ): Promise<{ dealReference?: string }> {
    const body: Record<string, unknown> = {};
    if (typeof stopLevel === 'number' && Number.isFinite(stopLevel)) {
      body.stopLevel = this.sanitizeNumeric(stopLevel);
    }
    if (typeof profitLevel === 'number' && Number.isFinite(profitLevel)) {
      body.profitLevel = this.sanitizeNumeric(profitLevel);
    }
    return this.withAccountContext(environment, targetAccountId, () =>
      this.request<{ dealReference?: string }>(
        environment,
        `/positions/${encodeURIComponent(dealId)}`,
        {
          method: 'PUT',
          body: JSON.stringify(body),
        },
        true,
        'P0_RISK_EXIT'
      )
    );
  }

  public async cancelWorkingOrder(
    environment: BrokerEnvironment,
    dealId: string,
    targetAccountId?: string
  ): Promise<{ dealReference?: string }> {
    return this.withAccountContext(environment, targetAccountId, () =>
      this.request<{ dealReference?: string }>(
        environment,
        `/workingorders/${encodeURIComponent(dealId)}`,
        { method: 'DELETE' },
        true,
        'P0_RISK_EXIT'
      )
    );
  }

  public connectStreaming(
    environment: BrokerEnvironment,
    epics: string[],
    onQuote: (tick: {
      brokerEpic: string;
      bid: number;
      ask: number;
      bidQty: number | null;
      askQty: number | null;
      timestamp: string;
    }) => void
  ): void {
    const session = this.sessions[environment];
    if (!session || epics.length === 0) return;
    this.clearStreamOnly(environment);

    const uniqueEpics = Array.from(new Set(epics)).slice(0, 120);
    this.subscribedEpics[environment] = uniqueEpics;
    this.onQuoteHandlers[environment] = onQuote;
    this.wsManualClose[environment] = false;

    const shards: string[][] = [];
    for (let i = 0; i < uniqueEpics.length; i += MAX_EPICS_PER_SOCKET) {
      shards.push(uniqueEpics.slice(i, i + MAX_EPICS_PER_SOCKET));
    }

    const activeShards: WebSocket[] = [];
    const activePingTimers: NodeJS.Timeout[] = [];
    this.wsShards[environment] = activeShards;
    this.wsPingTimers[environment] = activePingTimers;

    shards.forEach((shardEpics, shardIndex) => {
      const ws = new WebSocket(CAPITAL_WS_URL);
      activeShards.push(ws);

      ws.on('open', () => {
        const liveSession = this.sessions[environment];
        if (!liveSession) {
          ws.close();
          return;
        }
        ws.send(
          JSON.stringify({
            destination: 'marketData.subscribe',
            correlationId: `sub-${shardIndex}-${Date.now()}`,
            cst: liveSession.cst,
            securityToken: liveSession.securityToken,
            payload: { epics: shardEpics },
          })
        );
        this.streamEventHandler?.(
          environment,
          'CONNECTED',
          `Capital.com ${environment} WebSocket shard #${shardIndex + 1}/${shards.length} subscribed to ${shardEpics.length} real-time epics`
        );

        const pingTimer = setInterval(() => {
          const s = this.sessions[environment];
          if (ws.readyState === WebSocket.OPEN && s) {
            ws.send(
              JSON.stringify({
                destination: 'ping',
                correlationId: `ping-${shardIndex}-${Date.now()}`,
                cst: s.cst,
                securityToken: s.securityToken,
              })
            );
          }
        }, 50_000);
        pingTimer.unref?.();
        activePingTimers.push(pingTimer);
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as {
            destination?: string;
            payload?: {
              epic?: string;
              bid?: number;
              ofr?: number;
              bidQty?: number;
              ofrQty?: number;
              timestamp?: number;
            };
          };
          if (msg.destination === 'quote' && msg.payload?.epic) {
            this.wsReconnectAttempt[environment] = 0;
            const bid = msg.payload.bid;
            const ask = msg.payload.ofr;
            if (typeof bid === 'number' && typeof ask === 'number') {
              onQuote({
                brokerEpic: msg.payload.epic,
                bid,
                ask,
                bidQty: typeof msg.payload.bidQty === 'number' ? msg.payload.bidQty : null,
                askQty: typeof msg.payload.ofrQty === 'number' ? msg.payload.ofrQty : null,
                timestamp: msg.payload.timestamp
                  ? new Date(msg.payload.timestamp).toISOString()
                  : new Date().toISOString(),
              });
            }
          } else if (msg.destination && msg.destination !== 'ping') {
            this.wsReconnectAttempt[environment] = 0;
          }
        } catch {
          // Ignore malformed frame
        }
      });

      ws.on('close', (code) => {
        if (this.wsManualClose[environment]) return;
        if (this.wsReconnectTimers[environment]) return;

        const attempt = (this.wsReconnectAttempt[environment] ?? 0) + 1;
        this.wsReconnectAttempt[environment] = attempt;
        const delayMs = Math.min(30_000, 3_000 * Math.pow(2, Math.min(attempt - 1, 3)));
        this.streamEventHandler?.(
          environment,
          'WARNING',
          `Capital.com ${environment} WebSocket shard #${shardIndex + 1} closed (${code}); scheduling reconnect in ${Math.round(delayMs / 1000)}s`
        );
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

      ws.on('error', () => {
        // Handled gracefully; close handler schedules reconnect and REST polling covers gap
      });
    });
  }

  public isStreamConnected(environment: BrokerEnvironment): boolean {
    const shards = this.wsShards[environment] ?? [];
    return shards.some((ws) => ws.readyState === WebSocket.OPEN);
  }

  private clearStreamOnly(environment: BrokerEnvironment): void {
    this.wsManualClose[environment] = true;
    const reconnectTimer = this.wsReconnectTimers[environment];
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      delete this.wsReconnectTimers[environment];
    }
    const timers = this.wsPingTimers[environment] ?? [];
    for (const timer of timers) {
      clearInterval(timer);
    }
    delete this.wsPingTimers[environment];
    const shards = this.wsShards[environment] ?? [];
    for (const ws of shards) {
      try {
        ws.close();
      } catch {
        // Ignore
      }
    }
    delete this.wsShards[environment];
  }
}
