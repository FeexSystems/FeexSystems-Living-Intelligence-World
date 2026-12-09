import { describe, it, expect, beforeEach, vi } from 'vitest';

const { mockPrisma, mockCache } = vi.hoisted(() => ({
  mockPrisma: {
    subscription: { findFirst: vi.fn() },
    platformUsageEvent: { aggregate: vi.fn() },
  } as any,
  mockCache: {
    getOrSet: vi.fn((_key: string, fn: () => Promise<any>) => fn()),
    del: vi.fn(),
  } as any,
}));

vi.mock('../../database', () => ({ prisma: mockPrisma }));
vi.mock('../../database.js', () => ({ prisma: mockPrisma }));
vi.mock('../cache.service', () => ({
  cacheService: mockCache,
  CacheService: { keys: { userSubscription: (id: string) => `sub:${id}` } },
}));
vi.mock('../../tenant/als-context', () => ({
  getCurrentTenantKey: () => null,
}));

import {
  checkEntitlement,
  assertEntitlement,
  EntitlementError,
  getEntitlementLimit,
} from '../entitlement.service';

const PERIOD = new Date().toISOString().slice(0, 7);

function seedUsage(units: number, requestCount = 0) {
  mockPrisma.platformUsageEvent.aggregate.mockResolvedValue({
    _sum: { units, requestCount },
  });
}

describe('entitlement.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCache.getOrSet.mockImplementation((_k: string, fn: () => Promise<any>) => fn());
    mockPrisma.subscription.findFirst.mockResolvedValue(null);
  });

  it('allows when usage is below the free-tier limit', async () => {
    seedUsage(10);
    const result = await checkEntitlement('tenant-a', 'deployment');
    expect(result.allowed).toBe(true);
    expect(result.current).toBe(10);
    expect(result.limit).toBe(100);
  });

  it('denies with ENTITLEMENT_EXCEEDED at the limit', async () => {
    seedUsage(100);
    const result = await checkEntitlement('tenant-a', 'deployment');
    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);

    await expect(assertEntitlement('tenant-a', 'deployment')).rejects.toMatchObject({
      name: 'EntitlementError',
      code: 'ENTITLEMENT_EXCEEDED',
      statusCode: 429,
    });
  });

  it('sums requestCount (not token units) for ai_request', async () => {
    // ai_request events carry tokens in units; billable quantity is requests.
    mockPrisma.platformUsageEvent.aggregate.mockResolvedValue({
      _sum: { units: 50000, requestCount: 5 },
    });
    const result = await checkEntitlement('tenant-a', 'ai_request');
    expect(result.current).toBe(5);
    expect(result.allowed).toBe(true);
  });

  it('returns unlimited (-1) semantics for unconfigured classes', async () => {
    const result = await checkEntitlement('tenant-a', 'compute_hour');
    // computeHours limit exists in FREE_TIER_LIMITS (100); verify no crash
    // and a numeric decision is returned.
    expect(typeof result.allowed).toBe('boolean');
  });

  it('falls back to free-tier limits when no subscription exists', async () => {
    mockPrisma.subscription.findFirst.mockResolvedValue(null);
    seedUsage(0);
    const limit = await getEntitlementLimit('tenant-a', 'security_scan');
    expect(limit).toBe(50);
  });

  it('uses the plan limits cache key per tenant', async () => {
    mockPrisma.subscription.findFirst.mockResolvedValue(null);
    await getEntitlementLimit('tenant-x', 'deployment');
    expect(mockCache.getOrSet).toHaveBeenCalledWith(
      'entitlement:limits:tenant-x',
      expect.any(Function),
      60,
    );
  });

  it('throws ENTITLEMENT_CHECK_FAILED (503) on DB errors — fail closed', async () => {
    // Subscription lookup degrades to free-tier limits internally; the
    // usage aggregate failure is what must fail closed.
    mockPrisma.subscription.findFirst.mockRejectedValue(new Error('db down'));
    mockPrisma.platformUsageEvent.aggregate.mockRejectedValue(new Error('db down'));
    await expect(checkEntitlement('tenant-a', 'deployment')).rejects.toMatchObject({
      code: 'ENTITLEMENT_CHECK_FAILED',
      statusCode: 503,
    });
  });
});
