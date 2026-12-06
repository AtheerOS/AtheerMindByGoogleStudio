import crypto from 'crypto';
import type { StateStore } from './store.ts';
import type {
  AssetClass,
  BrokerAccount,
  BrokerEnvironment,
  ExecutionOrigin,
  OrderType,
  OwnerAuthorizationAgreement,
  OwnerAuthorizationScope,
  RevocationPolicy,
} from './types.ts';

export const AGREEMENT_TITLE =
  'ATHEER Trading Pro — Owner Trading Authorization & AI Execution Consent Agreement';
export const AGREEMENT_VERSION = '1.0.0';

export const AGREEMENT_DISCLOSURE_TEXT = `1. OWNER AUTHORIZATION & SYSTEM SCOPE
The Account Owner explicitly authorizes ATHEER Trading Pro to act as an integrated manual and autonomous trading workstation connected strictly via authorized Capital.com broker APIs. Subject to active owner permissions and Central Risk Authority controls, authorized operations cover: account and instrument discovery, real-time quote ingestion, quantitative & AI-assisted market evaluation, manual order submission, strategy-automated order submission, AI-autonomous order execution, order amendment/cancellation, continuous open-position supervision, stop-loss/take-profit protection management, and position reduction or closing.

2. AI AUTONOMOUS EXECUTION CONSENT
Where AI Autonomous Execution is enabled in this scope, ATHEER ATIE / AI agents are expressly authorized to initiate buy and sell orders through the unified Risk & OMS execution pipeline without per-order manual confirmation, strictly bounded by Central Risk Policy, broker instrument dealing rules, and Execution Authorization Gate TOCTOU checks. AI-generated explanations are decision-support artifacts only and do not guarantee statistical edge or profitability.

3. DEMO & LIVE ENVIRONMENT SEPARATION
DEMO and LIVE authorizations maintain separate broker sessions, credentials, balances, execution ledgers, and strategy qualification checks. A successful DEMO strategy result or trade never automatically certifies a strategy for LIVE capital. LIVE execution further requires explicit LIVE arming confirmation when applicable and real broker eligibility.

4. BROKER, REGULATORY & RISK DISCLOSURES
This Agreement is an owner-to-platform control & consent record. It does not override Capital.com client agreements, margin closeout rules, regulatory restrictions, or API technical limits. CFD trading involves substantial risk of capital loss due to leverage. Neither ATHEER Trading Pro nor any AI provider guarantees profits or immunity from slippage, market gaps, or broker outages. Pending legal counsel review, this agreement serves as an operational authorization control record; no passwords, API keys, or broker tokens are stored in this record.`;

export function buildDefaultAuthorizationScope(
  accounts: BrokerAccount[] = []
): OwnerAuthorizationScope {
  const accountIds = new Set<string>();
  for (const a of accounts) {
    if (!a.connected) continue;
    accountIds.add(a.accountId);
    for (const sa of a.subAccounts ?? []) {
      accountIds.add(sa.accountId);
    }
  }
  return {
    enabledEnvironments: ['PAPER', 'DEMO', 'LIVE'],
    authorizedAccountIds: Array.from(accountIds),
    allowedAssetClasses: [
      'COMMODITY',
      'CURRENCY',
      'INDEX',
      'CRYPTO',
      'EQUITY',
      'ETF',
      'BOND',
      'INTEREST_RATE',
    ],
    allowedEpics: [],
    allowManualTrading: true,
    allowAutomatedTrading: true,
    allowAiAutonomousExecution: true,
    allowedOrderTypes: ['MARKET', 'LIMIT', 'STOP'],
    allowPositionManagement: true,
    allowStopLossTakeProfitAdjustments: true,
    allowOrderModificationCancellation: true,
    maxOrderQuantity: 1000,
    maxDailyTrades: 200,
    revocationPolicy: 'BLOCK_NEW_AND_CANCEL_PENDING',
  };
}

