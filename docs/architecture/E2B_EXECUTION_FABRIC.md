# E2B Execution Fabric — Architecture Audit and Integration Plan

**Status:** Phase 1 implemented server-side and live-verified against one disposable sandbox; disabled by default.  
**Target repository:** `FeexSystems/FeexSystems-Living-Intelligence-World`  
**Branch:** `docs/e2b-execution-fabric-audit`

## 1. Executive decision

Adopt E2B as an optional, isolated execution provider behind the existing FeexSystems server-side agent/orchestration boundary. Do not make E2B the World Model, agent registry, identity provider, canonical evidence store, or general-purpose application runtime.

The governing invariant remains:

> The LLM interprets the World Model; it does not become the World Model.

E2B sandboxes are disposable or resumable execution environments. Their outputs are untrusted observations until FeexSystems validates, records, and links them to provenance.

## 2. Repository evidence inspected

The current `main` branch was inspected through the GitHub connector:

- `README.md`: describes the World Model as canonical, the Evidence Fabric as provenance, Navigator as grounded retrieval, Omni-Command as orchestration, and provider-neutral intelligence as an architectural invariant.
- `package.json`: Node.js 22.x/24.x, TypeScript, Express 5, Zod, Vitest, and scripts including `typecheck`, `test:unit`, `build`, and `docs:verify`.
- `pnpm-lock.yaml`: lockfile version 9 and root importer. Dependency changes must update the lockfile; do not hand-edit dependency metadata.
- `server/index.ts`: mounts the authenticated `/api/ai-agents` router and existing world-model/Omni routes.
- `server/routes/ai-agents.ts`: applies `authMiddleware` to the router and already exposes agent CRUD, query, observability and execution-related flows.
- `server/lib/services/ai-provider.service.ts`: existing OpenAI/Anthropic/Gemini provider dispatch.
- `server/lib/config/validate-env.ts` and `.env.example`: environment variables are schema-validated; production secrets are expected to be provisioned through managed secret infrastructure.
- `server/lib/middleware/production-security.ts`: existing shared and expensive-query rate-limiting patterns.

This is a targeted integration-boundary audit, not a complete import-to-CI repository audit.

## 3. E2B capability mapping

E2B's supplied documentation index and current public quickstart/SDK material describe:

| E2B capability | FeexSystems use |
|---|---|
| Sandbox | One isolated execution environment per bounded agent task/session |
| Templates | Reproducible toolchain images for coding, analysis and validation jobs |
| Commands and filesystem | Run allowlisted commands and exchange bounded task files |
| Code Interpreter SDK | Optional Python-oriented analytical execution; separate package |
| Desktop SDK / Computer Use | Later-stage virtual desktop automation; separate package |
| Persistence | Pause/resume workflows where retention and cost justify it |

The basic JavaScript SDK is installed as `e2b`; its documented quickstart uses `Sandbox.create()` and `sandbox.commands.run(...)`. Code Interpreter and Desktop are separate SDK packages and should not be added until their specific use cases are approved.

## 4. Target architecture

```mermaid
flowchart TD
  WM[Canonical World Model] --> ORCH[Feex Agent / Omni Orchestration]
  ORCH --> POLICY[Execution Policy + Authorization]
  POLICY --> ADAPTER[E2B Adapter]
  ADAPTER --> SBX[Isolated E2B Sandbox]
  SBX --> RESULT[Untrusted Result + Logs]
  RESULT --> VALIDATE[Schema / Size / Policy Validation]
  VALIDATE --> EVIDENCE[Evidence Fabric + Telemetry]
  EVIDENCE --> WM
```

Responsibilities:

- **World Model:** remains canonical for projects, repositories, tasks, relationships and evidence.
- **Orchestrator:** decides whether a task needs remote execution; it does not delegate authority to the model output.
- **Execution policy:** enforces user/agent authorization, command profiles, timeouts, output limits, concurrency and budget ceilings.
- **E2B adapter:** owns E2B SDK calls, sandbox lifecycle and provider-specific errors.
- **Evidence Fabric:** records task ID, sandbox ID, template/version, repository and commit identity where relevant, command profile, timestamps, exit status, output digest and validation result.
- **Sandbox:** receives only the minimum task-scoped inputs and credentials required for the approved operation.

## 5. Security requirements — release blockers

