/**
 * RETRIEVAL CONFIG — MUTABLE TARGET for the AutoResearch ratchet.
 *
 * ┌─────────────────────────────────────────────────────────────────────┐
 * │  AUTO-MUTABLE REGION — the ratchet_runner.py rewrites ONLY the      │
 * │  numeric literals inside RETRIEVAL_CONFIG.weights on branch         │
 * │  `autoresearch/<timestamp>`. evaluator.py is IMMUTABLE (see         │
 * │  .githooks/pre-commit + CODEOWNERS) — never edit the scoring code.  │
 * └─────────────────────────────────────────────────────────────────────┘
 *
 * Scope note: these are the ONLY live tunables in the retrieval path —
 * hybrid-retrieval.service.ts consumes exactly these four fusion weights.
 * Chunk geometry and graph-hop depth do not exist as parameters anywhere
 * in server/ retrieval code, so the ratchet does not pretend to tune them.
 *
 * Invariants the ratchet must preserve (enforced by evaluator.py bounds):
 *   - each weight ∈ [0, 1]; the four weights renormalize to ≈ 1.0
 *     (accepted band [0.8, 1.2] before runtime normalization).
 */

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

export const RETRIEVAL_CONFIG: {
  weights: RetrievalWeights;
} = {
  weights: {
    keyword: 0.35,
    vector: 0.4,
    graph: 0.15,
    recency: 0.1,
  },
};

/** Sum of the four fusion weights (used by the evaluator's sanity checks). */
export function retrievalWeightSum(): number {
  const w = RETRIEVAL_CONFIG.weights;
  return w.keyword + w.vector + w.graph + w.recency;
}
