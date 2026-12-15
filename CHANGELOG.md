# Changelog

All notable changes to the FEEXSYSTEMS Living Intelligence World platform will be documented in this file.

## [unreleased]

### Added

- FEEX-SORL environment asset pipeline (spec `.claude/specs/archive/feex-sorl-env-assets`): five owner-supplied Blender donors staged under gitignored `assets/feex-sorl/env/incoming/` with sha256 manifest, license gate (`env-licenses.json`, all five `permitted: true` — owner-attested CC-BY 4.0 for Space Corridor ×2 and GamerHacker despite a conflicting Fan-Art license file retained as evidence), and a whitelist `env-extraction-map.json`. `extract_feex_sorl_env.py` runs headless under pinned Blender 5.3.1 (4.5.3 LTS crashes on these donors) — selector regions, unit/targetSize normalization, collapse-decimate to budget, five-slot baked noir palette. `export_feex_sorl_env_glb.py` + meshopt/webp optimize + `env-glb-budget.mjs` produced 16 candidate GLBs (2.15 MB / 10 MB, 222k tris) under gitignored `public/models/feex-sorl/env/`. Corridor layout helper emits 9 runs / 11 segments; `lab-manifest.ts` v2 registries (`LAB_ENV_ASSETS`/`LAB_ENV_ZONE_PLACEMENTS`/`LAB_ENV_CORRIDOR_RUNS`) and `LabEnvAssets.tsx` runtime render the registered environment additively. `verify:feex-sorl:env` gate wired into `verify:feex-sorl` + `release-gate.mjs` (vacuous pre-promotion, non-vacuous after). Owner visual review approved all 16 assets (2026-12-15); they are registered in `LAB_ENV_ASSETS`/`LAB_ENV_ZONE_PLACEMENTS`/`LAB_ENV_CORRIDOR_RUNS` with sha256 pins (30/30 verified) and full CC-BY/CC0 provenance — `verify:feex-sorl:env` passes non-vacuously (2.15 MB / 10 MB, 222k tris).
- SSE stream regression coverage for the edge contract (self-hosted-security task 4.4 / REQ-SEC-072): `server/test/routes/sse-streams.test.ts` asserts both World Model SSE endpoints deliver chunked frames through the real Express app — telemetry streams `data:` frames rendered from canonical `world_model_events` rows, omni-command returns 401 unauthenticated and streams `event:`/`data:` frames for a mocked-Firebase-token caller. `server/test/deploy/caddyfile.test.ts` now also locks the rate-limit zone semantics (omni zone covers the `/stream` POST and counts requests, not chunks; telemetry GET stays outside zones). `e2e/sse-streams.spec.ts` is the env-gated (`SSE_EDGE_BASE_URL`/`SSE_AUTH_TOKEN`) Playwright counterpart for the through-Caddy staging run.

### Removed

- Dormant character assets retired now that AvatarSDK v2 is the sole active persona (2026-12-15): deleted `public/models/feex-sorl/character/feex-character-avatarsdk-animated.glb` (v1 rig, 14 MB), `feex-character-contract.glb` (Tripo candidate), `public/models/feex-sovereign-synthetic.glb` (synthetic rollback), the two character viewer HTML pages, the v1 clip-ingest script `scripts/authoring/ingest-avatarsdk-move-clip.mjs`, ~1.5 GB of staged AvatarSDK FBX sources under `assets/feex-sorl/character/incoming/` (manifest + PROVENANCE.md retained; vendor originals held by owner), and ~200 MB of v2 pipeline intermediates (`*.raw.glb`, `*.merged.glb`, `.tmp-*.glb`). `LAB_CHARACTER_ASSETS` now holds only the v2 entry; `LAB_ASSET_SHA256`/`LAB_ASSET_PROVENANCE`/`EXTRA_PATHS`/release-gate/package verify chain updated to match; `verify:feex-sorl` now runs the v2 asset+clip gates in place of the removed v1 clip gate. Rollback path is git history (all deleted GLBs were tracked). Follow-up same day also retired the `feex-sorl-humanoid-bay-avatar*` retarget intermediates (~38 MB under `docs/assets/feex-sorl/source/` and `assets/`) and their two digest pins — `avatarsdk-persona-map.ts` survives as the bone/morph contract the v2 pipeline still uses.

### Fixed

