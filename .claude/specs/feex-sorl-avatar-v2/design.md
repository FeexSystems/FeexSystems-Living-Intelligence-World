# Design Document — feex-sorl-avatar-v2

**Status:** in-progress
**Updated:** 2026-12-14

## Overview

This design converts the staged AvatarSDK v2 persona (`assets/feex-sorl/character/incoming/`, 26 FBX, ~1.5 GB, sha256-attested by `incoming-manifest.json`) into a single verified character GLB with an embedded, contract-bone-renamed clip library, then wires it into the runtime **behind manifest flags** with v1 (`feex-character-avatarsdk-animated.glb`) remaining the active default.

Key design decisions (rationale inline):

1. **Node ESM authoring pipeline, no Blender.** The proven `.temp/fbx-inspect/` prototype (FBXLoader → GLTFExporter → custom GLB texture injector) is productized as repo-conventional scripts under `scripts/authoring/`. Blender is *not* required: it is absent on this machine and the only gap it would fill (`left turn 90.fbx` FBXLoader failure) has a lighter fallback (FBX2glTF/assimp via `fbx2gltf`, or honest unavailability marking per Req 8.5).
2. **Single merged character+clips GLB** (not a separate clip-library GLB). Rationale in §Packaging.
3. **Bone rename, not retarget.** Both the character skeleton and every baked clip track are rewritten through one shared rename function derived from `AVATAR_SDK_CONTRACT_BONE_MAP`; unmapped bones (fingers, `Spine1`, `Neck1/2`, eyes, toes) keep their AvatarSDK names — matching how the v1 contract GLB retained 73 joints.
4. **Data-driven phoneme viseme layer** added alongside (not replacing) the ARKit path; v1 keeps working because resolution is per-mesh feature detection.

Verified ground truth consumed by this design (inspected 2026-12-14):

- `incoming-manifest.json`: 25 convertible FBX (17 gesture ~78 MB each + `avatar.fbx` 77.8 MB + 7 UAL locomotion ~0.4–0.75 MB). `model.fbx` is a geometry duplicate carrying only the stray `Male_Animation_Walk` take — **excluded** from conversion inputs (recorded, not silently dropped). `left turn 90.fbx` has no manifest entry fields (`animations` absent, parse error).
- `avatar.fbx` itself carries a stub `mixamo.com` take (0.033 s) — the character export must strip all source animations; clips come only from the bake step.
- Prototype outputs: `.temp/fbx-inspect/avatar-tex.glb` ≈ 99.6 MB (9 meshes, 298 morph sets, 13 PNGs injected), `idle.glb` ≈ 144 KB (animation-only UAL clip — proof that clip-only exports are tiny).
- Existing optimize convention: `scripts/authoring/optimize_feex_assets.mjs` → `npx gltf-transform optimize --compress draco --texture-compress webp`.
- Runtime already has `DRACOLoader` wired (`HumanoidModel.tsx` `getSharedDracoLoader`, decoder path `/draco/`).

## Architecture Design

### System Architecture Diagram

```mermaid
graph TB
    subgraph STAGED["Staging (immutable evidence)"]
        IN["assets/feex-sorl/character/incoming/*.fbx"]
        MAN["incoming-manifest.json (sha256, durations, fingerprints)"]
        PROV["PROVENANCE.md"]
    end

    subgraph AUTHORING["Authoring pipeline (scripts/authoring/, Node ESM, offline)"]
        GUARD["sorl-v2-guard.mjs<br/>sha256 + manifest allowlist check"]
        CONV["convert-feex-sorl-v2-avatar.mjs<br/>FBXLoader → bone rename → GLTFExporter<br/>→ texture injector → raw GLB"]
        BAKE["bake-feex-sorl-v2-clips.mjs<br/>take select → discard stray → bone rename<br/>→ merge clips onto avatar skeleton"]
        F2G["fbx2gltf fallback (left turn 90 only)"]
        OPT["optimize_feex_assets.mjs<br/>gltf-transform: draco + webp"]
        REPORT["conversion-report.json + clip-manifest.json"]
    end

    subgraph OUT["Canonical artifacts (unserved until promotion)"]
        RAW["assets/feex-sorl/character/v2/*.glb (raw + optimized)"]
        CLIPM["assets/feex-sorl/character/v2/clip-manifest.json"]
    end

    subgraph RUNTIME["Client runtime (flag-gated)"]
        LM["lab-manifest.ts<br/>LAB_CHARACTER_ASSETS v2 entry active:false<br/>LAB_ASSET_SHA256 / LAB_ASSET_PROVENANCE"]
        AC["animation-contract.ts<br/>SORL_ANIMATION_CLIPS_V2 + resolver"]
        ASM["actor-state-machine.ts<br/>clipFor → active map"]
        VM["voice-morphs.ts + phoneme-morphs.ts<br/>ARKit ∪ 15 phoneme channels"]
        HM["HumanoidModel.tsx<br/>phoneme-aware FaceMesh resolution"]
        HC["humanoid.config.ts<br/>active state→clip resolution"]
    end

    subgraph VERIFY["Verification gates"]
        V1["verify-feex-humanoid-clips.mjs --clip-manifest"]
        V2["verify-feex-sorl-v2-assets.mjs (new)"]
        V3["npm run verify:feex-sorl (v1 chain, unchanged)"]
    end

    IN --> GUARD --> CONV --> BAKE
    IN -.->|"left turn 90 only"| F2G --> BAKE
    BAKE --> OPT --> RAW
    CONV --> REPORT
    BAKE --> CLIPM
    RAW --> LM
    CLIPM --> AC
    LM --> ASM
    AC --> ASM
    AC --> HC
    RAW -.->|"post-promotion only"| PUB["public/models/feex-sorl/character/feex-character-avatarsdk-v2.glb"]
    RAW --> V1
    CLIPM --> V2
    RAW --> V2
    V3 -.->|"v1 regression"| PUB
```

