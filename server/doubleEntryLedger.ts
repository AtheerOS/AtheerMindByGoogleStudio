import crypto from 'crypto';
import { calculatePipsBetweenPrices } from './smcDetector.ts';
import type { PersistedState } from './store.ts';
import type {
  BrokerEnvironment,
  ConflictAdjudicationResult,
  ConflictResolutionPolicy,
  DoubleEntryAccountCode,
  ExecutionOrigin,
  GlJournalBatch,
  GlJournalEntry,
  OrderDirection,
  SuppressedThesis,
  TradeDossier,
  TrialBalanceRow,
} from './types.ts';

export const GL_SCALE = 100_000_000; // 10^8 fixed-point integer precision

export const CHART_OF_ACCOUNTS: Record<DoubleEntryAccountCode, string> = {
  '1010': 'Cash & Settled Equity',
  '1020': 'Encumbered Initial Margin',
  '1030': 'Unrealized Mark-to-Market PnL',
  '3010': 'Owner Capital & Demo Top-Up',
  '4010': 'Realized Trading Gains',
  '5010': 'Realized Trading Losses',
  '5020': 'Overnight Swap & Financing',
  '5030': 'Spread & Commission Costs',
};

export function toScaled(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * GL_SCALE);
}

export function fromScaled(scaled: number): number {
  if (!Number.isFinite(scaled)) return 0;
  return Number((scaled / GL_SCALE).toFixed(8));
}

export interface JournalLineInput {
  accountCode: DoubleEntryAccountCode;
  debitScaled: number;
  creditScaled: number;
  currency?: string;
  memo: string;
}

export function postJournalBatch(
  state: PersistedState,
  params: {
    externalRef: string;
    environment: BrokerEnvironment;
    accountId: string;
    eventType: GlJournalBatch['eventType'];
    dealId?: string;
    positionId?: string;
    brokerEpic?: string;
    note: string;
    lines: JournalLineInput[];
  }
): GlJournalBatch {
  if (!state.glBatches) state.glBatches = [];

  const existing = state.glBatches.find((b) => b.externalRef === params.externalRef);
  if (existing) return existing;

  const batchId = `glb-${crypto.randomBytes(5).toString('hex')}`;
  let totalDebitScaled = 0;
  let totalCreditScaled = 0;

  const entries: GlJournalEntry[] = params.lines
    .filter((l) => l.debitScaled > 0 || l.creditScaled > 0)
    .map((line, idx) => {
      const debitScaled = Math.round(line.debitScaled);
      const creditScaled = Math.round(line.creditScaled);
      if (debitScaled < 0 || creditScaled < 0) {
        throw new Error(`Negative journal amount rejected on account ${line.accountCode}`);
      }
      totalDebitScaled += debitScaled;
      totalCreditScaled += creditScaled;
      return {
        entryId: `${batchId}-e${idx + 1}`,
        batchId,
        accountCode: line.accountCode,
        accountName: CHART_OF_ACCOUNTS[line.accountCode],
        debitScaled,
        creditScaled,
        currency: line.currency ?? 'USD',
        memo: line.memo,
      };
    });

  if (totalDebitScaled !== totalCreditScaled) {
    throw new Error(
      `Double-Entry invariant violation in ${params.eventType}: debits (${totalDebitScaled}) != credits (${totalCreditScaled})`
    );
  }

  const batch: GlJournalBatch = {
    batchId,
    externalRef: params.externalRef,
    environment: params.environment,
    accountId: params.accountId,
    eventType: params.eventType,
    dealId: params.dealId,
    positionId: params.positionId,
    brokerEpic: params.brokerEpic,
    totalDebitScaled,
    totalCreditScaled,
    isBalanced: totalDebitScaled === totalCreditScaled,
    entries,
    createdAt: new Date().toISOString(),
    note: params.note,
  };

  state.glBatches.unshift(batch);
  if (state.glBatches.length > 500) {
    state.glBatches.length = 500;
  }
  return batch;
}

export function postDemoTopUpBatch(
  state: PersistedState,
  params: {
    accountId: string;
    environment: BrokerEnvironment;
    amountUsd: number;
    currency?: string;
    actor: string;
    externalRef?: string;
  }
): GlJournalBatch {
  const scaled = Math.max(0, toScaled(params.amountUsd));
  if (scaled <= 0) {
    throw new Error('Top-up amount must be greater than zero.');
  }
  return postJournalBatch(state, {
    externalRef: params.externalRef ?? `topup-${params.accountId}-${Date.now()}`,
    environment: params.environment,
    accountId: params.accountId,
    eventType: 'DEMO_TOPUP',
    note: `${params.environment} Demo Capital Top-Up ($${params.amountUsd.toFixed(2)}) by ${params.actor}`,
    lines: [
      {
        accountCode: '1010',
        debitScaled: scaled,
        creditScaled: 0,
        currency: params.currency ?? 'USD',
        memo: `Cash top-up credited by ${params.actor}`,
      },
      {
        accountCode: '3010',
        debitScaled: 0,
        creditScaled: scaled,
        currency: params.currency ?? 'USD',
        memo: `Owner capital / Demo replenishment`,
      },
    ],
  });
}