- Storybook vitest project repaired (2026-12-15): `@storybook/react-vite` was pinned at v8 while every other Storybook package ran v10, so `storybook (chromium)` could not resolve `virtual:/@storybook/builder-vite/project-annotations.js` and the whole project failed at import. Aligned `react-vite` to `^10.6.5` (resolved 10.6.10). With the project actually executing, the a11y addon surfaced a real defect: `Input` wrapped decorative `leftIcon`/`rightIcon` adornments in `<span role="img" aria-label="">` — an empty-labelled image role. Unlabelled icons now render `aria-hidden`, labelled icons keep `role="img"` (`IconSlot` helper in `client/components/ui/input.tsx`).
- Test-suite regressions from the AvatarSDK v1/v2 asset cleanup (2026-12-15): `authoring-tools.test.ts` dropped its `ingest-avatarsdk-move-clip` CLI describe block (the script was retired with the v1 rig) plus now-unused fs/os/url/crypto imports; `sorl-v2-common.test.mjs` `assertListedSource` coverage no longer depends on the archived FBX binaries — it builds a tmp-dir fixture with a fabricated manifest for the accept/mismatch paths and keeps the fail-closed rejection test against the real `incoming-manifest.json`.
- FEEX-SORL AvatarSDK v2 texture orientation defect (2026-12-15): the FBX-embedded PNGs recovered during conversion are stored bottom-up (FBX/D3D convention) and were injected verbatim into the GLB, so every texture rendered **vertically flipped** — facial features scrambled and the outfit pattern inverted (the earlier "white leg" report was the same defect seen through the outfit atlas). Verified by pixel-diffing `avatar.glb` (vendor-native export) against the shipped GLB: UVs are bit-identical, texture images are vertical flips. Rebuilt the shipped GLB from `merged.glb` with the vendor `avatar.glb` images swapped in 1:1 by material slot (`scripts/authoring/swap-v2-textures.mjs`) and re-optimized with `--simplify false`; `injectGlbTextures` in `sorl-v2-common.mjs` now flips injected PNGs vertically so future conversions are correct at the source. Headless render now matches `avatar.glb` (leg-region luminance L=75.1/R=74.5 balanced; front-view mean luminance 71 vs vendor 69.6). `LAB_ASSET_SHA256` updated (`a99a1cc3…`). The earlier `fix-outfit-uvs.mjs` leg-UV patch was removed — the right-leg UVs were correct all along; the flip made them sample the wrong atlas region.

### Added

