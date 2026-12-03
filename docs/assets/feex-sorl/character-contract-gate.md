# FEEX Character Contract Gate — Evidence

**Date:** 2026-11-28
**Branch:** `feat/feex-sorl-character-gate`
**Gate:** `node scripts/verify-feex-humanoid-clips.mjs <file.glb>`

## Verifier shape (updated 2026-12-01)

The verifier reads glTF 2.0 morph names from `mesh.extras.targetNames` (the
spec location Blender writes) **and** the per-primitive copy three.js exposes,
and only counts a name when `targets[i].POSITION` resolves to real accessor
data (Draco / sparse / bufferView). Previously it read primitive extras only,
which made every Blender/AvatarSDK export look morph-free.
`glb_primitive_targetnames.mjs` is therefore no longer required for the gate —
it is kept for tooling that still reads primitive extras.

## Result: PASS

```
INFO: clips=11 morphs=12 skins=1
VERIFICATION PASSED
```

## Asset

| Field | Value |
|---|---|
| File | `public/models/feex-sovereign-synthetic.glb` |
| SHA-256 | `87df84713257280c35fb293aa8639c9ee10a61e3121240152cefc341ca4d2d79` |
| Size | ~328 KB |
| Clips | Idle, Aware, Acknowledge, Explain (original) + Listen, Think, Inspect, Point, Walk, Speak, Unavailable (authored) |
| Morphs | 12 ARKit names on Visor (6), JawGuard (3), Head (3) |

## Pipeline

1. `scripts/authoring/author_feex_character_contract.py` — Blender headless:
   imports the GLB, bakes 7 new procedural keyframe actions onto the existing
   FEEXRig (17 joints), authors 12 shape keys as morph targets, re-exports
   with all animations on muted NLA tracks.
2. `scripts/authoring/glb_primitive_targetnames.mjs` — copies
   `mesh.extras.targetNames` → `primitive.extras.targetNames` for consumers that
   read primitive-level extras. (The verifier itself now reads mesh-level names
   directly — see “Verifier shape” above.)

## Tripo candidate contract GLB (2026-11-28)

The same contract was authored onto the Tripo character via
`scripts/authoring/author_feex_tripo_contract.py` (bone-map adaptation +
world-space facial region masks + auto facing detection):

| Field | Value |
|---|---|
| File | `public/models/feex-sorl/character/feex-character-contract.glb` |
| SHA-256 | `35099c5e1a5f71cf00a7e1d8a693a99c1361fa8aaeadf1cf42e7ac280620fff5` |
| Size | ~805 KB |
| Rig | 19 joints (FEEX_Rig blockout armature) |
| Gate | `verify-feex-humanoid-clips.mjs` → **VERIFICATION PASSED** (11 clips, 12 morphs) |
| Manifest | `LAB_CHARACTER_ASSETS` tripo entry now points here; `active: false` pending visual review |

Facing was auto-detected as +Y from head-band protrusion (nose vs skull).
Facial morph bands are fractional-height guesses — **requires visual
verification** before any activation decision.

## Active character GLB (AvatarSDK)

| Field | Value |
|---|---|
| File | `public/models/feex-sorl/character/feex-character-avatarsdk-animated.glb` |
| SHA-256 | `5afd324380a7860c3cb5c602c099fa60760b51e2f6c2bf7f75630464a1506ac5` |
| Clips | 17 (all 11 contract clips + Dance/Death/Run/Sit/Sneak/HeadShake) |
| Morphs | 51 backed ARKit targets; `Mesh_2` (face) carries all 51. `Mesh_1` (29) and `Mesh_5` (4) inherit the mesh-level name list and are backed by real target data |
| Gate | `verify-feex-humanoid-clips.mjs` → **VERIFICATION PASSED** (2026-12-01) |
| Open | Pose/visual review of Explain/Aware/Point raised-arm deviation |

## Open: per-mesh target-name alignment

`Mesh_1`, `Mesh_2` and `Mesh_5` each carry a distinct target-name list, but
the GLB stores a single `mesh.extras.targetNames` on the *mesh* while targets
live on each *primitive*. The export therefore relies on the single-primitive
case (`mesh.weights === undefined` ⇒ one weight array per primitive) for the
runtime's `morphTargetDictionary` to line up. Confirm in the GLB inspector
that `Mesh_1`/`Mesh_5` dictionaries are not shifted relative to the face mesh
before treating non-face channels as visually verified.

## Honesty notes

- New clips are **procedural keyframe gestures** — functional, not
  motion-captured. Walk is a bounded loop; Unavailable is a slump-hold.
- Morphs deform the synthetic anatomy that exists: visor = eye region,
  JawGuard = mouth/jaw, Head icosphere brow band = brows. They are real
  geometry deltas, not placeholder targets — but subtle by design (~3.5% H).
- `HUMANOID_STATE_CLIPS` still maps only the original four states; the new
  clips are available via the `clip` prop / `HUMANOID_CLIP_NAMES`.
- Tripo candidate remains `active: false`; MetaHuman path unaffected.
- SIMULATED / NOT CONNECTED disclosures unchanged.
