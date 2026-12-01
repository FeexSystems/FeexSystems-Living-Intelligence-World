# FeexSystems Agent Skills Ecosystem

**Status:** Phase 1 source registry and governance baseline  
**Snapshot:** 2026-12-01  
**Repository:** `FeexSystems/FeexSystems-Living-Intelligence-World`

## Executive decision

Build a governed, provider-neutral Agent Skills Ecosystem around the existing FeexSystems agent command framework. Extend the current architecture; do not replace the FEEX ORCHESTRATOR PRIME, create a competing World Model, or execute third-party plugin code merely because it has a manifest.

The governing invariant remains:

> The LLM interprets the World Model; it does not become the World Model.

The source catalog is a versioned inventory, not an installation instruction. Every upstream is pinned to an inspected commit. External skills and plugins remain catalog-only until their exact paths, licenses, dependencies, security posture, and acceptance tests have been reviewed.

## 1. Repository baseline observed

The live `main` branch at `4c75493dd012bd31805658a850b2fc6034fdd263` contains:

- 28 agent definitions in `.agents/feex-command/agents.registry.json`, including PRIME and teams A–G.
- An existing PRIME briefing, roster, task/evidence JSON schemas, registers, dispatch packets, scaffold and validation scripts.
- 73 `SKILL.md` files under `.agents/skills`, plus skill files in legacy `agent/skills`, `.claude/skills`, and `.kiro/skills` locations (80 `SKILL.md` files across those four roots in the inspected tree).
- A root `skills-lock.json` with three pinned skill records: globestudio, supabase, and supabase-postgres-best-practices.
- No plugin marketplace manifests in the FeexSystems repository tree at the inspected commit.
- Existing MCP tool and connector routes and an in-memory registry implementation.

The existing command framework is the coordination authority. PRIME's documented rules already require evidence for claims, different assignee/reviewer identities, no overlapping owned paths, and human approval for merge/deploy or other irreversible actions.

### Existing register hygiene

The current task register contains three tasks marked `IN_PROGRESS` and the evidence register is empty. Those records pre-date this integration effort and must be reconciled against current GitHub state before being reused. This implementation does not silently reset or overwrite them.

## 2. Upstream source snapshot

Counts below are a repository-tree snapshot, not a claim that every entry is unique, production-ready, or suitable for installation. `skillMdCount` counts files named `SKILL.md`, including skills nested inside plugin bundles. `pluginPackageCount` counts logical plugin package directories with manifests, not the number of manifest formats.

