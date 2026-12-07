/**
 * Hybrid graph + vector + keyword ranking for Navigator / Omni grounding.
 *
 * Score fusion:
 *   final = w_keyword * keyword + w_vector * vector + w_graph * graphEvidence + w_recency * recency
 *
 * AutoResearch flywheel (schema v2): all fusion knobs are read through
 * resolveConfig() so the shadow canary route can serve a candidate
 * RETRIEVAL_CONFIG override without touching the production module.
 */

import { retrieveWorld } from "./github-pinned.service";
import { similaritySearch, type SimilarityHit } from "./embedding.service";
import { prisma } from "../database";
// AUTO-MUTABLE: weights are tuned nightly by workers/autoresearch — do not
// hardcode fusion weights here; read them from the ratchet target file.
import {
  RETRIEVAL_CONFIG,
  type RerankerConfig,
  type RetrievalWeights,
} from "../../../workers/autoresearch/retrieval_config";

/**
 * Request-scoped view of the mutable retrieval config. Structurally identical
 * to RETRIEVAL_CONFIG but plain-data so the shadow canary route can pass a
 * candidate config loaded from workers/autoresearch/shadow/<hash>.json.
 */
export interface RetrievalConfigView {
  weights: RetrievalWeights;
  recencyDecayHalfLifeDays: number;
  reranker: RerankerConfig;
}

/**
 * Resolve the effective config: the production RETRIEVAL_CONFIG unless a
 * request-scoped override (shadow canary) is supplied. Missing fields fall
 * back to the incumbent values so a partial override can never produce an
 * out-of-bounds or undefined parameter.
 */
export function resolveConfig(override?: Partial<RetrievalConfigView> | null): RetrievalConfigView {
  const base = RETRIEVAL_CONFIG;
  const w = override?.weights ?? base.weights;
  return {
    weights: {
      keyword: Number.isFinite(w.keyword) ? w.keyword : base.weights.keyword,
      vector: Number.isFinite(w.vector) ? w.vector : base.weights.vector,
      graph: Number.isFinite(w.graph) ? w.graph : base.weights.graph,
      recency: Number.isFinite(w.recency) ? w.recency : base.weights.recency,
    },
    recencyDecayHalfLifeDays:
      Number.isFinite(override?.recencyDecayHalfLifeDays) && (override?.recencyDecayHalfLifeDays ?? 0) > 0
        ? (override!.recencyDecayHalfLifeDays as number)
        : base.recencyDecayHalfLifeDays,
    reranker: {
      enabled: Boolean(override?.reranker?.enabled ?? base.reranker.enabled),
      vectorBoost: Number.isFinite(override?.reranker?.vectorBoost)
        ? (override!.reranker!.vectorBoost as number)
        : base.reranker.vectorBoost,
      provenanceBoost: Number.isFinite(override?.reranker?.provenanceBoost)
        ? (override!.reranker!.provenanceBoost as number)
        : base.reranker.provenanceBoost,
    },
  };
}

export interface HybridRetrievalResult {
  query: string;
  explanation: string;
  projects: any[];
  technologies: any[];
  artifacts: any[];
  groundedEvidenceCount: number;
  ranking: {
    mode: "hybrid" | "keyword-only";
    vectorHits: number;
    weights: { keyword: number; vector: number; graph: number; recency: number };
  };
}