### Data Flow Diagram

```mermaid
graph LR
    A["incoming-manifest.json"] -->|"authoritative inventory;<br/>reject unlisted inputs"| B["sorl-v2-guard"]
    B -->|"sha256 verified set"| C["convert: avatar.fbx"]
    B -->|"sha256 verified set"| D["bake: 24 clip FBX"]
    C -->|"THREE.Group + textures"| E["GLTFExporter (binary)"]
    D -->|"AnimationClip[] track-name rewrite"| E
    E -->|"GLB JSON+BIN"| F["texture injector<br/>(PNG blobs → images/textures)"]
    F -->|"raw GLB"| G["gltf-transform optimize<br/>draco + webp"]
    G -->|"feex-character-avatarsdk-v2.glb"| H["fidelity verifier<br/>meshes/verts/morphs/skins/textures/clips"]
    D -->|"per-clip metadata"| I["clip-manifest.json"]
    H --> J["conversion-report.json"]
    I --> J
    J -->|"all gates green + visual review"| K["manifest flag flip<br/>active:true + public/ copy"]
```

## Component Design

### 1. `scripts/authoring/lib/sorl-v2-common.mjs` (new, shared library)

Productizes the `.temp/fbx-inspect/` prototype shims; **the prototype files themselves are never committed or imported** (Req 10.6).

- Responsibilities:
  - `installNodeShims()` — `FileReader` polyfill (from `file-reader-shim.mjs`), minimal `window`/`URL.createObjectURL` stub capturing texture blobs into a `Map`, `THREE.TextureLoader.prototype.load` override returning a `THREE.Texture` tagged with `userData.blobUrl`.
  - `loadFbx(path)` — `readFileSync` → `ArrayBuffer` slice → `FBXLoader().parse`.
  - `readGlbJson(buf)` / `writeGlbJson(buf, json)` — GLB container chunk parse/serialize (12-byte header, JSON chunk `0x4E4F534A`, BIN chunk `0x004E4942`, 4-byte alignment, space-padding of JSON chunk).
  - `injectGlbTextures(glbBuf, materialTextureSlots)` — port of the `to-glb3.mjs` injector: append PNG blobs as bufferViews/images/textures, patch `materials[].pbrMetallicRoughness`/`normalTexture`/`occlusionTexture`/`emissiveTexture` by material name. Isolated so a failure is attributable.
  - `mapBoneName(name)` — the single rename function: `CONTRACT_BONE_MAP[name] ?? name` where a `null` map value keeps the original name (auxiliary bones are NOT renamed — see Data Model). Both skeleton nodes and clip track prefixes pass through this.
  - `rewriteClipTracks(clip, mapFn)` — returns a new `THREE.AnimationClip` whose track names have their node segment remapped (`PropertyBinding.parseTrackName` → remap `nodeName` → re-serialize). Throws on unparseable track names rather than guessing.
  - `sha256File(path)` — `node:crypto` digest.
  - `loadIncomingManifest(dir)` — parses `incoming-manifest.json`; `assertListed(file)` throws on unlisted inputs (Req 1.4).
- Interfaces: plain ESM exports; no classes.
- Dependencies: `three` (already a dependency, `^0.176.0`), `three/examples/jsm/loaders/FBXLoader.js`, `three/examples/jsm/exporters/GLTFExporter.js`. **No new runtime deps.**