export function postOpenMarginEncumbranceBatch(
  state: PersistedState,
  params: {
    environment: BrokerEnvironment;
    accountId: string;
    dealId: string;
    positionId: string;
    brokerEpic: string;
    marginUsd: number;
    commissionUsd?: number;
    currency?: string;
  }
): GlJournalBatch | null {
  const marginScaled = Math.max(0, toScaled(params.marginUsd));
  const commScaled = Math.max(0, toScaled(params.commissionUsd ?? 0));
  if (marginScaled === 0 && commScaled === 0) return null;

  const lines: JournalLineInput[] = [];
  if (marginScaled > 0) {
    lines.push(
      {
        accountCode: '1020',
        debitScaled: marginScaled,
        creditScaled: 0,
        currency: params.currency,
        memo: `Encumber initial margin for ${params.brokerEpic} (${params.dealId})`,
      },
      {
        accountCode: '1010',
        debitScaled: 0,
        creditScaled: marginScaled,
        currency: params.currency,
        memo: `Cash encumbered for open margin (${params.dealId})`,
      }
    );
  }
  if (commScaled > 0) {
    lines.push(
      {
        accountCode: '5030',
        debitScaled: commScaled,
        creditScaled: 0,
        currency: params.currency,
        memo: `Entry spread/commission fee (${params.brokerEpic})`,
      },
      {
        accountCode: '1010',
        debitScaled: 0,
        creditScaled: commScaled,
        currency: params.currency,
        memo: `Cash debited for entry commission (${params.dealId})`,
      }
    );
  }

  return postJournalBatch(state, {
    externalRef: `open-${params.positionId}`,
    environment: params.environment,
    accountId: params.accountId,
    eventType: 'OPEN_MARGIN_ENCUMBRANCE',
    dealId: params.dealId,
    positionId: params.positionId,
    brokerEpic: params.brokerEpic,
    note: `Margin encumbrance on open ${params.brokerEpic} (${params.dealId})`,
    lines,
  });
}

export function postCloseSettlementBatch(
  state: PersistedState,
  params: {
    environment: BrokerEnvironment;
    accountId: string;
    dealId: string;
    positionId: string;
    brokerEpic: string;
    releasedMarginUsd: number;
    realizedPnlUsd: number;
    swapUsd?: number;
    commissionUsd?: number;
    currency?: string;
    isPartial?: boolean;
    externalRefSuffix?: string;
  }
): GlJournalBatch | null {
  const marginScaled = Math.max(0, toScaled(params.releasedMarginUsd));
  const pnlScaled = toScaled(params.realizedPnlUsd);
  const swapScaled = toScaled(params.swapUsd ?? 0);
  const commScaled = Math.max(0, toScaled(params.commissionUsd ?? 0));

  const lines: JournalLineInput[] = [];
  if (marginScaled > 0) {
    lines.push(
      {
        accountCode: '1010',
        debitScaled: marginScaled,
        creditScaled: 0,
        currency: params.currency,
        memo: `Release margin back to cash (${params.brokerEpic})`,
      },
      {
        accountCode: '1020',
        debitScaled: 0,
        creditScaled: marginScaled,
        currency: params.currency,
        memo: `Clear encumbered margin (${params.dealId})`,
      }
    );
  }

  if (pnlScaled > 0) {
    lines.push(
      {
        accountCode: '1010',
        debitScaled: pnlScaled,
        creditScaled: 0,
        currency: params.currency,
        memo: `Realized gain settled to cash (${params.brokerEpic})`,
      },
      {
        accountCode: '4010',
        debitScaled: 0,
        creditScaled: pnlScaled,
        currency: params.currency,
        memo: `Realized gain recognized (${params.dealId})`,
      }
    );
  } else if (pnlScaled < 0) {
    const absLoss = Math.abs(pnlScaled);
    lines.push(
      {
        accountCode: '5010',
        debitScaled: absLoss,
        creditScaled: 0,
        currency: params.currency,
        memo: `Realized trading loss recognized (${params.brokerEpic})`,
      },
      {
        accountCode: '1010',
        debitScaled: 0,
        creditScaled: absLoss,
        currency: params.currency,
        memo: `Cash settled for realized loss (${params.dealId})`,
      }
    );
  }

  if (swapScaled > 0) {
    lines.push(
      {
        accountCode: '5020',
        debitScaled: swapScaled,
        creditScaled: 0,
        currency: params.currency,
        memo: `Overnight swap debit (${params.brokerEpic})`,
      },
      {
        accountCode: '1010',
        debitScaled: 0,
        creditScaled: swapScaled,
        currency: params.currency,
        memo: `Cash settled for overnight swap`,
      }
    );
  } else if (swapScaled < 0) {
    const swapCredit = Math.abs(swapScaled);
    lines.push(
      {
        accountCode: '1010',
        debitScaled: swapCredit,
        creditScaled: 0,
        currency: params.currency,
        memo: `Overnight swap credit (${params.brokerEpic})`,
      },
      {
        accountCode: '5020',
        debitScaled: 0,
        creditScaled: swapCredit,
        currency: params.currency,
        memo: `Overnight swap credit offset`,
      }
    );
  }

  if (commScaled > 0) {
    lines.push(
      {
        accountCode: '5030',
        debitScaled: commScaled,
        creditScaled: 0,
        currency: params.currency,
        memo: `Exit commission / spread cost (${params.brokerEpic})`,
      },
      {
        accountCode: '1010',
        debitScaled: 0,
        creditScaled: commScaled,
        currency: params.currency,
        memo: `Cash debited for exit cost`,
      }
    );
  }

  if (lines.length === 0) return null;

  return postJournalBatch(state, {
    externalRef: `${params.isPartial ? 'pclose' : 'close'}-${params.positionId}-${
      params.externalRefSuffix ?? Date.now()
    }`,
    environment: params.environment,
    accountId: params.accountId,
    eventType: params.isPartial ? 'PARTIAL_CLOSE_SETTLEMENT' : 'CLOSE_REALIZED_SETTLEMENT',
    dealId: params.dealId,
    positionId: params.positionId,
    brokerEpic: params.brokerEpic,
    note: `${params.isPartial ? 'Partial close' : 'Full close'} settlement for ${
      params.brokerEpic
    } (${params.dealId})`,
    lines,
  });
}