function clamp01(n: number) {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function keywordScore(query: string, text: string): number {
  const q = query.toLowerCase().split(/\W+/).filter((t) => t.length > 2);
  if (!q.length) return 0;
  const hay = (text || "").toLowerCase();
  let hits = 0;
  for (const t of q) if (hay.includes(t)) hits++;
  return clamp01(hits / q.length);
}

/**
 * Parameterized exponential decay (REQ-3): score = 0.5 ** (days / halfLife),
 * clamped to [0.25, 1.0]. The 0.25 floor matches the legacy terminal bucket;
 * entities with no timestamp keep the legacy neutral 0.3.
 */
function recencyScore(iso: string | Date | null | undefined, halfLifeDays: number): number {
  if (!iso) return 0.3;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return 0.3;
  const days = (Date.now() - t) / (1000 * 60 * 60 * 24);
  if (!Number.isFinite(days) || days < 0) return 1;
  const halfLife = Number.isFinite(halfLifeDays) && halfLifeDays > 0 ? halfLifeDays : 90;
  return Math.max(0.25, Math.min(1.0, 0.5 ** (days / halfLife)));
}

/**
 * Minimal deterministic reranker (REQ-4): a pure re-weighting applied after
 * the fusion sort — no model call, no extra cost. Neutral at the default
 * boosts (vectorBoost = 1.0, provenanceBoost = 0.0), so `enabled: false`
 * or default boosts reproduce the pre-reranker ordering exactly.
 */
function applyReranker<T extends { _hybridScore: number; _scores?: { vector?: number }; _hasProvenance?: boolean }>(
  ranked: T[],
  reranker: RerankerConfig
): T[] {
  if (!reranker.enabled) return ranked;
  const vectorBoost = Number.isFinite(reranker.vectorBoost) ? reranker.vectorBoost : 1.0;
  const provenanceBoost = Number.isFinite(reranker.provenanceBoost) ? reranker.provenanceBoost : 0.0;
  if (vectorBoost === 1.0 && provenanceBoost === 0.0) return ranked;
  return ranked
    .map((item) => {
      const vec = clamp01(item._scores?.vector ?? 0);
      const prov = item._hasProvenance ? provenanceBoost : 0;
      const adjusted =
        item._hybridScore * (1 + (vectorBoost - 1.0) * vec) + prov;
      return { ...item, _hybridScore: adjusted };
    })
    .sort((a, b) => b._hybridScore - a._hybridScore);
}

/** Provenance-backed check mirroring the evaluator's has_provenance fields. */
function hasProvenance(entity: any): boolean {
  for (const field of ["sourceRef", "commitSha", "sha", "repository", "sourceUrl", "url"]) {
    const value = entity?.[field];
    if (typeof value === "string" && value.trim()) return true;
  }
  return false;
}

async function graphEvidenceScores(projectIds: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (!projectIds.length) return map;
  try {
    const rows: any[] = await prisma.$queryRawUnsafe(
      `
      SELECT project_id AS id, COUNT(*)::int AS c
      FROM world_model_artifacts
      WHERE project_id = ANY($1::text[])
      GROUP BY project_id
      `,
      projectIds
    );
    const max = Math.max(1, ...rows.map((r) => r.c || 0));
    for (const r of rows) map.set(r.id, clamp01((r.c || 0) / max));
  } catch {
    /* offline */
  }
  return map;
}

export async function retrieveWorldHybrid(
  query: string,
  limit = 12,
  configOverride?: Partial<RetrievalConfigView> | null
): Promise<HybridRetrievalResult> {
  const trimmed = query.trim();
  const cfg = resolveConfig(configOverride);
  const { keyword: W_KEYWORD, vector: W_VECTOR, graph: W_GRAPH, recency: W_RECENCY } = cfg.weights;
  const halfLife = cfg.recencyDecayHalfLifeDays;

  // Keyword / structured path (existing World Model retrieval)
  const base = await retrieveWorld(trimmed, limit * 2);

  // Vector path
  let vectorHits: SimilarityHit[] = [];
  try {
    vectorHits = await similaritySearch(trimmed, { limit: limit * 2 });
  } catch {
    vectorHits = [];
  }

  const vectorByProject = new Map<string, number>();
  const vectorByTechName = new Map<string, number>();
  for (const h of vectorHits) {
    if (h.entityType === "project") {
      vectorByProject.set(h.entityId, Math.max(vectorByProject.get(h.entityId) || 0, h.score));
    }
    if (h.entityType === "technology") {
      const name = (h.metadata as any)?.name || h.content.split("\n")[0];
      if (name) vectorByTechName.set(String(name).toLowerCase(), Math.max(vectorByTechName.get(String(name).toLowerCase()) || 0, h.score));
    }
  }

  // Merge project candidates from keyword + vector ids
  const projectMap = new Map<string, any>();
  for (const p of base.projects || []) projectMap.set(p.id, { ...p });

  // Fetch any vector-only project ids not in keyword results
  const missingIds = [...vectorByProject.keys()].filter((id) => !projectMap.has(id));
  if (missingIds.length) {
    try {
      const extra: any[] = await prisma.$queryRawUnsafe(
        `SELECT id,repository,name,description,url,metadata,last_observed_at AS "lastObservedAt"
         FROM world_model_projects WHERE id = ANY($1::text[])`,
        missingIds
      );
      for (const p of extra) projectMap.set(p.id, p);
    } catch {
      /* ignore */
    }
  }

  const graphScores = await graphEvidenceScores([...projectMap.keys()]);

  const fusedProjects = [...projectMap.values()]
    .map((p) => {
      const kw = keywordScore(
        trimmed,
        `${p.name} ${p.repository} ${p.description || ""} ${JSON.stringify(p.metadata || {})}`
      );
      const vec = vectorByProject.get(p.id) || 0;
      const graph = graphScores.get(p.id) || 0;
      const rec = recencyScore(p.lastObservedAt, halfLife);
      const score =
        W_KEYWORD * kw + W_VECTOR * vec + W_GRAPH * graph + W_RECENCY * rec;
      return {
        ...p,
        _hybridScore: score,
        _scores: { keyword: kw, vector: vec, graph, recency: rec },
        _hasProvenance: hasProvenance(p),
      };
    })
    .sort((a, b) => b._hybridScore - a._hybridScore);

  const rankedProjects = applyReranker(fusedProjects, cfg.reranker).slice(0, limit);

  const fusedTechs = (base.technologies || [])
    .map((t: any) => {
      const kw = keywordScore(trimmed, t.name || "");
      const vec = vectorByTechName.get(String(t.name || "").toLowerCase()) || 0;
      const score = W_KEYWORD * kw + W_VECTOR * vec + 0.2;
      return {
        ...t,
        _hybridScore: score,
        _scores: { keyword: kw, vector: vec, graph: 0, recency: 0 },
        _hasProvenance: hasProvenance(t),
      };
    })
    .sort((a: any, b: any) => b._hybridScore - a._hybridScore);

  const rankedTechs = applyReranker(fusedTechs, cfg.reranker).slice(0, limit);

  const mode = vectorHits.length > 0 ? "hybrid" : "keyword-only";

  let explanation = base.explanation || "";
  if (mode === "hybrid" && rankedProjects.length) {
    explanation = `Hybrid retrieval (keyword + vector + graph) for "${trimmed}" ranked ${rankedProjects.length} project(s). Top match: ${rankedProjects[0]?.name} (score ${rankedProjects[0]?._hybridScore?.toFixed?.(3) ?? "?"}). ${vectorHits.length} vector hit(s) contributed to ranking.`;
  }

  return {
    query: trimmed,
    explanation,
    projects: rankedProjects,
    technologies: rankedTechs,
    artifacts: base.artifacts || [],
    groundedEvidenceCount: rankedProjects.length + (base.artifacts?.length || 0),
    ranking: {
      mode,
      vectorHits: vectorHits.length,
      weights: {
        keyword: W_KEYWORD,
        vector: W_VECTOR,
        graph: W_GRAPH,
        recency: W_RECENCY,
      },
    },
  };
}
