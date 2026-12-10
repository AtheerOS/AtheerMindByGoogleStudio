import crypto from 'crypto';
import type { PersistedState } from './store.ts';
import type {
  BrokerEnvironment,
  LedgerTransactionRecord,
  LedgerTransactionType,
  PortfolioPerformanceSummary,
} from './types.ts';

const CASHFLOW_TYPES: ReadonlySet<LedgerTransactionType> = new Set(['DEPOSIT', 'WITHDRAWAL']);

export function getDateKeyInTimezone(isoTimestamp: string, timeZone = 'UTC'): string {
  const parsedMs = Date.parse(isoTimestamp);
  const date = Number.isFinite(parsedMs) ? new Date(parsedMs) : new Date();
  const tz = (timeZone || 'UTC').trim() || 'UTC';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function isExternalCashflowType(type: LedgerTransactionType): boolean {
  return CASHFLOW_TYPES.has(type);
}

export interface AppendLedgerTxInput {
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
  commission?: number;
  financing?: number;
  netAmount: number;
  currency?: string;
  executedAt?: string;
  source: LedgerTransactionRecord['source'];
  note: string;
}

export function appendLedgerTransaction(
  state: PersistedState,
  input: AppendLedgerTxInput
): { inserted: boolean; record: LedgerTransactionRecord } {
  if (!state.ledgerTransactions) {
    state.ledgerTransactions = [];
  }

  const existing = state.ledgerTransactions.find((t) => t.externalRef === input.externalRef);
  if (existing) {
    return { inserted: false, record: existing };
  }

  const record: LedgerTransactionRecord = {
    txId: `ltx-${crypto.randomBytes(5).toString('hex')}`,
    externalRef: input.externalRef,
    environment: input.environment,
    accountId: input.accountId,
    brokerEpic: input.brokerEpic,
    dealId: input.dealId,
    positionId: input.positionId,
    type: input.type,
    size: input.size,
    price: input.price,
    grossAmount: Number((input.grossAmount || 0).toFixed(2)),
    commission: Number(Math.max(0, input.commission || 0).toFixed(2)),
    financing: Number((input.financing || 0).toFixed(2)),
    netAmount: Number((input.netAmount || 0).toFixed(2)),
    currency: input.currency || 'USD',
    executedAt: input.executedAt || new Date().toISOString(),
    source: input.source,
    note: input.note,
  };

  state.ledgerTransactions.unshift(record);
  state.ledgerTransactions.sort(
    (a, b) => (Date.parse(b.executedAt) || 0) - (Date.parse(a.executedAt) || 0)
  );
  if (state.ledgerTransactions.length > 1500) {
    state.ledgerTransactions.length = 1500;
  }

  return { inserted: true, record };
}

/**
 * When authoritative Capital.com /history/transactions rows arrive for a dealId,
 * removes any earlier provisional inline OMS close/partial estimate for that same dealId
 * so closed trade P&L is never counted twice in ledger analytics.
 */
export function supersedeProvisionalDealLedger(
  state: PersistedState,
  environment: BrokerEnvironment,
  dealId: string
): boolean {
  if (!state.ledgerTransactions || !dealId) return false;
  const before = state.ledgerTransactions.length;
  state.ledgerTransactions = state.ledgerTransactions.filter(
    (t) =>
      !(
        t.environment === environment &&
        t.dealId === dealId &&
        (t.externalRef.startsWith('oms-close-') || t.externalRef.startsWith('oms-pclose-'))
      )
  );
  return state.ledgerTransactions.length !== before;
}

export function computeLedgerTradingPnlInWindow(
  state: PersistedState,
  environment: BrokerEnvironment,
  accountId: string,
  options?: { nowIso?: string }
): {
  todayDateKey: string;
  hasLedgerEntries: boolean;
  todayTradingPnl: number;
  weeklyTradingPnl: number;
} {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const tz = state.preferences?.timezone || 'UTC';
  const todayDateKey = getDateKeyInTimezone(nowIso, tz);
  const nowMs = Date.parse(nowIso) || Date.now();
  const weekCutoffMs = nowMs - 7 * 86_400_000;

  const envAcc = state.accounts.find((a) => a.environment === environment);
  const hasMultiSubs = (envAcc?.subAccounts?.length ?? 0) > 1;

  const txs = (state.ledgerTransactions ?? []).filter(
    (t) =>
      t.environment === environment &&
      !isExternalCashflowType(t.type) &&
      (!hasMultiSubs || t.accountId === accountId)
  );

  if (txs.length === 0) {
    return {
      todayDateKey,
      hasLedgerEntries: false,
      todayTradingPnl: 0,
      weeklyTradingPnl: 0,
    };
  }

  let todayTradingPnl = 0;
  let weeklyTradingPnl = 0;
  for (const tx of txs) {
    if (getDateKeyInTimezone(tx.executedAt, tz) === todayDateKey) {
      todayTradingPnl += tx.netAmount;
    }
    const txMs = Date.parse(tx.executedAt);
    if (Number.isFinite(txMs) && txMs >= weekCutoffMs) {
      weeklyTradingPnl += tx.netAmount;
    }
  }

  return {
    todayDateKey,
    hasLedgerEntries: true,
    todayTradingPnl: Number(todayTradingPnl.toFixed(2)),
    weeklyTradingPnl: Number(weeklyTradingPnl.toFixed(2)),
  };
}

export function computePortfolioPerformanceSummary(
  state: PersistedState,
  environment: BrokerEnvironment,
  nowIso = new Date().toISOString()
): PortfolioPerformanceSummary {
  const acc = state.accounts.find((a) => a.environment === environment);
  const accountId = acc?.accountId ?? `${environment.toLowerCase()}-unconnected`;
  const tz = state.preferences?.timezone || 'UTC';
  const todayDateKey = getDateKeyInTimezone(nowIso, tz);
  const hasMultiSubs = (acc?.subAccounts?.length ?? 0) > 1;

  const accountTxs = (state.ledgerTransactions ?? []).filter(
    (t) =>
      t.environment === environment &&
      (!hasMultiSubs || t.accountId === accountId)
  );

  let realizedPnlToday = 0;
  let realizedTradingPnlTotal = 0;
  let grossTradingPnlTotal = 0;
  let totalCommissions = 0;
  let totalFinancing = 0;
  let depositsTotal = 0;
  let withdrawalsTotal = 0;
  let closedTradeCount = 0;
  let partialCloseCount = 0;
  let winningClosedCount = 0;

  for (const tx of accountTxs) {
    totalCommissions += Math.max(0, tx.commission || 0);
    if (tx.type === 'DEPOSIT') {
      depositsTotal += Math.abs(tx.netAmount);
      continue;
    }
    if (tx.type === 'WITHDRAWAL') {
      withdrawalsTotal += Math.abs(tx.netAmount);
      continue;
    }

    realizedTradingPnlTotal += tx.netAmount;
    grossTradingPnlTotal += tx.grossAmount;
    totalFinancing += tx.financing || 0;

    if (getDateKeyInTimezone(tx.executedAt, tz) === todayDateKey) {
      realizedPnlToday += tx.netAmount;
    }
    if (tx.type === 'TRADE_CLOSE') {
      closedTradeCount++;
      if (tx.netAmount > 0) winningClosedCount++;
    } else if (tx.type === 'PARTIAL_CLOSE') {
      partialCloseCount++;
    }
  }

  // Fallback to position history only when no TRADE_CLOSE rows exist in ledger yet
  if (closedTradeCount === 0) {
    const legacyClosed = state.positions.filter(
      (p) =>
        p.environment === environment &&
        p.status === 'CLOSED' &&
        (!hasMultiSubs || p.accountId === accountId)
    );
    closedTradeCount = legacyClosed.length;
    winningClosedCount = legacyClosed.filter((p) => (p.realizedPnl ?? 0) > 0).length;
  }

  const netExternalCashflow = depositsTotal - withdrawalsTotal;
  const currentBalance = acc?.balance ?? 0;
  const unrealizedPnl = acc?.unrealizedPnl ?? 0;
  const currentEquity = acc?.equity ?? currentBalance + unrealizedPnl;

  // Chronological Time-Weighted Return (TWR) & Modified Dietz Return excluding external cashflows
  const chronological = [...accountTxs].sort(
    (a, b) => (Date.parse(a.executedAt) || 0) - (Date.parse(b.executedAt) || 0)
  );
  const impliedStartBalance = Number(
    (currentBalance - realizedTradingPnlTotal - netExternalCashflow).toFixed(2)
  );

  let twrReturnPct = 0;
  let modifiedDietzReturnPct = 0;

  let startCapital = impliedStartBalance;
  let startMs =
    chronological.length > 0
      ? Date.parse(chronological[0].executedAt) || Date.parse(nowIso) - 86_400_000
      : Date.parse(nowIso) - 86_400_000;
  let eventsForReturn = chronological;

  if (startCapital <= 0.01 && chronological.length > 0) {
    const firstDepositIdx = chronological.findIndex((t) => t.type === 'DEPOSIT');
    if (firstDepositIdx >= 0) {
      const preFundingNet = chronological
        .slice(0, firstDepositIdx)
        .reduce((s, t) => s + t.netAmount, 0);
      startCapital = Math.max(0, chronological[firstDepositIdx].netAmount + preFundingNet);
      startMs = Date.parse(chronological[firstDepositIdx].executedAt) || startMs;
      eventsForReturn = chronological.slice(firstDepositIdx + 1);
    }
  }

  if (startCapital > 0) {
    let runningBalance = startCapital;
    let subPeriodStartCapital = startCapital;
    let twrFactor = 1;

    const endMs = Math.max(startMs + 1, Date.parse(nowIso) || Date.now());
    const periodSpanMs = Math.max(1, endMs - startMs);
    let weightedCashflowSum = 0;
    let subsequentExternalCf = 0;

    for (const tx of eventsForReturn) {
      if (isExternalCashflowType(tx.type)) {
        const preCfValue = runningBalance;
        if (subPeriodStartCapital > 0) {
          const subRet = (preCfValue - subPeriodStartCapital) / subPeriodStartCapital;
          twrFactor *= Math.max(0, 1 + subRet);
        }
        runningBalance += tx.netAmount;
        subPeriodStartCapital = Math.max(0, preCfValue + tx.netAmount);

        const txMs = Math.min(endMs, Math.max(startMs, Date.parse(tx.executedAt) || endMs));
        const weight = (endMs - txMs) / periodSpanMs;
        weightedCashflowSum += weight * tx.netAmount;
        subsequentExternalCf += tx.netAmount;
      } else {
        runningBalance += tx.netAmount;
      }
    }

    // Final period ending at live mark-to-market equity
    const finalEquity =
      currentEquity > 0 || unrealizedPnl !== 0 ? currentEquity : runningBalance;
    if (subPeriodStartCapital > 0) {
      const finalRet = (finalEquity - subPeriodStartCapital) / subPeriodStartCapital;
      twrFactor *= Math.max(0, 1 + finalRet);
    }
    twrReturnPct = Number(((twrFactor - 1) * 100).toFixed(2));

    const dietzDenominator = startCapital + weightedCashflowSum;
    const totalTradingGain = finalEquity - startCapital - subsequentExternalCf;
    if (dietzDenominator > 0) {
      modifiedDietzReturnPct = Number(((totalTradingGain / dietzDenominator) * 100).toFixed(2));
    }
  }

  const effectiveTodayPnl =
    accountTxs.some((t) => !isExternalCashflowType(t.type))
      ? Number(realizedPnlToday.toFixed(2))
      : Number((acc?.realizedPnlToday ?? 0).toFixed(2));

  return {
    environment,
    accountId,
    timezone: tz,
    todayDateKey,
    realizedPnlToday: effectiveTodayPnl,
    realizedTradingPnlTotal: Number(realizedTradingPnlTotal.toFixed(2)),
    grossTradingPnlTotal: Number(grossTradingPnlTotal.toFixed(2)),
    totalCommissions: Number(totalCommissions.toFixed(2)),
    totalFinancing: Number(totalFinancing.toFixed(2)),
    depositsTotal: Number(depositsTotal.toFixed(2)),
    withdrawalsTotal: Number(withdrawalsTotal.toFixed(2)),
    netExternalCashflow: Number(netExternalCashflow.toFixed(2)),
    twrReturnPct,
    modifiedDietzReturnPct,
    unrealizedPnl: Number(unrealizedPnl.toFixed(2)),
    closedTradeCount,
    partialCloseCount,
    winRatePct:
      closedTradeCount > 0 ? Number(((winningClosedCount / closedTradeCount) * 100).toFixed(1)) : 0,
    dataCoverageNote:
      accountTxs.length > 0
        ? `Computed from ${accountTxs.length} ledger event(s) in ${tz}; deposits & withdrawals excluded from trading P&L.`
        : `No ledger events recorded yet for ${environment}; returns exclude external cashflows once synced.`,
  };
}