- FEEX-SORL AvatarSDK v2 clip alias pass (2026-12-15, owner delegated pick): 9 more contract states now resolve to real baked clips instead of `idle` — `TurnLeft`/`TurnRight`→`left/right_turn_90`, `PickUp`/`Place`→`picking_up_object`, `Think`→`searching_files_high`, `Explain`→`helping_out`, `ObserveScreen`→`look_around`, `HeadShake`→`cocky_head_turn`, `Nod`→`acknowledging`. Base-state picks favor long ambient loops (`look_around` 12.6s, `searching_files_high` 9.7s) since non-one-shot states `LoopRepeat`; `Run`/`Type`/`Unavailable`/`Reach`/`Listen`/`Aware` honestly stay on `idle` — no honest clip exists in the source set. `SORL_V2_ANIMATION_CLIPS` now covers 15 of 27 states.
- FEEX-SORL AvatarSDK v2 character promoted to active (spec `.claude/specs/feex-sorl-avatar-v2`, promoted 2026-12-14 after owner visual review): `feex-character-avatarsdk-v2` is now the `active: true` `LAB_CHARACTER_ASSETS` entry and `LAB_ASSETS.humanoid` source — a verified 17.1 MB merged character+clips GLB served from `public/models/feex-sorl/character/` with 24 baked clips (18 AvatarSDK gesture takes + 7 Quaternius UAL locomotion clips), 298 morph targets incl. 15 phoneme visemes, sha256-pinned in `LAB_ASSET_SHA256`/`LAB_ASSET_PROVENANCE`. Node-only authoring pipeline (`scripts/authoring/convert-feex-sorl-v2-avatar.mjs`, `bake-feex-sorl-v2-clips.mjs`) with `author:feex-sorl:v2` / `verify:feex-sorl:v2` npm chains; `verify-feex-humanoid-clips.mjs --clip-manifest` and `verify-feex-sorl-v2-assets.mjs` gates. Runtime resolves the active character's clip vocabulary via `getActiveSorlAnimationClips()` (v2 snake_case ids; reviewed aliases Greet/Acknowledge→`acknowledging`, Point→`pointing`; unfilled states honestly fall back to `idle`), `activeHumanoidStateClips()` feeds both `HumanoidModel` and `useHumanoidState`, and a phoneme mouth channel (`phoneme-morphs.ts`, `mouthTargetsForVisemePhoneme`) prefers the v2 phoneme shapes with the ARKit path as fallback. The v1 AvatarSDK rig stays in `public/` as `active: false` — rollback is a flag flip.
- Initial CHANGELOG creation for the FeexSystems repository
- OMNI Agentic IDE specification package under `.claude/specs/omni-agentic-ide/` (spec-only)
- Dedicated `EvidencePanel` Omni visualizer with a traceable Evidence Fabric ledger
- Contract-level component guard (`isOmniComponent`) for model-proposed UI directives
- Persistent Omni IDE workspace shell at `/omni`: explorer panel, editor surface with dirty/save state, console dock (Terminal/Tests/Problems/Build/Output/Git Diff) and tabbed agent cockpit, backed by a Zustand workspace store (gate 1)
- `OmniWorkspace` / `OmniWorkspaceFile` Prisma models with migration `20261210000000_omni_workspaces`
- Authenticated workspace API under `/api/omni/workspaces` (create/list/inspect/tree/read/bounded-write/patch/stop/run) with owner scoping, idempotent create, path-traversal protection, content-hash conflict detection and bounded find/replace patching (`PATCH /:id/files`, unique-context edits, optimistic concurrency via `expectedSha256`)
- `POST /api/omni/workspaces/:id/run` submits allowlisted E2B validation profiles (`repo-read`, `repo-test`, `repo-build`) bound to the workspace's pinned repo/SHA via the existing durable `ExecutionJob` fabric; repo/ref are derived server-side and `workspaceId` is recorded on the job; per-user daily run budget (50/day, `BUDGET_EXCEEDED` → 429) enforced on top of the existing one-active-job concurrency cap
- Agentic coding tasks (gate 3 slice): `OmniTask`/`OmniPatchArtifact`/`OmniWorkspaceEvent` models + migration, typed `OmniTaskPlan` contract (`shared/omni-tasks.ts`), and `/api/omni/tasks` API — plan generation via the AI gateway with honest heuristic fallback, approval gate, step-wise execution of allowlisted coding tools (list/read/search/write/patch/run-profile), unified-diff patch artifacts for review, per-workspace single-active-task enforcement, and a replayable per-workspace event log (`GET /:id/events?after=`) plus SSE tail (`GET /:id/stream`, reconnect via sequence ids)
- IDE cockpit wiring: workspace provisioning from the header (real `/api/omni/workspaces` records), Plan/Approvals/Activity cockpit tabs backed by the tasks API — plan steps, approval actions, live event tail and patch-artifact diffs
- Task retry (`POST /api/omni/tasks/:id/retry` + cockpit RETRY action): FAILED tasks re-enter the same plan; `workspace.apply_patch` is idempotent on replay — skips re-application when an identical artifact exists and the file still matches the post-patch hash (`skipped: "idempotent-replay"`)
- Agent roster binding (G3.2): plan steps are stamped with registered agent ids from `.agents/feex-command/agents.registry.json` via `owns_paths` matching; `assignedRole`/`reviewerRole` become distinct roster ids; `task.agents_bound` event records the binding
- Repository context bundles (G3.3): `OmniTask.contextBundle` persists a provenance-labelled bundle — canonical World Model project facts, workspace file inventory, and bounded excerpts of plan-referenced files; a compact planner context (World Model + tree) feeds plan generation
- Governed multi-agent collaboration (gate 4): task dependencies (`dependsOnTaskIds` → `BLOCKED` status, unblock on all-accepted, fail on dep failure), write-path ownership arbitration (disjoint plans may run in parallel, `run_profile` is workspace-wide), per-user concurrency budget (3 running), cockpit Agents tab with roster bindings/owned paths/task states
- MCP governance (gate 5): plugin/connector registrations are durable and owner-scoped (`owner_id`/`tenant_id` on `mcp_plugins`/`mcp_connectors`, migration `20261214000000_mcp_governance`), audited via `writeAuditLog`, and `/tools/execute` takes identity from the auth token only; tool catalog/runtime split — plugins/connectors are catalog-only and hard-rejected at invocation; per-tool risk class, scopes, rate limits and output ceilings; connector endpoints require https + `MCP_EGRESS_ALLOWLIST` and `authConfig` accepts `secretRef` references only; new `GET /mcp/catalog` and cockpit Tools tab
- Canonical project binding (gate 6): workspace creation validates `projectId` against `WorldModelProject` and auto-links by repository — workspaces can no longer bind to arbitrary or mismatched project identity; new authenticated `GET /api/omni/projects` returns canonical projects with the caller's workspace binding, and `GET /api/omni/projects/by-repo/:repository/dependencies` exposes the World Model relationship graph for change-impact navigation
- Project governance policies (G6.2): `OmniProjectPolicy` model (migration `20261215000000_omni_project_policies`) + `/api/omni/projects/:projectId/policy` GET/PUT — per-user per-project run-profile allowlist and forced task approval, enforced server-side in `runValidation` (`PROFILE_DENIED` → 403) and `createTask` (policy-forced `AWAITING_APPROVAL`, including after dependency unblock)
- Workspace preview URLs (G6.4): `previewUrl`/`previewLastCheck` on `OmniWorkspace` (migration `20261216000000_omni_workspace_preview`), `PUT/GET /api/omni/workspaces/:id/preview` + `POST /:id/preview/verify` — https-only with loopback/link-local/metadata host blocking and per-hop redirect revalidation; verification records honest httpStatus/latency/error, never a fabricated healthy state; header shows PREVIEW link, verify status chip and SET PREVIEW flow
- Ecosystem regression matrix (G6.7): `omni-regression.matrix.test.ts` — 7 cross-service scenarios covering the full edit lifecycle (project→workspace→task→patch→accept with monotonic event replay), dependency unblock ordering, ownership isolation, policy gating, MCP catalog/runtime boundary, idempotent creation and preview verification honesty
- Project policy extensions (G6.2): `OmniProjectPolicy` gains `agentRoster` (registered-agent allowlist enforced during plan binding — disallowed suggestions are deterministically reassigned and recorded as `policyOverrides` in the `task.agents_bound` event; reviewers are drawn from the allowlist), `skills` (bounded skill identifiers) and `environmentTemplate` (`name` + `secretRefs` — secret-manager references only, never literal secrets; optional `defaultRunProfile`), migration `20261217000000_omni_project_policy_extras`; policy facts feed both the planner prompt context and the persisted task `contextBundle.projectPolicy` with `project-policy` provenance
- Scoped branch/PR publication (G6.5): `POST /api/omni/tasks/:id/publish` on ACCEPTED tasks creates `omni/task-*` branch + PR via the GitHub Git Data API (blobs→tree→commit→ref→pull), gated on `GITHUB_TOKEN` (contents:write + pull_requests:write) and file-integrity — every touched path must still match its latest patch-artifact hash or publish fails `PUBLISH_CONFLICT`; idempotent via `OmniTask.publishResult` (migration `20261218000000_omni_task_publish`), `task.published` event, cockpit Publish PR button + PR link. Merge/deploy remain entirely outside this surface — no merge endpoint exists; PRs go through normal CI/release controls (G6.6)
- Sandbox egress policy (G2.7): `OMNI_E2B_EGRESS` (`open` default | `restricted`) + `OMNI_E2B_EGRESS_ALLOWLIST` resolve to e2b SDK `network.allowOut` domain rules / `allowInternetAccess=false`; unknown mode values fail closed to restricted
- Durable execution queue (G2.8): Bull queue `omni-execution-jobs` enqueues `ExecutionJob`s on submit with a bounded 2s enqueue so Redis outages degrade to in-process execution; `processExecutionJob` claims rows atomically via `leaseOwner`/`leaseExpiresAt` (migration `20261219000000_execution_leases`) — expired-lease RUNNING rows are re-claimable, held leases refuse double-execution, stale QUEUED rows still reconcile to FAILED
- Task execution leases (G4.4): `OmniTask` gains `leaseOwner`/`leaseExpiresAt`; approve/retry atomically claim the task before RUNNING, `executePlan` renews per step and clears on terminal transitions, and orphan reconciliation fails RUNNING rows whose lease expired

