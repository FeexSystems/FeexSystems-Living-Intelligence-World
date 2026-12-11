# FEEX Character Pipeline Roadmap — Gated Research Inputs

**Document ID:** FEEX-CHARACTER-PIPELINE-ROADMAP-001
**Status:** research record — no build scheduled
**Spec:** `.claude/specs/feex-experience-surface-audit/` (Reqs 42–46)
**Recorded:** 2026-12-09

Each entry is a **gated research input**. Adoption of any option additionally
requires the Req 5 license/terms review and the Req 8 runtime
(morph/bone/clip) verification before it can ship. Nothing on this page is a
commitment to build.

---

## 1. MetaHuman FaceScan → GLB (`MH-FaceScan-to-glb`) — Req 43

- **Repo:** `github.com/smorchj/MH-FaceScan-to-glb` — **License:** MIT
- **Pipeline:** FaceScan (iPhone/iPad depth scan) → MetaHuman in Unreal Engine
  5.7 → export → Blender pass adding ARKit shape keys + baked scalp/hair AO →
  Draco-compressed GLB → three.js viewer.
- **Morph output:** 51 ARKit blendshapes — matches the shipped AvatarSDK
  channel set verified by `verify-feex-humanoid-clips.mjs --sorl`.
- **Dependencies:** Unreal Engine 5.7, Epic account/OAuth, MetaHuman plugin
  chain, Blender for the ARKit/AO pass.
- **Size budget:** ~40 MB raw GLB estimate; decimation + Draco compression
  budget work required to approach the current ~14 MB shipped character.
- **Visual gate:** side-by-side vs `feex-character-avatarsdk-animated.glb` at
  lab camera distances; dreadlock silhouette and skin shading must survive
  compression; morph set must still pass `--sorl` verification.

## 2. `scan-to-metahuman` — Req 44

- **Repo:** `github.com/smorchj/scan-to-metahuman` — **License:** MIT
- **Pipeline:** deterministic face-scan → rigged MetaHuman entirely inside
  Unreal Engine 5.6 via Editor Python. Two-stage ICM:
  `normalize-scan` then `ue-mesh-to-metahuman`. Sits upstream of a
  metahuman→glb export step (e.g. option 1 or Epic's own export path).
- **Dependencies:** UE 5.6, Epic OAuth, MetaHuman cloud auto-rig service.
- **Gate:** same visual/compression gates as §1; evaluate whether the
  deterministic ICM path produces cleaner topology than the FaceScan route.

## 3. MetaHuman DNA / Creator / Capture / Animator / Facial Description Standard — Req 45

- **Sources:** `MetaHuman-DNA-Calibration` (EpicGames), MetaHuman
  documentation (dev.epicgames.com), Facial Description Standard (FDS).
- **Role:** research inputs, not pipelines — DNA calibration data, Creator
  parameter schema, Capture/Animator tooling semantics, and FDS morph naming
  as quality/naming references for any future character authoring.
- **Caveat:** DNA tooling is not updated for UE 5.6+ characters; treat as
  reference material only.
- **Gate:** any adopted naming/parameter conventions must map onto the
  existing ARKit channel contract (`arkitMorphMapper.ts`) or carry an explicit
  alias table.

## 4. FreeCAD 26.3 — Req 46

- **Source:** FreeCAD 26.3 release (open-source parametric modeler).
- **Role:** CAD-to-GLB research note for **Engineering Workshop** zone props —
  parametric mechanical parts (server racks, instrumentation) exported to GLB
  as an alternative/complement to the current Tripo→Blender prop pipeline.
- **License:** LGPL-2.0 (FreeCAD); exported meshes are project artifacts.
- **Gate:** visual fidelity vs existing `sorl-*` props at zone camera
  distance; triangle budget per prop; provenance fields (`retargetScript`,
  `license`, `terms`) must be filled in `LAB_ASSET_PROVENANCE` for any
  FreeCAD-sourced asset.

## Reviewed and dispositioned

| Option | Disposition | Reason |
|---|---|---|
| `klonode` (smorchj) | **Deferred** | Node-graph character tooling; no demonstrated need over the current Blender-script authoring path. Revisit if clip authoring becomes graph-driven. |
| MetaHuman Fashion Starter Kit | **Rejected** | Fashion/garment focus — out of scope for the current character contract (wardrobe is monochromatic technical, §1 of the character contract). |

## Adoption checklist (any future candidate)

1. License/terms review recorded in `docs/FEEX-3D-ANIMATION-INTELLIGENCE.md` §8a and mirrored into `LAB_ASSET_PROVENANCE`.
2. Morph/bone/clip inventory verified by `verify:feex-sorl` (`--sorl` checks).
3. Visual review at lab camera distances recorded in `visualReviewAt`.
4. Size budget verified against `docs/program/FEEX-SORL-PERF-BUDGET.md` targets.
