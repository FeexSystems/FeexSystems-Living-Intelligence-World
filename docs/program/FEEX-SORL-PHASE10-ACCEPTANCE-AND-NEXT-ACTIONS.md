# FEEX-SORL — Phase 10 Acceptance Register & Next Actions

**Document type:** Implementation register + LLM-agent brief  
**Date:** 2026-11-27  
**Baseline audit:** FEEX-SORL Humanoid / Laboratory Audit (Live Repo, 2026-11-26)  
**Repo HEAD at audit:** `4a07b76`  
**Status:** Working baseline adopted. Physical actuation remains PROHIBITED. G6/G7 treated as frozen until explicit authorization.

This document supersedes, for decision and sequencing purposes:
- `docs/program/FEEX-SORL-PHASE9-ACCEPTANCE.md` (2026-11-24)
- `FEEX-SORL-TRIPO-GALLERY-AUDIT.md` (2026-11-25)

It does **not** claim that character quality, full clip coverage, or production promotion have been achieved.

---

## 1. Decisions Recorded (2026-11-27)

### 1.1 Character pipeline — HYBRID (selected)

| Layer | Source / tool | Role |
|-------|---------------|------|
| Anatomical / facial fidelity target | MetaHuman (anatomical realism, ARKit-compatible morph vocabulary) | Target quality bar and morph naming |
| Current authored assets | Tripo AI → Blender MCP → Mixamo retarget | Practical generation path already invested (25–26 Nov) |
| Live landing character | `public/models/feex-sorl/character/feex-character-avatarsdk-animated.glb` | Active (17 clips, 51 unique ARKit channels); see §2.1 |
| Candidate (dormant) | `feex-character-contract.glb` | Manifest `active: false` until visual review passes. Raw Tripo sources (`feex-character-tripo.glb`, `-rigged`, `-animated`, `-retargeted`) were deleted 2026-12-01; only the derived contract GLB ships. |

**Rule:**  
- New generation may continue on Tripo + Blender + Mixamo.  
- Final acceptance requires ARKit-style morph targets (12) and the required clip set (see §3).  
- MetaHuman remains the reference for facial topology, naming, and quality, not necessarily the only authoring tool.  
- No second humanoid engine. Reuse `HumanoidStage` / `EILProjectionSlot` / existing kill-switch.

**Disposition of prior “do not generate” Tripo guidance:** overridden by hybrid decision and by the engineering already present on disk.

### 1.2 Orphan media — CLEANUP AUTHORIZED

Orphaned humanoid/robotics media (~5 MB) removed from `public/media/feex/` in this PR so they stop shipping to every visitor. Assets were unreferenced by live routes (test fixtures / ingest scripts only).

### 1.3 Character quality gate — PLAN AUTHORIZED

Closing `verify-feex-humanoid-clips.mjs` is the hard remaining red gate for “Scene 01 — Humanoid”.

### 1.4 New SORL acceptance note — THIS DOCUMENT

Phase 10 register is this file. Phase 9 is historical.

### 1.5 Full unit + a11y suite

Not executable in the audit sandbox (Prisma engine egress 403). Must be run on CI or a machine with network access to `binaries.prisma.sh`.

---

## 2. Verified State at HEAD `4a07b76` (from 2026-11-26 audit)

| Gate | Result | Notes |
|------|--------|-------|
| Typecheck | Clean | Landing + effects |
| One-Canvas rule | OK | Exactly one humanoid `<Canvas>` (`HumanoidStage`) |
| Actuation honesty | OK | No unnegated physical-actuation / live-agent claims |
| Character clip/morph gate | **FAIL** (expected at `4a07b76`) | `clips=4 morphs=0 skins=1`; missing Listen, Think, Inspect, Point, Walk, Speak, Unavailable + 12 ARKit morphs. **Superseded 2026-12-01 → PASS**, see §3.4. |
| Manifest honesty | Strong | Null-until-verified `src`; empty `LAB_ASSET_SHA256` is intentional |
| Tripo candidate | Present, `active: false` | Correct |
| Lab furniture GLBs | 13+ generated, ground-snapped | Live under Gate-7 zones |
| Overlay disclosure | Explicit SIMULATED / NOT CONNECTED / LOCAL SIMULATION / DISABLED | Hold |

### 2.1 Character gate re-verified 2026-12-01

