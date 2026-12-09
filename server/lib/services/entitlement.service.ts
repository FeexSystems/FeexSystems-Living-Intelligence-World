import { prisma } from '../database';
import { getCurrentTenantKey } from '../tenant/als-context';
import { cacheService } from './cache.service';
import type { BillableResourceClass } from '../../../shared/billing-contract';

const PLAN_LIMITS_CACHE_TTL_S = 60;

export function entitlementLimitsCacheKey(tenantKey: string): string {
  return `entitlement:limits:${tenantKey}`;
}

export async function invalidateEntitlementLimits(tenantKey: string): Promise<void> {
  await cacheService.del(entitlementLimitsCacheKey(tenantKey));
}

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

async function fetchPlanLimits(tenantKey: string): Promise<PlanLimits> {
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

async function getPlanLimits(tenantKey: string): Promise<PlanLimits> {
  try {
    return await cacheService.getOrSet(
      entitlementLimitsCacheKey(tenantKey),
      () => fetchPlanLimits(tenantKey),
      PLAN_LIMITS_CACHE_TTL_S,
    );
  } catch {
    // Cache unavailable — fall through to a live fetch.
    return fetchPlanLimits(tenantKey);
  }
}

async function getCurrentUsage(tenantKey: string, resourceClass: BillableResourceClass): Promise<number> {
  try {
    const period = new Date().toISOString().slice(0, 7);
    // ai_request events carry tokens in `units`; the request count is the
    // billable quantity for that class. Other classes meter `units` directly.
    const sumField = resourceClass === 'ai_request' ? 'requestCount' : 'units';
    const result = await prisma.platformUsageEvent.aggregate({
      where: {
        tenantId: tenantKey,
        period,
        resourceClass,
      },
      _sum: { [sumField]: true } as any,
    });

    return (result._sum as any)[sumField] ?? 0;
  } catch (error) {
    // Fail closed (design §6.1): a usage-read outage must not silently
    // grant unlimited billable actions — surface as CHECK_FAILED (503).
    console.error('[entitlement] usage fetch failed:', error);
    throw error;
  }
}

const RESOURCE_CLASS_LIMIT_KEY: Record<BillableResourceClass, keyof PlanLimits> = {
  ai_request: 'aiRequestsPerMonth',
  deployment: 'deploymentsPerMonth',
  security_scan: 'securityScansPerMonth',
  storage_gb: 'storageGb',
  bandwidth_gb: 'bandwidthGb',
  compute_hour: 'computeHours',
};

/**
 * Numeric plan limit for a resource class, or undefined when the plan does
 * not meter it. -1 means unlimited.
 */
export async function getEntitlementLimit(
  tenantKey: string,
  resourceClass: BillableResourceClass,
): Promise<number | undefined> {
  const limits = await getPlanLimits(tenantKey);
  return limits[RESOURCE_CLASS_LIMIT_KEY[resourceClass]] as number | undefined;
}

export async function checkEntitlement(
  tenantKey: string | undefined,
  resourceClass: BillableResourceClass,
): Promise<EntitlementCheckResult> {
  const resolvedTenantKey = tenantKey ?? getCurrentTenantKey() ?? 'anonymous';

  try {
    const limit = await getEntitlementLimit(resolvedTenantKey, resourceClass);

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