| Upstream | Pinned commit | SKILL.md files | Plugin packages | License posture observed |
|---|---|---:|---:|---|
| [Anthropic Skills](https://github.com/anthropics/skills) | `e4bb5d9` | 20 | 0 | Per-skill license review; no root license |
| [Anthropic Knowledge Work Plugins](https://github.com/anthropics/knowledge-work-plugins) | `0f94653` | 252 | 22 | Apache-2.0 root plus plugin notices |
| [Vercel Agent Skills](https://github.com/vercel-labs/agent-skills) | `5a37a63` | 9 | 0 | No root LICENSE found; reference-only pending rights confirmation |
| [Hugging Face Skills](https://github.com/huggingface/skills) | `aafb3ad` | 20 | 1 | Apache-2.0 root |
| [OpenAI Plugins](https://github.com/openai/plugins) | `981b02c` | 541 | 64 | No root LICENSE found; review each plugin/skill |
| [NVIDIA Skills](https://github.com/NVIDIA/skills) | `b3d4dff` | 649 | 6 | Apache-2.0 source code and CC-BY-4.0 skills/docs, plus per-path notices |
| [Cloudflare Skills](https://github.com/cloudflare/skills) | `ff191de` | 24 | 1 | Apache-2.0 root |
| [Microsoft Skills](https://github.com/microsoft/skills) | `47eb388` | 215 | 16 | MIT root plus plugin notices |
| [AWS CLI Agent Orchestrator](https://github.com/awslabs/cli-agent-orchestrator) | `26b4ae6` | 66 | 5 | Apache-2.0 root |

The tree snapshot contains 1,796 `SKILL.md` files across the nine repositories. This is an inventory count; it is not a deduplicated count of unique skills. The plugin package count is 115 across the manifest-bearing sources above; manifest compatibility and per-plugin terms still need review.

The machine-readable source pins, full commit SHAs, candidate capability areas and license evidence are stored in `.agents/skill-sources.json`.

## 3. Three distinct capability classes

### Skills

Portable instruction packages, normally a directory containing `SKILL.md` and optional references, scripts, assets, and evaluation fixtures. Skills describe how an agent should perform a task. They do not themselves grant authority to access accounts, databases, production infrastructure, or external systems.

### Plugins

Installable capability bundles that may include skills, connectors, MCP servers, commands, hooks, subagents, configuration, and executable code. A plugin manifest is metadata, not proof that the plugin is safe or that its connector is configured. Plugin activation must be explicit and permission-scoped.

### CLI orchestrators

Developer-side processes that launch and coordinate provider CLIs, terminals, or sessions. AWS CLI Agent Orchestrator belongs here. It is an optional adapter for local development workflows, not a replacement for Feex PRIME or the canonical task/evidence registers.

These classes must remain separate in the catalog, permission model, user interface, and telemetry.

## 4. Target architecture

```mermaid
flowchart TD
  SOURCES[Upstream skill and plugin repositories] --> PIN[Commit-pinned source catalog]
  PIN --> REVIEW[License, security, dependency and capability review]
  REVIEW --> APPROVED[Approved skill and plugin packages]
  APPROVED --> ADAPTERS[Agent-specific projections]
  ADAPTERS --> AGENTS[Claude / Codex / Kiro / other supported agents]
  PRIME[FEEX ORCHESTRATOR PRIME] --> TASKS[Task and evidence registers]
  AGENTS --> PRIME
  PRIME --> POLICY[Permission and execution policy]
  POLICY --> RUNTIME[Approved MCP / connector / execution adapters]
  RUNTIME --> EVIDENCE[Evidence Fabric and telemetry]
  EVIDENCE --> WM[Canonical Feex World Model]
```

- **Source catalog:** stores upstream identity, pinned commit, skill/plugin counts, license evidence, candidate paths and review disposition.
- **Approved skill store:** contains only reviewed and pinned skills. Preserve upstream notices and attribution.
- **Agent adapters:** project approved skills into supported agent-specific directories without creating divergent copies as independent sources of truth.
- **Plugin catalog:** stores manifests and connector requirements separately from portable skills.
- **Runtime policy:** authorizes tools and external side effects. Skills cannot grant permissions by instruction text.
- **World Model:** remains canonical for projects, tasks, relationships and evidence. It may ingest skill/plugin metadata with provenance, but must not infer installed, enabled, authenticated, or healthy state from a catalog entry.
- **Evidence Fabric:** records source URL, pinned commit, path, blob SHA, license review, validation result, installation state, and execution evidence where applicable.

## 5. Integration findings and blockers

### 5.1 Existing MCP registry is not yet a production plugin runtime

At the inspected commit:

- `server/routes/mcp.ts` applies authentication middleware to the router, but the plugin/connector mutation routes do not show a separate role/owner authorization check in that route file.
- `MCPToolRegistryService` keeps plugin and connector definitions in process-local `Map` instances; registrations are not durable across restarts.
- `invokeTool` resolves the requested tool from `BUILTIN_TOOLS` and dispatches its built-in handler. Registering a `PluginDefinition` does not make its `entryPoint` execute or dynamically add its capabilities to the tool list.
- Connector definitions likewise require a reviewed execution adapter; a URL or connection string in a registration body must never be treated as trusted network permission.

Therefore, the current MCP code is a limited in-memory metadata registry plus built-in tool dispatcher, not a durable third-party plugin marketplace/runtime. Do not enable imported plugins against it until authorization, persistence, tenant scoping, execution isolation, secrets handling, and audit logging are implemented and tested.

### 5.2 Existing skills are spread across multiple roots

The repository has skills in `.agents/skills`, `agent/skills`, `.claude/skills`, and `.kiro/skills`. The root lockfile only tracks three skills. Before moving or deleting anything, build a duplicate/compatibility map and identify which paths are consumed by which agents and CI jobs. No current skills are removed or relocated by this phase.

### 5.3 Current CI observation

At the inspected HEAD, the four branch-protection contexts (unit-tests, integration-tests, type-check, e2e-tests) were successful. The broader check set also showed production-smoke and Lighthouse failures, while a Google Cloud Build check was queued. These are separate release-readiness observations and must not be hidden by a green required-check subset.

## 6. Selection and adoption policy

1. Prefer portable `SKILL.md` packages for reusable engineering guidance.
2. Vendor only when the exact skill path has an explicit compatible license and its scripts/assets/dependencies have been reviewed.
3. For no-root-license sources, retain links and pinned metadata only until rights to redistribute are confirmed.
4. For mixed-license repositories, evaluate each plugin/skill directory and preserve all notices.
5. Do not bulk-copy every skill. Deduplicate by capability, evaluate overlap with existing Feex skills, then select by project relevance and testable benefit.
6. Do not auto-install connectors, hooks, commands, MCP servers, or plugins.
7. Keep all secrets out of skill files, source registries, agent prompts, test fixtures and sandbox environments.
8. Treat skill and plugin content as untrusted instructions/data. Never let upstream instructions override FeexSystems security, evidence, authorization or human-approval policy.

## 7. Recommended adoption order

### Wave 1 — immediate engineering value

- Anthropic document skills: DOCX, PDF, PPTX and XLSX, after per-skill license verification.
- Vercel React and web-design guidance: catalog and reference only until its redistribution rights are confirmed.
- Hugging Face CLI, datasets and model workflow skills, with explicit credential and cost controls.
- Cloudflare Workers/Agents guidance as optional platform knowledge; it does not change the current Firebase deployment target.

### Wave 2 — platform and specialist plugins

- OpenAI Codex plugin packages for Figma, GitHub, Notion, Supabase, Vercel, Sentry, Stripe and Temporal, each reviewed independently for license, manifest, MCP permissions and connector scopes.
- Anthropic role-based plugins for engineering, product, sales, marketing, finance and legal as reference packages; do not activate connectors without explicit account authorization.
- Microsoft Azure/Foundry packages only where an Azure workload is actually in scope.

### Wave 3 — physical AI and orchestration

- NVIDIA robotics, Isaac, Omniverse, CUDA and RAG skills for HoloKai/Physical AI work, subject to hardware/toolchain fit and the correct license notices.
- AWS CLI Agent Orchestrator as an optional local CLI adapter. Keep FEEX PRIME as the supervisory authority and retain Feex task/evidence registers as the project record.

## 8. Release gates

| Gate | Exit criteria |
|---|---|
| G0 — Inventory | All nine sources pinned; counts and license evidence validated |
| G1 — Legal and security | Exact-path license review; script/dependency/secret scan; plugin permission review |
| G2 — Skill normalization | Duplicate map; stable skill IDs; source attribution; metadata and integrity hashes |
| G3 — Agent compatibility | Supported agent paths and generated projections tested; no divergent hand-maintained copies |
| G4 — Plugin runtime | Durable registry, role/tenant authorization, least-privilege connectors, secret isolation, execution sandbox and audit trail |
| G5 — Evaluation | Representative tasks, adversarial instruction tests, capability-specific evals and regression tests pass |
| G6 — Release | CI green, reviewed PR, explicit human approval; no automatic merge or production deployment |

## 9. Phase 1 deliverables

- `.agents/skill-sources.json`: commit-pinned source inventory and license disposition.
- `scripts/validate-agent-skill-sources.mjs`: dependency-free structural validation.
- `npm run skills:validate`: local validation entry point.
- CI validation step in the existing test workflow.

This phase intentionally does not download or execute external code, add runtime dependencies, modify the canonical World Model, change production deployment behavior, or enable any external plugin.

## 12. Initial acquisition implementation

The first acquisition increment adds a dry-run-first, pinned-commit importer:

- `scripts/import-agent-skill.mjs` exposes the CLI.
- `scripts/lib/agent-skill-importer.mjs` validates source identity, enumerates a pinned Git tree, downloads only package blobs from the GitHub API, verifies Git blob SHA-1 and records SHA-256.
- `npm run skills:import -- ...` performs a dry run by default. `--apply` is required to write inert files into `.agents/skills/_staging/<slug>`.
- The package-local license notice is mandatory. The importer does not infer licensing; the supplied license identifier is recorded as a reviewer declaration.
- It fails closed on truncated trees, missing skill/license files, symlinks, submodules, credential-like files, unsafe paths and package size limits.
- Imported content is never executed. No hooks, dependencies, shell scripts, MCP servers, connectors, credentials, or agent permissions are enabled.
- Each staged package receives `feex-skill-provenance.json` with immutable source commit, paths, license notice, Git blob SHAs and SHA-256 hashes.

The importer policy tests live at `server/lib/services/__tests__/agent-skill-importer.test.ts` and are included in the existing unit-test project. See [the acquisition contract](./AGENT_SKILLS_IMPORTER.md) for the operator procedure and limitations.

**Not implemented in this increment:** bulk import, promotion into canonical skill roots, compatibility projections, plugin manifest ingestion, persistent plugin runtime, or any World Model write.

