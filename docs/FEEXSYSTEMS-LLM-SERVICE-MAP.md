# FEEXSYSTEMS LLM Service Map

**Status:** verified against source on 2026-12-24 (branch `repo-intel-audit`, commit `dc0988c`)
**Scope:** provider adapters, registry entries, and routing for all model-backed capabilities. Provider neutrality is a canonical principle — every model call should route through `aiService`/the AI gateway; direct provider calls outside the gateway are audit findings.

## Provider layer

| Provider | Implementation | Role |
|---|---|---|
| Gemini | `server/lib/services/gemini.service.ts`; `gemini-live.service.ts` (bidirectional live sessions for lab voice / BushFeexer) | Primary cloud provider; `DEFAULT_AI_PROVIDER` defaults to `gemini` |
| OpenAI | `server/lib/services/ai-provider.service.ts` (OpenAI-compatible response shapes), `ai-gateway.service.ts` (openai fetch path ~line 488) | Secondary cloud provider |
| GPUStack (self-hosted sovereign GPU) | `server/ai/providers/gpustack.ts`; `gpu-tier.service.ts` (scaled-to-zero/warming probe) | Sovereign tier; skipped while tier is warming (ai-gateway ~lines 185, 306) |
| Local runtime | ai-gateway provider chain third leg | Fallback tier |

All provider HTTP calls are wrapped by per-provider circuit breakers (`server/ai/providers/circuit-breaker.ts`, `ai-concurrency.service.ts` semaphores) and normalized errors (`provider-errors.ts`).

## Registry (`server/lib/services/ai-registry.service.ts`)

`initializeDefaultServices()` registers named services; since F06 (commit `ad974d9`, regression `ai-registry.test.ts`) **`registerService` rejects duplicate ids** — a silent last-write-wins overwrite is no longer possible.

Default service ids observed in source:

`chat-gemini-flash-general`, `chat-gpt-3.5`, `text-summarization`, `sentiment-analysis`, `smart-tagging`, `chat-gpt-4`, `code-analysis`, `text-generation`, `chat-gemini-flash`, `chat-gpustack` — each entry declares provider/model/category metadata consumed by `/api/ai/services*`.

## Routing & consumption

| Consumer | Path |
|---|---|
| Synchronous app requests | `ai-gateway.service.ts` — provider-neutral sync abstraction; preferred provider from `DEFAULT_AI_PROVIDER`, failover across chain |
| Async/batch AI work | `ai-queue.service.ts` (Bull) → `ai.service.ts` orchestration → `ai-request.service.ts` persistence → `ai-websocket.service.ts` streaming → `ai-analytics.service.ts` usage/cost/performance + budget alerts |
| World Model interpretation | `world-intelligence.service.ts` + `world-interpretation.ts` — LLM interprets canonical records; `claim-proof.service.ts` verifies claims against evidence; `staleness-detection.service.ts` flags drift |
| Navigator / Omni grounding | `hybrid-retrieval.service.ts` (graph+vector+keyword fusion, AutoResearch-tunable weights), `llm-grounded.service.ts` (grounded answers), `navigator-enrichment.service.ts`, `omni-command.service.ts` (retrieval → LLM UI-direction) |
| Knowledge Q&A | `knowledge.service.ts` `/ask` — evidence-linked answers over ingested documents |
| Operations enquiries | `operations.service.ts` + `operations-classifier.ts` — deterministic classifier fallback when no model credential configured |
| FarmPlug advisories | `farm-plug.service.ts` — advisory text generated from USER_PROVIDED_TEXT only (F11 labeling) |
| Cross-product reasoning | `cross-product-ai.service.ts` — enquiry → interpretation → advisory pipeline (Priority 3) |
| Marketing intelligence | `marketing-intelligence` routes/services — claim graph + AI enrichment (F07 review flags) |
| Voice (lab) | `lab-voice` routes + `gemini-live.service.ts` |
| Agent observability | `agent-observability.service.ts`, `ai-agents` routes (`/agents/query`, `/observability/*`, `/kfc/stream`) |
| A2A mesh | `a2a-mesh.service.ts` — agent discovery over caller's MCP catalog (owner-scoped) |

## Governance & guardrails

- **Evidence-first**: interpretations must cite World Model evidence; `claim-proof` + `staleness-detection` enforce it.
- **Provider failover**: circuit breakers + GPU-tier warming detection prevent cascading failures and avoid routing to a scaled-to-zero GPU tier.
- **Budget controls**: `/api/ai/analytics/budget-alert` endpoints; usage metering via `usage.service.ts` (provider-measured tokens, REQ-SEC-055) and `usage-metering.service.ts` (plan-limit threshold events).
- **Registry integrity**: duplicate service ids rejected (F06).
- **Honesty**: surfaces that previously implied live AI where none existed were relabeled in F01–F12 (see `FEEXSYSTEMS-REMEDIATION-PLAN.md`).

## Unverified / environment-bound

- Live provider credentials, GPUStack endpoint reachability, and Gemini Live session behavior are environment-bound — not exercised in local verification.
- `DEFAULT_AI_PROVIDER`, embedding model (`embedding.service.ts` uses OpenAI text-embedding), and per-service model ids are config-driven; actual deployed values not verified locally.
