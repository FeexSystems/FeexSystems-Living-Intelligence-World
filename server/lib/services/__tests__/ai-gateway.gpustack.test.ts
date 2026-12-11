import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { aiGateway } from '../ai-gateway.service';
import { embedText } from '../embedding.service';
import { resetAllBreakers } from '../../../ai/providers/circuit-breaker';

const ORIGINAL_ENV = { ...process.env };
const GPUSTACK_BASE = 'http://gpustack.test:80';

function jsonResponse(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

function clearProviderEnv() {
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GPUSTACK_API_KEY;
  delete process.env.GPUSTACK_CHAT_MODEL;
  delete process.env.GPUSTACK_EMBEDDING_MODEL;
  delete process.env.GPUSTACK_BASE_URL;
  delete process.env.LOCAL_LLM_BASE_URL;
  delete process.env.LOCAL_LLM_MODEL;
  process.env.LOCAL_LLM_DISABLED = '1';
  process.env.DEFAULT_AI_PROVIDER = 'gemini';
}

describe('GPUStack provider failover', () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    clearProviderEnv();
    resetAllBreakers();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    resetAllBreakers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('routes chat to GPUStack when Gemini is disabled', async () => {
    process.env.GPUSTACK_BASE_URL = GPUSTACK_BASE;
    process.env.GPUSTACK_CHAT_MODEL = 'qwen2.5-7b-instruct';

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.endsWith('/chat/completions')) {
        return Promise.resolve(
          jsonResponse({
            choices: [{ message: { content: 'sovereign answer' } }],
            usage: { total_tokens: 9, prompt_tokens: 4, completion_tokens: 5 },
            model: 'qwen2.5-7b-instruct',
          })
        );
      }
      return Promise.resolve(jsonResponse({}, false, 404));
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await aiGateway.generateText('system', 'user');

    expect(result?.text).toBe('sovereign answer');
    expect(result?.provider).toBe('gpustack');
    expect(result?.model).toBe('qwen2.5-7b-instruct');
    expect(result?.usage?.measured).toBe(true);
    const chatCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/chat/completions'));
    expect(String(chatCall?.[0])).toBe(`${GPUSTACK_BASE}/v1/chat/completions`);
  });

  it('fails over from Gemini to GPUStack when the cloud provider errors', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    process.env.GPUSTACK_BASE_URL = GPUSTACK_BASE;
    process.env.GPUSTACK_CHAT_MODEL = 'qwen2.5-7b-instruct';
    process.env.DEFAULT_AI_PROVIDER = 'gemini';

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (String(url).includes('generativelanguage.googleapis.com')) {
        return Promise.resolve(jsonResponse({ error: 'boom' }, false, 500));
      }
      if (String(url).endsWith('/chat/completions')) {
        return Promise.resolve(
          jsonResponse({ choices: [{ message: { content: 'fallback answer' } }] })
        );
      }
      return Promise.resolve(jsonResponse({}, false, 404));
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await aiGateway.generateText('system', 'user', { retries: 0 });

    expect(result?.text).toBe('fallback answer');
    expect(result?.provider).toBe('gpustack');
  });

  it('opens the circuit breaker after repeated GPUStack failures and stops calling it', async () => {
    process.env.GPUSTACK_BASE_URL = GPUSTACK_BASE;
    process.env.GPUSTACK_CHAT_MODEL = 'qwen2.5-7b-instruct';
    process.env.DEFAULT_AI_PROVIDER = 'gpustack';

    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ error: 'down' }, false, 503));
    vi.stubGlobal('fetch', fetchMock);

    // Each call retries twice internally (3 attempts), then records one
    // breaker failure. Three exhausted calls open the circuit.
    for (let i = 0; i < 3; i++) {
      const out = await aiGateway.generateText('system', 'user');
      expect(out).toBeNull();
    }
    const callsAfterOpen = fetchMock.mock.calls.length;
    expect(callsAfterOpen).toBe(9); // 3 calls x (1 initial + 2 retries)

    const out = await aiGateway.generateText('system', 'user');
    expect(out).toBeNull();
    // Circuit is open: no further GPUStack requests are attempted.
    expect(fetchMock.mock.calls.length).toBe(callsAfterOpen);
  });

  it('honors GPUSTACK_DISABLED kill-switch', async () => {
    process.env.GPUSTACK_BASE_URL = GPUSTACK_BASE;
    process.env.GPUSTACK_CHAT_MODEL = 'qwen2.5-7b-instruct';
    process.env.GPUSTACK_DISABLED = '1';
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const result = await aiGateway.generateText('system', 'user');

    expect(result).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('GPUStack embeddings', () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    clearProviderEnv();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('routes embedText to GPUStack when cloud keys are absent', async () => {
    process.env.GPUSTACK_BASE_URL = GPUSTACK_BASE;
    process.env.GPUSTACK_EMBEDDING_MODEL = 'bge-m3';

    const vector = Array.from({ length: 8 }, (_, i) => i / 10);
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (String(url).endsWith('/embeddings')) {
        return Promise.resolve(
          jsonResponse({ data: [{ embedding: vector }], model: 'bge-m3' })
        );
      }
      return Promise.resolve(jsonResponse({}, false, 404));
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await embedText('world model query');

    expect(result).not.toBeNull();
    expect(result?.model).toBe('bge-m3');
    // Padded/truncated to the pgvector schema dimension (1536).
    expect(result?.vector).toHaveLength(1536);
    expect(result?.vector.slice(0, 8)).toEqual(vector);
  });

  it('returns null when no embedding provider is configured', async () => {
    const result = await embedText('world model query');
    expect(result).toBeNull();
  });
});