export function computeTrialBalance(batches: GlJournalBatch[] = []): TrialBalanceRow[] {
  const totals = new Map<DoubleEntryAccountCode, { debit: number; credit: number }>();
  for (const code of Object.keys(CHART_OF_ACCOUNTS) as DoubleEntryAccountCode[]) {
    totals.set(code, { debit: 0, credit: 0 });
  }

  for (const batch of batches) {
    for (const entry of batch.entries) {
      const row = totals.get(entry.accountCode);
      if (row) {
        row.debit += entry.debitScaled;
        row.credit += entry.creditScaled;
      }
    }
  }

  return (Object.keys(CHART_OF_ACCOUNTS) as DoubleEntryAccountCode[]).map((code) => {
    const t = totals.get(code)!;
    return {
      accountCode: code,
      accountName: CHART_OF_ACCOUNTS[code],
      debitTotal: fromScaled(t.debit),
      creditTotal: fromScaled(t.credit),
      netBalance: fromScaled(t.debit - t.credit),
    };
  });
}

export function verifyLedgerIntegrity(batches: GlJournalBatch[] = []): {
  balanced: boolean;
  totalDebitScaled: number;
  totalCreditScaled: number;
  unbalancedBatchIds: string[];
} {
  let totalDebitScaled = 0;
  let totalCreditScaled = 0;
  const unbalancedBatchIds: string[] = [];

  for (const b of batches) {
    let bDebit = 0;
    let bCredit = 0;
    for (const e of b.entries) {
      bDebit += e.debitScaled;
      bCredit += e.creditScaled;
    }
    totalDebitScaled += bDebit;
    totalCreditScaled += bCredit;
    if (bDebit !== bCredit || bDebit !== b.totalDebitScaled || bCredit !== b.totalCreditScaled) {
      unbalancedBatchIds.push(b.batchId);
    }
  }

  return {
    balanced: totalDebitScaled === totalCreditScaled && unbalancedBatchIds.length === 0,
    totalDebitScaled,
    totalCreditScaled,
    unbalancedBatchIds,
  };
}

