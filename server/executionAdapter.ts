import type {
  BrokerEnvironment,
  BrokerSubAccount,
  Instrument,
  MarketQuote,
  OrderCommand,
  OrderDirection,
  OrderType,
  Position,
} from './types.ts';

export interface ExecutionOrderPayload {
  epic: string;
  direction: OrderDirection;
  size: number;
  orderType: OrderType;
  level?: number;
  stopLevel?: number | null;
  profitLevel?: number | null;
}

export interface ExecutionConfirmResult {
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

/**
 * Broker-agnostic execution adapter contract implemented by both
 * CapitalComAdapter (DEMO / LIVE) and PaperExecutionAdapter (PAPER).
 */
export interface IExecutionAdapter {
  hasActiveSession(environment: BrokerEnvironment): boolean;
  fetchAccounts(environment: BrokerEnvironment): Promise<BrokerSubAccount[]>;
  fetchPositions(
    environment: BrokerEnvironment,
    accountId?: string
  ): Promise<{ positions: Position[]; quotes: MarketQuote[] }>;
  fetchWorkingOrders(
    environment: BrokerEnvironment,
    accountId?: string
  ): Promise<{ orders: OrderCommand[]; quotes: MarketQuote[] }>;
  fetchMarketDetail(
    environment: BrokerEnvironment,
    epic: string
  ): Promise<{ instrument: Instrument; quote: MarketQuote | null }>;
  submitOrder(
    environment: BrokerEnvironment,
    payload: ExecutionOrderPayload,
    accountId?: string
  ): Promise<{ dealReference: string }>;
  getConfirmation(
    environment: BrokerEnvironment,
    dealReference: string,
    maxAttempts?: number
  ): Promise<ExecutionConfirmResult>;
  closePosition(
    environment: BrokerEnvironment,
    dealId: string,
    accountId?: string
  ): Promise<{ dealReference?: string }>;
  partialClosePosition?(
    environment: BrokerEnvironment,
    dealId: string,
    closeSize: number,
    accountId?: string
  ): Promise<{ dealReference?: string; remainingSize: number; closedFull: boolean }>;
  amendPosition(
    environment: BrokerEnvironment,
    dealId: string,
    stopLevel: number | null,
    profitLevel: number | null,
    accountId?: string
  ): Promise<{ dealReference?: string } | void>;
  cancelWorkingOrder(
    environment: BrokerEnvironment,
    dealId: string,
    accountId?: string
  ): Promise<{ dealReference?: string } | void>;
}
