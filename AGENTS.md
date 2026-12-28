# FEEXSYSTEMS — Living Engineering Intelligence

**FeexSystems.codes** is the public SaaS experience for FEEXSYSTEMS: an evidence-backed engineering intelligence platform that turns the FeexSystems GitHub ecosystem into an explorable World Model.

## Tech Stack

- **Frontend**: React 19 + React Router 7 + TypeScript + Vite + TailwindCSS 4 + Three.js (@react-three/fiber & @react-three/drei) + Lucide Icons + Radix UI
- **Backend**: Express 5 server integrated with Vite dev server
- **Database**: PostgreSQL 15+ via Prisma ORM
- **Cache**: Redis (ioredis) + Bull queue
- **Testing**: Vitest + Playwright E2E + MSW
- **Intelligence**: Provider-neutral model adapters (`aiService`) + Evidence Fabric grounded retrieval + pgvector semantic retrieval

## Architecture & Canonical Principles

1. **Canonical Data + Model Reasoning**: The database-backed World Model is authoritative; models interpret, reason, and summarize. Models do not invent or mutate canonical facts without evidence.
2. **Graph, Not List**: Relationships (`PROJECT ── HAS_REPOSITORY ──> REPOSITORY`, `REPOSITORY ── CONTAINS ──> ARTIFACT`, `PROJECT ── USES ──> TECHNOLOGY`) are first-class data entities.
3. **Evidence, Not Claims**: Facts must have traceable implementation evidence (GitHub repo, branch, commit SHA, file path, artifact, observation timestamp).
4. **Provider-Neutral Intelligence**: Model reasoning layers must use provider-agnostic abstractions so underlying models can interchange without breaking World Model contracts.
5. **Spatial Meaning**: The 3D interface (`/world`) communicates engineering topology and relationships rather than acting as mere decoration.
6. **Browser as Projection**: The browser is a read model/view projection. Server state is canonical.
7. **Dual Mode Routing**: Public routes (`/`, `/projects`, `/navigator`, `/world`) are accessible to all users (both guests and authenticated users). Only guest auth routes (`/login`, `/register`) redirect authenticated users.
8. **Non-Blocking Infrastructure Initialization**: Database and external service connections must never hang the HTTP dev server or readiness checks.
9. **WebGL & Scrollytelling 60 FPS Safeguards**: Always clamp WebGL canvas pixel ratios with `dpr={[1, 2]}` to protect high-DPI displays from thermal throttling. Register raw GLSL transform plugins in both `vite.config.ts` and `vitest.config.ts`. Telemetry streams must implement resilient procedural fallback loops.

## Engineering Process Gates

Canonical rules: `docs/ENGINEERING-PROCESS-GATES.md`. DoD: `docs/DEFINITION-OF-DONE.md`. Work-order template: `docs/WORK-ORDER-TEMPLATE.md`.

**When a spec is required** — produce `.claude/specs/<feature>/` artifacts (requirements → design → tasks, each approval-gated) BEFORE writing code when a work order:

- modifies **more than 5 files**, OR
- spans **more than 2 top-level subsystems** (`client/`, `server/`, `shared/`, `prisma/`, `workers/`, `airflow/`, `deploy/`, `terraform/`, `scripts/`, `e2e/`, `packages/`), OR
- touches **cross-cutting surfaces** regardless of size: `shared/`, `prisma/`, auth/security paths (`firebase.json`, `firestore.rules`, `.githooks/`, `workers/autoresearch/evaluator.py`, auth routes/services).

Exempt: single-file bug fixes, docs-only edits, config tweaks, small refactors — the DoD still applies. If scope grows past a threshold mid-execution, pause and spec first.

**Definition of Done** (canonical text in `docs/DEFINITION-OF-DONE.md`; keep in sync):

- `npm run typecheck` clean; targeted `npx vitest run <files>` green (`npm test` for phase-final); `npm run build` clean for `client/`/`server/` changes; `npm run lint` no new errors.
- `CHANGELOG.md` updated for user-visible/public-contract changes; relevant `docs/` and spec `tasks.md` synced.
- Final report separates **verified** outcomes from **environment-bound** ones (live infra, credentials, external services); no commit while locally-verifiable items fail.

**Spec hygiene:** every spec doc carries `**Status:** draft|in-progress|done` + `**Updated:**` under its H1; `tasks.md` is authoritative and updated in the same commit as implementation; parent tasks roll up; completed specs are archived via `git mv` to `.claude/specs/archive/`; spec drift is fixed through KFC sub-agents, never silently.

**Enforcement:** `.githooks/pre-commit` emits an advisory (non-blocking) reminder when a staged change crosses spec thresholds with no `.claude/specs/` artifact. CI lint is a deliberate non-goal.