export function createTradeDossier(
  state: PersistedState,
  params: {
    positionId: string;
    dealId: string;
    environment: BrokerEnvironment;
    accountId: string;
    brokerEpic: string;
    direction: OrderDirection;
    origin: ExecutionOrigin;
    skillId: string;
    conflictPolicy?: ConflictResolutionPolicy;
    sizeMultiplier?: number;
    requestedSize: number;
    executedPrice: number;
    stopLoss: number | null;
    takeProfit: number | null;
    slippagePips?: number;
    entrySpreadPips?: number;
    entryRationale: string;
    adjudicationSnapshot?: ConflictAdjudicationResult | null;
    suppressedTheses?: SuppressedThesis[];
    riskChecksSummary?: Array<{ name: string; status: 'PASS' | 'WARN' | 'FAIL'; detail: string }>;
  }
): TradeDossier {
  if (!state.tradeDossiers) state.tradeDossiers = [];
  const dossier: TradeDossier = {
    dossierId: `dos-${crypto.randomBytes(5).toString('hex')}`,
    positionId: params.positionId,
    dealId: params.dealId,
    environment: params.environment,
    accountId: params.accountId,
    brokerEpic: params.brokerEpic,
    direction: params.direction,
    origin: params.origin,
    skillId: params.skillId,
    conflictPolicy: params.conflictPolicy ?? 'DOMINANT_CONVICTION_SIZE_HAIRCUT',
    sizeMultiplier: params.sizeMultiplier ?? 1,
    requestedSize: params.requestedSize,
    executedPrice: params.executedPrice,
    stopLoss: params.stopLoss,
    takeProfit: params.takeProfit,
    maeScaled: 0,
    mfeScaled: 0,
    maxFavorablePips: 0,
    maxAdversePips: 0,
    slippagePips: Number((params.slippagePips ?? 0).toFixed(2)),
    entrySpreadPips: Number((params.entrySpreadPips ?? 0).toFixed(2)),
    realizedPnlScaled: 0,
    realizedPips: 0,
    status: 'OPEN',
    entryRationale: params.entryRationale,
    adjudicationSnapshot: params.adjudicationSnapshot ?? null,
    suppressedTheses: params.suppressedTheses ?? params.adjudicationSnapshot?.suppressedTheses ?? [],
    riskChecksSummary: params.riskChecksSummary ?? [],
    supervisionTimeline: [
      {
        timestamp: new Date().toISOString(),
        action: 'OPENED',
        detail: `${params.direction} ${params.requestedSize} ${params.brokerEpic} @ ${params.executedPrice}`,
      },
    ],
    openedAt: new Date().toISOString(),
    closedAt: null,
  };

  state.tradeDossiers.unshift(dossier);
  if (state.tradeDossiers.length > 300) {
    state.tradeDossiers.length = 300;
  }
  return dossier;
}

export function updateDossierExcursion(
  state: PersistedState,
  params: {
    positionId: string;
    brokerEpic: string;
    direction: OrderDirection;
    entryPrice: number;
    currentPrice: number;
    unrealizedPnlUsd: number;
  }
): void {
  const dossier = state.tradeDossiers?.find(
    (d) => d.positionId === params.positionId && d.status === 'OPEN'
  );
  if (!dossier) return;

  const pnlScaled = toScaled(params.unrealizedPnlUsd);
  if (pnlScaled > dossier.mfeScaled) {
    dossier.mfeScaled = pnlScaled;
  }
  if (pnlScaled < dossier.maeScaled) {
    dossier.maeScaled = pnlScaled;
  }

  const pips = calculatePipsBetweenPrices(
    params.brokerEpic,
    params.entryPrice,
    params.currentPrice,
    params.direction
  );
  if (pips > dossier.maxFavorablePips) {
    dossier.maxFavorablePips = Number(pips.toFixed(1));
  }
  if (pips < dossier.maxAdversePips) {
    dossier.maxAdversePips = Number(pips.toFixed(1));
  }
}

export function appendDossierSupervisionEvent(
  state: PersistedState,
  params: { positionId: string; action: string; detail: string }
): void {
  const dossier = state.tradeDossiers?.find((d) => d.positionId === params.positionId);
  if (!dossier) return;
  dossier.supervisionTimeline.push({
    timestamp: new Date().toISOString(),
    action: params.action,
    detail: params.detail,
  });
  if (dossier.supervisionTimeline.length > 60) {
    dossier.supervisionTimeline.shift();
  }
}

export function closeTradeDossier(
  state: PersistedState,
  params: {
    positionId: string;
    realizedPnlUsd: number;
    realizedPips: number;
    closeReason: string;
  }
): void {
  const dossier = state.tradeDossiers?.find((d) => d.positionId === params.positionId);
  if (!dossier) return;
  dossier.status = 'CLOSED';
  dossier.realizedPnlScaled = toScaled(params.realizedPnlUsd);
  dossier.realizedPips = Number(params.realizedPips.toFixed(1));
  dossier.closedAt = new Date().toISOString();
  dossier.supervisionTimeline.push({
    timestamp: dossier.closedAt,
    action: 'CLOSED',
    detail: `${params.closeReason} · Realized $${params.realizedPnlUsd.toFixed(2)} (${
      params.realizedPips >= 0 ? '+' : ''
    }${params.realizedPips.toFixed(1)} Pips)`,
  });
}
