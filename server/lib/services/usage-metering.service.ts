import type { Prisma } from '@prisma/client';
import { prisma } from '../database';
import { getCurrentTenantKey, getMeteringContext } from '../tenant/als-context';
import { emitBillingEvent } from './billing-event.service';
import { getEntitlementLimit } from './entitlement.service';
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

// Task 2.2: metering write failures are non-fatal but must be observable —
// surfaced on /health/ready detail via getMeteringFailureCount().
let meteringWriteFailures = 0;

export function getMeteringFailureCount(): number {
  return meteringWriteFailures;
}

function noteMeteringFailure(): void {
  meteringWriteFailures += 1;
}

const THRESHOLD_PERCENTS = [80, 95] as const;

/**
 * Emit `usage.threshold` BillingEvents when a tenant crosses 80%/95% of its
 * plan limit for a resource class. Idempotency keys make each threshold fire
 * at most once per tenant+period+class. Fire-and-forget from the write path.
 */
async function maybeEmitThresholdEvents(
  tenantKey: string,
  resourceClass: BillableResourceClass,
  period: string,
): Promise<void> {
  try {
    const limit = await getEntitlementLimit(tenantKey, resourceClass);
    if (limit === undefined || limit === -1 || limit === 0) return;

    const sumField = resourceClass === 'ai_request' ? 'requestCount' : 'units';
    const sum = await prisma.platformUsageEvent.aggregate({
      where: { tenantId: tenantKey, period, resourceClass },
      _sum: { [sumField]: true } as any,
    });
    const current = (sum._sum as any)[sumField] ?? 0;
    const pct = (current / limit) * 100;

    for (const threshold of THRESHOLD_PERCENTS) {
      if (pct >= threshold) {
        await emitBillingEvent({
          tenantKey,
          type: 'usage.threshold',
          payload: { resourceClass, threshold, current, limit, period },
          idempotencyKey: `threshold:${tenantKey}:${period}:${resourceClass}:${threshold}`,
        });
      }
    }
  } catch (error) {
    console.error('[usage-metering] threshold check failed:', error);
  }
}

function scheduleThresholdCheck(
  tenantKey: string,
  resourceClass: BillableResourceClass,
  period: string,
): void {
  maybeEmitThresholdEvents(tenantKey, resourceClass, period).catch(() => {});
}

/**
 * Recompute tenant_usage_rollups from platform_usage_events (R-MET-08).
 * ai_request quantity sums request_count (tokens live in units); other
 * classes sum units. Idempotent upsert per (tenantKey, period, class).
 * Returns the number of rollup groups written.
 */
export async function recomputeTenantUsageRollups(): Promise<number> {
  const groups = await prisma.platformUsageEvent.groupBy({
    by: ['tenantId', 'period', 'resourceClass'],
    where: { period: { not: null } },
    _sum: { units: true, requestCount: true },
    _count: { _all: true },
  });

  for (const g of groups) {
    const period = g.period;
    if (!period) continue;
    const quantity =
      g.resourceClass === 'ai_request'
        ? (g._sum.requestCount ?? 0)
        : (g._sum.units ?? 0);

    await prisma.tenantUsageRollup.upsert({
      where: {
        tenantKey_period_resourceClass: {
          tenantKey: g.tenantId,
          period,
          resourceClass: g.resourceClass,
        },
      },
      update: { quantity: BigInt(quantity), eventCount: g._count._all },
      create: {
        tenantKey: g.tenantId,
        period,
        resourceClass: g.resourceClass,
        quantity: BigInt(quantity),
        eventCount: g._count._all,
      },
    });
  }

  return groups.length;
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

    scheduleThresholdCheck(tenantKey, 'ai_request', period);
  } catch (error) {
    noteMeteringFailure();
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

    scheduleThresholdCheck(tenantKey, input.resourceClass, period);
  } catch (error) {
    noteMeteringFailure();
    console.error('[usage-metering] write failed:', {
      correlationId: input.correlationId,
      tenantKey: input.tenantKey ? '[hashed]' : 'anonymous',
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
