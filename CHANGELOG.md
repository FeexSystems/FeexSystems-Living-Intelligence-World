# Changelog

All notable changes to the FEEXSYSTEMS Living Intelligence World platform will be documented in this file.

## [unreleased]

### Added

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
