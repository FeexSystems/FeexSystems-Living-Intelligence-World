/**
 * AI Gateway Service
 * 
 * Provides a synchronous, provider-neutral abstraction over our AI models
 * for use in real-time HTTP requests (like Omni-Command and Grounded Answers).
 * This satisfies the Provider-Neutral Intelligence invariant.
 *
 * Provider chain (Phase 2): cloud providers (Gemini/OpenAI) ↔ sovereign
 * self-hosted GPUStack gateway ↔ local runtime, with per-provider circuit
 * breakers so a dead endpoint is skipped instead of stalling every request.
 */

import { GPUStackProvider } from "../../ai/providers/gpustack";
import {
  breakerFor,
  setCircuitCorrelationId,
} from "../../ai/providers/circuit-breaker";
import { isProviderAuthError, providerHttpError } from "../../ai/providers/provider-errors";
import { usageService } from "./usage.service";
import { currentRequestScope } from "../middleware/request-context";
import { emitSecurityEvent } from "../security/security-events";
import {
  aiProviderFailoversTotal,
  providerLabel,
} from "../metrics/registry";
import { enqueueRuntimeEvents } from "./evidence/evidence-ingest-queue";
import { normalizeProviderFailover } from "./evidence/runtime-event.service";
import { isGpuTierWarming, GpuTierWarmingError } from "./gpu-tier.service";
import { recordGatewayUsage } from "./usage-metering.service";
import { assertEntitlement } from "./entitlement.service";
import { getCurrentTenantKey, getMeteringContext } from "../tenant/als-context";

export type LlmProviderId = "gemini" | "openai" | "gpustack" | "local" | "none";

/**
 * Provider response shapes.
 *
 * `Response.json()` is typed `unknown` (arbitrary remote JSON), so the fields
 * this gateway reads are declared once here.
 */
interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  usageMetadata?: { totalTokenCount?: number; promptTokenCount?: number; candidatesTokenCount?: number };
}

interface OpenAIResponse {
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number };
  model?: string;
}

interface OpenAIModelsResponse {
  data?: Array<{ id?: string }>;
}

/** Narrow `Response.json()` to a declared shape at the boundary. */
async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

/**
 * Provider-reported usage. `measured` is false whenever the provider did not
 * report usage â€” token counts are never estimated or fabricated here.
 */
export interface GatewayUsage {
  measured: boolean;
  totalTokens?: number;
  promptTokens?: number;
  completionTokens?: number;
}

export interface GatewayOptions {
  temperature?: number;
  maxTokens?: number;
  /** Abort the provider call after this many ms (default 20_000). */
  timeoutMs?: number;
  /** Bounded retries for transient provider/network failures (default 2). */
  retries?: number;
  /** Correlation id echoed back so callers can join logs to a workflow run. */
  correlationId?: string;
  /**
   * Explicit metering attribution for the usage ledger. ALS meteringContext
   * fills any gaps; values set here win over the ambient context.
   */
  metering?: {
    actorId?: string;
    correlationId?: string;
    idempotencyKey?: string;
  };
}

interface GatewayResponse {
  text: string;
  provider: LlmProviderId;
  model: string;
  correlationId?: string;
  usage?: GatewayUsage;
}

interface ObjectGatewayResponse<T> {
  object: T;
  provider: LlmProviderId;
  model: string;
  correlationId?: string;
  usage?: GatewayUsage;
}