### Changed

- Omni contract: `CommandCenterShell` added to `OmniComponentSchema` (was selectable by the director but rejected by validation)
- Omni service: model-proposed components are validated against the contract enum before use; invalid directives fall back to the heuristic with a trace entry
- Omni service: contract validation failures now return a typed `CONTRACT_VALIDATION_FAILED` partial response with an `ErrorStage` directive instead of emitting an invalid payload
- MCP tool registry: catalog-only tools (`get_metrics`, `graph_traverse`) are explicitly marked `implemented: false` and rejected at invocation; built-in tool arguments are validated and clamped; invocations are bounded by a 10s timeout
- A2A mesh: `grounded-qna` now calls retrieval services directly (the relative `fetch()` always threw in Node); `execution` agent responses report `accepted`/`executed: false` instead of echoing commands as if run

### Fixed

- MCP tool dispatcher passed the tool *name* to the handler switch (which expects handler ids), so every built-in tool silently returned `{ handler }`; now dispatches on `tool.handler`
- Omni `MetricsDashboard` no longer emits randomized values labelled `LIVE`; data points are real measured process RSS samples and the summary states their provenance
- Metrics dashboard UI: removed fabricated "2.4M EVENTS/SEC" counter and "SOC 2 TYPE II AUDITED" label; service health cards now show `UNKNOWN` instead of defaulting to healthy when `/health` data is absent
- FEEX-SORL experience surface audit P2+P3 (spec `.claude/specs/feex-experience-surface-audit/`): retired `fx-*` landing scenes behind a registry flag with consolidated Pipeline/FAQ sections; single in-flow SORL conversation dock with status line, intents, stop-movement and collapsible transcript; "engage" camera mode (damped front three-quarter two-shot); semantic actor events (`USER_ENGAGED`/`NAVIGATION_STARTED`/`ARRIVED`/`TASK_*`/`SPEECH_*`) driving a deterministic animation state machine; full zone-interaction sequence with OPERATE simulation confirm dialog; provider-neutral `VoiceRuntime` contract + env-gated selection, audio-clock viseme timeline independent of the text-estimated fallback, and voice barge-in; voice-runtime spike evaluation doc; asset-storage decision record; `scripts/release-gate.mjs` exact-commit-SHA assertion; `e2e/lab-surface.spec.ts` viewport/a11y spec; `window.__sorlProfile`/`__sorlCamera` profiler mirrors behind `?profile=1`
- Visual-review follow-up (human gate feedback): glass HUD scrims/inspector lightened to translucent `rgba(10,15,23,0.38)` + stronger blur + text-shadow so the character and lab props stay visible behind cards; `follow` camera mode replaced close chase framing with a wide end-to-end establishing shot that frames the actor's full navmesh corridor (position + path + destination bounds), widens FOV 35→46 while travelling and restores it on arrival
- Visual-review follow-up round 2: all landing chrome is now fully transparent — hero card, LAB zone nav, world inspector, CTAs, SORL dock, top nav bar, scene controller, legibility gradient and OpenJarvis disclosure card render with no fill/blur (hairline borders + text-shadow only); lab-scene background light reduced (~13% lower frame luminance: ambient/hemisphere/environment lightformers, PMREM `environmentIntensity` 0.25→0.15, Bloom 0.55→0.4, Vignette 0.5→0.65) so HUD text stays legible over the metahuman and lab
- AutoResearch flywheel (spec `.claude/specs/autoresearch-flywheel/`): `retrieval_config.ts` schema v2 (`recencyDecayHalfLifeDays`, deterministic `reranker`), runner-owned `guardrails.json` + `search_space.json` (pre-commit/CODEOWNERS-guarded), seeded random/grid candidate search, `best_score.json` v2 Pareto frontier, shadow canary via `GET /api/world-model/navigator/shadow` + `shadow/active.json`, A/B promotion rule with auto-rollback, append-only history v2 with per-case attribution, extended Evidence Fabric payload, and Airflow DAG params (`candidates_per_iteration`, `strategy`, `seed`)
- Initial CHANGELOG creation for the FeexSystems repository
- `client/features/holokai/` — canonical home for the HoloKai context, robotic core, and world/mission registries (moved out of root `src/`)
- `LabPhysicsErrorBoundary` — physics ambience failures degrade silently instead of surfacing as character errors
- TTS safety timeout in the SORL conversation dock (iOS silent-switch / cancelled-utterance teardown)
- `resetNavCache()` for lab navmesh test isolation; navmesh warms when the hero scene nears the viewport
- Preload hint for the 14 MB humanoid character GLB
- Unit tests for viseme classification (`p`/`b`/`m` → PP) and zone-intent detection (negation guard)
- `GET /health/capabilities` — runtime capability matrix distinguishing persistent vs serverless deployments
- `SENTRY_TRACES_SAMPLE_RATE` / `SENTRY_PROFILES_SAMPLE_RATE` env overrides (production default 0.2, non-production 1.0)
- Root `Dockerfile` refactored into named multi-stage targets (`spa-build`, `api-runtime`, `worker-runtime`) with BuildKit secret mounts (`id=npm_token`) and non-root `USER node`
- `server/worker.ts` queue-worker entrypoint (Bull workers + graceful SIGTERM/SIGINT shutdown), wired into `vite.config.server.ts` server build
- `.dagger/` TypeScript module (`@dagger.io/dagger@0.21.12`): `validate`, `buildAndAttest` (SLSA provenance + CycloneDX SBOM via Syft), `ingestBuildEvidence`, and `buildAttestAndIngest`
- `.github/workflows/dagger-build.yml` — Dagger supply-chain pipeline (validate on PRs; build+attest+ingest on main pushes)
- `POST /api/world-model/evidence/build-attestation` — HMAC-SHA256-signed ingestion of SLSA provenance/SBOM into WorldModelArtifact/Evidence/Event records (`WORLD_MODEL_EVIDENCE_SECRET`)
- `GPUStackProvider` (`server/ai/providers/gpustack.ts`) — OpenAI-compatible sovereign inference gateway (`GPUSTACK_BASE_URL`, optional `GPUSTACK_API_KEY`, `/v1/chat/completions`, `/v1/embeddings`, `/v1/models` discovery)
- Per-provider circuit breakers (`server/ai/providers/circuit-breaker.ts`) in the AI gateway failover chain: cloud (Gemini/OpenAI) ↔ GPUStack ↔ local runtime ↔ deterministic template
- `DEFAULT_AI_PROVIDER=gpustack` support + `GPUSTACK_DISABLED` kill-switch; `chat-gpustack` registry service and provider dispatch in `ai-provider.service`
- `embedText` falls through OpenAI → GPUStack → Gemini; reindex guards recognize GPUStack as an embedding provider
- `GET /api/world-model/providers/status` (via `getLlmProviderStatus`) now reports `gpustack`/`gpustackModel`
- `models/3wm-dsp-sonik` + `models/farmplug-ai` — Cog-packaged child-world predictors (CUDA-pinned DSP audio features; CPU-pinned farm telemetry) exposing OpenAPI endpoints, with deterministic scaffold fallbacks pending trained weights
- `deploy/caddy/Caddyfile` — edge ingress replacing Firebase Hosting: static `dist/spa` with SPA fallback, `/api/*` + `/health*` reverse proxy to Express with `flush_interval -1` for SSE streams, TLS + security headers
- `deploy/nomad/feex-core.nomad.hcl` + `feex-gpu.nomad.hcl` — Nomad jobspecs for caddy-edge, express-api, bullmq-workers, redis-cache, airflow, gpustack, and Cog child models (Nomad-native service discovery + health checks)
- `deploy/postgres/` — PostgreSQL 15 + pgvector NVMe tuning (`postgresql.feex.conf`), pgBackRest stanza config, and PITR runbook
- `server/sandbox/firecracker.ts` + `sandbox-manager.ts` — typed Firecracker microVM client and ephemeral job runner (boot/drives/machine-config/network/vsock, guest-agent job contract, hard timeout teardown, egress allowlist pass-through); `SandboxManager.fromEnv()` degrades gracefully when unconfigured
- `workers/autoresearch/` — AutoResearch ratchet: mutable `retrieval_config.ts` fusion weights (consumed by `hybrid-retrieval.service.ts`), immutable `evaluator.py` (Recall@10 + citation/provenance accuracy + p95 latency vs `benchmark.json`), and `ratchet_runner.py` (branch `autoresearch/<ts>-i<n>`, mutate→evaluate→commit-or-`reset --hard`, Evidence Fabric report)
- `airflow/dags/autoresearch_world_model.py` — nightly 02:00 UTC DAG running the ratchet with a 2h execution timeout
- `.githooks/pre-commit` — blocks staged changes to `workers/autoresearch/evaluator.py` unless `ALLOW_EVALUATOR_CHANGE=1` (evaluator is the immutable scoring contract); `CODEOWNERS` pins it to `@FeexSystems`
- Build-attestation evidence endpoint now accepts `autoresearch` ratchet records (`autoresearch-ratchet` evidence rows + `autoresearch_ratchet` events)

