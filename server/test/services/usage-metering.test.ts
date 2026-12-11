import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    platformUsageEvent: {
      create: vi.fn(),
      aggregate: vi.fn(),
      groupBy: vi.fn(),
    },
    tenantUsageRollup: {
      upsert: vi.fn(),
    },
  } as any,
}));

vi.mock('../../lib/database.js', () => ({ prisma: mockPrisma }));
vi.mock('../../lib/database', () => ({ prisma: mockPrisma }));
vi.mock('../../lib/tenant/als-context', () => ({
  getCurrentTenantKey: () => null,
  getMeteringContext: () => undefined,
}));

import { recordGatewayUsage, recordUsage, recomputeTenantUsageRollups } from '../../lib/services/usage-metering.service';

describe('usage-metering', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.platformUsageEvent.create.mockResolvedValue({});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const createdData = () => mockPrisma.platformUsageEvent.create.mock.calls[0][0].data;

  describe('recordGatewayUsage', () => {
    it('marks unmeasured providers as measured=false with NULL token fields', async () => {
      await recordGatewayUsage({
        tenantKey: 'tenant-a',
        actorId: 'user-1',
        provider: 'mock-provider',
        model: 'mock-model',
        operation: 'summarize',
        // no token counts reported
      });

      expect(mockPrisma.platformUsageEvent.create).toHaveBeenCalledTimes(1);
      const data = createdData();
      expect(data.measured).toBe(false);
      expect(data.inputTokens).toBeNull();
      expect(data.outputTokens).toBeNull();
      expect(data.totalTokens).toBeNull();
      expect(data.units).toBe(0);
    });

    it('marks measured providers and records token counts', async () => {
      await recordGatewayUsage({
        tenantKey: 'tenant-a',
        provider: 'mock-provider',
        model: 'mock-model',
        operation: 'summarize',
        inputTokens: 10,
        outputTokens: 20,
        totalTokens: 30,
      });

      const data = createdData();
      expect(data.measured).toBe(true);
      expect(data.inputTokens).toBe(10);
      expect(data.outputTokens).toBe(20);
      expect(data.totalTokens).toBe(30);
      expect(data.units).toBe(30);
    });

    it('stores only allowlisted metadata — no prompts or keys', async () => {
      await recordGatewayUsage({
        tenantKey: 'tenant-a',
        operation: 'complete',
        provider: 'mock-provider',
        model: 'mock-model',
        metadata: {
          provider: 'mock-provider',
          model: 'mock-model',
          operation: 'complete',
          apiKey: 'sk-secret',
          prompt: 'a very secret prompt',
          authorization: 'Bearer abc',
        },
      } as any);

      const data = createdData();
      expect(data.metadata).toEqual({
        provider: 'mock-provider',
        model: 'mock-model',
        operation: 'complete',
      });
      const serialized = JSON.stringify(data.metadata);
      expect(serialized).not.toContain('sk-secret');
      expect(serialized).not.toContain('secret prompt');
      expect(serialized).not.toContain('Bearer');
    });

    it('omits metadata entirely when nothing is allowlisted', async () => {
      await recordGatewayUsage({
        tenantKey: 'tenant-a',
        operation: 'complete',
        metadata: { apiKey: 'sk-secret' },
      } as any);

      expect(createdData().metadata).toBeUndefined();
    });

    it('never throws when the write fails', async () => {
      mockPrisma.platformUsageEvent.create.mockRejectedValueOnce(new Error('db down'));
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => { });

      await expect(
        recordGatewayUsage({ tenantKey: 'tenant-a', operation: 'complete' }),
      ).resolves.toBeUndefined();

      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('[usage-metering] write failed'),
        expect.objectContaining({ error: 'db down' }),
      );
    });
  });

  describe('recordUsage', () => {
    it('records non-AI resource classes with the requested quantity', async () => {
      await recordUsage({
        tenantKey: 'tenant-a',
        resourceClass: 'deployment',
        quantity: 4,
        unit: 'deployment',
        period: '2026-12',
      });

      const data = createdData();
      expect(data.tenantId).toBe('tenant-a');
      expect(data.resourceClass).toBe('deployment');
      expect(data.units).toBe(4);
      expect(data.measured).toBe(true);
      expect(data.period).toBe('2026-12');
    });

    it('never throws when the write fails', async () => {
      mockPrisma.platformUsageEvent.create.mockRejectedValueOnce(new Error('db down'));
      vi.spyOn(console, 'error').mockImplementation(() => { });

      await expect(
        recordUsage({ tenantKey: 'tenant-a', resourceClass: 'bandwidth', quantity: 1, unit: 'gb' }),
      ).resolves.toBeUndefined();
    });
  });

  describe('recomputeTenantUsageRollups (R-MET-08)', () => {
    it('writes rollup quantities equal to event sums per tenant/period/class', async () => {
      // Fixture: two ai_request events (3 + 2 requests, tokens in units)
      // and one deployment event (4 units) for the same tenant+period.
      mockPrisma.platformUsageEvent.groupBy.mockResolvedValue([
        {
          tenantId: 'tenant-a',
          period: '2026-12',
          resourceClass: 'ai_request',
          _sum: { units: 9000, requestCount: 5 },
          _count: { _all: 2 },
        },
        {
          tenantId: 'tenant-a',
          period: '2026-12',
          resourceClass: 'deployment',
          _sum: { units: 4, requestCount: 0 },
          _count: { _all: 1 },
        },
        {
          tenantId: 'tenant-b',
          period: '2026-12',
          resourceClass: 'deployment',
          _sum: { units: 7, requestCount: 0 },
          _count: { _all: 1 },
        },
      ]);
      mockPrisma.tenantUsageRollup.upsert.mockResolvedValue({});

      const groups = await recomputeTenantUsageRollups();

      expect(groups).toBe(3);
      expect(mockPrisma.tenantUsageRollup.upsert).toHaveBeenCalledTimes(3);

      const aiCall = mockPrisma.tenantUsageRollup.upsert.mock.calls.find(
        (c: any) => c[0].create.resourceClass === 'ai_request',
      );
      // Invariant: rollup.quantity == SUM(events) — ai_request counts requests,
      // not the token units carried on the same rows.
      expect(aiCall[0].create.quantity).toBe(BigInt(5));
      expect(aiCall[0].create.eventCount).toBe(2);
      expect(aiCall[0].create.tenantKey).toBe('tenant-a');
      expect(aiCall[0].create.period).toBe('2026-12');

      const depA = mockPrisma.tenantUsageRollup.upsert.mock.calls.find(
        (c: any) => c[0].create.tenantKey === 'tenant-a' && c[0].create.resourceClass === 'deployment',
      );
      expect(depA[0].create.quantity).toBe(BigInt(4));

      const depB = mockPrisma.tenantUsageRollup.upsert.mock.calls.find(
        (c: any) => c[0].create.tenantKey === 'tenant-b',
      );
      expect(depB[0].create.quantity).toBe(BigInt(7));
    });
  });
});
