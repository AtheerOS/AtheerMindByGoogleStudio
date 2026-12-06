import crypto from 'crypto';
import type { RiskAndOmsEngine } from './riskAndOms.ts';
import type { StateStore } from './store.ts';
import type {
  BrokerEnvironment,
  ExecutionOrigin,
  OrderCommand,
  OrderDirection,
  OrderType,
  RiskPreflightRequest,
  RiskPreflightResult,
} from './types.ts';

export interface TradeExecutionIntent {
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
  actor: string;
  autoResizeToRecommended?: boolean;
}

export interface ExecutionOutcome {
  approved: boolean;
  preflight: RiskPreflightResult;
  finalSize: number;
  command: OrderCommand | null;
  rejectedReasons: string[];
}

/**
 * Single Unified Execution Pipeline for ALL trading origins:
 * MANUAL, STRATEGY (automated rules), ATIE_AUTONOMOUS, and AI_AGENT.
 * Every order intent passes through Central Risk Preflight, optional safe downsizing
 * (never rounding up above risk ceiling or below broker minDealSize),
 * and atomic Risk + Outbox + Adapter execution without internal approval token gating.
 */
export class ExecutionOrchestrator {
  constructor(
    private store: StateStore,
    private riskEngine: RiskAndOmsEngine
  ) {}

  public async submitIntent(intent: TradeExecutionIntent): Promise<ExecutionOutcome> {
    const inst = this.store.state.instruments.find(
      (i) => i.instrumentId === intent.instrumentId || i.brokerEpic === intent.instrumentId
    );
    const baseIdempotency =
      intent.idempotencyKey ??
      `exec-${intent.origin.toLowerCase()}-${crypto.randomBytes(5).toString('hex')}`;

    const initialReq: RiskPreflightRequest = {
      environment: intent.environment,
      accountId: intent.accountId,
      instrumentId: inst?.instrumentId ?? intent.instrumentId,
      origin: intent.origin,
      strategyId: intent.strategyId,
      direction: intent.direction,
      orderType: intent.orderType,
      requestedSize: intent.requestedSize,
      limitOrStopPrice: intent.limitOrStopPrice,
      stopLoss: intent.stopLoss,
      takeProfit: intent.takeProfit,
      idempotencyKey: baseIdempotency,
    };

    let preflight = await this.riskEngine.evaluatePreflight(initialReq);
    let finalSize = intent.requestedSize;
    let finalReq = initialReq;

    // If automated sizing overshoots risk cap and caller opted into safe auto-downsizing,
    // resize strictly DOWN to recommendedSize ONLY if it still satisfies minDealSize.
    // Never silently round up above risk limits.
    if (
      preflight.decision !== 'APPROVE' &&
      intent.autoResizeToRecommended &&
      inst &&
      preflight.recommendedSize >= 0 &&
      preflight.recommendedSize < intent.requestedSize
    ) {
      if (preflight.recommendedSize < inst.spec.minDealSize) {
        const minSizeMsg = `Risk-capped size (${preflight.recommendedSize}) is below Capital.com minimum deal size (${inst.spec.minDealSize}) — rejected without unsafe rounding up`;
        return {
          approved: false,
          preflight: {
            ...preflight,
            reasons: [...preflight.reasons, minSizeMsg],
          },
          finalSize: preflight.recommendedSize,
          command: null,
          rejectedReasons: [...preflight.reasons, minSizeMsg],
        };
      }

      finalSize = preflight.recommendedSize;
      finalReq = {
        ...initialReq,
        requestedSize: finalSize,
      };
      preflight = await this.riskEngine.evaluatePreflight(finalReq);
    }

    if (preflight.decision !== 'APPROVE') {
      return {
        approved: false,
        preflight,
        finalSize,
        command: null,
        rejectedReasons: preflight.reasons,
      };
    }

    const command = await this.riskEngine.submitDirectOrder(
      finalReq,
      intent.actor,
      baseIdempotency
    );

    return {
      approved: command.state !== 'REJECTED' && command.state !== 'RISK_REJECTED',
      preflight,
      finalSize,
      command,
      rejectedReasons: command.rejectReason ? [command.rejectReason] : [],
    };
  }
}