## Project Structure

```text
FeexSystems-Living-Intelligence-World/
├── client/                  # React SPA frontend & 3D Spatial World
│   ├── pages/               # Route components (Index, Projects, Navigator, SpatialWorld, dashboard, admin)
│   ├── landing/             # Cinematic landing boundary
│   │   ├── components/      # CinematicScene, WorldsProjection, ScrollytellingManager, NavigationOverlay
│   │   ├── scenes/          # Nine-scene landing composition (+ Pipeline & FAQ)
│   │   └── cinematic/       # Cinematic primitives (video, carousels, backgrounds)
│   ├── world-model/         # Canonical PLANETARY_ECOSYSTEMS registry & types
│   ├── components/sovereign/# Sovereign `/world` runtime (independent surface)
│   ├── components/ui/       # Radix + Tailwind component library
│   ├── App.tsx              # React Router 7 SPA routing & error boundary setup
│   └── global.css           # TailwindCSS 3 theming & design tokens
├── server/                  # Express API backend & World Model services
│   ├── index.ts             # Express server setup, health checks & route wiring
│   ├── routes/              # Route controllers (world-model, auth, ai, devops, security, etc.)
│   ├── lib/services/        # World Model synchronization, AI service, database & redis clients
│   └── sandbox/             # Firecracker microVM isolation for omni-command / repo-ingestion
├── shared/                  # Shared TypeScript types & API contracts
├── prisma/                  # Prisma schema (SaaS models + World Model entities)
├── deploy/                  # Self-hosted production artifacts
│   ├── caddy/               #   Caddyfile — SPA static + /api reverse proxy with SSE flush
│   ├── nomad/               #   feex-core + feex-gpu Nomad job specs
│   └── postgres/            #   PG15+pgvector NVMe tuning + pgBackRest WAL archiving runbook
├── .dagger/                 # Dagger CI module (validate, build+attest+ingest)
├── server/sandbox/          # Firecracker microVM client + sandbox manager (code isolation)
├── workers/autoresearch/    # AutoResearch ratchet: mutable retrieval_config.ts +
│   │                        #   immutable evaluator.py + benchmark.json + ratchet_runner.py
├── airflow/dags/            # Airflow DAGs (autoresearch_world_model nightly ratchet)
├── docs/                    # Architecture, World Model, Evidence Fabric & Ingestion documentation
│   ├── SECRET-ROTATION-GUIDE.md     # Complete secret rotation procedures
│   ├── SECRET-MANAGER-SETUP.md      # GCP Secret Manager configuration
│   ├── SECURITY-AUDIT-CHECKLIST.md # Security remediation checklist
│   └── DUAL-DATABASE-ARCHITECTURE.md # PostgreSQL + Firestore architecture
├── docker/                  # Docker & Compose configurations
├── scripts/                 # Deployment and configuration scripts
│   ├── setup-secrets.sh        # GCP Secret Manager setup
│   ├── test-firestore-rules.sh # Firebase security rules testing
│   ├── deploy-production.sh    # Automated production deployment
│   └── README.md               # Scripts documentation
└── .agents/                 # Antigravity agent rules and operational skills
```

## Key Routes & Endpoints

### Public Experience
- `/` — Living SaaS landing experience with interactive WebGL background
- `/projects` — Public project explorer with GitHub sync action
- `/navigator` — AI-grounded Navigator interface with evidence provenance
- `/world` — Full-screen 3D Spatial Knowledge Galaxy with node inspector
- `/evidence` — Evidence Fabric Ledger with cryptographic commit SHAs
- `/omni` — Agent-driven Omni-Command Stage with live reasoning trace

### Authenticated Experience
- `/dashboard` — Platform overview & operations
- `/dashboard/ai-services` — AI model orchestration
- `/dashboard/devops` — Pipelines & deployments
- `/dashboard/security` — Security scans & audit logs
- `/admin/*` — Admin panel & user management

### API Routes
- `GET /health` — Basic liveness & health check
- `GET /health/ready` — Readiness check
- `GET /api/ping` — Ecosystem status & timestamp
- `GET /api/world-model/projects` — Synchronized World Model projects
- `GET /api/world-model/graph` — 3D/2D node & edge graph topology
- `GET /api/world-model/evidence/:projectId` — Evidence provenance ledger
- `GET /api/world-model/navigator?q=<query>` — Grounded retrieval with AI explanation
- `POST /api/world-model/omni-command` — Omni-Command orchestration contract
- `POST /api/world-model/omni-command/stream` — Omni-Command streaming SSE trace
- `GET /api/world-model/telemetry/stream` — Canonical `WorldModelEvent` SSE telemetry stream for the Sovereign Engine HUD (falls back to clearly-labeled procedural feed client-side)
- `POST /api/world-model/sync/github-pinned` — Trigger GitHub profile sync
- `POST /api/world-model/webhook` — GitHub webhook receiver with HMAC SHA-256 verification
- `GET /api/world-model/navigator/shadow` — AutoResearch shadow-canary retrieval path; serves a candidate `RETRIEVAL_CONFIG` resolved from `workers/autoresearch/shadow/active.json` (404 when no pointer; read-only, never falls back to incumbent)

