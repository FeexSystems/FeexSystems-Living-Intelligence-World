import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    platformUsageEvent: {
      create: vi.fn(),
    },
  } as any,
}));

vi.mock('../../lib/database.js', () => ({ prisma: mockPrisma }));
vi.mock('../../lib/database', () => ({ prisma: mockPrisma }));
vi.mock('../../lib/tenant/als-context', () => ({
  getCurrentTenantKey: () => null,
  getMeteringContext: () => undefined,
}));

import { recordGatewayUsage, recordUsage } from '../../lib/services/usage-metering.service';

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
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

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
      vi.spyOn(console, 'error').mockImplementation(() => {});

      await expect(
        recordUsage({ tenantKey: 'tenant-a', resourceClass: 'bandwidth', quantity: 1, unit: 'gb' }),
      ).resolves.toBeUndefined();
    });
  });
});
