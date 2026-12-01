import { geminiService } from "./gemini.service";
import { generateGroundedAnswer, LlmProviderId } from "./llm-grounded.service";

export interface NavigatorProject {
  name: string;
  description?: string;
  repository?: string;
}

/**
 * Result of a navigator retrieval, extended with the optional AI enrichment
 * metadata attached by the Gemini interactions layer and the grounded-answer
 * layer.
 */
export interface NavigatorResult {
  query: string;
  explanation: string;
  projects: NavigatorProject[];
  technologies: Array<{ name: string; projectCount?: number }>;
  artifacts: Array<{ path: string; kind?: string; sha?: string; projectName?: string }>;
  groundedEvidenceCount: number;
  ranking?: { mode?: string; vectorHits?: number };
  aiModel?: string;
  aiMode?: string;
  suggestions?: string[];
  llm?: {
    provider: LlmProviderId;
    model?: string;
    usedFallback: boolean;
    suggestions: string[];
  };
}

export interface NavigatorQueryOptions {
  /** Use hybrid (keyword + vector) retrieval. Defaults to true. */
  hybrid?: boolean;
  /** Optional multi-turn conversation history for the Gemini interactions layer. */
  history?: Array<{ role: "user" | "assistant"; text: string }>;
  /** Label used in fallback warnings so callers can identify themselves. */
  source?: string;
  /**
   * Caller-supplied scene context (e.g. the SORL lab HUD: scene, environment,
   * simulation boundary, active station/zone, interact mode). Forwards only
   * primitive fields to the reasoning layer so untrusted objects cannot
   * bloat or poison the prompt.
   */
  context?: SceneContext;
}

/** Flat, primitive scene context accepted from the host HUD. */
export type SceneContext = Record<string, string | number | boolean | null>;

/** Keep the forwarded context small and prompt-safe. */
const SCENE_CONTEXT_MAX_ENTRIES = 12;
const SCENE_CONTEXT_MAX_VALUE = 160;

/**
 * Bound an untrusted request body's `context` to flat primitive key/values.
 * Returns undefined when nothing usable survives.
 */
export function sanitizeSceneContext(raw: unknown): SceneContext | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: SceneContext = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= SCENE_CONTEXT_MAX_ENTRIES) break;
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(key)) continue;
    if (value === null) {
      out[key] = null;
    } else if (typeof value === "string") {
      const trimmed = value.trim().slice(0, SCENE_CONTEXT_MAX_VALUE);
      if (trimmed) out[key] = trimmed;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      out[key] = value;
    } else if (typeof value === "boolean") {
      out[key] = value;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/** Render scene context as a compact, delimited prompt block. */
function formatSceneContext(ctx: SceneContext): string {
  const lines = Object.entries(ctx).map(([k, v]) => `- ${k}: ${v === null ? "(none)" : String(v)}`);
  return `[SCENE CONTEXT — HOST HUD STATE]:\n${lines.join("\n")}`;
}

/**
 * Enriches a raw navigator retrieval result with two AI layers:
 *
 * 1. Deep interactive reasoning via the Gemini Interactions API
 *    (sets explanation / suggestions / aiModel / aiMode).
 * 2. A standardized grounded-answer layer that attaches an `llm` metadata
 *    block describing which provider answered.
 *
 * Both layers fail soft: if either AI call throws, the raw retrieval result
 * is returned with a clearly-labeled fallback `llm` block instead of
 * failing the whole request.
 */
export async function enrichNavigatorResult(
  result: NavigatorResult,
  options: NavigatorQueryOptions = {}
): Promise<NavigatorResult> {
  const label = options.source || "Navigator";
  const sceneContextBlock = options.context ? formatSceneContext(options.context) : "";

  // Layer 1: Gemini Interactions API reasoning. Bounded so a stalled
  // provider can never hang the request — layer 2 still answers below.
  try {
    const interactive = await Promise.race([
      geminiService.generateInteractiveResponse({
      prompt: result.query,
      history: options.history,
      groundedEntities: (result.projects || []).map((p) => ({
        name: p.name,
        type: "project",
        description: p.description,
        repository: p.repository,
      })),
      technologies: result.technologies,
      artifacts: result.artifacts,
      ...(sceneContextBlock ? { context: sceneContextBlock } : {}),
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Gemini interactions layer timed out")), 25_000)
      ),
    ]);

    if (interactive.explanation) {
      result.explanation = interactive.explanation;
    }
    result.suggestions = interactive.suggestions;
    result.aiModel = interactive.model;
    result.aiMode = interactive.mode;
  } catch (aiErr) {
    console.warn(`[${label}] Gemini reasoning fallback:`, aiErr);
  }

  // Layer 2: grounded answer with standardized llm metadata block
  try {
    const grounded = await generateGroundedAnswer({
      query: result.query,
      explanation: result.explanation,
      projects: result.projects,
      technologies: result.technologies,
      artifacts: result.artifacts,
      ranking: result.ranking,
      ...(options.context ? { sceneContext: options.context } : {}),
    });
    // Use grounded prose only if Interactions API didn't already set a rich explanation
    if (!result.explanation || grounded.provider !== "none") {
      result.explanation = grounded.text;
    }
    result.llm = {
      provider: grounded.provider,
      model: grounded.model,
      usedFallback: grounded.usedFallback,
      suggestions: grounded.suggestions,
    };
    // Prefer grounded suggestions if the interactions layer didn't provide any
    if (!result.suggestions?.length) {
      result.suggestions = grounded.suggestions;
    }
  } catch (groundedErr) {
    console.warn(`[${label}] Grounded answer fallback:`, groundedErr);
    result.llm = { provider: "none", usedFallback: true, suggestions: [] };
  }

  return result;
}