export function maskAccountRefs(
  accounts: BrokerAccount[]
): { environment: BrokerEnvironment; accountRefMasked: string }[] {
  const out: { environment: BrokerEnvironment; accountRefMasked: string }[] = [];
  for (const a of accounts) {
    const subs = a.subAccounts ?? [];
    if (subs.length > 0) {
      for (const sa of subs) {
        const id = sa.accountId || '';
        const masked = id.length > 6 ? `${id.slice(0, 4)}***${id.slice(-3)}` : '***';
        out.push({
          environment: a.environment,
          accountRefMasked: `${sa.accountName} (${masked})${sa.accountId === a.accountId ? ' · Active' : ''}`,
        });
      }
    } else {
      const id = a.accountId || '';
      const masked = id.length > 6 ? `${id.slice(0, 4)}***${id.slice(-3)}` : '***';
      out.push({
        environment: a.environment,
        accountRefMasked: `${a.accountName} (${masked})`,
      });
    }
  }
  return out;
}

export function createInitialAuthorizationAgreement(params: {
  ownerIdentity?: string;
  accounts?: BrokerAccount[];
  riskPolicyRevisions?: Partial<Record<BrokerEnvironment, number>>;
}): OwnerAuthorizationAgreement {
  const nowIso = new Date().toISOString();
  const scope = buildDefaultAuthorizationScope(params.accounts ?? []);
  const revPaper = params.riskPolicyRevisions?.PAPER ?? 1;
  const revDemo = params.riskPolicyRevisions?.DEMO ?? 1;
  const revLive = params.riskPolicyRevisions?.LIVE ?? 1;

  return {
    agreementId: `AUTH-AGR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    agreementVersion: AGREEMENT_VERSION,
    title: AGREEMENT_TITLE,
    ownerIdentity: params.ownerIdentity || 'Project Owner',
    status: 'ACTIVE',
    acceptedAt: nowIso,
    revokedAt: null,
    suspendedAt: null,
    lastModifiedAt: nowIso,
    applicableRiskPolicyRevision: { PAPER: revPaper, DEMO: revDemo, LIVE: revLive },
    maskedAccountRefs: maskAccountRefs(params.accounts ?? []),
    scope,
    legalDisclosuresAcknowledged: true,
    disclosureText: AGREEMENT_DISCLOSURE_TEXT,
    history: [
      {
        eventId: `agr-ev-${crypto.randomBytes(4).toString('hex')}`,
        timestamp: nowIso,
        action: 'ACCEPTED',
        actor: params.ownerIdentity || 'Project Owner',
        policyRevision: revLive,
        summary:
          'Historical authorization archive record preserved (internal agreement gating retired under ADR-001)',
        scopeSnapshot: { ...scope },
      },
    ],
  };
}

export interface ExecutionAuthorizationCheckInput {
  environment: BrokerEnvironment;
  accountId: string;
  origin: ExecutionOrigin;
  orderType: OrderType;
  assetClass: AssetClass;
  brokerEpic: string;
  quantity: number;
  isPositionManagement?: boolean;
  isOrderAmendOrCancel?: boolean;
}

export class AuthorizationService {
  private store: StateStore;

  constructor(store: StateStore) {
    this.store = store;
  }

  public getAgreement(): OwnerAuthorizationAgreement {
    if (!this.store.state.authorizationAgreement) {
      this.store.state.authorizationAgreement = createInitialAuthorizationAgreement({
        ownerIdentity: this.store.state.preferences?.displayName || 'Project Owner',
        accounts: this.store.state.accounts,
        riskPolicyRevisions: {
          PAPER: this.store.state.riskPolicy.PAPER?.revision ?? 1,
          DEMO: this.store.state.riskPolicy.DEMO.revision,
          LIVE: this.store.state.riskPolicy.LIVE.revision,
        },
      });
    }
    this.store.state.authorizationAgreement.maskedAccountRefs = maskAccountRefs(
      this.store.state.accounts
    );
    return this.store.state.authorizationAgreement;
  }

  /**
   * @deprecated Internal platform authorization gating is retired (ADR-001).
   * Always returns allowed=true; execution control is enforced strictly by Risk Policy,
   * Account/Session binding, Strategy Activation, Live Arming, and Emergency Controls.
   */
  public checkExecutionAuthorized(_input: ExecutionAuthorizationCheckInput): {
    allowed: boolean;
    reasons: string[];
  } {
    return { allowed: true, reasons: [] };
  }

  public acceptAgreement(params: {
    ownerIdentity: string;
    scope?: OwnerAuthorizationScope;
  }): OwnerAuthorizationAgreement {
    const agr = this.getAgreement();
    const nowIso = new Date().toISOString();
    const wasRevokedOrSuspended = agr.status === 'REVOKED' || agr.status === 'SUSPENDED';

    if (params.scope) {
      agr.scope = { ...params.scope };
    }
    agr.ownerIdentity = params.ownerIdentity.trim();
    agr.status = 'ACTIVE';
    agr.acceptedAt = agr.acceptedAt ?? nowIso;
    agr.revokedAt = null;
    agr.suspendedAt = null;
    agr.lastModifiedAt = nowIso;
    agr.legalDisclosuresAcknowledged = true;
    agr.applicableRiskPolicyRevision = {
      PAPER: this.store.state.riskPolicy.PAPER?.revision ?? 1,
      DEMO: this.store.state.riskPolicy.DEMO.revision,
      LIVE: this.store.state.riskPolicy.LIVE.revision,
    };
    agr.maskedAccountRefs = maskAccountRefs(this.store.state.accounts);

    agr.history.unshift({
      eventId: `agr-ev-${crypto.randomBytes(4).toString('hex')}`,
      timestamp: nowIso,
      action: wasRevokedOrSuspended ? 'REINSTATED' : 'ACCEPTED',
      actor: agr.ownerIdentity,
      policyRevision: this.store.state.riskPolicy[this.store.state.activeEnvironment].revision,
      summary: `${wasRevokedOrSuspended ? 'Reinstated' : 'Accepted'} Owner Trading Authorization (${agr.scope.enabledEnvironments.join('+')}, AI Auto=${agr.scope.allowAiAutonomousExecution})`,
      scopeSnapshot: { ...agr.scope },
    });

    this.store.appendAudit({
      actor: agr.ownerIdentity,
      domain: 'AUTHORIZATION',
      environment: 'GLOBAL',
      action: wasRevokedOrSuspended ? 'AGREEMENT_REINSTATED' : 'AGREEMENT_ACCEPTED',
      correlationId: agr.agreementId,
      summary: `${agr.agreementId} v${agr.agreementVersion} ${wasRevokedOrSuspended ? 'reinstated' : 'accepted'} by ${agr.ownerIdentity}`,
    });
    this.store.save();
    return agr;
  }

  public updateScope(
    nextScope: OwnerAuthorizationScope,
    actor: string
  ): OwnerAuthorizationAgreement {
    const agr = this.getAgreement();
    const nowIso = new Date().toISOString();
    agr.scope = { ...nextScope };
    agr.lastModifiedAt = nowIso;
    agr.applicableRiskPolicyRevision = {
      PAPER: this.store.state.riskPolicy.PAPER?.revision ?? 1,
      DEMO: this.store.state.riskPolicy.DEMO.revision,
      LIVE: this.store.state.riskPolicy.LIVE.revision,
    };
    agr.history.unshift({
      eventId: `agr-ev-${crypto.randomBytes(4).toString('hex')}`,
      timestamp: nowIso,
      action: 'SCOPE_MODIFIED',
      actor,
      policyRevision: this.store.state.riskPolicy[this.store.state.activeEnvironment].revision,
      summary: `Updated authorization scope: envs=${nextScope.enabledEnvironments.join(',')}, manual=${nextScope.allowManualTrading}, auto=${nextScope.allowAutomatedTrading}, aiAuto=${nextScope.allowAiAutonomousExecution}, maxQty=${nextScope.maxOrderQuantity}`,
      scopeSnapshot: { ...nextScope },
    });
    this.store.appendAudit({
      actor,
      domain: 'AUTHORIZATION',
      environment: 'GLOBAL',
      action: 'AGREEMENT_SCOPE_MODIFIED',
      correlationId: agr.agreementId,
      summary: `Owner modified trading authorization scope (${nextScope.enabledEnvironments.join('/')})`,
    });
    this.store.save();
    return agr;
  }

  public suspendAgreement(actor: string, reason?: string): OwnerAuthorizationAgreement {
    const agr = this.getAgreement();
    const nowIso = new Date().toISOString();
    agr.status = 'SUSPENDED';
    agr.suspendedAt = nowIso;
    agr.lastModifiedAt = nowIso;
    agr.history.unshift({
      eventId: `agr-ev-${crypto.randomBytes(4).toString('hex')}`,
      timestamp: nowIso,
      action: 'SUSPENDED',
      actor,
      policyRevision: this.store.state.riskPolicy[this.store.state.activeEnvironment].revision,
      summary: reason || 'Authorization temporarily suspended by Owner — new execution blocked; open positions retained under risk policy',
      scopeSnapshot: { ...agr.scope },
    });
    this.store.appendAudit({
      actor,
      domain: 'AUTHORIZATION',
      environment: 'GLOBAL',
      action: 'AGREEMENT_SUSPENDED',
      correlationId: agr.agreementId,
      summary: reason || 'Owner authorization suspended',
    });
    this.store.save();
    return agr;
  }

  /**
   * Revokes authorization and triggers the configured revocation policy.
   * Never automatically closes all open positions merely due to revocation
   * unless owner explicitly triggers an emergency flatten separately.
   */
  public async revokeAgreement(params: {
    actor: string;
    reason?: string;
    overridePolicy?: RevocationPolicy;
    cancelWorkingOrder?: (commandId: string, actor: string) => Promise<unknown>;
  }): Promise<{
    agreement: OwnerAuthorizationAgreement;
    cancelledWorkingOrders: number;
    openPositionsRetained: number;
  }> {
    const agr = this.getAgreement();
    const nowIso = new Date().toISOString();
    const policy = params.overridePolicy ?? agr.scope.revocationPolicy;
    agr.scope.revocationPolicy = policy;
    agr.status = 'REVOKED';
    agr.revokedAt = nowIso;
    agr.lastModifiedAt = nowIso;

    let cancelledWorkingOrders = 0;
    if (
      (policy === 'BLOCK_NEW_AND_CANCEL_PENDING' || policy === 'HALT_ALL') &&
      params.cancelWorkingOrder
    ) {
      const pendingWorking = this.store.state.orders.filter(
        (o) =>
          o.orderType !== 'MARKET' &&
          (o.state === 'CONFIRMED' || o.state === 'SUBMITTED')
      );
      for (const wo of pendingWorking) {
        try {
          await params.cancelWorkingOrder(wo.commandId, `${params.actor} (Auth Revocation)`);
          cancelledWorkingOrders++;
        } catch {
          // Continue cancelling remaining working orders even if one broker cancel fails
        }
      }
    }

    if (policy === 'HALT_ALL') {
      this.store.state.emergency.globalNewEntriesBlocked = true;
      this.store.state.emergency.reason =
        params.reason || 'Owner Authorization Revoked (HALT_ALL Policy)';
      this.store.state.emergency.lastUpdatedAt = nowIso;
    }

    const openPositionsRetained = this.store.state.positions.filter(
      (p) => p.status === 'OPEN'
    ).length;

    agr.history.unshift({
      eventId: `agr-ev-${crypto.randomBytes(4).toString('hex')}`,
      timestamp: nowIso,
      action: 'REVOKED',
      actor: params.actor,
      policyRevision: this.store.state.riskPolicy[this.store.state.activeEnvironment].revision,
      summary: `${params.reason || 'Owner revoked trading authorization'} · Policy=${policy} · Cancelled pending orders=${cancelledWorkingOrders} · Open positions retained=${openPositionsRetained}`,
      scopeSnapshot: { ...agr.scope },
    });

    this.store.appendAudit({
      actor: params.actor,
      domain: 'AUTHORIZATION',
      environment: 'GLOBAL',
      action: 'AGREEMENT_REVOKED',
      correlationId: agr.agreementId,
      summary: `Revoked authorization (${policy}); ${cancelledWorkingOrders} pending cancelled; ${openPositionsRetained} open positions preserved`,
    });
    this.store.pushNotification({
      category: 'RISK',
      severity: 'CRITICAL',
      environment: 'SYSTEM',
      title: 'Owner Trading Authorization Revoked',
      message: `Policy ${policy} applied. New unauthorized trades blocked; ${openPositionsRetained} open position(s) preserved under SL/TP rules.`,
    });
    this.store.save();
    return { agreement: agr, cancelledWorkingOrders, openPositionsRetained };
  }
}