export class AIGatewayService {
  /**
   * Generates text based on a system and user prompt.
   * Attempts preferred provider first, falls back to the other if available.
   */
  async generateText(
    system: string,
    user: string,
    options: GatewayOptions = {}
  ): Promise<GatewayResponse | null> {
    await this.assertTenantEntitlement();
    const preferred = (process.env.DEFAULT_AI_PROVIDER || "gemini").toLowerCase();

    type ProviderFn = () => Promise<GatewayResponse | null>;

    const geminiFn: ProviderFn = () => this.callGeminiText(system, user, options);
    const openaiFn: ProviderFn = () => this.callOpenAIText(system, user, options);
    const gpustackFn: ProviderFn = () => this.callGPUStackText(system, user, options);
    // No retries for the local runtime: a cold/small model can exceed the
    // timeout once, and retrying would multiply the stall before fallback.
    const localFn: ProviderFn = () =>
      this.callLocalText(system, user, { ...options, retries: 0 });

    const localOrder: [ProviderFn, LlmProviderId][] = [
      [localFn, "local"],
      [gpustackFn, "gpustack"],
      [geminiFn, "gemini"],
      [openaiFn, "openai"],
    ];
    const openaiOrder: [ProviderFn, LlmProviderId][] = [
      [openaiFn, "openai"],
      [geminiFn, "gemini"],
      [gpustackFn, "gpustack"],
      [localFn, "local"],
    ];
    const geminiOrder: [ProviderFn, LlmProviderId][] = [
      [geminiFn, "gemini"],
      [gpustackFn, "gpustack"],
      [openaiFn, "openai"],
      [localFn, "local"],
    ];
    const gpustackOrder: [ProviderFn, LlmProviderId][] = [
      [gpustackFn, "gpustack"],
      [geminiFn, "gemini"],
      [openaiFn, "openai"],
      [localFn, "local"],
    ];
    const orders = {
      local: localOrder,
      openai: openaiOrder,
      gemini: geminiOrder,
      gpustack: gpustackOrder,
    };

    const tryOrder = this.resolveProviderOrder(orders, preferred);
    const preferredProviderId = tryOrder[0]?.[1];

    // R44: stamp the request correlation id onto breaker transitions that
    // fire synchronously inside this loop, and record a correlated
    // provider-failover event when the preferred provider's circuit is open
    // but a lower-priority provider serves the request.
    setCircuitCorrelationId(options.correlationId);
    let preferredCircuitBlocked = false;
    let gpuTierWarmingBlocked = false;
    const attemptedProviders: string[] = [];
    try {
      for (const [fn, providerId] of tryOrder) {
        const breaker = breakerFor(providerId);
        if (!breaker.canExecute()) {
          console.warn(`[ai-gateway] ${providerId} circuit open, skipping provider`);
          if (providerId === preferredProviderId) preferredCircuitBlocked = true;
          continue;
        }
        // Scale-resilience §3.5 (req. 10–11): GPU tier scaled-to-zero with
        // pending Bull demand is a DISTINCT state from provider-down — skip
        // the doomed call and, if nothing else can serve, surface
        // GPU_TIER_WARMING (503 + Retry-After) instead of a generic failure.
        if (providerId === "gpustack" && (await isGpuTierWarming())) {
          gpuTierWarmingBlocked = true;
          console.warn("[ai-gateway] gpustack tier warming (scaled-to-zero), skipping provider");
          continue;
        }
        attemptedProviders.push(providerId);
        try {
          const out = await this.executeWithRetry(
            this.meterProviderAttempt(providerId, "generate_text", fn, options),
            options
          );
          breaker.recordSuccess();
          if (out?.text) {
            this.recordTokenUsage(out);
            if (
              preferredCircuitBlocked &&
              preferredProviderId &&
              providerId !== preferredProviderId
            ) {
              this.recordFailover(preferredProviderId, providerId, attemptedProviders, options.correlationId);
            }
            return out;
          }
        } catch (e) {
          if (isProviderAuthError(e)) {
            // REQ-SEC-041: 401/403 is a credential fault — open the breaker
            // immediately (no threshold wait) and emit a security event. The
            // error message is status-only; the key never appears.
            breaker.recordAuthFailure();
            emitSecurityEvent({
              type: 'provider.auth_failure',
              resource: providerId,
              requestId: options.correlationId,
              detail: { provider: providerId, status: e.status },
            });
            console.warn(`[ai-gateway] ${providerId} auth failure (HTTP ${e.status}), circuit opened`);
          } else {
            breaker.recordFailure();
            console.warn(`[ai-gateway] ${providerId} provider error`, e);
          }
        }
      }
    } finally {
      setCircuitCorrelationId(undefined);
    }

    // GPU tier warming is retryable, not a provider outage: when the GPU
    // provider was skipped for scale-from-zero AND no provider could serve,
    // surface the distinct GPU_TIER_WARMING contract (req. 10–11).
    if (gpuTierWarmingBlocked) {
      throw new GpuTierWarmingError();
    }

    return null;
  }