### 2. `scripts/authoring/lib/sorl-v2-maps.json` (new, drift-guarded data)

```jsonc
{
  "contractBoneMap": { "Hips": "hips", "Spine": "spine", "Spine1": null, /* … mirrors AVATAR_SDK_CONTRACT_BONE_MAP … */ },
  "clipNameMap": {
    "Acknowledging": "acknowledging",
    "Waving": "waving",
    "left turn 90": "left_turn_90",
    "left strafe walking": "left_strafe_walking"
    /* … one entry per convertible clip FBX … */
  },
  "excludedSources": {
    "model.fbx": "geometry duplicate; carries only stray Male_Animation_Walk take",
    "left turn 90.fbx": "FBXLoader 'Unknown property type' — fbx2gltf fallback or unavailable"
  }
}
```

- `contractBoneMap` must equal `AVATAR_SDK_CONTRACT_BONE_MAP` in `client/lib/lab/avatarsdk-persona-map.ts`. Drift is prevented by a Vitest test (`scripts/authoring/lib/sorl-v2-maps.test.ts` or colocated `*.test.ts`) that imports the TS map and the JSON and deep-equals them — the TS file remains canonical for the client; the JSON is canonical for Node scripts.
- `clipNameMap` is the semantic rename table (Req 3.2/3.3): filename stem → snake_case clip id. GLB animation names use these ids verbatim.
- Dependencies: none.

### 3. `scripts/authoring/convert-feex-sorl-v2-avatar.mjs` (new)

Converts `avatar.fbx` → raw character GLB.

Pipeline:
1. `sorl-v2-guard`: verify `avatar.fbx` sha256 == manifest; reject unlisted siblings.
2. `loadFbx` → `THREE.Group` (meshes + 93-bone armature + stub clips).
3. **Strip all `group.animations`** (the 0.033 s `mixamo.com` stub and `Male_Animation_Walk` are not character data).
4. Rename every bone node's `name` via `mapBoneName` (19 contract joints renamed; `Spine1`, `Neck1/2`, `LeftForeArm1/2`, eyes, toes, 40 finger bones keep AvatarSDK names). Pre-flight: assert bone names that will be animated are unique in the skeleton (duplicate-name risk — see Risks); record collisions in the report rather than failing silently.
5. `GLTFExporter().parse(group, { binary: true })` → GLB buffer.
6. `injectGlbTextures` — recover the 13 embedded PNGs (baseColor/normal/ORM/emissive slots per prototype `matTex` logic).
7. Write `assets/feex-sorl/character/v2/feex-character-avatarsdk-v2.raw.glb` + fidelity metrics to the conversion report (mesh names/count, per-mesh vertex/index counts, skin joint count, morph target count + `targetNames` presence, image count).

### 4. `scripts/authoring/bake-feex-sorl-v2-clips.mjs` (new)

Extracts one semantic clip per source FBX and merges them onto the avatar skeleton for a single character+clips GLB.

Per source file (24 clip FBX: 17 gesture + 7 UAL):
1. Guard: sha256 vs manifest; file must be in `clipNameMap`.
2. `loadFbx`. Gesture FBX contain meshes + armature + 2 takes; UAL contain armature + 1 take.
3. **Take selection**: candidates = `obj.animations` minus `Male_Animation_Walk`. Require exactly 1 candidate → else fail the file and record (Req 3.4). UAL files: the single `mixamo.com` take.
4. Semantic name = `clipNameMap[fileStem]` — never the take name (Req 3.2).
5. `rewriteClipTracks(clip, mapBoneName)` — AvatarSDK track prefixes → contract names; unmapped preserved.
6. **Coverage pre-validation**: every rewritten track's nodeName must exist in the v2 character skeleton name set (exported name list from step 4 of the converter, passed via `skeleton-names.json`). Missing → warn + record in report (Req 4.3); never silently drop.
7. `left turn 90.fbx` only: FBXLoader throws "Unknown property type" → fallback `npx fbx2gltf <in> <out.glb>` (assimp-based, pinned devDependency `fbx2gltf`, build-time only), then `GLTFLoader` in Node to obtain the `AnimationClip`, then steps 5–6 identical. If the fallback also fails → clip recorded `status: "unavailable"` with reason; the bake continues (Req 8.5). `TurnLeft`/`TurnRight` alias `Idle` today, so runtime impact is nil.
8. Rename `clip.name = semanticId`; record `{ id, name, durationSec, sourceFile, sourceSha256, trackCount, contractTrackCount, loop }` into `clip-manifest.json`.