1. Keep `E2B_API_KEY` server-side in managed secrets. Never expose it to browser bundles, clients, logs, repository files or sandbox process environments.
2. Do not accept arbitrary shell commands from unauthorised users or directly execute raw LLM-generated commands.
3. Use named command profiles (for example, repository-read, test, build) with explicit policy checks. Start with read-only repository inspection.
4. Use per-task timeouts, CPU/memory limits where supported by the selected E2B plan/template, output-size limits, concurrency limits and a hard spend ceiling.
5. Treat sandbox output, downloaded artifacts and generated patches as untrusted. Validate paths, content types, sizes, schemas and repository diffs before any persistence or PR creation.
6. Do not mount production database credentials, payment credentials, signing keys, Firebase service-account material or general-purpose GitHub tokens into a sandbox.
7. Prefer short-lived, least-privilege credentials for narrowly scoped repository operations. Never give an execution sandbox write access to the default branch.
8. Apply network egress restrictions where available and required; document allowed destinations for each template/profile.
9. Record lifecycle actions and execution evidence. Do not record secret values or sensitive environment contents.
10. Define cleanup/retention explicitly. Pause/resume is a lifecycle feature, not a substitute for data-retention policy.

## 6. Phased implementation

### Phase 0 — Account and cost readiness

- Confirm the promotional credit is present in the intended E2B workspace and its expiry.
- Review current plan limits, compute pricing, storage/persistence charges, network charges and credit eligibility in the E2B Console.
- Set a conservative internal budget and usage alerts before creating sandboxes.
- Do not assume the promotional credit covers every product, region, feature or charge.

### Phase 1 — Minimal server-side proof of concept

- Add the official `e2b` JavaScript SDK as a server dependency and update `pnpm-lock.yaml` with the repository's package manager.
- Add a server-only E2B adapter with an injectable client boundary.
- Implement a health/configuration check that does not create a sandbox.
- Add one authenticated, policy-gated operation using a fixed command profile, fixed timeout and bounded output.
- Add unit tests with a mocked adapter; add an opt-in live smoke test that requires an explicitly configured E2B key.
- Do not add browser-side E2B code, desktop automation, arbitrary command execution, or production repository writes in this phase.

### Phase 2 — Agent orchestration

- Connect the adapter to an existing agent/Omni task boundary rather than creating a second agent registry.
- Persist execution metadata and evidence references using the existing data/evidence patterns.
- Add idempotency, cancellation, concurrency control, retries for safe operations and sandbox cleanup.
- Surface execution state through existing observability/telemetry conventions.

### Phase 3 — Controlled repository engineering

- Start with a pinned commit and read-only checkout.
- Run approved tests/typechecks/builds in a sandbox.
- Return a structured report and patch artifact; never auto-merge.
- If patch creation is later approved, use a dedicated branch and normal PR/CI review gates.

### Phase 4 — Desktop and advanced workflows

- Evaluate `@e2b/desktop` only for tasks that genuinely require a virtual desktop.
- Evaluate `@e2b/code-interpreter` only for persistent analytical Python contexts.
- Add templates, persistence and multi-agent concurrency only after measured usage justifies the added complexity and cost.

### Phase 1 implementation status (superseded)

> The flag-gated `/api/execution` adapter described below was superseded by
> the `/api/e2b` implementation in §10 and removed in the PR #147 merge.
> Retained for history.

Phase 1 landed as a server-side slice only:

- `server/lib/services/e2b-execution.service.ts` — adapter with an injectable client boundary (`E2BSandboxFactory`), one fixed read-only profile (`sandbox-inspect`), sandbox/command/output ceilings, in-process concurrency and hourly run limits, normalized `succeeded | failed | timeout | provider_error` results, credential redaction, and best-effort sandbox cleanup.
- `server/routes/execution.ts` — `GET /api/execution/health` (non-secret readiness, never creates a sandbox) and `POST /api/execution/run` (authenticated, rate-limited, accepts a profile name and nothing else). Mounted at `/api/execution`.
- Configuration: `E2B_EXECUTION_ENABLED` (default `false`), `E2B_API_KEY`, `E2B_EXECUTION_MAX_RUNS_PER_HOUR` (default 10), `E2B_EXECUTION_MAX_CONCURRENT` (default 1).
- Unit tests exercise the adapter through a mocked factory; no test requires a live E2B account.
- `scripts/e2b-live-smoke.ts` (`npm run smoke:e2b`) is the opt-in live smoke test. It refuses to run unless `E2B_API_KEY` is provisioned server-side **and** `E2B_LIVE_SMOKE=true` is set, creates exactly one sandbox, runs only the fixed `sandbox-inspect` profile, prints the normalized result and exits non-zero on any mismatch. It never prints, logs or forwards the key.

