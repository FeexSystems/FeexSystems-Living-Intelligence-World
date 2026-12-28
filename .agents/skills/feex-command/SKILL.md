---
name: feex-command
description: Operate the FEEX Multi-Agent Command roster, task/evidence registers, schema validation, and PRIME orchestration dry-run loop under .agents/feex-command/. Use when assigning multi-agent tasks, looking up path ownership in agents.registry.json, validating registers/tasks.json or registers/evidence.json, or running prime-loop.mjs.
---

# FEEX Command Orchestration

Wraps the dependency-free tooling in `.agents/feex-command/` using progressive disclosure. Always follow `AGENTS.md` and `docs/agents/` governance rules.

## Commands

Run from the repository root:

```bash
# Validate registers against JSON Schemas (registers-schemas/*.schema.json)
node .agents/feex-command/validate-registers.mjs

# Dry-run PRIME orchestration tick (never launches agents, merges, or pushes)
node .agents/feex-command/prime-loop.mjs .agents/feex-command

# Regenerate agent prompts & ROSTER.md (preserves existing registers unless --force)
node .agents/feex-command/scaffold.mjs .agents/feex-command/agents.registry.json .agents/feex-command
```

## Key Files

- `.agents/feex-command/agents.registry.json` — canonical 28-agent roster and `owns_paths` (also loaded at runtime by `server/lib/services/omni-agent-roster.ts`).
- `.agents/feex-command/registers-schemas/` — JSON Schemas (`task.schema.json`, `evidence.schema.json`).
- `.agents/feex-command/registers/` — live task and evidence registers (`tasks.json`, `evidence.json`).
- `.agents/feex-command/FEEX-AGENT-COMMAND-BRIEFING.md` — command hierarchy and global rules.

## Rules

- Do not pass `--force` to `scaffold.mjs` without explicit human approval (it resets `registers/tasks.json` and `registers/evidence.json`).
- Never claim `DONE` in `tasks.json` without verified `evidenceIds` referencing `evidence.json` entries.
- Reviewers must always differ from assignees.