  /**
   * Generates a structured JSON object.
   */
  async generateObject<T>(
    system: string,
    user: string,
    options: GatewayOptions = {}
  ): Promise<ObjectGatewayResponse<T> | null> {
    await this.assertTenantEntitlement();
    const preferred = (process.env.DEFAULT_AI_PROVIDER || "gemini").toLowerCase();

    type ProviderFn = () => Promise<ObjectGatewayResponse<T> | null>;

    const geminiFn: ProviderFn = () => this.callGeminiObject<T>(system, user, options);
    const openaiFn: ProviderFn = () => this.callOpenAIObject<T>(system, user, options);
    const gpustackFn: ProviderFn = () => this.callGPUStackObject<T>(system, user, options);
    const localFn: ProviderFn = () =>
      this.callLocalObject<T>(system, user, { ...options, retries: 0 });

    const localOrder: [ProviderFn, LlmProviderId][] = [
      [localFn, "local"],
      [gpustackFn, "gpustack"],
      [geminiFn, "gemini"],
      [openaiFn, "openai"],
    ];
    const openaiOrder: [ProviderFn, LlmProviderId][] = [
      [openaiFn, "openai"],
      [geminiFn, "gemini"],
      [gpustackFn, "gpustack"],
      [localFn, "local"],
    ];
    const geminiOrder: [ProviderFn, LlmProviderId][] = [
      [geminiFn, "gemini"],
      [gpustackFn, "gpustack"],
      [openaiFn, "openai"],
      [localFn, "local"],
    ];
    const gpustackOrder: [ProviderFn, LlmProviderId][] = [
      [gpustackFn, "gpustack"],
      [geminiFn, "gemini"],
      [openaiFn, "openai"],
      [localFn, "local"],
    ];
    const orders = {
      local: localOrder,
      openai: openaiOrder,
      gemini: geminiOrder,
      gpustack: gpustackOrder,
    };

    const tryOrder = this.resolveProviderOrder(orders, preferred);
    const preferredProviderId = tryOrder[0]?.[1];

    setCircuitCorrelationId(options.correlationId);
    let preferredCircuitBlocked = false;
    let gpuTierWarmingBlocked = false;
    const attemptedProviders: string[] = [];
    try {
      for (const [fn, providerId] of tryOrder) {
        const breaker = breakerFor(providerId);
        if (!breaker.canExecute()) {
          console.warn(`[ai-gateway] ${providerId} circuit open, skipping provider`);
          if (providerId === preferredProviderId) preferredCircuitBlocked = true;
          continue;
        }
        if (providerId === "gpustack" && (await isGpuTierWarming())) {
          gpuTierWarmingBlocked = true;
          console.warn("[ai-gateway] gpustack tier warming (scaled-to-zero), skipping provider");
          continue;
        }
        attemptedProviders.push(providerId);
        try {
          const out = await this.executeWithRetry(
            this.meterProviderAttempt(providerId, "generate_object", fn, options),
            options
          );
          breaker.recordSuccess();
          if (out?.object) {
            this.recordTokenUsage(out);
            if (
              preferredCircuitBlocked &&
              preferredProviderId &&
              providerId !== preferredProviderId
            ) {
              this.recordFailover(preferredProviderId, providerId, attemptedProviders, options.correlationId);
            }
            return out;
          }
        } catch (e) {
          if (isProviderAuthError(e)) {
            breaker.recordAuthFailure();
            emitSecurityEvent({
              type: 'provider.auth_failure',
              resource: providerId,
              requestId: options.correlationId,
              detail: { provider: providerId, status: e.status },
            });
            console.warn(`[ai-gateway] ${providerId} auth failure (HTTP ${e.status}), circuit opened`);
          } else {
            breaker.recordFailure();
            console.warn(`[ai-gateway] ${providerId} JSON provider error`, e);
          }
        }
      }
    } finally {
      setCircuitCorrelationId(undefined);
    }

    if (gpuTierWarmingBlocked) {
      throw new GpuTierWarmingError();
    }

    return null;
  }