### Changed

- World Selection Router uses `useNavigate()` so React Router state and the back button work
- HumanoidModel shares one preloaded DRACOLoader across mounts (no per-mount WASM worker leak)
- Lab hooks (`useLabNavigation`, `useLabSelection`, `useLabState`) return memoized objects; `HumanoidStage` is `React.memo` — HUD cue ticks skip scene reconciliation
- Lab drones reset to staging on mount and preserve per-drone altitude
- One-shot clips return to idle via the mixer `finished` event (12 s fallback timer)
- Zone-intent regexes narrowed (`model`, `server`, `drone`, `character`) with negation guard
- World Model sub-routers (`/intelligence`, `/omni-command`, `/telemetry`) mount before the `/api/world-model` parent
- `no-console` enabled as a warning for `server/**` to begin the logging burn-down
- `.env.test` untracked; `.env.test.example` provided; `DIRECT_URL` validated in `validate-env.ts`
- `omniStore` consolidated into `client/store/`; zowe configs and dead `CoreSystemsScene.tsx` removed
- FEEX-SORL lab draw-call reduction (P1.8): static greybox geometry now renders through material-grouped `InstancedMesh` (`InstancedBoxes`) — environment ~190 boxes → ~6 draws, workstations 112 → ~3, physics shards 20 → 2; measured ~55–60% fewer draw calls/frame (all viewpoints ≤ ~204, budget ≤250). `DrawCallProfiler` (`?profile=1`) now reports true per-frame calls across EffectComposer passes plus a scene-mesh census (`window.__sorlProfile`)

