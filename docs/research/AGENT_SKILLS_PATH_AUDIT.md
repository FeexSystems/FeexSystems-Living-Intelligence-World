# Agent Skills Ecosystem — Path-Level Adoption Audit

**Audit date:** 2026-12-01  
**Target:** `FeexSystems/FeexSystems-Living-Intelligence-World`  
**Source pins:** See `.agents/skill-sources.json`

This report moves from repository-level inventory to representative package-level inspection. It is not a legal opinion or a complete security audit of every package.

## 1. First-wave portable skills

### Anthropic document skills

The following four skills were inspected at the pinned `anthropics/skills` commit:

| Skill | Source | License evidence | Initial disposition |
|---|---|---|---|
| DOCX | [SKILL.md](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/docx/SKILL.md) | [Local LICENSE.txt](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/docx/LICENSE.txt), Apache-2.0 | License verified; package/dependency review pending |
| PDF | [SKILL.md](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/pdf/SKILL.md) | [Local LICENSE.txt](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/pdf/LICENSE.txt), Apache-2.0 | License verified; package/dependency review pending |
| PPTX | [SKILL.md](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/pptx/SKILL.md) | [Local LICENSE.txt](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/pptx/LICENSE.txt), Apache-2.0 | License verified; package/dependency review pending |
| XLSX | [SKILL.md](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/xlsx/SKILL.md) | [Local LICENSE.txt](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/xlsx/LICENSE.txt), Apache-2.0 | License verified; package/dependency review pending |

The four packages contain substantially more than a `SKILL.md`: the inspected tree contains 72 DOCX files, 13 PDF files, 68 PPTX files, and 63 XLSX files. DOCX/PPTX/XLSX share office schema and helper material. A partial copy of only the instruction file would leave referenced scripts, schemas, and supporting references unavailable.

The FeexSystems root `package.json` currently has no direct dependencies for `docx`, `pptxgenjs`, `pdf-lib`, `pdfjs-dist`, `exceljs`, or the Python document/data packages named in these skills. Therefore:
- Do not install packages as part of this source audit.
- Before importing, inventory each skill's scripts and runtime assumptions.
- Prefer a separately scoped, pinned toolchain or optional skill dependencies over adding every document package to the main application runtime.
- Preserve each skill's local Apache-2.0 notice and source attribution.

**Decision:** These four are the strongest first-wave vendor candidates, but are not yet installed or activated.

## 2. Role-based knowledge-work plugins

The Anthropic Knowledge Work repository is Apache-2.0 at its root. The `engineering` plugin manifest identifies version `1.2.0` and describes workflows for standups, code review, architecture decisions, incident response and technical documentation.