Merge step:
- Load the converted avatar `THREE.Group` again (or reuse in a `--all` orchestrator), set `group.animations = [bakedClip1, …]`, `GLTFExporter` → `feex-character-avatarsdk-v2.merged.glb`. The exporter binds tracks to scene nodes by name; because skeleton and tracks were renamed through the *same* function, binding is exact. Pre-validation in step 6 guarantees no track targets a nonexistent node.
- `Talking At Watercooler` (44.5 s): `loop: "candidate"` in manifest; runtime loop decision recorded as `loopCandidate: true`, actual LoopRepeat assignment deferred to activation review (Req 5.2).

### 5. Packaging decision — single merged GLB (chosen)

| Option | Verdict |
|---|---|
| **A. Merged character+clips GLB** ✅ | One file, one fetch; `gltf.animations` already consumed by `HumanoidModel` unchanged; atomic flag flip; verifier shape unchanged; clips are bone-track-only (~150 KB each per prototype `idle.glb`) so a separate library saves <5 MB while adding a second fetch, a runtime merge path, and partial-failure states. |
| B. Separate clip-library GLB | Rejected: requires new loader/merge code in `HumanoidModel`, two network fetches, clip/skeleton version-skew surface, and per-clip or merged-library packaging complexity for negligible byte savings (the 170k-vert mesh dominates size either way). |

Clip *metadata* (durations, loop flags, source sha256, track counts) still lives in `clip-manifest.json` + a TS mirror — packaging format and manifest are independent concerns.

### 6. `scripts/authoring/optimize` reuse + budgets

Feed the merged raw GLB through existing `optimize_feex_assets.mjs` (`--compress draco --texture-compress webp`). Runtime already ships the Draco decoder; WebP-in-GLB is already the pipeline convention.

Design-agreed budgets (Req 5.4):
- Character+clips GLB ≤ **55 MB** post-optimize (v1 is 14 MB with 84 morphs; v2 carries ~298 morph targets + 13 textures — headroom is deliberate).
- Exceeding budget → pipeline writes report and exits non-zero unless `--waiver <reason>` is passed; waiver is recorded in `conversion-report.json` and must be cited in `tasks.md`.

### 7. Facial / viseme layer

- New `client/lib/lab/phoneme-morphs.ts`: `PHONEME_VISEME_MAP: Record<VisemeClass, readonly string[]>` — ordered phoneme morph candidates per existing `VisemeClass` (e.g. `AA→["aa"]`, `E→["E"]`, `I→["ih"]`, `O→["oh"]`, `U→["ou"]`, `PP→["PP"]`, `FF→["FF"]`, `SS→["SS"]`, `CH→["CH"]`, `NN→["nn"]`, `REST→["sil"]`), plus `resolvePhonemeIndices(morphTargetDictionary)` returning per-mesh available indices, and `PHONEME_MOUTH_SHAPES` (the reset set for the v2 mouth channel).
- `voice-morphs.ts`: add `mouthTargetsForVisemePhoneme(viseme, weight, indices)` alongside the existing ARKit path — same bounded [0,1] contract, mouth-channel only (blink/brow/gaze untouched, channel independence preserved).
- `HumanoidModel.tsx`: `FaceMesh` resolution extended — a mesh enters `faceMeshesRef` if it resolves ARKit *or* phoneme indices; per-frame mouth drive prefers phoneme morphs when the active character exposes them, else the existing ARKit `VISEME_MORPHS` path. v1 GLB has no phoneme names → resolution yields empty → ARKit path runs unchanged (Req 7.2). No prop/type-contract changes.
- Unit tests: every `VisemeClass` maps to ≥1 phoneme name present in the v2 morph manifest; weights bounded; `neutralMouthTargets` covers the phoneme reset set.

### 8. Manifest / provenance / sha256 wiring

- `client/lib/lab/avatarsdk-v2-clips.ts` (new): `SORL_V2_CLIPS` — `Record<clipId, { sourceFile, sourceSha256, durationSec, loop, trackCount, contractTrackCount, status }>` generated-conformant TS mirror of `clip-manifest.json`; `SORL_V2_ANIMATION_CLIPS: Partial<Record<SorlAnimation, string>>` — honest aliases only (candidate table below; unfilled states stay unresolved → `Idle` fallback, never a silent placeholder).
- `lab-manifest.ts` additions:
  - `LAB_CHARACTER_ASSETS` entry `{ id: "feex-character-avatarsdk-v2", src: "/models/feex-sorl/character/feex-character-avatarsdk-v2.glb", kind: "avatarsdk-candidate-v2", active: false, provenanceKey: "feex-character-avatarsdk-v2" }` — appended, never reordered; v1 `active: true` untouched.
  - `LAB_ASSET_SHA256["feex-character-avatarsdk-v2"]` = sha256 of the optimized GLB bytes (canonical copy under `assets/feex-sorl/character/v2/`; promotion copies bytes unchanged so the digest stays valid).
  - `LAB_ASSET_PROVENANCE["feex-character-avatarsdk-v2"]` — `retargetScript: "scripts/authoring/convert-feex-sorl-v2-avatar.mjs + bake-feex-sorl-v2-clips.mjs"`, `blenderVersion: null` (Node pipeline — honest null, not "0"), `morphVerification` filled only after the verifier runs, `license`/`terms` carry the AvatarSDK basis + Quaternius CC0 note pending Req 1.3 confirmation.
  - `verify-feex-lab-sha256.mjs` `EXTRA_PATHS` gains `"feex-character-avatarsdk-v2": "assets/feex-sorl/character/v2/feex-character-avatarsdk-v2.glb"`.