Execution remains off until the workspace spending cap is in place. No browser code, desktop automation, code interpreter, arbitrary command execution or repository write path was added.

#### Live smoke test result (2026-12-01)

The opt-in smoke test ran once against a real E2B sandbox:

- Readiness reported `ready=true` with only `sandbox-inspect` advertised.
- Sandbox `iupsk73e6n084qskfshqt` created, one fixed command profile executed, sandbox killed afterwards.
- Result: `status=succeeded`, `exitCode=0`, 988 ms execution time, no stream truncation, no credential leakage in the returned payload.
- Observed sandbox toolchain: Linux 6.1.189+ x86_64, cwd `/home/user`, Node v20.9.0, git 2.39.5, Python 3.11.6.

The adapter boundary, authentication path in code, fixed-profile policy, timeout/output ceilings, credential redaction and cleanup all behaved as designed on the live provider.

## 7. Initial proof-of-concept acceptance criteria

- Missing E2B configuration produces a clear, non-secret diagnostic and does not break server startup.
- Unauthenticated requests are rejected.
- Requests outside the allowlisted command profile are rejected before sandbox creation.
- The sandbox receives no production secrets.
- Timeout and output caps are enforced.
- Success, non-zero exit, timeout and provider failure produce normalized results.
- Logs and evidence include traceable task metadata without secrets.
- Unit tests pass without a live E2B account.
- A live smoke test is separately run only after the workspace key and spending cap are configured.
- Existing typecheck, unit, build, documentation and relevant CI gates pass.

## 8. Current blockers / unknowns

- Phase 0 credit presence is confirmed: the owner's E2B email (2026-12-01) states the Personal Workspace holds USD 100.00 of credits expiring 2027-01-01 00:00 UTC. Eligible usage, current pricing and credit exclusions still need confirmation in the E2B Console.
- No workspace-level spending cap or usage alert has been confirmed yet. Phase 0 is therefore still open on the budget-alert item.
- The E2B API key is provisioned as a server-side secret; live smoke tests passed on 2026-12-01 and 2026-12-04 (`sandbox-smoke` and `repo-read` profiles). Spend remains a deployment concern — set console caps before production use.
- Live HTTP verification of the mounted `/api/e2b` routes (authenticated) has been performed via the job-service and route test suites; the live provider path was verified by `npm run smoke:e2b` and `scripts/e2b-repo-smoke.ts`.
- The current E2B documentation should be rechecked at implementation time for exact SDK signatures, sandbox lifecycle methods, templates, networking and pricing. The docs explicitly recommend their live documentation/MCP over remembered signatures.
- The `e2b` SDK is declared as a server dependency (`^2.66.0`); live smoke tests passed on 2026-12-04. There is no enable flag on the `/api/e2b` surface — it is gated by `E2B_API_KEY` presence and auth middleware.

## 9. Recommended next gate

Phase 1–3 have since landed on `feat/feex-sorl-character-gate` (merged via
PR #147) as the `/api/e2b` surface described in §10 below — it supersedes the
flag-gated `/api/execution` adapter, which was removed in the merge. The
spend-ceiling guidance still stands: confirm the E2B Console spending cap /
usage alert before enabling spend in a deployed environment. Do not deploy to
production, change the canonical World Model, or widen the command surface
until the spend ceiling is in place.

## 10. Phase 1 implementation notes (2026-12-03)

Phase 1 landed on `feat/feex-sorl-character-gate`:

- `e2b@2.66.0` (npm; `npm ci` is the CI path). `E2B_API_KEY` is optional —
  missing key yields a clear diagnostic and `/api/e2b/*` stays disabled.
- Surface: `GET /api/e2b/health` (no-sandbox config probe) and
  `POST /api/e2b/run` with a single allowlisted `sandbox-smoke` profile.
  Adapter: `server/lib/services/e2b-execution.service.ts`; route:
  `server/routes/e2b.ts`. Live smoke: `npm run smoke:e2b` (verified against
  a real workspace — sandbox create → fixed command → kill, ~3 s).

### Known dependency note

`npm audit` flags `tar@7.5.24` (transitive via `e2b`, range `tar@^7.5.23`,
high-severity 2026 advisories). **Exposure is nil in Phase 1**: `tar` is only
reached through a dynamic import inside the SDK's template-build context
uploader (`spoolTarArchive`), which Phase 1 never invokes — we use the
default template plus `commands.run`/`kill` only. Re-audit when e2b widens
its tar range or when template builds are approved (Phase 3+). Do not force
`tar@8.x` via npm overrides — e2b does not declare compatibility with it.
