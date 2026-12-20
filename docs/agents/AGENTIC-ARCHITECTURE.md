# FeexSystems Agentic Architecture

**Status:** Architecture guidance; existing and proposed elements are labelled separately  
**Updated:** 2026-12-20  
**Repository:** `FeexSystems/FeexSystems-Living-Intelligence-World`

## 1. Architectural doctrine

> **The LLM interprets the World Model; it does not become the World Model.**

The database-backed World Model is the canonical representation of projects, repositories, artifacts, relationships and observed events. Evidence Fabric records why a claim is supported. Models may interpret, retrieve, classify, plan and propose actions; they must not silently create canonical facts or bypass application authorization.

Agentic infrastructure is a controlled application capability built on that substrate. It is not an autonomous authority layer.

## 2. Existing system components

The repository already contains these architectural surfaces:

- **FEEX ORCHESTRATOR PRIME:** supervisory command structure documented in `.agents/feex-command/FEEX-AGENT-COMMAND-BRIEFING.md`.
- **Specialist roster:** agent definitions and responsibilities in `.agents/feex-command/agents.registry.json`.
- **Task and evidence registers:** schema-validated coordination records under `.agents/feex-command/registers/` and `.agents/feex-command/registers-schemas/`.
- **Skills ecosystem:** source catalog, skill directories and review guidance under `.agents/` and `docs/architecture/AGENT_SKILLS_ECOSYSTEM.md`.
- **World Model and Evidence Fabric:** canonical state and provenance.
- **Navigator:** grounded retrieval and explanation.
- **Omni-Command:** validated orchestration request/response and streaming.
- **Provider-neutral AI services:** application-facing provider abstraction and provider adapters.
- **E2B execution:** optional isolated execution provider behind a server-side boundary.
- **AutoResearch:** bounded retrieval configuration optimization with an evaluator and guardrails.

The presence of code or documentation does not prove production configuration, feature activation or live service availability.

## 3. Responsibility boundaries

| Layer | Responsibility | Must not do |
|---|---|---|
| User/operator | Defines intent, scope and approval | Delegate unbounded authority |
| FEEX ORCHESTRATOR PRIME | Decomposes work, dispatches, tracks, reviews evidence and escalates | Self-approve consequential work or become product-code owner |
| Specialist agent | Performs one bounded task within owned paths | Change another task's owned paths or approve its own consequential change |
| Planner/model | Proposes plan, tool choice and structured output | Directly execute arbitrary side effects |
| Policy/authorization | Checks identity, tenant, role, capability, resource, risk and approval | Trust model-generated claims of authorization |
| Tool adapter | Executes one typed, allowlisted capability | Accept arbitrary command or URL without policy validation |
| World Model | Stores canonical entities and relationships | Store unsupported model-generated assertions as fact |
| Evidence Fabric | Records source, provenance, verification and observation | Treat a generated summary as source evidence |
| Sandbox | Executes bounded, isolated work | Hold general production credentials or write default branch |
| Evaluator | Measures task outcomes against explicit criteria | Rewrite its own acceptance criteria to pass |

## 4. Agent lifecycle

Use the following logical lifecycle. Existing implementations may expose different state names; adapt to their actual schemas rather than introducing incompatible enums.

```text
REQUESTED
  -> SCOPED
  -> PLANNED
  -> AUTHORIZED
  -> DISPATCHED
  -> RUNNING
  -> RESULT_CAPTURED
  -> VALIDATED
  -> REVIEW_REQUIRED
  -> APPROVED
  -> COMPLETED
```

Terminal or exception states include `REJECTED`, `BLOCKED`, `FAILED`, `CANCELLED`, `TIMED_OUT` and `NEEDS_HUMAN`. A result may be completed without being approved for a consequential downstream action.

### Required task envelope

Use the existing task schema as the source of truth. A task should identify:

- Stable task ID and objective.
- Requester and tenant/resource scope.
- Assignee and a different reviewer.
- Owned paths or resource identifiers.
- Gate and dependencies.
- Allowed tools and execution profile.
- Acceptance checks and expected evidence.
- Budget, time and output ceilings.
- Approval requirements and rollback/compensation strategy.
- Current status and timestamps.

Do not add fields to the live task schema without reviewing every producer, consumer, validator and test.

## 5. Reasoning and tool-use loop

The model may use a bounded ReAct-style loop internally:

1. **Observe:** obtain the user request and authorized context.
2. **Ground:** retrieve relevant World Model entities, relationships and evidence.
3. **Plan:** produce a structured plan with assumptions, dependencies and acceptance criteria.
4. **Authorize:** ask the policy layer whether each proposed capability is allowed.
5. **Act:** call only typed, allowlisted tools with validated arguments.
6. **Observe result:** capture the authoritative tool response, including failure.
7. **Validate:** check output schema, resource scope, provenance and acceptance criteria.
8. **Reflect:** classify failure or uncertainty; retry only when the operation is safe and retry policy permits.
9. **Report:** provide outcome, evidence, open risks and required human decisions.

