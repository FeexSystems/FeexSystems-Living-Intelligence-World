/**
 * RETRIEVAL CONFIG — MUTABLE TARGET for the AutoResearch flywheel ratchet.
 *
 * ┌─────────────────────────────────────────────────────────────────────┐
 * │  AUTO-MUTABLE REGION — the ratchet_runner.py rewrites ONLY the      │
 * │  numeric/boolean literals inside RETRIEVAL_CONFIG on branch          │
 * │  `autoresearch/<timestamp>`. evaluator.py is IMMUTABLE (see          │
 * │  .githooks/pre-commit + CODEOWNERS) — never edit the scoring code.   │
 * └─────────────────────────────────────────────────────────────────────┘
 *
 * Schema v2 (see .claude/specs/autoresearch-flywheel/design.md §2):
 *   - weights.{keyword,vector,graph,recency}  — fusion weights (unchanged)
 *   - recencyDecayHalfLifeDays                — parameterized recency decay
 *   - reranker.{enabled,vectorBoost,provenanceBoost} — deterministic
 *     post-fusion re-weighting (identity when disabled/defaults)
 *
 * Deliberately EXCLUDED knobs (do not add without the pipeline work noted):
 *   - embeddingModel  — EXCLUDED (REQ-5): embedding.service.ts has no
 *     model-routed similaritySearch and there is no re-embedding pipeline
 *     to populate vectors for a second model. Adding the knob without both
 *     would mutate a parameter nothing reads.
 *   - chunkSize       — EXCLUDED (REQ-6): the retrieval path embeds whole
 *     entities (projects, technologies), not chunks; there is no chunked
 *     text path for a segmentation parameter to govern.
 *
 * Invariants the ratchet must preserve (enforced via search_space.json):
 *   - each weight ∈ [0, 1]; the four weights renormalize to ≈ 1.0
 *     (accepted band [0.8, 1.2] before runtime normalization).
 *   - recencyDecayHalfLifeDays ∈ [7, 3650].
 *   - reranker.vectorBoost ∈ [0.5, 2.0]; reranker.provenanceBoost ∈ [0.0, 1.0].
 */

export const RETRIEVAL_CONFIG_SCHEMA_VERSION = 2;

export interface RetrievalWeights {
  /** Full-text / keyword-match contribution to the hybrid score. */
  keyword: number;
  /** pgvector cosine-similarity contribution. */
  vector: number;
  /** Graph-evidence (artifact/relationship density) contribution. */
  graph: number;
  /** Recency decay contribution. */
  recency: number;
}

export interface RerankerConfig {
  /** Master switch for the deterministic post-fusion reranker. */
  enabled: boolean;
  /**
   * Neutral = 1.0. Values > 1.0 amplify the vector-score contribution;
   * values < 1.0 dampen it. Applied as a multiplicative adjustment on the
   * fused score proportional to the entity's vector score.
   */
  vectorBoost: number;
  /** Additive bonus (0..1 scale) for entities with provenance evidence. */
  provenanceBoost: number;
}

export const RETRIEVAL_CONFIG: {
  schemaVersion: number;
  weights: RetrievalWeights;
  // AUTO-MUTABLE: recencyDecayHalfLifeDays — days for the recency score to
  // halve (score = 0.5 ** (days / halfLife), clamped to [0.25, 1.0]).
  // Bounds: [7, 3650]; default 90 approximates the legacy bucket curve.
  recencyDecayHalfLifeDays: number;
  // AUTO-MUTABLE: reranker — deterministic post-fusion re-weighting applied
  // inside hybrid-retrieval.service.ts after the fusion sort. Identity when
  // enabled=false or when boosts sit at their neutral defaults (1.0 / 0.0).
  reranker: RerankerConfig;
} = {
  schemaVersion: 2,
  weights: {
    keyword: 0.35,
    vector: 0.4,
    graph: 0.15,
    recency: 0.1,
  },
  recencyDecayHalfLifeDays: 90,
  reranker: {
    enabled: false,
    vectorBoost: 1.0,
    provenanceBoost: 0.0,
  },
};

/** Sum of the four fusion weights (used by the evaluator's sanity checks). */
export function retrievalWeightSum(): number {
  const w = RETRIEVAL_CONFIG.weights;
  return w.keyword + w.vector + w.graph + w.recency;
}
