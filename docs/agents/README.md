# FeexSystems Agentic Infrastructure Documentation

**Status:** Repository-grounded architecture guidance  
**Scope:** Agent orchestration, tool use, memory, execution, safety and evaluation  
**Authority:** Current source code, tests, schemas, Git history and root `AGENTS.md`

## Purpose

This directory documents how agentic capabilities fit into the existing FeexSystems platform. It extends the current FEEX ORCHESTRATOR PRIME and agent-command framework; it does not create a second orchestrator, a second agent registry, or a second canonical World Model.

## Documents

- [Agentic architecture](AGENTIC-ARCHITECTURE.md) — responsibilities, reasoning loop, delegation, task lifecycle and system boundaries.
- [Execution, security and governance](EXECUTION-SECURITY-GOVERNANCE.md) — tool contracts, authorization, MCP/plugin controls, sandboxing, approval and audit.
- [Memory and evaluation](MEMORY-EVALUATION.md) — memory tiers, retrieval provenance, evaluation and controlled optimization.

## Existing implementation surfaces

| Capability | Existing repository surface | Interpretation |
|---|---|---|
| Agent command hierarchy | `.agents/feex-command/` | Existing coordination authority and specialist roster |
| Skills inventory | `.agents/skills/`, `.agents/skill-sources.json` | Skills and source catalog; not an execution permission system |
| World Model | `server/modules/world-model/`, `server/lib/world-model/` | Canonical ecosystem state |
| Evidence Fabric | `server/lib/services/evidence/`, `server/modules/world-model/` | Provenance and evidence lifecycle |
| AI provider abstraction | `server/lib/services/ai.service.ts`, `ai-provider.service.ts` | Provider-neutral model boundary |
| Agent API | `server/routes/ai-agents.ts` | Authenticated API surface; inspect current contracts |
| Omni-Command | `server/routes/omni-command.ts`, `server/lib/services/omni-command.service.ts` | Validated orchestration and UI/action directives |
| MCP boundary | `server/routes/mcp.ts`, `server/lib/services/mcp-tool-registry.service.ts` | Existing MCP metadata/dispatch surface; review limitations before plugin execution |
| Sandbox execution | `server/lib/services/e2b-execution.service.ts`, `docs/architecture/E2B_EXECUTION_FABRIC.md` | Optional, policy-gated isolated execution |
| Retrieval optimization | `workers/autoresearch/`, `airflow/dags/` | Existing retrieval evaluation and tuning pipeline |

Paths are navigation anchors, not a guarantee that every named module is enabled in every environment. Confirm imports, route mounts, schemas and tests before implementation.

## Status vocabulary

Use these terms precisely:

- **Implemented:** source code exists.
- **Configured:** required settings are present in the target environment.
- **Enabled:** the feature is activated by the applicable runtime controls.
- **Live-verified:** an authorized test observed the feature working against its real dependency.
- **Proposed:** documented as a future design, not yet implemented.
- **Unavailable:** the capability cannot currently be used.
- **Simulated:** local or illustrative behavior that is not a real external action.

Never convert one status into another without evidence.

## Required implementation workflow

1. Read root `AGENTS.md`, applicable `.agents/rules/` and engineering gates.
2. Inspect current branch, commit, working tree, imports, route mounts, schemas and tests.
3. Identify whether the task is documentation-only or requires an approval-gated spec under `.claude/specs/`.
4. Assign one owner and a different reviewer through the existing command framework.
5. Define owned paths, dependencies and runnable acceptance checks.
6. Implement the smallest compatible change; do not add competing registries or providers.
7. Run targeted tests, typecheck, build and relevant security checks.
8. Record evidence with commit, command, exit status and timestamp.
9. Stop for human approval before merge, deployment or irreversible actions.

## Related entry points

- [Agentic index](../../llms-agentic.txt)
- [Consolidated agentic corpus](../../llms-full.txt)
- [Existing FEEX-SORL specification](../../llms.txt)
- [Repository README](../../README.md)
