import type { Prisma } from '@prisma/client';
import { prisma } from '../database';
import { getCurrentTenantKey, getMeteringContext } from '../tenant/als-context';
import type { BillableResourceClass } from '../../../shared/billing-contract';

export interface GatewayUsageInput {
  tenantKey?: string;
  actorId?: string;
  provider?: string;
  model?: string;
  operation: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
  durationMs?: number;
  outcome?: string;
  correlationId?: string;
  idempotencyKey?: string;
  metadata?: Record<string, unknown>;
}

export interface NonAiUsageInput {
  tenantKey?: string;
  actorId?: string;
  resourceClass: BillableResourceClass;
  quantity: number;
  unit: string;
  period?: string;
  correlationId?: string;
  idempotencyKey?: string;
  metadata?: Record<string, unknown>;
}

const METADATA_ALLOWLIST = new Set([
  'provider',
  'model',
  'operation',
  'resourceClass',
  'quantity',
  'unit',
  'period',
  'outcome',
]);

function sanitizeMetadata(metadata?: Record<string, unknown>): Prisma.InputJsonObject | undefined {
  if (!metadata) return undefined;
  const sanitized: Record<string, Prisma.InputJsonValue> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (METADATA_ALLOWLIST.has(key)) {
      sanitized[key] = value as Prisma.InputJsonValue;
    }
  }
  return Object.keys(sanitized).length > 0 ? (sanitized as Prisma.InputJsonObject) : undefined;
}

function getPeriod(): string {
  return new Date().toISOString().slice(0, 7); // YYYY-MM
}

export async function recordGatewayUsage(input: GatewayUsageInput): Promise<void> {
  try {
    const tenantKey = input.tenantKey ?? getCurrentTenantKey() ?? 'anonymous';
    const meteringContext = getMeteringContext();
    const period = getPeriod();

    await prisma.platformUsageEvent.create({
      data: {
        tenantId: tenantKey,
        actorId: input.actorId,
        operation: input.operation,
        provider: input.provider,
        model: input.model,
        units: input.totalTokens ?? 0,
        measured: input.totalTokens != null,
        correlationId: input.correlationId ?? meteringContext?.correlationId,
        metadata: sanitizeMetadata(input.metadata),
        tenantKeySource: tenantKey === 'anonymous' ? 'anonymous' : 'team',
        resourceClass: 'ai_request',
        inputTokens: input.inputTokens ?? null,
        outputTokens: input.outputTokens ?? null,
        totalTokens: input.totalTokens ?? null,
        requestCount: 1,
        durationMs: input.durationMs ?? null,
        outcome: input.outcome ?? 'success',
        period,
        idempotencyKey: input.idempotencyKey ?? meteringContext?.idempotencyKey,
      },
    });
  } catch (error) {
    console.error('[usage-metering] write failed:', {
      correlationId: input.correlationId,
      tenantKey: input.tenantKey ? '[hashed]' : 'anonymous',
      error: error instanceof Error ? error.message : String(error),
    });
    // Never fail the user request on metering errors
  }
}

export async function recordUsage(input: NonAiUsageInput): Promise<void> {
  try {
    const tenantKey = input.tenantKey ?? getCurrentTenantKey() ?? 'anonymous';
    const period = input.period ?? getPeriod();

    await prisma.platformUsageEvent.create({
      data: {
        tenantId: tenantKey,
        actorId: input.actorId,
        operation: input.resourceClass,
        units: input.quantity,
        measured: true,
        correlationId: input.correlationId,
        metadata: sanitizeMetadata(input.metadata),
        tenantKeySource: tenantKey === 'anonymous' ? 'anonymous' : 'team',
        resourceClass: input.resourceClass,
        requestCount: 1,
        outcome: 'success',
        period,
        idempotencyKey: input.idempotencyKey,
      },
    });
  } catch (error) {
    console.error('[usage-metering] write failed:', {
      correlationId: input.correlationId,
      tenantKey: input.tenantKey ? '[hashed]' : 'anonymous',
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
