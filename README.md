# FEEXSYSTEMS — Living Engineering Intelligence World

> **An evidence-backed World Model for understanding, navigating, and operating a living software ecosystem.**

[![Repository](https://img.shields.io/badge/GitHub-FeexSystems--Living--Intelligence--World-181717?logo=github)](https://github.com/FeexSystems/FeexSystems-Living-Intelligence-World)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript)](https://www.typescriptlang.org/)
[![3D Runtime](https://img.shields.io/badge/Spatial-Three.js-black?logo=three.js)](https://threejs.org/)
[![Architecture](https://img.shields.io/badge/Architecture-Evidence--first-6C5CE7)](#architecture-principles)
[![License](https://img.shields.io/badge/License-UNLICENSED-lightgrey)](LICENSE)

**Website:** https://feexsystems.codes  
**Repository:** https://github.com/FeexSystems/FeexSystems-Living-Intelligence-World  
**Default branch:** `main`

> **Documentation status:** This README is an architecture and repository-navigation blueprint grounded in the source tree and selected implementation files. It is not a production certification. Deployment, provider availability, data freshness, sandbox readiness, and operational SLAs must be verified against the target environment.

---

## Table of contents

- [What FEEXSYSTEMS is](#what-feexsystems-is)
- [Architecture principles](#architecture-principles)
- [System at a glance](#system-at-a-glance)
- [World Model and Evidence Fabric](#world-model-and-evidence-fabric)
- [Navigator and retrieval](#navigator-and-retrieval)
- [Omni-Command and SSE](#omni-command-and-sse)
- [Provider-neutral AI services](#provider-neutral-ai-services)
- [Agent command and skill governance](#agent-command-and-skill-governance)
- [E2B execution and sandbox boundary](#e2b-execution-and-sandbox-boundary)
- [FEEX-SORL: spatial research environment](#feex-sorl-spatial-research-environment)
- [Authoring, asset and verification pipeline](#authoring-asset-and-verification-pipeline)
- [Retrieval evaluation and quality ratchet](#retrieval-evaluation-and-quality-ratchet)
- [Repository map](#repository-map)
- [Developer setup](#developer-setup)
- [Validation and test commands](#validation-and-test-commands)
- [Runtime API surface](#runtime-api-surface)
- [Security and governance](#security-and-governance)
- [Operational model and deployment](#operational-model-and-deployment)
- [Engineering workflow](#engineering-workflow)
- [Known documentation and verification boundaries](#known-documentation-and-verification-boundaries)
- [Technical references](#technical-references)

---

## What FEEXSYSTEMS is

FEEXSYSTEMS is a living engineering-intelligence platform. It ingests evidence from software ecosystems, represents the resulting entities and relationships in a canonical World Model, and makes that model explorable through retrieval, orchestration, and spatial interfaces.

The platform is designed to connect:

- Projects, repositories, branches, commits, files, artifacts, technologies and deployments.
- Typed relationships such as `HAS_REPOSITORY`, `CONTAINS`, `USES` and `DEPENDS_ON`.
- Evidence and provenance identifying where a fact came from and when it was observed.
- Retrieval and graph context for grounded explanations.
- Agent-mediated workflows governed by explicit schemas, policies and review.
- A spatial projection in which topology and relationships have meaning.

FEEXSYSTEMS is not intended to be merely a code-search UI, a static portfolio, a generic LLM wrapper, or a decorative 3D scene.

### The governing distinction

> **The LLM interprets the World Model. It does not become the World Model.**

The canonical state is represented by structured application data and its supporting evidence. Models may interpret, summarize, classify, and propose actions. They must not silently promote generated text into canonical fact.

---

## Architecture principles

The repository's architecture rules define the following invariants:

| Principle | Engineering meaning |
|---|---|
| World Model authority | Canonical entities and relationships are application data, not model-generated assertions. |
| Evidence Fabric provenance | Claims should be traceable to repositories, refs, commits, paths, artifacts, or verified events. |
| Non-blocking initialization | Optional infrastructure must not prevent the HTTP process from starting or liveness from being reported. |
| Provider-neutral intelligence | Application contracts should not be coupled to one model vendor. |
| Browser as projection | The client presents server-owned state; it is not the authority for canonical data. |
| Dual-mode routing | Public experience routes and identity-specific routes have distinct access behavior. |
| Spatial meaning | Spatial layouts should communicate real graph or domain relationships, not arbitrary decoration. |

Primary architecture rule: [`.agents/rules/world-model-architecture.md`](.agents/rules/world-model-architecture.md).

### Evidence labels

Use explicit status labels in APIs, UI, logs, and documentation:

- `LIVE` — read from a currently connected source at request time.
- `CACHED` — previously observed and served from a cache or persisted snapshot.
- `FALLBACK` — a deliberate degraded-mode response.
- `UNAVAILABLE` — the requested capability or dependency cannot currently be used.
- `ERROR` — an operation failed.
- `SIMULATED` — a local or illustrative simulation, not a real external action.
- `VERIFIED` — a claim supported by the required evidence checks.

Do not label cached data as live. Do not describe a requested action as completed until the authoritative operation has returned a successful outcome.

---

## System at a glance

```mermaid
flowchart TD
  SRC[Repositories / Commits / Webhooks / Artifacts] --> ING[Ingestion and Verification]
  ING --> EV[Evidence Fabric]
  EV --> WM[Canonical World Model]
  WM --> RET[Hybrid Retrieval and Graph Context]
  RET --> NAV[Navigator]
  NAV --> OMNI[Omni-Command]
  AI[Provider-Neutral AI Services] <--> NAV
  AI <--> OMNI
  GOV[Agent Registry / Skills / Policies] --> OMNI
  OMNI --> TOOLS[Validated Tools and Workflows]
  TOOLS --> E2B[Restricted E2B Execution Boundary]
  WM --> SPATIAL[Spatial World / FEEX-SORL]
  NAV --> SPATIAL
  EV --> INSPECT[Evidence and Inspector Surfaces]
  OMNI --> SSE[SSE Execution / Telemetry]
  SSE --> UI[Browser Projection and Operator UI]
```

The diagram expresses the intended responsibility boundaries. Exact runtime topology and deployment configuration must be read from the corresponding source, deployment manifests, and environment.

---

## World Model and Evidence Fabric

### World Model

The World Model is the canonical representation of the ecosystem. The repository contains a domain-oriented module with separate domain, application, infrastructure, and presentation layers:

- `server/modules/world-model/domain/`
- `server/modules/world-model/application/`
- `server/modules/world-model/infrastructure/`
- `server/modules/world-model/presentation/`

Core concepts represented in the repository include projects, project events, graph relationships, and evidence.

Related implementation surfaces:

- `server/modules/world-model/domain/project.ts`
- `server/modules/world-model/domain/world-graph.ts`
- `server/modules/world-model/domain/evidence.ts`
- `server/modules/world-model/application/graph-query.ts`
- `server/modules/world-model/application/evidence-service.ts`
- `server/modules/world-model/infrastructure/`
- `server/lib/world-model/`
- `server/lib/repositories/world-model.repository.ts`
- `server/lib/repositories/world-model-project.repository.ts`

The World Model should be treated as a structured system of record and query substrate—not as a visualization data structure.

### Evidence Fabric

Evidence Fabric connects a modelled entity or relationship to its supporting source. The repository includes evidence services and controls for ingestion, provenance, access, and event handling:

- `server/lib/services/evidence/`
- `server/lib/evidence/`
- `server/modules/world-model/domain/evidence.ts`
- `server/modules/world-model/application/evidence-service.ts`
- `server/modules/world-model/infrastructure/evidence-repository.ts`

Evidence may include:

- Source repository and provider.
- Branch or immutable commit SHA.
- File path and, where available, line range.
- Artifact or source URL.
- Event type and signature-verification result.
- Observation and ingestion timestamps.
- Content hash or attestation reference.
- Access classification and tenant context.

A useful conceptual evidence envelope is:

```ts
type EvidenceReference = {
  sourceType: "repository" | "commit" | "file" | "artifact" | "webhook" | "runtime";
  sourceUrl?: string;
  repository?: string;
  ref?: string;
  commitSha?: string;
  path?: string;
  lineStart?: number;
  lineEnd?: number;
  observedAt: string;
  contentHash?: string;
  verification:
    | "verified"
    | "unverified"
    | "rejected"
    | "not_applicable";
};
```

This is an illustrative documentation contract. Use the actual shared schema and domain types when implementing.

### Evidence lifecycle

1. **Discover** — identify a source and the scope of the observation.
2. **Acquire** — retrieve repository, event, file, artifact, or runtime data.
3. **Verify** — validate signatures, immutable identifiers, hashes, and source constraints as applicable.
4. **Normalize** — map the source into canonical entities and typed relationships.
5. **Persist** — store the modelled state and provenance.
6. **Index** — update search, embeddings, and graph-query structures.
7. **Retrieve** — return relevant entities with their provenance.
8. **Inspect** — allow a user or agent to follow the evidence trail.
9. **Reconcile** — detect drift, deletion, or changed source state and update the model.

### Trust boundary

Evidence supports a claim; it does not automatically make every downstream interpretation correct. Retrieval must preserve provenance, and the UI must make the evidence inspectable.

---

## Navigator and retrieval

Navigator is the grounded question-and-answer surface over the World Model. The source tree includes:

- `server/lib/services/hybrid-retrieval.service.ts`
- `server/lib/services/knowledge-retrieval.ts`
- `server/lib/services/navigator-enrichment.service.ts`
- `server/lib/world-model/retrieve.ts`
- `server/lib/marketing/marketing-navigator.service.ts`
- `server/routes/world-model.ts`
- `server/test/routes/world-model-shadow.test.ts`

The repository also contains `workers/autoresearch/retrieval_config.ts` and an evaluator described below.

### Retrieval responsibilities

A retrieval request should:

1. Normalize the query and request scope.
2. Retrieve candidate entities and documents.
3. Apply lexical, semantic, and graph-aware signals where configured.
4. Enrich candidates with relevant relationships and metadata.
5. preserve source references and evidence metadata.
6. Rank and return a bounded result set.
7. Generate an answer only from retrieved, policy-allowed context.
8. Expose uncertainty, missing evidence, and stale-source conditions.

### Retrieval response design

A robust response should separate:

- `answer` — generated explanation or concise synthesis.
- `entities` — canonical objects returned by retrieval.
- `relationships` — relevant graph context.
- `evidence` — source references supporting the response.
- `retrieval` — strategy, ranking metadata, and timing where safe to expose.
- `freshness` — live, cached, or stale status.
- `warnings` — missing or conflicting evidence.

Never use a confident narrative to conceal an empty or low-quality retrieval result.

### Navigator documentation

- [Navigator overview](docs/NAVIGATOR.md)
- [Navigator architecture](docs/architecture/navigator.md)
- [World Model documentation](docs/WORLD_MODEL.md)
- [World Model architecture](docs/architecture/world-model.md)
- [Evidence Fabric architecture](docs/architecture/evidence-fabric.md)

---

## Omni-Command and SSE

Omni-Command is the orchestration surface for turning a grounded request into a validated UI directive or controlled workflow.

The repository contains:

- `server/routes/omni-command.ts`
- `server/lib/services/omni-command.service.ts`
- `shared/orchestration.ts`
- `shared/orchestration-schema.ts`
- `server/lib/world-model/world-model-event-bus.ts`
- `server/lib/metrics/sse-metrics.ts`
- `e2e/omni-command.spec.ts`
- `e2e/sse-streams.spec.ts`

### Request lifecycle

```mermaid
sequenceDiagram
  participant U as User / Operator
  participant R as Omni Route
  participant V as Contract Validator
  participant S as Omni Service
  participant W as World Model / Navigator
  participant M as AI Provider Adapter
  participant E as Event Bus
  U->>R: POST command
  R->>R: Authenticate / rate-limit / tenant scope
  R->>V: Validate request schema
  V-->>R: Typed request
  R->>S: Execute orchestration
  S->>W: Retrieve grounded context
  W-->>S: Entities + evidence + graph context
  S->>M: Request constrained directive
  M-->>S: Model proposal
  S->>V: Validate orchestration response
  S-->>R: Validated result
  R-->>U: JSON response or SSE stream
  S->>E: Publish correlated execution frames
```

The actual service implementation includes intent classification, World Model graph retrieval, hybrid retrieval, grounded-answer generation, AI gateway use, and response validation. The route applies request validation and authenticated tenant-aware middleware.

### HTTP surfaces

The documented route family includes:

- `POST /api/world-model/omni-command`
- `POST /api/world-model/omni-command/stream`

Confirm the active route mount in the server application before relying on these paths in another deployment.

### SSE behavior

The stream route sets:

```http
Content-Type: text/event-stream
Cache-Control: no-cache
Connection: keep-alive
```

The implementation flushes headers, tracks open SSE connections, and uses the World Model event bus for stream frames.

An illustrative event format:

```text
event: reasoning
id: 01J...
data: {"requestId":"...","step":"retrieval","status":"started"}

event: result
id: 01J...
data: {"requestId":"...","status":"completed","payload":{...}}
```

The above is an example of an event envelope, not a guarantee of the exact current event names or payload schema. Inspect the route and shared contract before writing a client.

### SSE operational requirements

- Preserve streaming through reverse proxies; disable buffering for the relevant stream paths.
- Handle client disconnects and clean up subscriptions.
- Correlate frames with a request/stream ID.
- Enforce authentication, tenant scoping, and per-user rate limits.
- Bound event payload sizes.
- Avoid sending secrets or unrestricted prompts in telemetry frames.
- Expose connection metrics and stream errors.
- Ensure the client can distinguish completion, cancellation, and failure.

Documentation:

- [Omni-Command overview](docs/OMNI_COMMAND.md)
- [Omni-Command architecture](docs/architecture/omni-command.md)
- [SSE end-to-end test](e2e/sse-streams.spec.ts)
- [Omni-Command end-to-end test](e2e/omni-command.spec.ts)

---

## Provider-neutral AI services

AI provider integration is separated from application-level orchestration. The repository contains:

- `server/lib/services/ai.service.ts`
- `server/lib/services/ai-provider.service.ts`
- `server/lib/services/ai-registry.service.ts`
- `server/ai/providers/`
- `server/lib/services/ai-gateway.service.ts`
- `server/lib/services/__tests__/ai.service.test.ts`

The provider adapter currently contains explicit handling for provider identifiers including OpenAI, Anthropic, Gemini, and GPUStack. This establishes code-level provider support paths; it does not prove that every provider is configured, enabled, funded, or available in a particular deployment.

### Provider boundary

Application services should depend on stable request/response contracts, not vendor SDK types.

```ts
type AIRequest = {
  requestId: string;
  tenantKey: string;
  serviceId: string;
  input: unknown;
  parameters?: Record<string, unknown>;
};

type AIResult = {
  requestId: string;
  provider: string;
  model?: string;
  output: unknown;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
  citations?: string[];
};
```

Use the actual types under `server/types/ai` and existing registry contracts in production code. The example above is conceptual.

### Service responsibilities

- Service registry: discover available service definitions and provider configuration.
- Request manager: validate, sanitize, rate-limit, persist, and enqueue work.
- Provider adapter: translate application requests into provider-specific API calls.
- Queue and worker: process asynchronous requests and maintain request status.
- Gateway: route model-backed tasks through the approved application boundary.
- Observability: record latency, usage, errors, provider health, and circuit-breaker state.

### Provider governance

- Keep API keys server-side.
- Apply per-tenant limits and budget controls.
- Normalize provider errors into stable application error categories.
- Set request timeouts and bounded retries.
- Use circuit breakers where implemented.
- Do not silently switch providers if data residency, model capability, or policy requirements differ.
- Record the provider and model actually used.
- Treat model output as untrusted until schema and policy validation pass.

---

## Agent command and skill governance

The repository includes a structured agent-command workspace under `.agents/feex-command/` and a reusable skill library under `.agents/skills/`.

### FEEX command structure

Key files:

- `.agents/feex-command/FEEX-AGENT-COMMAND-BRIEFING.md`
- `.agents/feex-command/agents.registry.json`
- `.agents/feex-command/ROSTER.md`
- `.agents/feex-command/agents/`
- `.agents/feex-command/dispatch/`
- `.agents/feex-command/registers/tasks.json`
- `.agents/feex-command/registers/evidence.json`
- `.agents/feex-command/registers-schemas/task.schema.json`
- `.agents/feex-command/registers-schemas/evidence.schema.json`
- `.agents/feex-command/scaffold.mjs`
- `.agents/feex-command/validate-registers.mjs`
- `.agents/feex-command/prime-loop.mjs`

The briefing describes a Prime-led command hierarchy with specialized teams for architecture/research, FEEX World, FEEX EIL, HoloKai, security/infrastructure, product/commercial, and quality assurance.

The governance rule is explicit: the orchestrator coordinates, assigns, tracks, and reviews; it does not self-approve consequential changes.

### Governance controls

- Every task has a defined owner and a distinct reviewer.
- Tasks declare scope, dependencies, and runnable acceptance criteria.
- Evidence records are validated against schemas.
- Agents must read the applicable repository instructions before modifying source.
- No agent approves its own consequential changes.
- No merge, force-push, or deployment without the required human authorization.
- Claims and completion reports must point to verifiable evidence.
- Unavailable or simulated results must be labelled honestly.
- Physical actuation remains outside the ordinary agent execution boundary unless separately authorized and safety-gated.

### Skills library

`.agents/skills/` contains domain-specific skills and supporting references. Examples include:

- `feex-world-model`
- `feex-evidence-first-repository-auditor-pro`
- `feex-repository-quickscan`
- `embedding-strategies`
- `rag-implementation`
- `llm-application-dev-ai-assistant`
- `llm-structured-output`
- `api-security-best-practices`
- `github-actions-advanced`
- `playwright-skill`
- `vitest-skill`
- `threejs-fundamentals`
- `threejs-interaction`
- `threejs-lighting`
- `web-performance-optimization`
- `security-audit`

Use a skill as an executable work specification: read its `SKILL.md`, follow referenced resources, respect its tool and safety boundaries, and run its verification steps. A skill file is guidance; it is not proof that the task has been executed.

### Agent workflow

```mermaid
flowchart TD
  P[Prime receives objective] --> D[Decompose into scoped tasks]
  D --> A[Assign owner and independent reviewer]
  A --> W[Agent performs bounded work]
  W --> T[Run acceptance checks]
  T --> E[Attach evidence to register]
  E --> R[Independent review]
  R -->|Changes required| W
  R -->|Approved| H[Human merge/deploy authorization]
```

Useful commands, after reviewing the briefing and current register schemas:

```bash
node .agents/feex-command/scaffold.mjs \
  .agents/feex-command/agents.registry.json \
  .agents/feex-command

node .agents/feex-command/validate-registers.mjs
```

The exact arguments and effects should be confirmed from each script before running it in a working repository.

---

## E2B execution and sandbox boundary

The repository contains an E2B execution adapter and supporting routes, tests, and architecture documentation:

- `server/lib/services/e2b-execution.service.ts`
- `server/lib/services/e2b-job.service.ts`
- `server/routes/e2b.ts`
- `server/sandbox/`
- `scripts/e2b-smoke.mjs`
- `scripts/e2b-repo-smoke.ts`
- `server/lib/services/__tests__/e2b-execution.service.test.ts`
- `server/lib/services/__tests__/e2b-job.service.test.ts`
- `server/test/sandbox/`
- `docs/architecture/E2B_EXECUTION_FABRIC.md`
- `docs/architecture/E2B-FOUNDRY-IMPLEMENTATION-PLAN.md`

### Security model

The execution service documents a server-only boundary around the E2B SDK. Its stated controls include:

- `E2B_API_KEY` remains server-side.
- Command profiles are allowlisted and validated before sandbox creation.
- Client input is validated against bounded schemas.
- Commands are built by server-owned profile logic rather than accepting arbitrary client-supplied shell commands.
- Sandbox output is untrusted, bounded, and returned as data.
- Sandbox cleanup occurs in a `finally` path.
- The documented repository checkout flow is pinned to an immutable 40-character commit SHA and limited to public repositories.

The current service comments describe a phased implementation. Read the implementation and tests before assuming every planned profile or execution mode is enabled.

### Safe execution sequence

1. Authenticate and authorize the caller.
2. Validate the requested profile and parameters.
3. Reject unknown profiles before creating a sandbox.
4. Create an isolated sandbox with bounded resources and timeout.
5. Execute only the server-defined command.
6. Capture bounded stdout/stderr and exit metadata.
7. Classify timeout, command failure, and provider failure.
8. Return output as untrusted data.
9. Terminate the sandbox in cleanup.
10. Record safe audit metadata without leaking secrets.

### Explicit non-goals

E2B execution is not a general-purpose remote shell for arbitrary user input. Do not add unrestricted command execution, secret injection, unreviewed repository mutation, or automatic publication as a convenience feature.

Documentation:

- [E2B Execution Fabric](docs/architecture/E2B_EXECUTION_FABRIC.md)
- [E2B Foundry implementation plan](docs/architecture/E2B-FOUNDRY-IMPLEMENTATION-PLAN.md)

---

## FEEX-SORL: spatial research environment

FEEX-SORL is the spatial laboratory environment within the wider FeexSystems Living Intelligence World. Its role is to project a structured environment into a navigable 3D experience and connect scene entities to canonical domain state.

The repository includes scene architecture, runtime integration, character contracts, asset manifests, Blender authoring scripts, exported GLB assets, and verification tooling.

### Spatial architecture principle

The scene is a projection. The World Model and its evidence determine what is canonical.

The environment should not create a second source of truth for projects, systems, assets, or evidence. Spatial nodes and interactables should resolve to stable entity IDs and typed capabilities.

### FEEX-SORL documentation

- `docs/assets/feex-sorl/SORL_SCENE_ARCHITECTURE.md`
- `docs/assets/feex-sorl/SORL_RUNTIME_INTEGRATION.md`
- `docs/assets/feex-sorl/SORL_ASSET_AUDIT.md`
- `docs/assets/feex-sorl/SORL_ASSET_MANIFEST.json`
- `docs/assets/feex-sorl/asset-manifest.json`
- `docs/assets/feex-sorl/SORL_MATERIAL_LIGHTING_SPEC.md`
- `docs/assets/feex-sorl/provenance.md`
- `docs/program/FEEX-SORL-MEGA-IMPLEMENTATION-PLAN.md`
- `docs/program/FEEX-SORL-PHASE0-REPOSITORY-AUDIT.md`
- `docs/program/FEEX-SORL-PHASE10-ACCEPTANCE-AND-NEXT-ACTIONS.md`

### Canonical seven-zone contract

The current FEEX-SORL authoring script defines seven named zones on a 30 × 30 metre shell:

| Zone ID | Zone |
|---|---|
| `command-centre` | Sovereign Command Centre |
| `humanoid-bay` | Humanoid Research Bay |
| `ai-research` | AI Research Wing |
| `robotics-sim` | Robotics & Simulation Lab |
| `bio-research` | Bio-Research / HoloKai Wing |
| `engineering-workshop` | Engineering Workshop |
| `observation-gallery` | Observation Gallery & Evidence Wall |

The TypeScript runtime registry is the canonical runtime source where defined. The Blender authoring script mirrors the zone layout; consistency between the two must be verified rather than assumed.

### Runtime contract

A coherent FEEX-SORL implementation should maintain:

- One persistent avatar identity and controller lifecycle.
- One navigation authority and movement-intent arbiter.
- Stable zone and target identifiers.
- A shared interaction lifecycle with zone-specific registered capabilities.
- A conversation session that survives zone transitions.
- Collision-aware movement and verified arrival.
- Evidence-backed object inspection and truthful action results.
- A safe stop/cancel/recovery path.

Do not introduce separate avatars, controllers, or interaction frameworks per zone.

---

## Authoring, asset and verification pipeline

The repository's `scripts/authoring/` directory contains Blender and JavaScript tooling for building, assembling, exporting, normalizing, optimizing, and validating FEEX-SORL assets.

### Authoring and assembly scripts

Representative files:

- `scripts/authoring/build_feex_sorl_architecture.py`
- `scripts/authoring/build_feex_sorl_blockout.py`
- `scripts/authoring/build_feex_sorl_zones.py`
- `scripts/authoring/build_feex_sorl_observation_deck.py`
- `scripts/authoring/assemble_feex_sorl_assets.py`
- `scripts/authoring/extract_feex_sorl_env.py`
- `scripts/authoring/export_feex_sorl_env_glb.py`
- `scripts/authoring/export_feex_sorl_glb.py`
- `scripts/authoring/layout_feex_sorl_corridors.mjs`
- `scripts/authoring/build_sorl_collision_proxies.mjs`
- `scripts/authoring/optimize_feex_assets.mjs`

### Validation and provenance scripts

- `scripts/authoring/blender-preflight.mjs`
- `scripts/authoring/validate_feex_sorl_scene.py`
- `scripts/authoring/validate_feex_sorl_glbs.mjs`
- `scripts/verify-feex-sorl-env.mjs`
- `scripts/verify-feex-sorl-v2-assets.mjs`
- `scripts/verify-feex-lab-assets.mjs`
- `scripts/verify-feex-lab-manifest.mjs`
- `scripts/verify-feex-lab-provenance.mjs`
- `scripts/verify-feex-lab-sha256.mjs`
- `scripts/verify-feex-humanoid-clips.mjs`
- `scripts/verify-no-duplicate-humanoid-canvas.mjs`
- `scripts/verify-no-physical-actuation-surface.mjs`

### Recommended asset lifecycle

```mermaid
flowchart LR
  A[Source Asset / Blender Scene] --> B[Preflight and Inventory]
  B --> C[Normalize Scale / Origin / Materials]
  C --> D[Assemble Zones and Corridors]
  D --> E[Generate Collision Proxies]
  E --> F[Export GLB]
  F --> G[Optimize and Budget]
  G --> H[Validate Scene and GLB]
  H --> I[Verify Manifest / Hash / Provenance]
  I --> J[Runtime Integration]
  J --> K[Visual and E2E Verification]
```

### Validation example

The Blender scene validator documents a headless invocation:

```bash
blender --background scene.blend \
  --python scripts/authoring/validate_feex_sorl_scene.py
```

The script checks required zone anchors and hotspots, staging, cameras, material slots, and object scale sanity. A successful run validates those checks only; it does not establish runtime navigation, avatar interaction, visual quality, or production performance.

### Asset provenance

Keep source assets immutable where practical. Record:
- Original source and licence.
- Import date and source version.
- Transformation/normalization steps.
- Export settings and tool versions.
- Final artifact path and SHA-256.
- Validation output.
- Runtime consumer references.

The repository includes `env-licenses.json`, normalization manifests, extraction maps, and provenance documents. Treat these as authoritative only for the assets and versions they explicitly cover.

---

## Retrieval evaluation and quality ratchet

The repository includes an AutoResearch retrieval evaluator:

- `workers/autoresearch/evaluator.py`
- `workers/autoresearch/benchmark.json`
- `workers/autoresearch/retrieval_config.ts`
- `workers/autoresearch/ratchet_runner.py` (verify current path and invocation in the branch)

The evaluator's module documentation describes a weighted score:

\[
\text{score} =
0.50 \cdot \text{recall@10}
+ 0.30 \cdot \text{provenance accuracy}
+ 0.20 \cdot \text{latency score}
\]

Where:

- **Recall@10** measures whether top-10 Navigator results contain an entity of the expected type, subject to the benchmark's minimum result count.
- **Provenance accuracy** measures the fraction of returned entities carrying a source reference such as `sourceRef`, `commitSha`, repository, or source URL.
- **Latency score** is derived from p95 latency against the configured target.

The evaluator documents `EVAL_API_BASE`, `EVAL_NAVIGATOR_PATH`, `EVAL_RECALL_K`, `EVAL_LATENCY_TARGET_MS`, and `EVAL_HTTP_TIMEOUT_S` environment controls. It writes a JSON report under `workers/autoresearch/results/` and prints a final `SCORE=<float>` line for the ratchet runner.

### Evaluation integrity

The evaluator describes its scoring function as immutable and write-protected. Tune retrieval behavior in the designated configuration and retrieval implementation, not by weakening the metric to make a change pass.

### Example invocation

Start the application and expose the Navigator endpoint in the environment expected by the evaluator, then run:

```bash
python workers/autoresearch/evaluator.py
```

Check the actual benchmark, environment, evaluator dependencies, and ratchet runner before using this in CI.

### What the score does not prove

The aggregate score is a retrieval-quality signal, not a complete measure of:
- Answer correctness.
- Hallucination rate.
- Evidence relevance.
- Authorization correctness.
- Tenant isolation.
- Freshness under source churn.
- User satisfaction.
- Model safety.

Keep separate evaluations for schema validity, access control, grounded answer quality, source freshness, and adversarial inputs.

---

## Repository map

A high-level guide to important source areas:

| Path | Responsibility |
|---|---|
| `client/` | Browser application, route surfaces, spatial experience and UI |
| `server/modules/world-model/` | World Model domain/application/infrastructure/presentation layers |
| `server/lib/world-model/` | World Model discovery, retrieval, sync and event bus |
| `server/lib/services/evidence/` | Evidence ingestion and provenance services |
| `server/lib/services/hybrid-retrieval.service.ts` | Hybrid retrieval service |
| `server/lib/services/omni-command.service.ts` | Omni-Command orchestration |
| `server/routes/omni-command.ts` | Authenticated Omni-Command and SSE routes |
| `server/lib/services/ai*.ts` | AI request, provider and gateway services |
| `server/ai/providers/` | Provider-specific adapters and provider utilities |
| `server/lib/services/e2b-*` | E2B execution and job services |
| `server/sandbox/` | Sandbox management and isolation controls |
| `.agents/feex-command/` | Agent command hierarchy, dispatch, registers and schemas |
| `.agents/skills/` | Reusable agent skills and reference material |
| `docs/architecture/` | System architecture documents |
| `docs/assets/feex-sorl/` | FEEX-SORL scene, asset, visual and provenance documentation |
| `docs/program/` | FEEX-SORL and wider programme implementation plans/audits |
| `scripts/authoring/` | Blender and asset authoring/export pipeline |
| `scripts/verify-*` | Asset, manifest, provenance and safety verification |
| `workers/autoresearch/` | Retrieval evaluator and configuration |
| `e2e/` | Browser end-to-end tests |
| `prisma/` | Database schema, migrations and seed infrastructure |
| `pipelines/` | Scheduled and data pipeline definitions |

This is a navigation map, not a substitute for inspecting the import graph or runtime entry points.

---

## Developer setup

### Prerequisites

The root `package.json` currently declares:

- Node.js `22.x` or `24.x`.
- npm `>=10`.

Database, cache, cloud, and provider requirements depend on which services are being run locally. Consult the environment example, Prisma schema, Docker configuration, and deployment docs for the exact requirements.

### Clone and install

```bash
git clone https://github.com/FeexSystems/FeexSystems-Living-Intelligence-World.git
cd FeexSystems-Living-Intelligence-World

node --version
npm --version
npm ci
```

Use `npm ci` for reproducible installs against the committed lockfile.

### Environment configuration

```bash
cp .env.example .env
```

Populate only the values required for the local services you intend to run. Never commit `.env`, provider credentials, service-account keys, or production secrets.

Use the repository's environment validation tooling:

```bash
npm run env:check
```

### Database setup

The repository exposes Prisma and database scripts. A typical local initialization path is:

```bash
npx prisma generate
npm run db:init
```

Confirm database connectivity and migration prerequisites before executing schema-changing commands. Avoid `db:reset` unless the target database is explicitly disposable.

### Start the development server

```bash
npm run dev
```

The actual local port is determined by Vite and repository configuration. Do not assume a port from a stale README or old deployment.

---

## Validation and test commands

The following scripts are declared in the root `package.json` at the inspected branch. Run the relevant checks for the code being changed.

```bash
# Runtime compatibility and static analysis
npm run check:node
npm run typecheck
npm run lint

# Unit and component tests
npm test
npm run test:unit
npm run test:all

# Accessibility and browser tests
npm run test:a11y
npm run test:e2e

# Build
npm run build
npm run build:measure

# Documentation and configuration
npm run docs:verify
npm run validate

# Security/configuration checks
npm run audit:secrets
npm run env:check

# Infrastructure validation (only when relevant tooling/config is available)
npm run validate:all
```

### Suggested pull-request gate

1. Confirm the intended branch and clean working tree.
2. Install using the lockfile.
3. Run typecheck and lint.
4. Run focused unit tests.
5. Run the full relevant unit suite.
6. Run domain-specific verification scripts.
7. Run the production build.
8. Run end-to-end tests for changed user journeys.
9. Attach logs, screenshots, reports, and exact commit SHA.
10. Obtain independent review.

A command being present in `package.json` does not mean it has passed. Record actual exit codes and test summaries.

---

## Runtime API surface

The existing README and route tree describe a World Model API family. The following are route contracts to verify against current route mounting and middleware:

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/health` | Service/dependency health |
| `GET` | `/health/live` | Process liveness |
| `GET` | `/health/ready` | Readiness/dependency state |
| `GET` | `/health/capabilities` | Runtime capability reporting |
| `GET` | `/api/world-model/projects` | Project inventory |
| `GET` | `/api/world-model/graph` | Graph topology |
| `GET` | `/api/world-model/navigator?q=...` | Grounded retrieval |
| `GET` | `/api/world-model/evidence/:projectId` | Evidence lookup |
| `GET` | `/api/world-model/temporal/:projectId` | Temporal state |
| `GET` | `/api/world-model/providers/status` | Provider status |
| `POST` | `/api/world-model/omni-command` | Validated orchestration |
| `POST` | `/api/world-model/omni-command/stream` | SSE orchestration stream |

The repository may mount routers under prefixes or deploy different route sets per runtime. Inspect `server/index.ts`, route registration, and environment-specific entry points before treating this table as an externally guaranteed API.

---

## Security and governance

Security is part of the data and execution architecture.

### Source integrity

- Verify inbound webhook signatures before accepting source events.
- Preserve immutable commit references when possible.
- Validate artifact hashes and attestations where available.
- Keep source identity and observation time attached to evidence.
- Treat retrieved repository content and model output as untrusted input.

### Identity and tenant isolation

- Authenticate privileged operations.
- Enforce tenant scope at the server boundary.
- Apply per-user and per-tenant rate limits to expensive operations.
- Do not rely on client-side hiding as authorization.
- Avoid leaking tenant identifiers or private evidence through logs and SSE.

### AI and agent safety

- Use typed schemas for model-proposed actions.
- Validate tool arguments at runtime.
- Allowlist capabilities and execution profiles.
- Require human approval for consequential repository writes, merges, deployments, and external actions.
- Keep agent assignments and reviewers separate for consequential work.
- Do not permit unrestricted LLM-to-shell or LLM-to-physical-actuator control.

### Sandbox safety

- Keep sandbox credentials server-side.
- Reject unsupported profiles before sandbox creation.
- Bound command runtime, output, and resource use.
- Treat output as data, not executable instructions.
- Ensure cleanup on success, failure, and timeout.

### Secret management

Use the deployment's secret manager or approved secret injection mechanism. Do not commit secrets, paste production credentials into agent prompts, or expose keys to browser bundles.

---

## Operational model and deployment

The repository README describes more than one deployment path across its history and documentation. Treat the actual deployment configuration as authoritative for the target environment.

Inspect:

- `deploy/`
- `deploy/caddy/Caddyfile`
- `.github/workflows/`
- `docs/CI-DEPLOYMENT-SETUP.md`
- `docs/FIREBASE_DEPLOYMENT.md`
- Docker and Nomad configuration
- Cloud infrastructure and runtime environment settings

### Deployment verification checklist

- Confirm which deployment target is active.
- Confirm the exact commit SHA deployed.
- Confirm required secrets and identity bindings.
- Confirm database migrations and compatibility.
- Confirm health, readiness, and liveness behavior.
- Confirm SSE proxy buffering and idle timeout behavior.
- Confirm logs and metrics are visible.
- Confirm rollback instructions and previous known-good revision.
- Run post-deploy browser and API smoke tests.
- Record any degraded or unavailable capability.

A successful build is not evidence that a deployment completed. A healthy process is not evidence that every downstream provider or data source is healthy.

---

## Engineering workflow

### Before editing

```bash
git status --short
git branch --show-current
git rev-parse HEAD
```

Then inspect:
- Existing imports and runtime consumers.
- Shared schemas and public API contracts.
- Related tests.
- Existing architecture decisions.
- Agent skills and repository rules.
- Deployment assumptions for the affected path.

### During implementation

- Prefer extending an existing service over creating a duplicate.
- Keep domain contracts separate from provider SDK details.
- Keep canonical state server-owned.
- Preserve evidence provenance across retrieval and orchestration.
- Add tests with the implementation.
- Keep changes scoped and reversible.
- Document operational requirements and failure modes.

### Before merge

- Run the appropriate validation gates.
- Review the diff for secrets and accidental generated files.
- Confirm migrations are safe and reversible.
- Obtain independent review.
- Attach evidence to the task or pull request.
- Merge or deploy only with the required authorization.

---

## Known documentation and verification boundaries

This README intentionally avoids turning repository declarations into unsupported operational claims.

1. **Source presence is not deployment proof.** A route, provider adapter, worker, or script may exist without being enabled in a particular environment.
2. **Provider support is configuration-dependent.** Provider code paths do not prove valid credentials, quotas, model access, or current service health.
3. **SSE behavior is topology-dependent.** Reverse proxies and hosting platforms must be configured to preserve streaming.
4. **E2B capabilities are profile-dependent.** The execution service documents phased allowlisted profiles; consult the current implementation before assuming a profile is available.
5. **FEEX-SORL scripts validate specific layers.** Blender scene validation does not prove browser runtime navigation or interaction completeness.
6. **Retrieval score is not total answer quality.** Recall, provenance and latency do not replace correctness, safety, authorization, or freshness evaluation.
7. **Deployment history may leave legacy documentation.** Determine the active target from current CI, infrastructure, and runtime configuration.
8. **README badges are descriptive unless connected to live workflows.** Do not interpret static badges as monitoring evidence.

For audits and release reports, include the exact branch, commit SHA, command, exit code, evidence artifact, and timestamp.

---

## Technical references

### Project documentation

- [World Model](docs/WORLD_MODEL.md)
- [World Model architecture](docs/architecture/world-model.md)
- [Evidence Fabric](docs/architecture/evidence-fabric.md)
- [Navigator](docs/NAVIGATOR.md)
- [Navigator architecture](docs/architecture/navigator.md)
- [Omni-Command](docs/OMNI_COMMAND.md)
- [Omni-Command architecture](docs/architecture/omni-command.md)
- [E2B Execution Fabric](docs/architecture/E2B_EXECUTION_FABRIC.md)
- [E2B Foundry implementation plan](docs/architecture/E2B-FOUNDRY-IMPLEMENTATION-PLAN.md)
- [FEEX-SORL scene architecture](docs/assets/feex-sorl/SORL_SCENE_ARCHITECTURE.md)
- [FEEX-SORL runtime integration](docs/assets/feex-sorl/SORL_RUNTIME_INTEGRATION.md)
- [FEEX-SORL asset audit](docs/assets/feex-sorl/SORL_ASSET_AUDIT.md)
- [FEEX-SORL asset manifest](docs/assets/feex-sorl/SORL_ASSET_MANIFEST.json)

### External technical documentation

- [TypeScript](https://www.typescriptlang.org/docs/)
- [React](https://react.dev/learn)
- [Three.js](https://threejs.org/docs/)
- [React Three Fiber](https://r3f.docs.pmnd.rs/)
- [Prisma](https://www.prisma.io/docs)
- [PostgreSQL](https://www.postgresql.org/docs/)
- [pgvector](https://github.com/pgvector/pgvector)
- [Vitest](https://vitest.dev/guide/)
- [Playwright](https://playwright.dev/docs/intro)
- [E2B documentation](https://e2b.dev/docs)
- [Blender manual](https://docs.blender.org/manual/en/latest/)
- [Khronos glTF](https://www.khronos.org/gltf/)

---

## Project doctrine

FEEXSYSTEMS is built around a strict separation of concerns:

- **Evidence establishes what can be supported.**
- **The World Model defines canonical system state.**
- **Navigator retrieves and explains that state.**
- **AI services interpret through provider-neutral contracts.**
- **Omni-Command orchestrates validated actions and interface directives.**
- **Agent governance constrains who or what may act.**
- **Sandboxing isolates bounded execution.**
- **FEEX-SORL spatially projects the system into an explorable environment.**
- **Evaluation measures whether retrieval and interaction are improving.**

The result should be a living engineering intelligence substrate—not an LLM presented as a database, not an agent with unrestricted authority, and not a visualization detached from evidence.

**Build from evidence. Model the world. Govern the action. Verify the result.**
\