  /**
   * R11/R22/R44: record a provider failover — one `provider-failover`
   * runtime-event (sharing the request correlationId so it pairs with any
   * circuit-transition evidence emitted in the same loop) plus the
   * `ai_provider_failovers_total` counter. Fire-and-forget enqueue only.
   */
  private recordFailover(
    preferredProvider: LlmProviderId,
    servedBy: LlmProviderId,
    attemptedProviders: string[],
    correlationId?: string
  ): void {
    try {
      aiProviderFailoversTotal.inc({
        preferred_provider: providerLabel(preferredProvider),
        served_by: providerLabel(servedBy),
      });
      enqueueRuntimeEvents(
        [
          normalizeProviderFailover({
            preferredProvider,
            servedBy,
            attemptedProviders,
            ...(correlationId ? { correlationId } : {}),
          }),
        ],
        correlationId ? { correlationId } : {}
      );
    } catch {
      /* observability must never break the response path */
    }
  }

  /**
   * Applies the LOCAL_LLM_DISABLED kill-switch and falls back to the gemini
   * order when the preferred provider was filtered down to nothing (e.g.
   * DEFAULT_AI_PROVIDER=local while the local runtime is disabled).
   */
  private resolveProviderOrder<R>(
    orders: {
      local: [() => Promise<R | null>, LlmProviderId][];
      openai: [() => Promise<R | null>, LlmProviderId][];
      gemini: [() => Promise<R | null>, LlmProviderId][];
      gpustack: [() => Promise<R | null>, LlmProviderId][];
    },
    preferred: string
  ): [() => Promise<R | null>, LlmProviderId][] {
    const disabled = (env: string) =>
      ["1", "true"].includes((process.env[env] || "").toLowerCase());
    const localDisabled = disabled("LOCAL_LLM_DISABLED");
    const gpustackDisabled = disabled("GPUSTACK_DISABLED");
    const pick = (order: [() => Promise<R | null>, LlmProviderId][]) =>
      order.filter(
        ([, id]) => !(localDisabled && id === "local") && !(gpustackDisabled && id === "gpustack")
      );
    const filtered = {
      local: pick(orders.local),
      openai: pick(orders.openai),
      gemini: pick(orders.gemini),
      gpustack: pick(orders.gpustack),
    };
    const chosen = filtered[preferred as keyof typeof filtered] ?? filtered.gemini;
    return chosen.length > 0 ? chosen : filtered.gemini;
  }

