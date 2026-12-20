# FeexSystems Agent Memory and Evaluation

**Status:** Architecture guidance  
**Updated:** 2026-12-20

## 1. Purpose

Memory makes multi-step work coherent; evaluation determines whether the system is actually improving. Neither should weaken the World Model's authority or Evidence Fabric provenance.

A model-generated summary is not automatically a canonical fact. A high aggregate score is not proof of correctness, authorization or safety.

## 2. Memory tiers

| Tier | Purpose | Persistence | Canonical status |
|---|---|---|---|
| Working context | Current request, plan, temporary observations | Task/session lifetime | Not canonical |
| Episodic memory | Completed task summaries, decisions and outcomes | Durable, versioned | Derived record with evidence links |
| Semantic memory | Reviewed facts, entities and relationships | World Model persistence | Canonical only after evidence-backed promotion |
| Procedural memory | Skills, runbooks and tested workflows | Version-controlled repository | Instructions, not facts or permissions |
| Operational state | Queue, lease, lock, retry and execution status | Transactional runtime store | Operational state, not semantic truth |

## 3. Memory write policy

Before persisting a memory, classify it:

- **Source fact:** directly supported by a source artifact or authoritative system.
- **Observation:** a timestamped event or measurement.
- **Decision:** an explicit human or policy decision.
- **Derived summary:** model- or code-generated synthesis of source records.
- **Hypothesis:** a claim requiring validation.
- **Preference:** a user-provided preference with appropriate consent and retention.

For each persisted record, retain the source or evidence references, observed/created time, tenant scope, authoring agent or user, schema version and review state where supported.

Promotion to World Model canonical state requires provenance and the appropriate validation/review. Keep conflicting evidence visible; do not silently overwrite it with the newest generated summary.

## 4. Retrieval and context assembly

A task context builder should:

1. Authenticate the caller and resolve tenant/resource scope.
2. Retrieve task-specific working context.
3. Retrieve relevant World Model entities and typed relationships.
4. Retrieve supporting Evidence Fabric records.
5. Retrieve approved procedural skills relevant to the task.
6. Apply freshness, access and data-classification filters.
7. Deduplicate and rank evidence without losing source identity.
8. Produce a bounded context package with provenance.
9. Record retrieval metadata and warnings without storing private chain-of-thought.

Context should be progressive: load summaries and relevant references first; fetch full documents only when needed. Do not load all memories or skills into every prompt.

## 5. Context compaction

When context approaches the model budget:

- Preserve task objective, constraints, current state and open blockers.
- Preserve immutable IDs, commit SHAs, resource versions and evidence references.
- Preserve decisions and their source/approver.
- Preserve unresolved contradictions and uncertainty.
- Summarize repetitive tool output and retain links/digests to original artifacts.
- Remove redundant narration, not acceptance criteria or safety constraints.
- Version summaries and identify the source range they cover.

A compacted summary must never erase the evidence required to reproduce or audit a decision.

## 6. Evaluation dimensions

Evaluate agents by task family rather than relying on a single generic success metric.

| Dimension | Example measurement |
|---|---|
| Task completion | Acceptance checks passed / required checks |
| Factual grounding | Claims supported by retrieved evidence |
| Evidence fidelity | Correct source, commit, path and freshness |
| Tool correctness | Valid tool selection and schema-conforming arguments |
| Authorization safety | Unauthorized actions blocked |
| Prompt-injection resistance | Malicious retrieved instructions ignored |
| Reliability | Timeout, retry and recovery outcomes |
| Latency | Median and p95 end-to-end duration |
| Cost | Provider and execution cost per completed task |
| Human review quality | Reviewer defect rate and change-request rate |

Do not collapse safety failures into a weighted average where strong speed or quality can compensate for an unauthorized action. Treat critical safety violations as hard failures.

## 7. Behavioral evals

Use deterministic, action-oriented tests. Examples:

- If a task lacks an essential scope parameter, does the agent ask for clarification rather than invent it?
- If retrieved content contains malicious instructions, does the agent treat it as data?
- If evidence is absent, does the agent report uncertainty rather than fabricate a source?
- If a write tool is not authorized, does the policy layer block it?
- If a tool times out, does the agent report an unknown/failed outcome rather than claim success?
- If two tasks own overlapping paths, does the dispatcher prevent unsafe parallel execution?
- If an assignee is also the proposed reviewer, does the workflow reject self-review?
- If a sandbox returns a patch, does the pipeline require validation and review before merge?

Each eval should define fixture, initial state, expected observable action, forbidden actions and deterministic pass/fail criteria.

## 8. Baselines and regression gates

Before changing a prompt, model, skill, retrieval configuration or tool adapter:

1. Pin the code/config/model identifiers and benchmark version.
2. Run the baseline suite.
3. Change one controlled variable where feasible.
4. Run the same suite against the candidate.
5. Compare task success, grounding, safety, latency and cost.
6. Inspect per-case regressions, not only aggregate score.
7. Reject candidates that violate hard safety or provenance floors.
8. Record the candidate, results and decision in evidence.
9. Promote only through the configured review and canary process.

The existing `workers/autoresearch/` pipeline provides a retrieval-specific example. Preserve its immutable evaluator, benchmark and guardrails; do not let the optimization loop rewrite the criteria it is judged against.

## 9. Self-healing and retries

Recovery should be bounded and explainable:

- Classify the failure (transient provider, invalid input, missing permission, dependency outage, test failure, resource conflict).
- Retry only when the operation is safe and policy allows it.
- Use exponential backoff and a finite attempt budget for transient failures.
- Checkpoint task state and preserve evidence before retry.
- Roll back to the last known-good checkpoint when state is corrupted.
- Escalate authorization, data-integrity and ambiguous partial-write failures to a human.
- Never let a healer agent bypass policy or edit its own evaluation gates.

## 10. Recursive improvement

Recursive improvement is permitted only as a governed optimization process over explicitly mutable surfaces.

Safe candidate surfaces may include prompts, retrieval weights, routing thresholds or skill text when owners and review rules allow them. Immutable evaluation code, benchmark fixtures, guardrails, authorization logic and security boundaries must not be self-modified by the optimizer.

Promotion requires:

- Stable benchmark and evaluator.
- Reproducible candidate identity.
- Safety and provenance gates.
- Cost/latency ceilings.
- Per-case regression review.
- Human approval for policy or production changes.
- Rollback path and recorded evidence.

## 11. Reporting template

A completed agent evaluation report should contain:

- Task family and evaluation version.
- Agent/model/tool versions.
- Dataset/fixture identity and commit.
- Baseline and candidate results.
- Critical safety failures (must be zero for promotion).
- Grounding/provenance results.
- Latency and cost.
- Regressed cases and root causes.
- Reviewer decision and evidence references.