- `incoming/` remains untouched and unserved; it is currently untracked (`??` in git status) — committing 1.5 GB of FBX is out of scope; decision deferred to tasks (LFS vs evidence-only). The design requires only that it stays immutable on disk.

### 9. Flag / rollback mechanics

- Single activation point: `active: true` on the v2 `LAB_CHARACTER_ASSETS` entry (plus copying the GLB into `public/`). `humanoid.config.ts` resolves the active entry already (`LAB_ACTIVE_CHARACTER`), so `HUMANOID_MODEL.src` follows automatically.
- Clip-map resolution: `animation-contract.ts` adds `SORL_ANIMATION_CLIPS_V2` + `getActiveSorlAnimationClips()` which returns the v2 map iff the active character id is `feex-character-avatarsdk-v2`, else `SORL_ANIMATION_CLIPS`. `actor-state-machine.ts` `clipFor` switches to the resolver — the *only* behavioral change to the state machine (Req 6.5, justified: clip names differ per asset; the union `SorlAnimation` is unchanged).
- `humanoid.config.ts` similarly exports `activeHumanoidStateClips()`; `HumanoidModel` consumes it for `HUMANOID_STATE_CLIPS` lookups. `HUMANOID_CLIP_NAMES` stays the v1 contract list; v2 clip names are verified via `--clip-manifest` instead.
- **Rollback** = flip `active` back to v1 (or delete the v2 entry): zero code changes, v1 bytes untouched in `public/`. Post-activation failure → flag flip per Req 9.3; v1 asset removal is a separate reviewed commit (Req 9.2).

### Honest-alias candidate table (v2 `SORL_V2_ANIMATION_CLIPS`, `Partial` — review at tasks)

| SorlAnimation | v2 clip id | Basis |
|---|---|---|
| Idle | `idle` | UAL idle, verified take |
| Walk | `walking` | UAL walking |
| Greet / Acknowledge | `waving` or `acknowledging` | pick one at visual review — **not both** |
| Point | `pointing` / `pointing_forward` | two candidates; choose at review |
| Talk / Speak | `talking` | gesture take |
| Inspect | `inspecting` | gesture take |
| Think | `looking_around`? | **unverified — leave unfilled unless reviewed** |
| Run, TurnLeft, TurnRight, Listen, Explain, Unavailable, Type, PickUp, Place, … | — | no verified equivalent → resolve to `Idle` via existing fallback |

Union extension (`SorlAnimation`) is NOT proposed — non-goal Req 10.5.

## Data Model

```ts
// assets/feex-sorl/character/v2/clip-manifest.json — emitted by bake step
interface V2ClipManifest {
  version: 1;
  generatedAt: string;
  converter: { script: string; version: string };
  clips: V2ClipEntry[];
}
interface V2ClipEntry {
  id: string;                    // snake_case semantic id (clipNameMap value)
  glbName: string;               // animation.name inside the GLB (= id)
  sourceFile: string;            // e.g. "Waving.fbx"
  sourceSha256: string;          // from incoming-manifest.json
  durationSec: number;           // take duration, ±1 frame @30fps tolerance
  fps: number;
  loop: "none" | "candidate" | "yes";
  trackCount: number;            // total animation channels baked
  contractTrackCount: number;    // channels targeting the 19 contract joints
  status: "ok" | "unavailable";
  unavailableReason?: string;    // e.g. FBXLoader parse failure + fallback result
}

// client/lib/lab/avatarsdk-v2-clips.ts — TS mirror consumed by runtime/tests
export interface SorlV2ClipMeta {
  sourceFile: string;
  sourceSha256: string;
  durationSec: number;
  loop: "none" | "candidate" | "yes";
  status: "ok" | "unavailable";
}
export const SORL_V2_CLIPS: Record<string, SorlV2ClipMeta>;
export const SORL_V2_ANIMATION_CLIPS: Partial<Record<SorlAnimation, string>>;

// conversion-report.json — emitted by convert + bake
interface V2ConversionReport {
  ok: boolean;
  avatar: {
    sourceFile: "avatar.fbx"; sourceSha256: string;
    meshes: { name: string; vertices: number; indices: number; morphTargets: number }[];
    totalVertices: number; skinJoints: number; morphTargetTotal: number;
    images: number; boneRenames: Record<string, string>;
    duplicateBoneNames: string[];   // recorded, not fatal unless animated
  };
  clips: V2ClipEntry[];
  budgets: { characterBytes: number; budgetBytes: number; waived?: string };
  fidelity: { pass: boolean; failures: string[] };
}
```

