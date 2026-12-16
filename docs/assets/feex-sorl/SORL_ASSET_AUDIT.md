# SORL Asset Audit — FEEX-SORL-REFINEMENT-LLMS-v2

**Status:** in-progress · **Updated:** 2026-12-16 · **Companion data:**
`sorl_audit_evidence/` (audit bundle referenced by the spec is not committed;
file-level findings below are consolidated from the spec audit + repo evidence)

Machine-readable consolidation: `docs/assets/feex-sorl/SORL_ASSET_MANIFEST.json`
(29 assets: 13 v1 props + 16 env candidates). Donor licences:
`assets/feex-sorl/env/incoming/PROVENANCE.md` +
`scripts/authoring/env-licenses.json`.

## Implemented scene (verified)

- Shell: `client/components/sovereign/lab/LabEnvironment.tsx` — procedural
  greybox 30×30×5.5 m (`<boxGeometry>` primitives).
- Props: 12 Tripo geometry-only GLBs (~93–98k tris each, unit-normalized,
  `M_SORL_Prop` injected) + 1 procedural Blender deck (1.4k tris).
- Env overlay: 12 donor-extracted env GLBs **promoted** in `LAB_ENV_ASSETS`
  (env-fit Commit 2, `2bfdb5c`, owner-approved 2026-12-16; 4 excluded with
  measured evidence).
- Character: AvatarSDK v2 GLB, measured height **1.690 m**
  (`getBounds`, draco3dgltf decoder).

## Donor packs (binary-level audit per spec §3)

| Asset | Licence | Verdict |
| --- | --- | --- |
| Office Building #87024 | CC0 1.0 | permitted — no attribution |
| SciRoom 2.63 #45526 | CC BY 3.0 (masterxeon1001) | permitted — attribution required |
| Space Corridor #28200 | CC-BY 4.0 (Socialmen, owner-attested + listing) | permitted — attribution required |
| Space Corridor Volume 2 #28224 | CC-BY 4.0 (Socialmen, owner-attested + listing) | permitted — attribution required; embedded DecalMachine/HDRI terms still to review |
| Sci-Fi Apartment / Gamer-Hacker #21341 | **RESOLVED 2026-12-16** — owner decision: FeexSystems is commercial; both the owner-attested CC-BY 4.0 and the shipped `gamerhacker-91432-LICENSE.html` record are good to go | permitted — attribution to JustMarkus |
| Tripo props (13) | Tripo free-plan terms | **retirement approved 2026-12-16** — owner: not needed for v2; moot once `sorl-master-v2` activates |

## Owner decisions (2026-12-16, v2 §11)

1. FeexSystems **is commercial** — CC-BY/CC0 donors cleared with attribution.
2. Tripo props **not needed** — approved for retirement at scene swap.
3. Target devices: **all devices** — G9 budgets stay generic.
4. Corridor modules: **use** — sc1 only; 2.08 m cells = thresholds/airlocks
   (avatar 1.690 m → ~0.39 m headroom), never zone halls.
5. Gamerhacker licence discrepancy: **both records good to go**.
6. env-fit STOP gate: **approved** → promoted as commit `2bfdb5c`.

**Spec conflict flagged:** v2 §5.2 rejects the Sci-Fi Apartment pack
absolutely ("no geometry … may enter production"), but env-fit Commit 2
promoted six gamerhacker-derived props and the owner has now cleared the
licence. Reading: the §5.2 rejection targeted shell/scene use; the
promoted props stand as equipment. Needs owner confirmation before T5
zone dressing uses them decoratively.

## Defects carried into retirement plan

D1 no registry (fixed) · D2 greybox shell · D3 runtime scale on unit-normalized
meshes · D4 ~95k tris/prop, no LODs · D5 module-level `useGLTF.preload` of all
props · D6 nav obstacles derived from prop list (fixed via scene registry) ·
D7 patrol state (fixed) · D8 physics fault isolation (fixed) · D9 stale tests ·
D10 equipment class not first-class (now in `SORL_ASSET_MANIFEST.json`).

## Per-object register

**Pending.** File-level dispositions exist in
`assets/feex-sorl/env/staging/env-normalization-manifest.candidate.json`
(7 shells / 6 props / 2 corridor modules: reexport vs exclude with reasons).
Per-object Blender register (collection/object/dims/tris/materials/decision)
still requires the Phase-A3 pass over donor `.blend` files.
