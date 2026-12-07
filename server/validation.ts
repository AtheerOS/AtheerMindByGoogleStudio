import type { Request, Response } from 'express';
import { z } from 'zod';

const environmentSchema = z.enum(['PAPER', 'DEMO', 'LIVE']);
const brokerCredentialsEnvSchema = z.enum(['DEMO', 'LIVE']);
const orderDirectionSchema = z.enum(['BUY', 'SELL']);
const orderTypeSchema = z.enum(['MARKET', 'LIMIT', 'STOP']);
const executionOriginSchema = z.enum(['MANUAL', 'STRATEGY', 'ATIE_AUTONOMOUS', 'AI_AGENT']);
const resolutionSchema = z.enum(['MINUTE', 'MINUTE_5', 'MINUTE_15', 'HOUR', 'HOUR_4', 'DAY']);
const assetClassSchema = z.enum([
  'CURRENCY',
  'COMMODITY',
  'INDEX',
  'EQUITY',
  'ETF',
  'CRYPTO',
  'BOND',
  'INTEREST_RATE',
]);

export const authPasscodeSchema = z.object({
  passcode: z.string().min(6, 'Passcode must be at least 6 characters').max(128),
});

export const vaultCredentialsSchema = z.object({
  environment: brokerCredentialsEnvSchema,
  label: z.string().max(80).optional(),
  apiKey: z.string().trim().min(4, 'API key is required').max(256),
  identifier: z.string().trim().min(2, 'Identifier is required').max(128),
  password: z.string().min(4, 'Password is required').max(256),
});

export const environmentSwitchSchema = z.object({
  environment: environmentSchema,
  armLive: z.boolean().optional(),
  confirmPhrase: z.string().max(64).optional(),
});

export const riskPreflightSchema = z.object({
  environment: environmentSchema,
  accountId: z.string().trim().min(1),
  instrumentId: z.string().trim().min(1),
  origin: executionOriginSchema.default('MANUAL'),
  strategyId: z.string().trim().optional(),
  direction: orderDirectionSchema,
  orderType: orderTypeSchema,
  requestedSize: z.number().finite().positive('requestedSize must be greater than 0'),
  limitOrStopPrice: z.number().finite().positive().optional(),
  stopLoss: z.number().finite().positive().optional(),
  takeProfit: z.number().finite().positive().optional(),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

export const submitOrderSchema = riskPreflightSchema;

export const amendPositionSchema = z.object({
  stopLoss: z.number().finite().positive().nullable(),
  takeProfit: z.number().finite().positive().nullable(),
});

export const partialCloseSchema = z.object({
  closeFraction: z.number().finite().min(0.05).max(1).optional(),
  closeSize: z.number().finite().positive().optional(),
  allowFullFallback: z.boolean().optional(),
});

export const activePositionActionSchema = z.object({
  action: z.enum(['TRAIL_STOP', 'PARTIAL_CLOSE', 'TAKE_PROFIT_NOW', 'EXIT_FLAT']),
});

export const authorizationScopeSchema = z.object({
  enabledEnvironments: z.array(environmentSchema).min(1),
  authorizedAccountIds: z.array(z.string().trim().min(1)).default([]),
  allowedAssetClasses: z.array(assetClassSchema).min(1),
  allowedEpics: z.array(z.string().trim().min(1)).default([]),
  allowManualTrading: z.boolean(),
  allowAutomatedTrading: z.boolean(),
  allowAiAutonomousExecution: z.boolean(),
  allowedOrderTypes: z.array(orderTypeSchema).min(1),
  allowPositionManagement: z.boolean(),
  allowStopLossTakeProfitAdjustments: z.boolean(),
  allowOrderModificationCancellation: z.boolean(),
  maxOrderQuantity: z.number().finite().positive().max(100_000),
  maxDailyTrades: z.number().int().positive().max(5_000),
  revocationPolicy: z.enum([
    'BLOCK_NEW_AND_KEEP_EXISTING',
    'BLOCK_NEW_AND_CANCEL_PENDING',
    'HALT_ALL',
  ]),
});

export const authorizationAcceptSchema = z.object({
  ownerIdentity: z.string().trim().min(2).max(120),
  legalDisclosuresAcknowledged: z.literal(true),
  scope: authorizationScopeSchema.optional(),
});

export const authorizationSuspendRevokeSchema = z.object({
  reason: z.string().trim().min(3).max(240).optional(),
  revocationPolicy: z
    .enum(['BLOCK_NEW_AND_KEEP_EXISTING', 'BLOCK_NEW_AND_CANCEL_PENDING', 'HALT_ALL'])
    .optional(),
});

export const strategyToggleSchema = z.object({
  environment: environmentSchema,
});

export const strategyLifecycleTransitionSchema = z.object({
  targetStage: z.enum([
    'RESEARCH',
    'BACKTESTED',
    'DEMO_QUALIFIED',
    'LIVE_QUALIFIED',
    'ACTIVE',
    'SUSPENDED',
    'REJECTED',
    'RETIRED',
  ]),
  reason: z.string().trim().min(3).max(240),
  approveLiveByOwner: z.boolean().optional(),
});

export const backtestRunSchema = z.object({
  strategyId: z.string().trim().min(1),
  epic: z.string().trim().min(1),
  resolution: resolutionSchema.default('MINUTE_15'),
  initialCapital: z.number().finite().positive().max(100_000_000).optional(),
  riskPerTradePct: z.number().finite().min(0.05).max(25).optional(),
});

export const atieAnalyzeSchema = z.object({
  epic: z.string().trim().min(1).optional(),
  resolution: resolutionSchema.optional(),
});

export const aiProposeOrderSchema = z.object({
  epic: z.string().trim().min(1),
  direction: orderDirectionSchema,
  size: z.number().finite().positive().optional(),
  stopLoss: z.number().finite().positive().optional(),
  takeProfit: z.number().finite().positive().optional(),
  executeImmediately: z.boolean().optional(),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

export const positionSupervisionConfigSchema = z.object({
  enabled: z.boolean().optional(),
  autoAdjustProtection: z.boolean().optional(),
  breakevenTriggerR: z.number().finite().min(0.3).max(5).optional(),
  trailingTriggerR: z.number().finite().min(0.5).max(10).optional(),
  trailingDistanceR: z.number().finite().min(0.2).max(5).optional(),
  maxSpreadToAtrWarningPct: z.number().finite().min(5).max(80).optional(),
  volatilitySpikeMultiplier: z.number().finite().min(1.1).max(6).optional(),
});

export const emergencyActionSchema = z.object({
  action: z.enum([
    'SUSPEND_ALL',
    'RESUME_ALL',
    'CANCEL_WORKING_ORDERS',
    'CLOSE_ALL_POSITIONS',
    'TOGGLE_EPIC_BLOCK',
    'TOGGLE_STRATEGY_BLOCK',
  ]),
  epic: z.string().trim().optional(),
  strategyId: z.string().trim().optional(),
  reason: z.string().trim().max(240).optional(),
});

export function parseRequestBody<T>(
  schema: z.ZodType<T>,
  req: Request,
  res: Response
): T | null {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const pathLabel = firstIssue?.path?.length ? `${firstIssue.path.join('.')}: ` : '';
    res.status(400).json({
      error: `${pathLabel}${firstIssue?.message ?? 'Invalid request payload'}`,
      code: 'VALIDATION_ERROR',
    });
    return null;
  }
  return parsed.data;
}
