# Incoming AvatarSDK Persona + Animation Library — Provenance

**Staged:** 2026-12-14
**Source:** `C:\Users\Ramos\Downloads\avatar 2\avatar` (user-supplied AvatarSDK exports)
**Status:** STAGED — not promoted. Nothing in this folder is served from `public/`.

**VCS decision (spec feex-sorl-avatar-v2, task 1.1, 2026-12-14):** the FBX
binaries are **evidence-only, untracked** — `.gitignore` excludes
`assets/feex-sorl/character/incoming/*.fbx` (1.5 GB of intermediates; repo has
no LFS convention). `incoming-manifest.json` and this file remain committable.
If VCS retention is later required, Git LFS via `.gitattributes` is a separate
reviewed decision.

## Contents (26 FBX, ~1.5 GB)

Machine-readable inventory with sha256, clip durations, bone/vertex/morph
counts, and per-file geometry fingerprints: `incoming-manifest.json`.

### Base character

- `avatar.fbx` (77.8 MB) — skinned AvatarSDK persona: 9 meshes
  (`AvatarBody`, `AvatarHead`, `AvatarEyelashes`, `AvatarTeethUpper`,
  `AvatarTeethLower`, `AvatarLeftEyeball`, `AvatarRightEyeball`, `haircut`,
  `outfit`), 93 bone nodes, 169,998 verts, ~298 morph targets including the
  full ARKit set **plus 15 phoneme visemes** (`CH DD E FF PP RR SS TH aa ih
  kk nn oh ou sil`) and body sliders (`Chest±`, `Hips±`, `Waist±` …).
- `model.fbx` (61.7 MB) — same character geometry (identical `AvatarHead`
  fingerprint `ebae016f457f2141`), carries only a `Male_Animation_Walk` take.

### Gesture/acting clips (17 files, ~78 MB each)

Each embeds the **identical** avatar mesh (same fingerprint) plus two takes:
the named clip (`mixamo.com`, duration = real clip length) and a stray
`Male_Animation_Walk` (1.2 s) take to discard at extraction.

| File | Take duration |
| --- | --- |
| Acknowledging | 1.57 s |
| Closing | 5.90 s |
| Cocky Head Turn | 2.23 s |
| Helping Out | 7.47 s |
| Inspecting | 3.17 s |
| Look Around | 12.63 s |
| Picking Up Object | 3.43 s |
| Pointing | 3.07 s |
| Pointing Forward | 3.77 s |
| Quick Formal Bow | 2.53 s |
| Salute | 2.83 s |
| Searching Files High | 9.70 s |
| Standing Torch Light Torch | 3.97 s |
| Start Walking | 2.90 s |
| Talking | 5.10 s |
| Talking At Watercooler | 44.50 s (ambient loop candidate) |
| Waving | 4.57 s |

### Quaternius UAL locomotion set (7 files, ~0.4–0.75 MB, animation-only)

`idle` (8.17 s), `jump` (2.17 s), `walking`, `left strafe walking`,
`right strafe walking` (1.03 s each), `left turn 90`, `right turn 90` (~0.9 s).
73 bones — exact AvatarSDK joint count.

## Verified facts (inspected 2026-12-14 via three.js FBXLoader, node)

- Bone naming is identical to the AvatarSDK skeleton mapped in
  `client/lib/lab/avatarsdk-persona-map.ts` (`Hips`, `Spine`, `Spine1`,
  `Spine2`, `Neck`, `Neck1/2`, `Head`, `LeftEye`, `RightEye`, `HeadTop_End`,
  `Left/RightShoulder|Arm|ForeArm|ForeArm1|ForeArm2|Hand`, finger chains
  `*Hand{Thumb,Index,Middle,Ring,Pinky}1-4`, `Left/RightUpLeg|Leg|Foot|
  ToeBase|Toe_End`) → retarget is a **bake by bone name**, not a solve.
- All 19 mesh-bearing files share one `AvatarHead` geometry fingerprint —
  one character, all clips compatible.
- `left turn 90.fbx` fails three.js FBXLoader ("Unknown property type") —
  requires the Blender path or FBX2glTF.
- All takes are named `mixamo.com` — semantic names come from filenames only.

## License / provenance status

- Source family: AvatarSDK persona export — same license basis as the
  active `feex-character-avatarsdk` entry ("terms confirmed by project
  owner 2026-11-28" per `LAB_ASSET_PROVENANCE`).
- **Quaternius UAL CC0 — CONFIRMED 2026-12-14 (spec task 6.5):** the
  Universal Animation Library pack page states "Free to use in personal,
  educational and commercial projects. (CC0 License)" — verified at
  quaternius.com/packs/universalanimationlibrary.html (CC0 1.0 badge) and
  mirrored on itch.io/Godot Asset Store listings. The 7 locomotion FBX
  (`idle`, `jump`, `walking`, strafes, turn-90s) carry no attribution
  requirement; credit optional.
- Morph upgrade note: new avatar adds phoneme visemes; `viseme.ts` /
  `voice-morphs.ts` can move from 7 ARKit visemes to 15 phoneme shapes.

## Not yet done (gates before promotion)

1. Visual review of `avatar.fbx` likeness vs current hero (headless
   inspection cannot judge this).
2. FBX→GLB conversion (Node GLTFExporter prototype vs Blender headless).
3. Clip extraction bake + `SORL_ANIMATION_CLIPS` remap.
4. `verify:feex-sorl` chain + in-product review before `active: true`.