Bone rename semantics (normative): `effectiveName(src) = MAP[src] && MAP[src] !== null ? MAP[src] : src`. Applied identically to skeleton nodes and clip track node segments → binding is name-exact at every stage.

## Business Process

### Process 1: Convert + bake + optimize (offline, `npm run author:feex-sorl-v2`)

```mermaid
flowchart TD
    A["author:feex-sorl-v2"] --> B["sorl-v2-guard:<br/>sha256(all inputs) == incoming-manifest.json<br/>reject unlisted files"]
    B -->|mismatch| X["FAIL CLOSED + report"]
    B -->|ok| C["convert avatar.fbx:<br/>strip stub clips → rename bones →<br/>GLTFExporter → inject 13 PNGs → raw GLB"]
    C --> D["fidelity check:<br/>9 meshes / 169,998 verts / ~298 morphs /<br/>93 joints / 13 images"]
    D -->|fail| X
    D -->|pass| E["bake 24 clip FBX:<br/>select mixamo.com take → drop Male_Animation_Walk<br/>→ rename tracks → coverage check vs skeleton-names.json"]
    E --> F{"left turn 90?"}
    F -->|yes| G["fbx2gltf → GLTFLoader → same bake"]
    G -->|fail| H["status:unavailable + reason"]
    F -->|no| I["clip-manifest.json entry"]
    H --> I
    I --> J{"all 24 resolved?"}
    J -->|no| K["report partial — proceed,<br/>unavailable clips cannot be aliased"]
    J -->|yes| L["merge clips onto avatar skeleton<br/>→ single GLB → optimize (draco+webp)"]
    K --> L
    L --> M["budget check ≤55MB<br/>(waiver path recorded)"]
    M --> N["verify-feex-sorl-v2-assets.mjs<br/>fidelity + clip manifest + morph names + digests"]
    N --> O["conversion-report.json + clip-manifest.json"]
```

### Process 2: Runtime activation (flag-gated)

```mermaid
flowchart TD
    A["All automated gates green"] --> B["Manual visual review<br/>(likeness vs v1 hero — cannot be headless)"]
    B -->|reject| Z["v2 stays inactive; findings → tasks.md"]
    B -->|approve| C["Copy optimized GLB →<br/>public/models/feex-sorl/character/feex-character-avatarsdk-v2.glb"]
    C --> D["lab-manifest.ts:<br/>active:false→true on v2 entry<br/>SHA256/provenance already pinned"]
    D --> E["verify:feex-sorl:v2 + verify:feex-sorl (v1 regression)<br/>+ typecheck/vitest/build/lint"]
    E -->|fail| F["flag flip back — rollback, no code change"]
    E -->|pass| G["Headless/render check:<br/>all SorlAnimation states +<br/>HUMANOID_STATE_CLIPS transitions, no console errors"]
    G -->|pass| H["Activation commit; v1 removal = separate reviewed commit"]
```

### Process 3: Speech/viseme drive (per frame, unchanged architecture)

```mermaid
flowchart LR
    A["sampleViseme / sampleVoiceTimeline"] --> B["mouthTargetsForViseme(+phoneme variant)"]
    B --> C{"mesh exposes phoneme morphs?<br/>(v2 active)"}
    C -->|yes| D["drive phoneme indices<br/>aa/ih/oh/ou/PP/FF/SS/CH/nn/sil…"]
    C -->|no — v1| E["existing ARKit VISEME_MORPHS path"]
    D --> F["neutralMouthTargets reset<br/>on interrupt/end (assignment, not damp)"]
    E --> F
```

## Error Handling Strategy