The private model reasoning trace is not an evidence record. Persist task intent, tool name, validated arguments or redacted argument digest, authorization decision, result metadata, evidence references and outcome. Avoid storing hidden chain-of-thought or secrets.

## 6. Delegation and parallel execution

Use FEEX ORCHESTRATOR PRIME and the existing registry. Do not create a parallel agent roster.

Delegation rules:

- One accountable assignee per task.
- Reviewer identity differs from assignee for consequential work.
- Declare owned paths before dispatch.
- Do not run tasks in parallel when owned paths overlap.
- Resolve dependencies before starting downstream gates.
- Use isolated Git branches or worktrees for independent code tasks.
- Pin the base commit and record the final commit SHA.
- Require the same acceptance checks for agent-authored and human-authored changes.
- Collect structured TaskReports and EvidenceEntries; reject unsourced claims.
- The Prime re-runs at least one acceptance check before review handoff, as specified in the existing briefing.

Parallelism is a throughput optimization, not a relaxation of review or merge policy.

## 7. Tool contract

A tool is a capability, not a prompt instruction. Every tool adapter must expose a stable, typed contract and enforce policy outside the model.

Minimum contract properties:

- Stable tool identifier and version.
- Input schema and output schema.
- Authentication and tenant/resource scope.
- Required capability/permission.
- Risk classification and side-effect description.
- Idempotency behavior.
- Timeout, retry and output limits.
- Audit event and evidence mapping.
- Error taxonomy.

Prefer read-only operations first. For writes, require explicit authorization and, where the risk policy demands it, a human confirmation tied to the exact action summary.

## 8. Memory and World Model relationship

Memory is not one undifferentiated prompt transcript.

- **Working context:** temporary task-scoped context; expires with the task unless promoted.
- **Episodic memory:** completed task summaries and outcomes with evidence links.
- **Semantic memory:** reviewed, normalized facts and relationships in the World Model.
- **Procedural memory:** versioned skills, playbooks and tested workflows.
- **Operational state:** queues, locks, leases and execution state stored in appropriate transactional systems.

Only evidence-backed and policy-approved facts may be promoted into canonical semantic state. Model-generated summaries remain derived artifacts and must retain their source references, timestamp and confidence/uncertainty metadata where the application schema supports them.

## 9. Provider routing

Route through existing provider-neutral AI services. Do not bind domain services directly to vendor SDKs.

A routing policy may consider:

- Task class and required capability.
- Context length and structured-output support.
- Latency and availability.
- Data classification and residency constraints.
- Cost budget and token ceilings.
- Provider health and rate limits.
- Evaluation performance on the task family.

Model routing is a proposed policy layer unless the current source explicitly implements the required classifier and policy. Never infer configured provider credentials or live availability from dependency presence.

## 10. Eventing and observability

Reuse the existing World Model event bus and SSE patterns where appropriate. Correlate each task, agent run, tool invocation and evidence record with stable identifiers.

Capture at minimum:

- Task/run ID, agent ID and agent definition version.
- Repository commit or resource version.
- Model/provider identifier and model version when available.
- Tool identifier and tool version.
- Authorization and approval decisions.
- Start/end timestamps, duration and terminal state.
- Token/cost metadata when returned by the provider.
- Retry count and failure category.
- Evidence references and output digests.

Do not log API keys, raw credentials, unrestricted private prompts or sensitive customer data. Use structured status labels: `LIVE`, `CACHED`, `FALLBACK`, `UNAVAILABLE`, `ERROR`, `SIMULATED`, `VERIFIED`.

## 11. Implementation sequence

### Phase A — Documentation and inventory
- Preserve current agent registry, task/evidence schemas and skill directories.
- Inventory actual agent routes, provider adapters, MCP dispatch and sandbox profiles.
- Map every capability to code, tests, authorization and runtime configuration.
- Mark gaps without silently representing them as implemented.

### Phase B — Contract and policy alignment
- Reconcile task and evidence contracts with existing schemas.
- Define tool risk classes and capability permissions.
- Add tests for tenant isolation, reviewer separation, ownership conflicts and gate dependencies.
- Keep the World Model and Evidence Fabric canonical.

### Phase C — Controlled execution
- Use fixed, allowlisted sandbox profiles.
- Add bounded time, concurrency, output and spend policies.
- Return structured reports and patch artifacts.
- Require human review before repository writes, merge or deployment.

### Phase D — Evaluation and optimization
- Add deterministic task-family evals.
- Measure success, evidence correctness, safety violations, latency and cost.
- Promote only changes that pass quality and safety gates.
- Preserve evaluator and benchmark integrity.

## 12. Non-goals

This architecture does not authorize unrestricted shell access, self-modifying production agents, automatic merge/deploy, arbitrary third-party plugin execution, unrestricted internet egress, production-secret exposure, or direct robot/physical actuation. Those require separate designs, explicit approvals and safety cases.
