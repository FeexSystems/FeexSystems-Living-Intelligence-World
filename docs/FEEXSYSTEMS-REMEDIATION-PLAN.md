# FEEXSYSTEMS Remediation Plan — Audit Findings F01–F12 (+F00b)

**Status:** verified against source on 2026-12-24 (branch `repo-intel-audit`)
**Source spec:** `.claude/specs/archive/repo-intelligence-audit/` (requirements/design/tasks/evidence). This document reconciles every finding to its disposition, fix commit, and regression evidence. Spec archived at `.claude/specs/archive/repo-intelligence-audit/` on completion of Stage 5.

## Disposition summary

| Finding | Area | Disposition | Commit | Regression evidence |
|---|---|---|---|---|
| F00b | OMNI/MCP parity | **no_change_needed** — MCP tool registry enforces catalog/runtime separation, default-deny executable model | — | verified in `mcp-tool-registry.service.ts` |
| F01 | Evidence Explorer | **fixed** — fabricated state counts → honest empty/unknown | `2205ebf` | EvidenceExplorer tests |
| F02 | Security/dashboard metrics | **fixed** — `fetchWorldMetrics` → honest null; Overview tab uses real scan data | `d707c19` | security page honesty test |
| F03 | Agent persistence | **fixed** — persistence errors propagate instead of silent success | `e2c19a5` | component test assertions |
| F05 | Knowledge retrieval | **fixed** — relevance ranking of candidate window (`rankChunksByRelevance`) + tenant scoping | `ad974d9` | ranker unit tests + service test |
| F06 | AI registry | **fixed** — duplicate service ids rejected | `53ca810` | `ai-registry.test.ts` |
| F07 | Marketing access model | **fixed (authorized)** — canonical writes gated to ADMIN/SUPER_ADMIN; telemetry GETs auth-gated; ingestion stays public | `cb0af9a` + post-archive commit | `marketing-authorization.test.ts` (9 tests); documented in archived `evidence.md` |
| F08 | Billing/subscriptions | **fixed** — live plan catalog, server-side pricing, `PLAN_NOT_FOUND`, interval-aware period | `dc0988c` | `billing-honesty.test.tsx`, paystack safeguard tests |
| F09 | Knowledge OCR honesty | **fixed** — `EXTRACTION_UNAVAILABLE` for unscannable PDFs | `dc0988c` | `knowledge-ingest-honesty.test.ts` |
| F10 | RentAll payments | **relabeled PARTIAL/not exposed** — service exists, no callers/routes | `dc0988c` | labeled in `rental.ts`/`shared/rental.ts` + UI |
| F11 | FarmPlug sensors | **relabeled not-sensor-backed** — advisories are USER_PROVIDED_TEXT grounded | `dc0988c` | `farm-plug.test.ts` |
| F12 | CI evidence | **recorded** — check-run analysis on `6490404`; stale `SorlConversationDock` retry test repaired (10 600 → 30 600 ms advance) | `dc0988c` | — |

## Verification status

- **Verified locally:** `npm run typecheck` clean; all new/updated Vitest suites green; F01–F06, F08–F11 fixes each carry a regression test.
- **Environment-bound:** `npm test` (bare vitest) fails at baseline with a config conflict identical on `main` — pre-existing, not introduced by this work; use `npm run test:unit`. Live Paystack/GitHub/AI-provider/GPUStack/E2B behavior requires deployed credentials.
- **F07 resolved:** named human review granted; F07-a/F07-b implemented with regression tests (see archived `evidence.md` post-archive note).

## Remaining work

- Stage 5 final verification & handoff (focused tests, typecheck, build, lint, `npm test` phase-final vs baseline, finding-record reconciliation).
- Spec archival: `git mv .claude/specs/archive/repo-intelligence-audit/ .claude/specs/archive/` once Stage 5 closes.