### Fixed

- Landing (Scene 01 LAB dock + SORL dock): resolved WCAG 2.5.3 “Label in Name” violations — the nine LAB mode buttons and the “TALK TO FEEX” toggle had accessible names that did not contain their visible text. Accessible names now lead with the visible label (e.g. `LAB COMMAND — Sovereign Command Centre`), and the serial badge / live-telemetry dot render via CSS pseudo-elements so they no longer pollute the visible-text scan. Live axe audit: 10 violations → 0
- `POST /api/devops/webhooks/:provider` was 401'd after the Phase 2.14 tenant middleware mounted `authMiddleware` router-wide; git-provider webhook callbacks are HMAC-signature-authenticated and are now registered before the auth guard
- Sentry `tracesSampleRate`/`profilesSampleRate` were hardcoded to 1.0 in production; now env-configurable with a 0.2 production default
- Zone-prop GLBs are `EXT_meshopt_compression`; the `LAB_ZONE_LOADER=1` standalone `GLTFLoader` had no `MeshoptDecoder` and would throw on parse — decoder now wired (default `useGLTF` path was already covered by drei defaults)
- `SorlCameraRig` task-follow framing now driven by `labActor.taskActive` (set on `TASK_STARTED`/`TASK_COMPLETED`/`STOP`) instead of an unwired prop
- Stale `FeexSovereignEngine` test assertion updated for the P1.20 honest telemetry label (`PROCEDURAL / NOT LIVE TELEMETRY`)

## [2.0.0] - 2026-09-14

### Added

- Full OpenAPI 3.0 specification (`docs/openapi.3.0.yaml`) with 50+ endpoints
- Swagger UI at `GET /api/docs`
- API Quick Reference (`docs/API_QUICK_REFERENCE.md`)
- Authentication system with Firebase JWT and mock auth support
- World Model endpoints: /projects, /graph, /evidence/*, /navigator
- Omni-Command orchestration with SSE streaming
- Admin dashboard endpoints: /metrics, /users, /audit-logs, /system-health
- Marketing CRUD endpoints under /api/marketing
- Usage tracking and bandwidth monitoring
- GitHub webhook integration with HMAC SHA-256 verification
- Non-blocking infrastructure initialization (invariant #3 compliance)
- WebGL dpr clamping `[1, 2]` for high-DPI display protection

### Changed

- Infrastructure initialization: database and Redis connections are non-blocking
- Authentication: legacy JWT endpoints removed; Firebase Auth is the single source of truth
- World Model: evidence verification gate added before anchoring commit SHAs

### Fixed

- Removed guaranteed-session fallback that minted hard-coded SUPER_ADMIN user on auth failure
- Fixed mock auth flow to require backend reachability for Google login in development