| Gate | Result | Notes |
|------|--------|-------|
| Clip/morph gate — active GLB | **PASS** | `clips=17 morphs=51 declared=51 skins=1` (§3.4) |
| Clip/morph gate — synthetic contract GLB | PASS | `clips=11 morphs=12` |
| Clip/morph gate — Tripo contract GLB | PASS | `clips=11 morphs=12`; `active: false` |
| Clip/morph gate — humanoid-bay avatars | FAIL | 0 clips (static meshes) — correctly rejected |
| Pose/visual review | **Open** | Explain/Aware/Point raised-arm deviation unresolved |

---

## 3. Character Gate Plan (Hybrid)

**Goal:** Make `node scripts/verify-feex-humanoid-clips.mjs` pass on the active humanoid GLB.

**Status 2026-12-01:** the active GLB **passes** — `INFO: clips=17 morphs=51 declared=51 skins=1` → `VERIFICATION PASSED` (exit 0). The gate had been reporting `clips=17 morphs=0` because it read names only from `primitive.extras.targetNames`; glTF 2.0 stores them once in `mesh.extras.targetNames`, and the AvatarSDK export keeps its deltas in *sparse* accessors. The verifier now reads both shapes and only counts a target whose `targets[i].POSITION` resolves to real accessor data (Draco / sparse / bufferView). See §3.4.

### 3.4 Verifier correction (2026-12-01)

| Before | After |
|---|---|
| `prim.extras.targetNames` only | `prim.extras` → `mesh.extras.targetNames`, plus Draco / sparse / bufferView backing check |
| `morphs=0` on every Blender/AvatarSDK export | `morphs=51` on the active GLB; `morphs=12` on both contract GLBs |
| Exact contract casing required | Contract §4 ARKit equivalents accepted by default (`MORPH_ALIASES`); `--strict-names` for exact casing |

Negative controls still hold: unbacked names are reported as warnings and do not count; a missing clip still fails; `feex-sorl-humanoid-bay-avatar{,-contract}.glb` still fail with 0 clips; non-GLB input exits 2. Regression coverage: `client/test/landing/HumanoidClipGate.test.ts` (6 tests, synthetic GLB fixtures + the shipped active GLB).

This closes acceptance criterion §5.3 for the **clip/morph gate only**. It does **not** record visual approval — the raised-arm deviation in Explain/Aware/Point (§1 of `FEEX-SORL-PHASE0-REPOSITORY-AUDIT.md`) remains open.

### 3.1 Required clips (minimum)

| Clip | Intent | Priority |
|------|--------|----------|
| Idle | Baseline presence | Present |
| Aware | Bounded cursor / proximity | Present |
| Acknowledge | Short acknowledgment | Present |
| Explain | Gesture while speaking content | Present |
| Listen | Listening / attention | Required |
| Think | Processing / reasoning | Required |
| Inspect | Object / evidence focus | Required |
| Point | Directed gesture | Required |
| Walk | Locomotion (bounded) | Required |
| Speak | Mouth + upper-body speaking | Required |
| Unavailable | Fallback / offline state | Required |

Current live: 17/11 contract clips (superset). `verify-feex-humanoid-clips.mjs` PASS on the active GLB.

### 3.2 Required morph targets

12 ARKit-style facial morphs (names must match the verifier / EIL presentation contract). The active GLB carries 84 morph target entries = 51 unique ARKit channels (AvatarHead 51, AvatarEyelashes 29, AvatarTeethLower 4), a superset of the 12 required; the contract GLBs carry exactly 12.

### 3.3 Hybrid execution sequence

1. Review the active AvatarSDK persona and the dormant Tripo contract GLB (`feex-character-contract.glb`) — visual quality, raised-arm pose deviation, licensing.
2. Author or retarget any remaining clips (prefer Mixamo / Blender on chosen mesh).
3. Bake / transfer ARKit morphs (MetaHuman-compatible naming).
4. Update manifest only after SHA-256 recorded and file tracked; set `active: true` only when verify is green.
5. Regression: re-run clip gate, one-canvas, actuation-honesty; extend `HumanoidLabAudit.test.tsx` if needed.
6. Keep SIMULATED / NOT CONNECTED disclosure until a later explicit gate.

**Out of scope:** physical actuation, live agent network calls, production claim of full conversational embodiment.

---

## 4. Orphan Media Cleanup (executed in this PR)

Deleted (unreferenced by live routes):

- `public/media/feex/feex-humanoid-fullbody.mp4`
- `public/media/feex/feex-humanoids.mp4`
- `public/media/feex/feex-robotics.mp4`
- `public/media/feex/feex-robotics-poster.webp`
- `public/media/feex/robotics-biomechanics.webp`

Kept (live):

- `public/media/feex/yurrhealer-lab.webp`

