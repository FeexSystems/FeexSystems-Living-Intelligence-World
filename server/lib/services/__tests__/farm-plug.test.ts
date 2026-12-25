import { describe, it, expect, vi, beforeEach } from 'vitest';
import { prismaMock } from '../../../test/prisma-mock';

vi.mock('../ai-gateway.service', () => ({
  aiGateway: {
    generateObject: vi.fn().mockResolvedValue({
      object: { advisoryText: 'Monitor and consult an agronomist.', confidence: 0.7 },
      provider: 'mock-provider',
      model: 'mock-model',
    }),
  },
}));

import { farmPlugService } from '../farm-plug.service';

describe('farmPlugService advisory provenance (F11)', () => {
  beforeEach(() => {
    (prismaMock as any).reset();
  });

  it('labels advisories as USER_PROVIDED_TEXT — no sensor/imagery/weather feed exists', async () => {
    const farm = await farmPlugService.createFarm('tenant-a', { name: 'Test Farm' });
    const plot = await farmPlugService.createCropPlot('tenant-a', {
      farmId: farm.id,
      name: 'North Field',
    });

    const advisory = await farmPlugService.createAdvisoryRequest('tenant-a', {
      plotId: plot.id,
      question: 'Leaves are yellowing — what should I check?',
      observations: 'Seen on lower leaves after heavy rain.',
      idempotencyKey: 'idem-1',
    });

    expect(advisory.dataGrounding).toBe('USER_PROVIDED_TEXT');
    expect(advisory.aiProvider).toBe('mock-provider');
    expect(advisory.advisoryText).toContain('agronomist');
  });
});
