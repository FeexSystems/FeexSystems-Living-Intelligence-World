/**
 * GPUStack Provider — Phase 2 Sovereign AI Gateway
 *
 * OpenAI-compatible client for a self-hosted GPUStack inference gateway
 * (`/v1/chat/completions`, `/v1/embeddings`, `/v1/models`). GPUStack fronts
 * local GPU workers (vLLM, SGLang, llama.cpp, etc.) and exposes the same wire
 * format as OpenAI, so this provider is a thin, honest adapter — no SDK.
 *
 * Configuration (all optional; provider is inert when unconfigured):
 *   GPUSTACK_BASE_URL       e.g. http://gpustack.internal:80  (a trailing
 *                           /v1 is tolerated and normalized away)
 *   GPUSTACK_API_KEY        optional Bearer token (GPUStack API key or ""
 *                           for unauthenticated sovereign deployments)
 *   GPUSTACK_CHAT_MODEL     chat model id; when unset, discovered from
 *                           GET /v1/models and cached for 60s
 *   GPUSTACK_EMBEDDING_MODEL embedding model id; same discovery fallback
 *   GPUSTACK_TIMEOUT_MS     per-request timeout (default 20_000)
 *
 * Invariants honored:
 * - Non-blocking: every call has an AbortSignal timeout and returns null on
 *   absence/failure so callers fall through to the next provider.
 * - Provider-neutral: same result shape as the Gemini/OpenAI gateway legs.
 */

import { isProviderAuthError, providerHttpError } from './provider-errors';

export interface GPUStackConfig {
  baseUrl: string;
  apiKey?: string;
  chatModel?: string;
  embeddingModel?: string;
  timeoutMs?: number;
}

export interface GPUStackUsage {
  measured: boolean;
  totalTokens?: number;
  promptTokens?: number;
  completionTokens?: number;
}

export interface GPUStackChatResult {
  text: string;
  model: string;
  usage: GPUStackUsage;
}

interface OpenAIChatResponse {
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number };
  model?: string;
}

interface OpenAIEmbeddingResponse {
  data?: Array<{ embedding?: number[] }>;
  model?: string;
}

interface OpenAIModelsResponse {
  data?: Array<{ id?: string }>;
}

async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

/** Normalize GPUSTACK_BASE_URL to the OpenAI-compatible root (…/v1). */
export function normalizeGPUStackBaseUrl(raw: string | undefined): string | null {
  const trimmed = (raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  return trimmed.endsWith("/v1") ? trimmed : `${trimmed}/v1`;
}

export function isGPUStackConfigured(): boolean {
  return normalizeGPUStackBaseUrl(process.env.GPUSTACK_BASE_URL) !== null;
}

/** Build a config snapshot from the current environment (null = disabled). */
export function getGPUStackConfig(): GPUStackConfig | null {
  const baseUrl = normalizeGPUStackBaseUrl(process.env.GPUSTACK_BASE_URL);
  if (!baseUrl) return null;
  return {
    baseUrl,
    apiKey: process.env.GPUSTACK_API_KEY || undefined,
    chatModel: process.env.GPUSTACK_CHAT_MODEL || undefined,
    embeddingModel: process.env.GPUSTACK_EMBEDDING_MODEL || undefined,
    timeoutMs: Number(process.env.GPUSTACK_TIMEOUT_MS) || 20_000,
  };
}

export class GPUStackProvider {
  private static modelCache = new Map<string, { id: string; at: number }>();

  constructor(private readonly config: GPUStackConfig) {}

  static fromEnv(): GPUStackProvider | null {
    const config = getGPUStackConfig();
    return config ? new GPUStackProvider(config) : null;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (this.config.apiKey) h.Authorization = `Bearer ${this.config.apiKey}`;
    return h;
  }

  /** List model ids from GET /v1/models (cached 60s per base URL). */
  async listModels(): Promise<string[]> {
    const res = await fetch(`${this.config.baseUrl}/models`, {
      headers: this.headers(),
      signal: AbortSignal.timeout(Math.min(this.config.timeoutMs ?? 20_000, 5_000)),
    });
    if (!res.ok) throw providerHttpError('gpustack', res.status);
    const data = await readJson<OpenAIModelsResponse>(res);
    return (data?.data || [])
      .map((m) => m.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
  }

  /**
   * Resolve a chat/embedding model id: explicit env wins, otherwise discover
   * from /v1/models (first id for chat; id matching /embed|bge|gte/i for
   * embeddings) and cache for 60s.
   */
  async resolveModel(kind: "chat" | "embedding"): Promise<string | null> {
    const explicit = kind === "chat" ? this.config.chatModel : this.config.embeddingModel;
    if (explicit) return explicit;

    const cacheKey = `${this.config.baseUrl}:${kind}`;
    const cached = GPUStackProvider.modelCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 60_000) return cached.id;

    try {
      const models = await this.listModels();
      const id =
        kind === "embedding"
          ? models.find((m) => /embed|bge|gte|e5/i.test(m)) ?? null
          : models[0] ?? null;
      if (id) GPUStackProvider.modelCache.set(cacheKey, { id, at: Date.now() });
      return id;
    } catch (error) {
      // REQ-SEC-041: an auth rejection during model discovery is a credential
      // fault — surface it so the gateway trips the breaker instead of
      // silently treating GPUStack as "no usable model".
      if (isProviderAuthError(error)) throw error;
      return null;
    }
  }

  /** POST /v1/chat/completions (non-streaming). Returns null when unavailable. */
  async chat(
    system: string,
    user: string,
    options: { temperature?: number; maxTokens?: number; timeoutMs?: number } = {}
  ): Promise<GPUStackChatResult | null> {
    const model = await this.resolveModel("chat");
    if (!model) return null;

    const res = await fetch(`${this.config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: this.headers(),
      signal: AbortSignal.timeout(options.timeoutMs ?? this.config.timeoutMs ?? 20_000),
      body: JSON.stringify({
        model,
        temperature: options.temperature ?? 0.25,
        max_tokens: options.maxTokens ?? 1024,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });

    if (!res.ok) throw providerHttpError('gpustack', res.status);
    const data = await readJson<OpenAIChatResponse>(res);
    const text = data?.choices?.[0]?.message?.content;
    if (!text) return null;

    const usage = data?.usage;
    return {
      text,
      model: data?.model || model,
      usage: {
        measured: typeof usage?.total_tokens === "number",
        totalTokens: usage?.total_tokens,
        promptTokens: usage?.prompt_tokens,
        completionTokens: usage?.completion_tokens,
      },
    };
  }

  /** POST /v1/embeddings. Returns the raw vector + model id, or null. */
  async embed(text: string): Promise<{ vector: number[]; model: string } | null> {
    const model = await this.resolveModel("embedding");
    if (!model) return null;

    const res = await fetch(`${this.config.baseUrl}/embeddings`, {
      method: "POST",
      headers: this.headers(),
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 20_000),
      body: JSON.stringify({ model, input: text.slice(0, 8000) }),
    });

    if (!res.ok) throw providerHttpError('gpustack', res.status);
    const data = await readJson<OpenAIEmbeddingResponse>(res);
    const vector = data?.data?.[0]?.embedding;
    if (!Array.isArray(vector) || vector.length === 0) return null;
    return { vector, model: data?.model || model };
  }

  /** Cheap liveness probe for /health/capabilities surfaces. */
  async healthCheck(): Promise<{ ok: boolean; models?: string[]; error?: string }> {
    try {
      const models = await this.listModels();
      return { ok: true, models };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "unreachable" };
    }
  }
}