Source:
- [Engineering plugin manifest](https://github.com/anthropics/knowledge-work-plugins/blob/0f9465302d18cc503f46846404d270678dc2e971/engineering/.claude-plugin/plugin.json)
- [Repository license](https://github.com/anthropics/knowledge-work-plugins/blob/0f9465302d18cc503f46846404d270678dc2e971/LICENSE)

The package is Claude Code/Cowork-oriented and bundles role instructions with connector/command/subagent surfaces. It is useful as a workflow reference and possible Claude-side plugin candidate. It must not be treated as a provider-neutral plugin without an adapter and compatibility tests. Connector activation remains separately permission-gated.

**Decision:** Catalog and adapt selectively; do not register the bundle as an executable Feex MCP plugin.

## 3. Vercel Agent Skills

The inspected `vercel-labs/agent-skills` tree has nine portable skill packages, including React best practices, web-design guidelines, composition patterns, Vercel optimization and deployment guidance. No repository-root LICENSE file was present in the inspected tree.

**Decision:** Keep commit-pinned references and use the public upstream as a research source. Do not copy or redistribute these skills into FeexSystems until licensing/redistribution rights are confirmed.

## 4. Hugging Face skills

The root repository license is Apache-2.0. Two representative packages were inspected:

- [hf-cli](https://github.com/huggingface/skills/blob/aafb3adfb80951cc90836cc6fd17bb345aa49eef/skills/hf-cli/SKILL.md) covers Hub authentication, repository operations, downloads/uploads, remote jobs, Spaces, buckets and endpoints. Its instructions include a shell-piped CLI installation command and authenticated remote operations.
- [train-sentence-transformers](https://github.com/huggingface/skills/blob/aafb3adfb80951cc90836cc6fd17bb345aa49eef/skills/train-sentence-transformers/SKILL.md) routes agents to task-specific references and production training templates.

**Decision:** License is suitable for review, but installation, authentication, remote training, data upload and compute cost must be opt-in. Do not run shell installers from skill instructions automatically.

## 5. OpenAI Codex plugin packages

The OpenAI repository contains 64 Codex plugin packages and 541 `SKILL.md` files in the inspected tree. There is no root LICENSE file in that tree; individual plugin manifests and subdirectories carry different terms.

Representative package findings:

| Plugin | Manifest evidence | Initial disposition |
|---|---|---|
| GitHub | [Manifest](https://github.com/openai/plugins/blob/981b02c0c44058b595f3b4180002c3ae3c806d40/plugins/github/.codex-plugin/plugin.json) declares MIT and Read/Write capabilities | Candidate after permission/scope review; write actions require explicit grant |
| Supabase | [Manifest](https://github.com/openai/plugins/blob/981b02c0c44058b595f3b4180002c3ae3c806d40/plugins/supabase/.codex-plugin/plugin.json) declares MIT and Read/Write capabilities | Candidate after tenant/RLS and credential-scope review |
| Notion | [Manifest](https://github.com/openai/plugins/blob/981b02c0c44058b595f3b4180002c3ae3c806d40/plugins/notion/.codex-plugin/plugin.json) declares MIT and Read/Write capabilities | Candidate after workspace permission review |
| Figma | [Manifest](https://github.com/openai/plugins/blob/981b02c0c44058b595f3b4180002c3ae3c806d40/plugins/figma/.codex-plugin/plugin.json) uses `LicenseRef-Figma-Developer-Terms`; [local terms notice](https://github.com/openai/plugins/blob/981b02c0c44058b595f3b4180002c3ae3c806d40/plugins/figma/LICENSE.txt) points to Figma Developer Terms | Do not vendor under an assumed open-source license |
| Stripe | [Manifest](https://github.com/openai/plugins/blob/981b02c0c44058b595f3b4180002c3ae3c806d40/plugins/stripe/.codex-plugin/plugin.json) has no `license` field in the inspected manifest | Hold pending rights review; payment/customer/refund write operations require separate approval |

A plugin's declared `Read` or `Write` capability is a product-level summary, not a sufficient authorization model. Each MCP server, app action, credential, tenant and operation needs explicit policy.

**Decision:** Import no OpenAI plugin package in this phase. Use the manifest formats as adapter references; review and enable individual packages only after their own terms and side effects are understood.

## 6. Cloudflare skills

The Cloudflare repository is Apache-2.0. The `agents-sdk` and `workers-development` skills are docs-first: they direct agents to current Cloudflare documentation and local development/observability tooling. The workers-development skill can use Local Explorer and can route production debugging through Cloudflare observability.

**Decision:** Good optional reference skills for a future Cloudflare Workers deployment. They do not change the current FeexSystems Firebase deployment target or authorize production Cloudflare account operations.

## 7. Microsoft skills

The Microsoft repository declares MIT at the root and its README labels the repository Work in Progress. It contains Azure SDK, Azure AI Foundry, MCP and custom-agent material.

**Decision:** Keep cataloged. Select only when an actual FeexSystems workload targets Azure/Foundry; run the upstream evaluation/test harness before adoption.

## 8. NVIDIA skills

The NVIDIA repository states that it publishes NVIDIA-verified skills/plugins and describes an Apache-2.0 plus CC-BY-4.0 licensing model. Its README says skills/plugins are signed, scanned and evaluated before publication; those upstream assertions do not replace FeexSystems verification of the specific artifact, signature chain, hardware requirements and notices.

**Decision:** High relevance to HoloKai/Physical AI, but defer import until per-path license notices, signature verification, hardware/toolchain prerequisites, model/data downloads and execution permissions have been audited.

## 9. AWS CLI Agent Orchestrator

The AWS project is a local CLI orchestration system. Its README describes a local server that starts provider CLIs in isolated terminal sessions; prerequisites include Python 3.11 or later. It is not a hosted plugin runtime.

**Decision:** Optional local developer adapter only. Do not replace FEEX ORCHESTRATOR PRIME, the Feex task/evidence registers, or the World Model with CAO.

## 10. Adoption decision summary

| Source | Decision now | Main blocker |
|---|---|---|
| Anthropic DOCX/PDF/PPTX/XLSX | First-wave vendor candidates | Full package import, runtime dependency and script audit |
| Anthropic Knowledge Work | Reference / selective adapter candidate | Claude-specific bundle and connector permissions |
| Vercel Agent Skills | Reference only | No root license found |
| Hugging Face | Candidate | CLI credentials, remote jobs, data movement and spend controls |
| OpenAI plugins | Per-package review only | Mixed terms and Read/Write side effects |
| NVIDIA | Deferred high-value candidate | Signature, hardware, per-path license and model execution review |
| Cloudflare | Optional reference skills | Current production platform is not Cloudflare Workers |
| Microsoft | Conditional candidate | Azure workload relevance and upstream WIP status |
| AWS CAO | Optional local CLI adapter | Local terminal/process permissions and overlap with PRIME |

## 11. Existing skill-root reconciliation

A blob-SHA comparison of every `SKILL.md` under the four current skill roots found:

| Root | SKILL.md files |
|---|---:|
| `.agents/skills` | 73 |
| `.claude/skills` | 3 |
| `.kiro/skills` | 1 |
| `agent/skills` | 3 |
| **Total** | **80** |

Three skill names are duplicated across roots: `globestudio`, `supabase`, and `supabase-postgres-best-practices`.

- The `.agents/skills` and `.claude/skills` copies have identical Git blob SHAs for all three.
- The `.kiro/skills/globestudio` copy also matches the `.agents/skills` blob.
- All three `agent/skills` copies have different blob SHAs from the corresponding `.agents/skills` copies. They are divergent, not byte-identical duplicates.
- The root `skills-lock.json` tracks the three `.agents/skills` packages, but not the legacy `agent/skills` copies or the other 77 skill files.

**Proposed direction:** treat `.agents/skills` as the canonical source for portable skills; generate or symlink agent-specific projections only after confirming each consumer's expected path. Keep `agent/skills` intact until code/config/CI references have been searched and the three divergent versions have been reconciled. No file was moved or deleted in this audit.

## 12. Next implementation gate

1. Finish CI for PR #127 and keep it unmerged pending review.
2. Reconcile the existing skill roots and lockfile without deleting or moving existing skills.
3. Complete the four Anthropic document skill dependency/script audit.
4. Build an importer that preserves source commit, path, blob SHA, license notice and integrity hash; reject unpinned sources and path traversal.
5. Add skill evaluation fixtures and test the imported packages before enabling them for agents.
6. Design the durable, tenant-aware plugin runtime separately from the portable skill store.
