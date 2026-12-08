import { prisma } from '../database';
import { getCurrentTenantKey } from '../tenant/als-context';
import type { BillableResourceClass } from '../../../shared/billing-contract';

export interface EntitlementCheckResult {
  allowed: boolean;
  limit?: number;
  current?: number;
  remaining?: number;
  reason?: string;
}

export class EntitlementError extends Error {
  constructor(
    public code: 'ENTITLEMENT_EXCEEDED' | 'ENTITLEMENT_CHECK_FAILED',
    message: string,
    public statusCode: number = 429,
  ) {
    super(message);
    this.name = 'EntitlementError';
  }
}

interface PlanLimits {
  aiRequestsPerMonth?: number;
  deploymentsPerMonth?: number;
  securityScansPerMonth?: number;
  storageGb?: number;
  bandwidthGb?: number;
  computeHours?: number;
}

const FREE_TIER_LIMITS: PlanLimits = {
  aiRequestsPerMonth: 1000,
  deploymentsPerMonth: 100,
  securityScansPerMonth: 50,
  storageGb: 10,
  bandwidthGb: 100,
  computeHours: 100,
};

async function getPlanLimits(tenantKey: string): Promise<PlanLimits> {
  try {
    // Try tenantKey first, then ownerId fallback during transition
    const subscription = await prisma.subscription.findFirst({
      where: {
        OR: [
          { tenantKey },
          { userId: tenantKey }, // legacy fallback
        ],
      },
      include: { plan: true },
    });

    if (!subscription) {
      return FREE_TIER_LIMITS;
    }

    // Plan limits would come from the plan model; using free tier as default
    // until plan-specific limits are implemented
    return FREE_TIER_LIMITS;
  } catch (error) {
    console.error('[entitlement] plan limits fetch failed:', error);
    return FREE_TIER_LIMITS;
  }
}

async function getCurrentUsage(tenantKey: string, resourceClass: BillableResourceClass): Promise<number> {
  try {
    const period = new Date().toISOString().slice(0, 7);
    const result = await prisma.platformUsageEvent.aggregate({
      where: {
        tenantId: tenantKey,
        period,
        resourceClass,
      },
      _sum: { units: true },
    });

    return result._sum.units ?? 0;
  } catch (error) {
    console.error('[entitlement] usage fetch failed:', error);
    return 0;
  }
}

export async function checkEntitlement(
  tenantKey: string | undefined,
  resourceClass: BillableResourceClass,
): Promise<EntitlementCheckResult> {
  const resolvedTenantKey = tenantKey ?? getCurrentTenantKey() ?? 'anonymous';

  try {
    const limits = await getPlanLimits(resolvedTenantKey);
    const limitKey = `${resourceClass}PerMonth` as keyof PlanLimits;
    const limit = limits[limitKey] as number | undefined;

    if (limit === undefined || limit === -1) {
      return { allowed: true, limit: -1 };
    }

    const current = await getCurrentUsage(resolvedTenantKey, resourceClass);
    const allowed = current < limit;
    const remaining = Math.max(0, limit - current);

    return {
      allowed,
      limit,
      current,
      remaining,
      reason: allowed ? undefined : `Usage limit exceeded for ${resourceClass}`,
    };
  } catch (error) {
    console.error('[entitlement] check failed:', error);
    throw new EntitlementError(
      'ENTITLEMENT_CHECK_FAILED',
      'Failed to check entitlement',
      503,
    );
  }
}

export async function assertEntitlement(
  tenantKey: string | undefined,
  resourceClass: BillableResourceClass,
): Promise<void> {
  const result = await checkEntitlement(tenantKey, resourceClass);

  if (!result.allowed) {
    throw new EntitlementError(
      'ENTITLEMENT_EXCEEDED',
      result.reason ?? `Entitlement exceeded for ${resourceClass}`,
      429,
    );
  }
}