The cinematic component tests use test-only media URLs and do not require the removed production assets. PowerShell ingest destinations remain source asset mappings; they do not ship these orphan files to visitors. The media rename is covered by `CinematicHero.test.tsx` and `LutPipelineCanvas.test.tsx`.

---

## 5. Phase 10 Acceptance Criteria

1. Hybrid pipeline decision recorded (this document).
2. Orphan media disposition executed (delete path in this PR).
3. Character gate green **or** explicit human waiver with residual risk.
4. Manifest continues to refuse non-verified assets.
5. Actuation honesty and one-canvas gates remain green.
6. Overlay continues to disclose SIMULATED / NOT CONNECTED / no hardware control.
7. Register carries SHA anchors for any newly activated GLB.

**Does not authorize:** production promotion of “full humanoid” claims, G6 RC, G7 production, physical actuation, Firebase deploy of character quality claims beyond live gates.

---

## 6. Full Unit + Accessibility Suite

| Item | Status |
|------|--------|
| Audit sandbox | Prisma engine download blocked — cannot run full Vitest |
| Required action | Run `npm run test:unit` and a11y suite on CI / capable host |
| SORL-specific | `client/test/landing/HumanoidLabAudit.test.tsx` remains the regression suite |

---

## 7. Work Order

| Order | Work item | Status |
|-------|-----------|--------|
| A | Phase 10 register in docs/program | This PR |
| B | Orphan media delete | This PR |
| C | Character pipeline (clips + morphs) | Gate PASS 2026-12-01 — visual/pose review still open |
| D | Manifest + active flag after green gate | Active GLB + SHA recorded; remaining blocker is visual approval of Explain/Aware/Point |
| E | Full unit + a11y on capable runner | Measurement |
| F | G6 / production claim | Explicit separate authorization |

---

## 8. LLM Agent Instructions (Copy Block)

```text
BASELINE: FEEX-SORL Phase 10 (2026-11-27). HEAD reference 4a07b76 audit.
PIPELINE: HYBRID — Tripo/Blender/Mixamo generation allowed; MetaHuman quality bar + ARKit morph naming for acceptance.
LIVE CHARACTER: feex-character-avatarsdk-animated.glb (17 clips, 51 ARKit morphs) — verify-feex-humanoid-clips.mjs PASS as of 2026-12-01.
CLIP GATE: reads mesh.extras.targetNames (glTF spec) + Draco/sparse backing; --strict-names forces exact contract casing.
REMAINING RED: visual/pose review of Explain/Aware/Point (raised-arm deviation). Compression DONE — 11/11 primitives are KHR_draco_mesh_compression (17.96MB→13.53MB).
TRIPO CANDIDATE: feex-character-contract.glb active:false until review + gate pass (raw Tripo sources deleted 2026-12-01).
ORPHANS: deleted from public/media/feex/ (humanoid/robotics unreferenced media).
HONESTY: Keep null-until-verified manifest, empty-not-placeholder SHA map, actuation CI gate, SIMULATED disclosure.
FORBIDDEN: physical actuation, live hardware control, production overclaim of full clip/morph set, second humanoid Canvas/engine.
NEXT: close visual/pose review, re-run full unit+a11y on capable host, register SHA anchors when GLBs land.
```

---

## 9. Evidence Anchors

| Artifact | SHA / path | Notes |
|----------|------------|-------|
| Audit baseline HEAD | `4a07b76` | 2026-11-26 live verification |
| Active humanoid GLB | `public/models/feex-sorl/character/feex-character-avatarsdk-animated.glb` · `5afd324380a7860c3cb5c602c099fa60760b51e2f6c2bf7f75630464a1506ac5` | active:true; 17 clips, 51 ARKit morphs; gate PASS 2026-12-01 |
| Contract candidate (synthetic) | `public/models/feex-sovereign-synthetic.glb` · `87df84713257280c35fb293aa8639c9ee10a61e3121240152cefc341ca4d2d79` | 11 clips, 12 morphs; gate PASS |
| Contract candidate (Tripo) | `public/models/feex-sorl/character/feex-character-contract.glb` · `35099c5e1a5f71cf00a7e1d8a693a99c1361fa8aaeadf1cf42e7ac280620fff5` | active:false; 11 clips, 12 morphs; gate PASS, visual review pending |
| Clip gate regression suite | `client/test/landing/HumanoidClipGate.test.ts` | 6 tests, 2026-12-01 |
| This register | `docs/program/FEEX-SORL-PHASE10-ACCEPTANCE-AND-NEXT-ACTIONS.md` | 2026-11-27, updated 2026-12-01 |

**End of Phase 10 register.**  
No deployment, character activation, or actuation is authorized solely by this document.