| Failure | Handling |
|---|---|
| Staged FBX sha256 ≠ manifest | Guard fails closed before any conversion; mismatch reported with expected/actual digests (Req 1.2). |
| Unlisted/extra FBX in `incoming/` | Guard rejects; pipeline never guesses inputs (Req 1.4). |
| `avatar.fbx` fidelity metric off (mesh/vert/morph/skin/image counts) | No promotable artifact emitted; failing metric named in report (Req 2.5). |
| Clip FBX with ≠1 candidate take after stray-filter | File fails, recorded; no guessing (Req 3.4). |
| Clip duration outside ±1 frame @30fps of manifest | Recorded as fidelity failure → blocks promotion. |
| Track targets bone absent from v2 skeleton | Warn + record in report (Req 4.3); clip still ships — binding resolves at runtime only for present names. |
| `left turn 90` FBXLoader "Unknown property type" | `fbx2gltf` fallback → GLTFLoader bake; if that fails, `status:"unavailable"` + reason; never silent (Req 8.5). |
| Post-optimize size > 55 MB budget | Non-zero exit; `--waiver` required and recorded (Req 5.4). |
| Duplicate bone names among *animated* nodes | Pre-flight detects; file fails with collision report — name-based binding would be ambiguous (see Risks). |
| Phoneme morph absent in active GLB | Resolver yields empty indices → ARKit fallback; v1 path untouched (Req 7.2). |
| Activation-time runtime failure | `active` flag flip restores v1 exactly (Req 9.1/9.3). |
| Provenance/license incomplete (Quaternius CC0 confirm) | Promotion of that clip family blocked until `PROVENANCE.md`/manifest license fields are confirmed (Req 1.3). |

## Testing Strategy

- **Unit (Vitest, colocated):**
  - `sorl-v2-maps` drift test — JSON `contractBoneMap` deep-equals `AVATAR_SDK_CONTRACT_BONE_MAP`; `clipNameMap` covers every manifest clip file exactly once.
  - `phoneme-morphs.test.ts` — every `VisemeClass` resolves ≥1 declared phoneme; weights bounded [0,1]; reset set covers all drivable phoneme shapes; declared phoneme names ⊆ v2 morph manifest list.
  - `animation-contract` resolver test — v1 default returns `SORL_ANIMATION_CLIPS`; simulated v2 active returns v2 map; unfilled aliases fall back to `Idle` (no silent placeholders).
  - `rewriteClipTracks`/`mapBoneName` tests — AvatarSDK→contract rename, null-map passthrough, unmapped preservation, unparseable track names throw.
- **Verifier extensions:**
  - `verify-feex-humanoid-clips.mjs --clip-manifest <clip-manifest.json>` — verifies every declared `status:"ok"` clip exists in the GLB with matching duration (±1 frame) and that contract-track counts are non-zero where expected; `--sorl` morph/finger checks still apply to the merged GLB.
  - New `scripts/verify-feex-sorl-v2-assets.mjs` — staged-sha256 re-check, conversion-report fidelity pass, clip-manifest↔GLB cross-check, morph `targetNames` include the 15 phonemes + ARKit set, digest registration present.
  - `package.json`: `"author:feex-sorl-v2"`, `"verify:feex-sorl:v2"` scripts; `verify:feex-sorl` (v1 chain) untouched until activation.
- **DoD gates:** `npm run typecheck`, targeted `npx vitest run`, `npm run build` (client+server), `npm run lint`, `npm run verify:feex-sorl:v2` + `verify:feex-sorl` — per `docs/DEFINITION-OF-DONE.md`.
- **Manual gate:** visual likeness review recorded in `tasks.md`/provenance `visualReviewAt` before `active: true` (Req 8.4) — explicitly environment-bound.

## File-by-File Change List

**New files**
- `scripts/authoring/lib/sorl-v2-common.mjs` — shims, GLB chunk IO, texture injector, `mapBoneName`, `rewriteClipTracks`, sha256/manifest guard.
- `scripts/authoring/lib/sorl-v2-maps.json` — contract bone map mirror + clip semantic rename table + exclusions.
- `scripts/authoring/lib/sorl-v2-maps.test.ts` — drift test vs `avatarsdk-persona-map.ts`.
- `scripts/authoring/convert-feex-sorl-v2-avatar.mjs` — avatar.fbx → raw character GLB + fidelity report.
- `scripts/authoring/bake-feex-sorl-v2-clips.mjs` — clip extraction/bake/merge + `clip-manifest.json` (+ `fbx2gltf` fallback path).
- `scripts/authoring/verify-feex-sorl-v2-assets.mjs` — v2 verification gate.
- `client/lib/lab/phoneme-morphs.ts` + `phoneme-morphs.test.ts` — phoneme channel.
- `client/lib/lab/avatarsdk-v2-clips.ts` — TS clip manifest + honest alias map.
- `assets/feex-sorl/character/v2/` — generated artifacts (raw/optimized GLB, `clip-manifest.json`, `conversion-report.json`, `skeleton-names.json`).