## AutoResearch Flywheel

Nightly retrieval optimizer (`workers/autoresearch/`, DAG `autoresearch_world_model`, spec `.claude/specs/autoresearch-flywheel/`):

- **Mutable surface** — `workers/autoresearch/retrieval_config.ts` (schema v2): `weights.{keyword,vector,graph,recency}`, `recencyDecayHalfLifeDays` ∈ [7,3650], `reranker.{enabled,vectorBoost,provenanceBoost}`. Every knob carries an `// AUTO-MUTABLE` marker. `embeddingModel`/`chunkSize` are deliberately excluded (no model-routed `similaritySearch`, no chunked embeddings — see config header).
- **Guardrails** — `workers/autoresearch/guardrails.json` (runner-owned, immutable to the ratchet): `p95_latency_ceiling_ms` 3000, `provenance_floor` 0.5, `cost_per_query_ceiling_usd` null, `max_candidates_per_iteration` 8, `iteration_time_budget_s` 1500, plus `promotion.*` canary/rollback thresholds. Guardrails reject before frontier insertion regardless of score.
- **Search strategy** — `workers/autoresearch/search_space.json` declares every parameter's kind/bounds/anchor; `ratchet_runner.py --strategy random|grid --candidates-per-iteration N --seed S` samples candidates with per-candidate seeded sub-RNGs (`sha256(seed:iter:idx)`), enforces the weight-sum band [0.8,1.2], and early-stops on the iteration time budget.
- **Pareto frontier** — `best_score.json` v2 keeps `incumbent` + non-dominated `frontier` over `{score, -p95, provenance, -cost}` with deterministic tie-breaks (score → p95 → provenance → config_hash); top-level `score`/`commit` mirrors preserve backward compatibility.
- **Shadow canary** — candidates are evaluated through `GET /api/world-model/navigator/shadow` via `EVAL_NAVIGATOR_PATH` (evaluator.py untouched); promotion requires an A/B vs incumbent within `guardrails.json promotion.*` noise thresholds; auto-rollback reverts `retrieval_config.ts` on a recall drop > `rollback_recall_drop`.
- **History** — append-only `history/<utc>-iter<i>-cand<j>.json` v2 records: config_hash, objectives, guardrail verdicts, pareto action, per-case improved/regressed attribution, canary deltas.
- **Immutable artifacts** (pre-commit `ALLOW_*_CHANGE=1` + CODEOWNERS `@FeexSystems`): `evaluator.py`, `benchmark.json`, `guardrails.json`, `search_space.json`. The runner writes only `retrieval_config.ts`, `best_score.json`, `history/`, `results/` (via evaluator), and gitignored `shadow/`.

## Development Commands

```bash
npm run dev        # Start dev server (Vite + Express on port 8080)
npm run build      # Build client (dist/spa) and server (dist/server)
npm run start      # Start production server
npm test           # Run Vitest test suite
npm run typecheck  # TypeScript validation
npm run db:init    # Initialize database
npm run db:migrate # Run Prisma migrations
```


## Agentic Infrastructure Documentation

The agentic architecture is documented in `docs/agents/`. Read the relevant document before changing agent orchestration, tool execution, memory, evaluation or governance:

- `docs/agents/README.md` — architecture map and implementation workflow.
- `docs/agents/AGENTIC-ARCHITECTURE.md` — agent roles, task lifecycle, orchestration, World Model boundary and provider routing.
- `docs/agents/EXECUTION-SECURITY-GOVERNANCE.md` — tool authorization, MCP/plugin boundaries, sandboxing, human approval and audit.
- `docs/agents/MEMORY-EVALUATION.md` — memory tiers, provenance, behavioral evaluation and controlled improvement.
- `llms-agentic.txt` — agentic documentation index.
- `llms-full.txt` — consolidated agentic reference corpus.

**Preservation rule:** The existing root `llms.txt` is the FEEX-SORL implementation specification. Do not overwrite or repurpose it as a generic index. The agentic index is maintained separately in `llms-agentic.txt`.

These documents are guidance and navigation aids. Current source, schemas, tests, route mounts, Git history and environment evidence remain authoritative. Distinguish implemented, configured, enabled, live-verified and proposed capabilities. Never infer authorization from prompt or skill text.
