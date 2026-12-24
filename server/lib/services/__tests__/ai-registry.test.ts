import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AIServiceRegistry } from '../ai-registry.service';
import type { AIService } from '../../types/ai';

function makeService(id: string, overrides: Partial<AIService> = {}): AIService {
  return {
    id,
    name: `Service ${id}`,
    description: 'test service',
    category: 'chat',
    pricing: { type: 'per_request', cost: 1, currency: 'usd' },
    limits: { maxRequestsPerHour: 10, maxRequestsPerDay: 100 },
    isActive: true,
    provider: 'openai',
    ...overrides,
  };
}

describe('AIServiceRegistry — duplicate registration (F06)', () => {
  let registry: AIServiceRegistry;

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    registry = new AIServiceRegistry();
  });

  it('rejects a duplicate service id and keeps the original definition', () => {
    const first = makeService('svc-dup', { name: 'Original' });
    const second = makeService('svc-dup', { name: 'Impostor' });

    expect(registry.registerService(first)).toBe(true);
    expect(registry.registerService(second)).toBe(false);
    expect(registry.getService('svc-dup')?.name).toBe('Original');
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('svc-dup'));
  });

  it('rejects a duplicate provider id and keeps the original config', () => {
    const original = { name: 'Original Provider', apiKey: 'k1', baseUrl: 'https://a.example', timeout: 1000, retries: 1 };
    const impostor = { name: 'Impostor Provider', apiKey: 'k2', baseUrl: 'https://b.example', timeout: 1000, retries: 1 };

    expect(registry.registerProvider('custom', original)).toBe(true);
    expect(registry.registerProvider('custom', impostor)).toBe(false);
    expect(registry.getProvider('custom')?.name).toBe('Original Provider');
  });

  it('still allows updateService to modify an existing service explicitly', () => {
    registry.registerService(makeService('svc-upd'));
    expect(registry.updateService('svc-upd', { name: 'Renamed' })).toBe(true);
    expect(registry.getService('svc-upd')?.name).toBe('Renamed');
  });

  it('ships no duplicate default service ids (F06 built-in collision)', () => {
    const warnSpy = vi.mocked(console.warn);
    const ids = registry.getServices().map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    // The historical 'chat-gemini-flash' collision must stay resolved:
    // both Gemini chat definitions exist under distinct ids.
    expect(registry.getService('chat-gemini-flash')).toBeDefined();
    expect(registry.getService('chat-gemini-flash-general')).toBeDefined();
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('duplicate'));
  });
});