  private async callGeminiText(
    system: string, 
    user: string, 
    options: GatewayOptions
  ): Promise<GatewayResponse | null> {
    const key = process.env.GEMINI_API_KEY;
    if (!key) return null;
    
    const model = process.env.GEMINI_MODEL || "gemini-3.8-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
    
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: `${system}\n\n${user}` }] }],
        generationConfig: { 
          temperature: options.temperature ?? 0.25, 
          maxOutputTokens: options.maxTokens ?? 1024 
        },
      }),
    });
    
    if (!res.ok) throw providerHttpError("gemini", res.status);
    const data = await readJson<GeminiResponse>(res);
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    
    return text
      ? {
          text,
          provider: "gemini",
          model,
          correlationId: options.correlationId,
          usage: this.geminiUsage(data),
        }
      : null;
  }

  private async callOpenAIText(
    system: string, 
    user: string,
    options: GatewayOptions
  ): Promise<GatewayResponse | null> {
    const key = process.env.OPENAI_API_KEY;
    if (!key) return null;
    
    const model = process.env.OPENAI_CHAT_MODEL || "gpt-4o-mini";
    
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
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
    
    if (!res.ok) throw providerHttpError("openai", res.status);
    const data = await readJson<OpenAIResponse>(res);
    const text = data?.choices?.[0]?.message?.content;
    
    return text
      ? {
          text,
          provider: "openai",
          model,
          correlationId: options.correlationId,
          usage: this.openAiUsage(data),
        }
      : null;
  }

  private async callGeminiObject<T>(
    system: string, 
    user: string,
    options: GatewayOptions
  ): Promise<ObjectGatewayResponse<T> | null> {
    const key = process.env.GEMINI_API_KEY;
    if (!key) return null;
    
    // For structured output, Gemini 2.0 Flash is preferred
    const model = process.env.GEMINI_MODEL || "gemini-3.8-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
    
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: `${system}\n\n${user}\n\nReturn ONLY valid JSON without markdown formatting.` }] }],
        generationConfig: { 
          temperature: options.temperature ?? 0.15, 
          maxOutputTokens: options.maxTokens ?? 1024,
          responseMimeType: "application/json",
        },
      }),
    });
    
    if (!res.ok) throw providerHttpError("gemini", res.status);
    const data = await readJson<GeminiResponse>(res);
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    
    if (text) {
      try {
        const cleanJson = text.replace(/```json|```/g, "").trim();
        const parsed = JSON.parse(cleanJson);
        return {
          object: parsed as T,
          provider: "gemini",
          model,
          correlationId: options.correlationId,
          usage: this.geminiUsage(data),
        };
      } catch (err) {
        console.warn("[ai-gateway] Failed to parse JSON from Gemini", err);
      }
    }
    
    return null;
  }

  private async callOpenAIObject<T>(
    system: string, 
    user: string,
    options: GatewayOptions
  ): Promise<ObjectGatewayResponse<T> | null> {
    const key = process.env.OPENAI_API_KEY;
    if (!key) return null;
    
    const model = process.env.OPENAI_CHAT_MODEL || "gpt-4o-mini";
    
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
      body: JSON.stringify({
        model,
        temperature: options.temperature ?? 0.15,
        max_tokens: options.maxTokens ?? 1024,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });
    
    if (!res.ok) throw providerHttpError("openai", res.status);
    const data = await readJson<OpenAIResponse>(res);
    const text = data?.choices?.[0]?.message?.content;
    
    if (text) {
      try {
        const parsed = JSON.parse(text);
        return {
          object: parsed as T,
          provider: "openai",
          model,
          correlationId: options.correlationId,
          usage: this.openAiUsage(data),
        };
      } catch (err) {
        console.warn("[ai-gateway] Failed to parse JSON from OpenAI", err);
      }
    }
    
    return null;
  }

  /**
   * Sovereign self-hosted GPUStack gateway (OpenAI-compatible). Returns null
   * when GPUSTACK_BASE_URL is unset or the gateway has no usable model, so
   * callers fall through to the next provider in the failover order.
   */
  private async callGPUStackText(
    system: string,
    user: string,
    options: GatewayOptions
  ): Promise<GatewayResponse | null> {
    const provider = GPUStackProvider.fromEnv();
    if (!provider) return null;

    const out = await provider.chat(system, user, {
      temperature: options.temperature,
      maxTokens: options.maxTokens,
      timeoutMs: options.timeoutMs,
    });
    return out
      ? {
          text: out.text,
          provider: "gpustack",
          model: out.model,
          correlationId: options.correlationId,
          usage: out.usage,
        }
      : null;
  }

  private async callGPUStackObject<T>(
    system: string,
    user: string,
    options: GatewayOptions
  ): Promise<ObjectGatewayResponse<T> | null> {
    const provider = GPUStackProvider.fromEnv();
    if (!provider) return null;

    const out = await provider.chat(
      `${system}\n\nReturn ONLY valid JSON without markdown formatting.`,
      user,
      {
        temperature: options.temperature ?? 0.15,
        maxTokens: options.maxTokens,
        timeoutMs: options.timeoutMs,
      }
    );
    if (!out?.text) return null;

    try {
      const cleanJson = out.text.replace(/```json|```/g, "").trim();
      return {
        object: JSON.parse(cleanJson) as T,
        provider: "gpustack",
        model: out.model,
        correlationId: options.correlationId,
        usage: out.usage,
      };
    } catch (err) {
      console.warn("[ai-gateway] Failed to parse JSON from GPUStack", err);
      return null;
    }
  }

  /**
   * Local OpenAI-compatible runtime (llamafile / llama.cpp server).
   * Configured via LOCAL_LLM_BASE_URL (default http://127.0.0.1:8081/v1) and
   * optional LOCAL_LLM_MODEL; when unset the model id is discovered from
   * GET /v1/models and cached for 60s. Returns null when the runtime is
   * absent so callers fall through to the next provider or template.
   */
  private localBaseUrl(): string {
    return (process.env.LOCAL_LLM_BASE_URL || "http://127.0.0.1:8081/v1").replace(/\/+$/, "");
  }

  private localModelCache: { id: string; at: number } | null = null;

  private async resolveLocalModel(): Promise<string | null> {
    const envModel = process.env.LOCAL_LLM_MODEL;
    if (envModel) return envModel;
    if (this.localModelCache && Date.now() - this.localModelCache.at < 60_000) {
      return this.localModelCache.id;
    }
    try {
      const res = await fetch(`${this.localBaseUrl()}/models`, {
        signal: AbortSignal.timeout(2_000),
      });
      if (!res.ok) return null;
      const data = await readJson<OpenAIModelsResponse>(res);
      const id = data?.data?.find((m) => typeof m.id === "string" && m.id)?.id;
      if (!id) return null;
      this.localModelCache = { id, at: Date.now() };
      return id;
    } catch {
      return null;
    }
  }

  private async callLocalChat(
    system: string,
    user: string,
    options: GatewayOptions
  ): Promise<{ text: string; model: string; usage: GatewayUsage } | null> {
    const model = await this.resolveLocalModel();
    if (!model) return null;

    const res = await fetch(`${this.localBaseUrl()}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Small local models generate slowly (~6 tok/s on CPU); cap output so
      // a typical grounded answer completes inside the timeout.
      signal: AbortSignal.timeout(options.timeoutMs ?? 55_000),
      body: JSON.stringify({
        model,
        temperature: options.temperature ?? 0.25,
        max_tokens: options.maxTokens ?? 300,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });

    if (!res.ok) throw providerHttpError("local", res.status);
    const data = await readJson<OpenAIResponse>(res);
    const text = data?.choices?.[0]?.message?.content;

    return text
      ? { text, model: data.model || model, usage: this.openAiUsage(data) }
      : null;
  }

  private async callLocalText(
    system: string,
    user: string,
    options: GatewayOptions
  ): Promise<GatewayResponse | null> {
    const out = await this.callLocalChat(system, user, options);
    return out
      ? {
          text: out.text,
          provider: "local",
          model: out.model,
          correlationId: options.correlationId,
          usage: out.usage,
        }
      : null;
  }

  private async callLocalObject<T>(
    system: string,
    user: string,
    options: GatewayOptions
  ): Promise<ObjectGatewayResponse<T> | null> {
    const out = await this.callLocalChat(
      `${system}\n\nReturn ONLY valid JSON without markdown formatting.`,
      user,
      options
    );
    if (!out?.text) return null;

    try {
      const cleanJson = out.text.replace(/```json|```/g, "").trim();
      return {
        object: JSON.parse(cleanJson) as T,
        provider: "local",
        model: out.model,
        correlationId: options.correlationId,
        usage: out.usage,
      };
    } catch (err) {
      console.warn("[ai-gateway] Failed to parse JSON from local provider", err);
      return null;
    }
  }

  /**
   * REQ-SEC-055: after a successful provider call, record provider-MEASURED
   * token usage against the current request's principal (bound by
   * authMiddleware via AsyncLocalStorage request scope). Unmeasured usage
   * (`measured === false`) counts nothing — token counts are never fabricated.
   * Fire-and-forget: accounting must never delay or fail the response.
   */
  private recordTokenUsage(resp: {
    provider: LlmProviderId;
    model: string;
    usage?: GatewayUsage;
  }): void {
    const usage = resp.usage;
    if (!usage?.measured || typeof usage.totalTokens !== 'number' || usage.totalTokens <= 0) {
      return;
    }
    const userId = currentRequestScope()?.userId;
    if (!userId) return;
    void usageService
      .recordTokenUsage(userId, usage.totalTokens, {
        provider: resp.provider,
        model: resp.model,
      })
      .catch(() => undefined);
  }

  /**
   * Entitlement pre-check (multi-tenancy task 2.15): when a tenant context is
   * active, verify ai_request headroom BEFORE any provider is invoked, so an
   * at-limit tenant gets ENTITLEMENT_EXCEEDED with zero provider calls.
   * Callers without tenant context (internal jobs, public surfaces) pass.
   */
  private async assertTenantEntitlement(): Promise<void> {
    const tenantKey = getCurrentTenantKey();
    if (!tenantKey) return;
    await assertEntitlement(tenantKey, "ai_request");
  }

  /**
   * Wraps a provider attempt so every invocation that reaches the provider
   * writes one PlatformUsageEvent (task 2.3). Circuit-breaker-skipped
   * providers never invoke fn, so they record nothing; pre-invocation
   * failures inside fn surface as outcome 'error' events.
   */
  private meterProviderAttempt<R extends { model?: string; usage?: GatewayUsage } | null>(
    providerId: LlmProviderId,
    operation: string,
    fn: () => Promise<R>,
    options: GatewayOptions
  ): () => Promise<R> {
    return async () => {
      const startedAt = Date.now();
      const alsMetering = getMeteringContext();
      const base = {
        provider: providerId === "none" ? undefined : providerId,
        operation,
        actorId: options.metering?.actorId,
        correlationId:
          options.metering?.correlationId ??
          options.correlationId ??
          alsMetering?.correlationId,
        idempotencyKey: options.metering?.idempotencyKey ?? alsMetering?.idempotencyKey,
      };
      try {
        const out = await fn();
        const usage = out?.usage;
        void recordGatewayUsage({
          ...base,
          model: out?.model ?? undefined,
          inputTokens: usage?.promptTokens ?? null,
          outputTokens: usage?.completionTokens ?? null,
          totalTokens: usage?.totalTokens ?? null,
          durationMs: Date.now() - startedAt,
          outcome: out ? "success" : "empty",
        });
        return out;
      } catch (error) {
        void recordGatewayUsage({
          ...base,
          durationMs: Date.now() - startedAt,
          outcome: "error",
        });
        throw error;
      }
    };
  }

  /** Bounded retries for transient provider failures. */
  private async executeWithRetry<T>(
    fn: () => Promise<T | null>,
    options: GatewayOptions
  ): Promise<T | null> {
    const attempts = Math.max(1, (options.retries ?? 2) + 1);
    let lastError: unknown;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await fn();
      } catch (error) {
        lastError = error;
        // REQ-SEC-041: auth failures are non-retryable — a bad credential
        // cannot heal within the retry window.
        if (isProviderAuthError(error)) {
          throw error;
        }
        if (attempt < attempts) {
          await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
        }
      }
    }

    // Rethrow so the per-provider circuit breaker observes real failures;
    // callers already catch and fall through to the next provider.
    throw lastError instanceof Error ? lastError : new Error("provider retries exhausted");
  }

  /** Gemini reports usage under `usageMetadata`. */
  private geminiUsage(data: any): GatewayUsage {
    const meta = data?.usageMetadata;
    if (!meta || typeof meta.totalTokenCount !== 'number') {
      return { measured: false };
    }
    return {
      measured: true,
      totalTokens: meta.totalTokenCount,
      promptTokens: meta.promptTokenCount,
      completionTokens: meta.candidatesTokenCount,
    };
  }

  /** OpenAI reports usage under `usage`. */
  private openAiUsage(data: any): GatewayUsage {
    const usage = data?.usage;
    if (!usage || typeof usage.total_tokens !== 'number') {
      return { measured: false };
    }
    return {
      measured: true,
      totalTokens: usage.total_tokens,
      promptTokens: usage.prompt_tokens,
      completionTokens: usage.completion_tokens,
    };
  }
}

export const aiGateway = new AIGatewayService();