**Modified files**
- `client/lib/lab/lab-manifest.ts` — v2 `LAB_CHARACTER_ASSETS` entry (`active:false`), SHA256 + provenance records.
- `scripts/verify-feex-lab-sha256.mjs` — `EXTRA_PATHS` entry for the v2 digest.
- `client/lib/lab/animation-contract.ts` — `SORL_ANIMATION_CLIPS_V2` + `getActiveSorlAnimationClips()`.
- `client/lib/lab/actor-state-machine.ts` — `clipFor` uses the resolver (only behavioral change; justified in §9).
- `client/lib/lab/voice-morphs.ts` — phoneme mouth-channel variant + reset set.
- `client/lib/lab/viseme.ts` — no class changes expected; phoneme mapping lives in `phoneme-morphs.ts` (touch only if classifier needs a phoneme passthrough — flagged for tasks).
- `client/landing/components/humanoid/HumanoidModel.tsx` — phoneme-aware `FaceMesh` resolution + active state-clip lookup.
- `client/landing/config/humanoid.config.ts` — `activeHumanoidStateClips()` resolution.
- `scripts/verify-feex-humanoid-clips.mjs` — `--clip-manifest` option.
- `package.json` — `author:`/`verify:` script entries; `fbx2gltf` pinned devDependency (build-time only — justified: sole fallback for the one FBXLoader-incompatible file; no runtime dep).
- `CHANGELOG.md`, `docs/` (asset docs), spec `tasks.md` — per DoD.

**Explicitly unchanged:** `incoming/` bytes, v1 GLB in `public/`, `clip-transition.ts` (transition grammar is clip-agnostic), `SORL_ANIMATION_CLIPS`/`SorlAnimation` union, immutable autoresearch artifacts, EIL boundary copy.

## Risks

1. **`left turn 90.fbx` FBXLoader "Unknown property type"** — confirmed parse failure. Mitigated by `fbx2gltf`→GLTFLoader fallback reusing the identical bake path; residual risk = assimp export quirks → honest `unavailable` marking (runtime impact nil: turn states alias `Idle`).
2. **95 MB raw → Draco size** — 169,998 verts + ~298 morph deltas + 13 PNGs is far heavier than v1 (84 morphs, 14 MB). Budget 55 MB with recorded waiver path; fallback ordering: texture WebP resize → draco level tuning → meshopt (only if draco+morphs interact badly — gltf-transform supports both; decide in tasks with evidence).
3. **298 morph targets vs verifier expectations** — `verify-feex-humanoid-clips.mjs` checks *minimums* (12 ARKit aliases + `--sorl` viseme/finger checks), so extras pass; runtime cost is per-frame influence writes only for driven shapes. Morph *names* must survive FBXLoader→GLTFExporter (`targetNames` in `extras`) — fidelity gate asserts the 15 phonemes + ARKit set explicitly; if exporter drops names, injector/report path must be extended before proceeding.
4. **Mixed/duplicate bone naming in 93-node rigs** — gesture rigs have 93 bones vs UAL 73; names verified identical family but intermediate nodes (`Spine1`, `Neck1/2`, `ForeArm1/2`) and possible FBX duplicate names could collide under name-based binding. Mitigations: pre-flight uniqueness check on animated node names, null-map bones keep original names, coverage warnings never silent drops. If duplicates prove real, fallback = bake track *indices* via hierarchy path instead of names (design escape hatch, would need spec update).
5. **GLTFExporter track→node binding by name** — merged-GLB bake depends on exporter resolving renamed track prefixes to renamed skeleton nodes; pre-validation against `skeleton-names.json` makes failures deterministic rather than silent.
6. **Texture injector fragility** — prototype worked (13 PNGs, valid GLB) but is hand-rolled GLB surgery; isolated in `sorl-v2-common.mjs`, validated by image-count + material-texture assertions in the fidelity gate.
7. **Quaternius CC0 confirmation pending** (Req 1.3) — locomotion clip family promotion blocked until `PROVENANCE.md` license status is confirmed; gesture/character family shares the already-confirmed AvatarSDK basis.
8. **1.5 GB `incoming/` staging** — untracked today; whether FBX evidence is committed (LFS?) is a tasks-level decision; pipeline treats the directory as read-only either way.

## Error Handling (summary)

Fail-closed on provenance/digest/fidelity; warn-and-record on coverage gaps; honest `unavailable` on unconvertible clips; flag-flip rollback; waiver-required budget overruns. No silent drops, no placeholder aliases, no auto-promotion anywhere in the pipeline.
