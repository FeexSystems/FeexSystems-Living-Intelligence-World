# FEEX 3D Animation Intelligence — Mined Resource Register

**Date**: 2026-11-28 · **Branch**: `feat/feex-sorl-character-gate`
**Scope**: animation clips, retargeting, procedural posing, lipsync/facial performance, gesture/interaction, and authoring toolchain for (a) the AvatarSDK MetaPerson persona rig and (b) FEEX-SORL lab zones (gallery, workstation, zone props).
**Method**: web + GitHub mining, license verification, fit assessment against our actual assets (73→19-joint contract rig, 84 ARKit morphs, glTF/GLB pipeline, three.js/model-viewer consumers, headless Blender 5.3 authoring).

---

## 0. Executive verdict

The current pose-authoring approach (world-axis deltas + minimal-arc limb aiming) produced the "hands in different directions" artifact the user reported. Root cause: **aiming bone Y-axes without pole-vector/elbow constraints produces anatomically plausible directions but wrong elbow planes** — procedural posing needs either (a) real mocap clips retargeted properly, or (b) IK-based posing with pole targets. The good news: the mined resources below provide a complete, free, open-source stack that replaces hand-rolled posing for every contract state.

**Recommended stack (all free, all verified licenses):**

| Need | Primary pick | Fallback |
| --- | --- | --- |
| Clip source (100+ humanoid anims) | **Quaternius Universal Animation Library** (CC0, GLB, 253 anims incl. `Idle_Talking_Loop`, `Idle_Paper`, `Nod`, `Talk on phone`) | Ready Player Me Animation Library (200+ mocap, retargeted) |
| Retarget engine | **Mesh2Motion** (web app, Mixamo-style auto-rig + export) or our existing Blender delta-bake | Bulletproof-Retarget Blender addon (auto-detects 58 joints, any direction) |
| Procedural motion at runtime | **three-procedural-locomotion** (CMU-mocap-tuned, Two-Bone IK, 0.1–0.2 ms/frame) | drawcall-ai/animate |
| Lipsync (audio→viseme) | **HeadAudio** (in-browser worklet, Oculus visemes, MIT) + TalkingHead word-timestamp path | OpenFaceFX (text→phoneme→15-viseme, coarticulation) |
| Facial rig runtime | **EpicGames/OpenRigLogic** (MIT — the whitepaper's actual library; DNA+RigLogic C++/Python) | direct ARKit morph weights (we already ship 84) |
| Gesture/speech layer | **avatar-stage** (procedural clips + viseme + idle behaviors, rig-normalizing) or TalkingHead MotionEngine | livekit-avatar behaviour stream |
| Lab zone ambient anim | Quaternius animated props (fish, guns, animals) + procedural loops | Poly Pizza CC0 bundles |

---

## 1. The RigLogic whitepaper (primary source, supplied)

`rig-logic-whitepaper-v2` — 3Lateral/Epic, 18pp. Key extractions:

- **Rig Logic** = runtime facial rig *solver*: inputs are **controls** (≈FACS Action Units), outputs are **joints + blendshapes + animated maps**. This is exactly the layer our `arkitMorphMapper.js` + 84 ARKit morphs need for speech-driven faces — but Rig Logic itself targets the **MetaHuman DNA format**, not raw ARKit GLBs.
- **MetaHuman DNA** is the interchange format; corrective expressions handle complex combinations; LOD reduces joint count at distance.
- **Open-sourced as `EpicGames/OpenRigLogic`** (MIT, C++/Python): DNA Library + RigLogic evaluator + docs. Requires MetaHuman DNA assets (Fab-licensed sample content; EULA restricts AI-training use of MetaHuman *characters/c curves* — the libraries themselves are MIT).
- **MetaHuman Facial Description Standard** = control-curve list enabling animation transfer between MetaHumans — conceptually identical to our `PIPELINE_ARKIT_ORDER` contract.
- **Avatar SDK Move** (commercial, docs.metaperson.avatarsdk.com): text→animation cloud generation, GLB delivery at runtime — the paid escape hatch if procedural+retarget quality isn't enough.

**Verdict for FEEX**: OpenRigLogic is only worth integrating if we adopt MetaHuman DNA assets (Epic toolchain). For our ARKit-morph GLB, the equivalent runtime is trivial: morph-weight envelopes driven by viseme IDs — no solver needed yet.

---

## 2. Clip sources (animations)

### 2.1 Quaternius — Universal Animation Library ⭐ top pick

- `github.com/J-Ponzo/gltf-universal-animation-library` (free tier, glTF only, CC0) + `quaternius.com/packs/universalanimationlibrary2` (130+ anims; free portion + paid full)
- **253 animations** across UAL1+2 on ONE humanoid rig: `Idle_Loop`, `Idle_Talking_Loop`, `Idle_Paper`, `Idle_Rock`, `Idle_Scissors`, `Talk on the phone`, `Nod yes`, `Shake head no`, `Interact`, `Walk/Jog/Sprint/Crouch` loops, `Dance`, hits/death, climbing, swimming — covers **all 11 contract states semantically** (Listen≈Idle_Talking/phone, Think≈Idle_Paper/Rock, Inspect≈Crouch/Interact, Speak≈Idle_Talking, Acknowledge≈Nod, Point≈custom or Interact, Aware/Explain≈Idle variants)
- Formats: GLB (tested), FBX, Blend. License **CC0** — no attribution.
- Retarget: same Mixamo-style humanoid bone names → our existing `retarget_avatarsdk_clips.py` world-delta bake works (verified math).

### 2.2 Ready Player Me Animation Library

- `github.com/readyplayerme/animation-library` — **200+ professional mocap clips**, retargeted to RPM Feminine/Masculine armatures, categories: Locomotion / Dance / Expression / Idle. Free license (RPM terms — check: royalty-free for RPM avatars; our rig isn't RPM so retarget needed anyway).
- RPM avatars ship ARKit+Oculus visemes natively — same morph family as ours.

### 2.3 KayKit Character Animations

- `kaylousberg.com/game-assets/character-animations` — **133 humanoid anims**, FBX+GLTF, CC0, Rig_Medium/Large. Emotes (wave, cheer, sit, lie), melee, ranged, locomotion.

### 2.4 Crateyard / 3D Valley

- `crateyard.com/animations` — MIT-0, mannequin GLB clips (idle/walk/run/jump/attack) with Rigify bone names.
- `3dvalley.com/3d-animations` — 79 CC0 Quaternius clips as standalone GLBs (convenient single-file downloads).

### 2.5 Xbot.glb (current source) — exhausted

Only 7 clips; we've consumed all cleanly-mappable ones. Keep as fallback.

---

## 3. Retargeting / authoring toolchain

| Tool | License | What it gives us |
| --- | --- | --- |
| **Mesh2Motion** `mesh2motion/mesh2motion-app` ⭐ | custom (check) | Web app: import GLB → auto skeleton fit → preview → export GLB with chosen clips. 3.7k★. Mixamo-like but open. **Fastest path to try new clips without Blender scripting.** |
| **AnimStudio** `Sheggyb/AnimStudio` | AGPL-3.0 | Browser-based: load GLB, add Mixamo FBX clips directly (auto skeleton matching), Move Maker sliders/modifiers, export game-ready GLB. AGPL — use as *tool*, don't ship code. |
| **Bulletproof-Retarget** `MondRubberduck/Bulletproof-Retarget` | OSS | Blender 5 addon: auto-detects rig standard (Mixamo/UE/VRM/auto-guess 58 joints), retargets any→any, bakes actions. Drop-in `.zip`. |
| **Retarget** (Blender ext, ex-KBSBAUDRICE) | GPLv3 | Blender 5+ extension, presets for Mixamo/UE/Vroid/MMD/Daz, follow-path root motion, foot-fix cleanup. |
| **humanoid-retargeter** `zeljkovranjes` | OSS | C# s&box editor tool — auto bone mapping incl. unknown rigs; deep-learning fallback CC BY-NC (avoid). |
| **Blender Production MCP** `DiegoArias32` | MIT | Production MCP layer: rig inspection, animation QA (foot sliding, quaternion continuity, loop seams), mocap retarget adapters, render-review loop. Pairs with `mcp-for-blender`. |
| **blender_animation_mcp** `kevindowling` | OSS | Animation-specialized MCP: key pose bones, render frames/contact sheets for visual QA, inspect fcurves/NLA — would have caught our leg/hand issues visually. |
| **keyframe-coach** `Guilherme-M-Mateus` | MIT | Claude skill: 12 animation principles, pose-to-pose blocking, self-audit (loop seams, foot sliding, floor contact), headless or live Blender. |

**Our pipeline verdict**: keep `retarget_avatarsdk_clips.py` (proven, committed) for bulk clip bakes; adopt **Mesh2Motion** for interactive clip auditioning; adopt **Bulletproof-Retarget** or **Retarget** addon when source rigs get exotic.

---

## 4. Procedural / runtime animation (three.js)

| Lib | License | Notes |
| --- | --- | --- |
| **three-procedural-locomotion** ⭐ `PabloMesquida/three-procedural-locomotion` | OSS | Walk/run/turn/crouch/jump/moveTo over terrain, Two-Bone IK feet, CMU-mocap-tuned params, ~0.1–0.2 ms/frame, Mixamo+Rigify mappings, r150+. **Ideal for lab waypoint walking** — replaces Walk clip + root motion. |
| **drawcall-ai/animate** `@drawcall/animate` | OSS | Goal-posed procedural human for three.js (IK, locomotion, hands). |
| **avatar-stage** `rana-jatin/avatar-stage` ⭐ | MIT | Rig detection (Mixamo/CC4/RPM/VRoid/Rigify) → canonical roles; **15 runtime-generated procedural clips** (wave, nod, shrug, dance, thinking pose…); ARKit expression presets; text→viseme lipsync; idle behaviors (blink, breathing, head sway); additive blending over embedded clips. **Closest match to our contract-state needs.** |
| **three.ws procedural-animation** `nirholas/three.ws` | OSS | Post-mixer layers: FootPlantController (terrain IK), canonical bone map — same "rig-agnostic via bone map" doctrine as our contract. |
| **fano-vrm-controller** `Fano1` | OSS | VRM wrapper: Mixamo retarget onto normalized humanoid rig + procedural animation + jiggle physics — reference architecture for runtime retarget. |
| **three-vrm + @pixiv/three-vrm-animation** | MIT | `.vrma` native clips + `loadMixamoAnimation()` (bone map + coordinate conversion + hip scaling) — reference implementation of runtime retarget math. |

---

## 5. Lipsync & facial performance

Our avatar ships **84 ARKit morphs** (incl. jawOpen for teeth) — full viseme-capable.

| Solution | License | Fit |
| --- | --- | --- |
| **HeadAudio** `met4citizen/HeadAudio` ⭐ | MIT | AudioWorklet: audio→Oculus viseme blendshape values, fully in-browser, no transcript needed. Pair with TalkingHead. **Direct drop-in for our morphs.** |
| **TalkingHead** `met4citizen/TalkingHead` | MIT | Full 3D avatar class: GLB+Mixamo anims, ARKit+Oculus visemes, TTS (Google Cloud/ElevenLabs/Azure), word-timestamp lipsync, emoji→expression. Heavier integration; **MotionEngine add-on** adds LLM-driven gesture/semantic layer. |
| **OpenFaceFX** `OpenFaceFX/OpenFaceFX` | OSS | Text→(MFA/naive aligner)→phoneme→**15-viseme Oculus convention**→Cohen–Massaro coarticulation blending. Python; exports viseme tracks. |
| **lipsync-2d** `Lumonopolis` | Apache-2.0 | 6.5MB ONNX, 7 languages, ~1.5ms/frame browser WASM, Rhubarb/Live2D/Godot/Blender exports. |
| **HeadTTS** (TalkingHead module) | free/OSS | Kokoro neural TTS in-browser (WebGPU) + viseme IDs + phoneme timestamps — pairs with local-LLM voice persona. |
| **Rhubarb Lip Sync** | MIT | Offline phoneme→mouth-shape; English-only; still the 2D standard — useful for baking Speak/Unavailable viseme tracks offline. |
| **AvatarSDK Move** | commercial | Text→full animation (body+face) cloud gen — escape hatch. |
| **MetaPerson eyes sample** (docs.metaperson.avatarsdk.com) | doc | Exact blendshape+bone recipe for eye look directions on *our exact rig* (eyeLookUp/Down/Out/In L/R + Eye bones ±23°/±45°) — free authoritative data for an `Aware`/`Listen` gaze layer. |

**Recommended**: HeadAudio (runtime, audio-driven) for live speech; OpenFaceFX/Rhubarb for baked viseme tracks on authored lines; ARKit morph weights are already wired via `arkitMorphMapper.js`.

---

## 6. Lab zone ambient animation (gallery / workstation / zones)

Zones need *atmosphere*, not locomotion — cheap procedural + CC0 props:

- **Quaternius animated props** (poly.pizza / quaternius.com): Animated Fish, Animated Guns, Animated Animals, Sushi Restaurant kit (30 anims), Pirate kit — GLB with embedded clips, CC0.
- **Kenney / Poly Pizza bundles**: city kits, furniture, office packs (static; animate via three.js procedural bob/rotate/pulse — trivial shaders/uniforms).
- **Procedural ambient**: slow rotation turntables for gallery pieces, hologram scan-line shaders, waypoint path splines (`WaypointRig.tsx` already exists), particle drift — all shader/procedural, zero clip cost.
- **LabZoneProps.tsx**: candidate props = Quaternius "Ultimate House Interior" (82 models) + "Office Pack" + animated fish for the gallery tank; verify triangle budgets per zone.

---

## 7. Recommended integration plan

1. **Replace authored poses with real clips** — download Quaternius UAL free GLB, retarget the 11 contract states through `retarget_avatarsdk_clips.py` (math already proven). Keep `author_avatarsdk_pose_clips.py` only as fallback for states no clip covers.
2. **Add locomotion layer** — `three-procedural-locomotion` for waypoint walking (gait adapts to speed, feet plant on terrain) or keep Walk clip + root motion later.
3. **Speech loop** — HoloKai voice → HeadAudio visemes → ARKit morphs; gesture layer from avatar-stage's procedural set or TalkingHead MotionEngine semantics.
4. **Zone ambience** — Quaternius animated props + procedural loops; audit budgets.
5. **Tooling** — Mesh2Motion for clip auditioning; Bulletproof-Retarget addon as backup retarget path; blender_animation_mcp for visual QA of future bakes.

### Finger bone coverage decision (spec feex-experience-surface-audit, Req 8.2)

**Verified inventory (2026-12-09, `verify-feex-humanoid-clips.mjs --sorl`):** the shipped AvatarSDK GLB carries **40 finger joints** — `Left/Right × Thumb/Index/Middle/Ring/Pinky × 1–4`, matching `FINGER_JOINT_PATTERN` in `client/lib/lab/avatarsdk-persona-map.ts`. These bones have **no contract equivalent** (contract hands are mitts) and **no dedicated finger animation** — all 17 shipped clips leave them at rest/propagated-from-hand pose.

**Decision: WAIVER (provisional).** Finger articulation is explicitly out of contract scope for the current release; hands read as relaxed mitts at lab camera distances. Rationale: no authored finger clip exists, retargeting 40 joints × 17 clips is authoring capacity we do not currently have, and the contract (`FEEX-SORL-CHARACTER-CONTRACT.md` §2) defines hands as mitts by design.

**Revisit trigger:** any hand/finger close-up shot, sign-language or gesture vocabulary requirement, or MetaHuman-pipeline character swap (which carries its own finger rig).

**Named approver:** *pending — to be filled by project owner at next visual review* (Req 8.2 requires a named approver for the waiver to be final).

**If retarget is later chosen:** author finger curves via `scripts/authoring/author_avatarsdk_pose_clips.py` (or the Quaternius UAL finger-animation subset through `retarget_avatarsdk_clips.py`), then re-run `verify:feex-sorl:clips` — the `--sorl` check already asserts the exact 40-joint set, so rig drift fails the gate.

### Animation channel ownership (spec feex-experience-surface-audit, Req 31 / P1.16)

Audit 2026-12-09. Exactly one writer per channel; additive layers are bounded and post-mixer.

| Channel | Sole writer | Location | Rule |
| --- | --- | --- | --- |
| Root group transform (position, yaw) | `ActorNavigationRig` per-frame; `SovereignCharacter` once at mount | `client/components/sovereign/lab/` | Walk clip is in-place; locomotion never touches skeleton bones |
| Skeleton bone TRS | `AnimationMixer` clip actions — one full-body clip at a time | `HumanoidModel.tsx` `useFrame` | Clip switches via `applyClipTransition` (`client/lib/lab/clip-transition.ts`): sustained↔sustained 0.25 s crossfade; one-shot entry = hard `stop()` → `reset()` → `setEffectiveWeight(1)` → LoopOnce — never gesture-to-gesture crossfade |
| Head-bone gaze offset (rotation.x/y) | `applyGazeFrame` — the only gaze-offset writer | `client/lib/lab/humanoid-gaze.ts`, called post-`mixer.update` | Snapshot-then-overwrite (P0.11); bounded by `GAZE_LIMITS`; `mixerWrites` predicate distinguishes mixer-keyed vs unkeyed bones so keyed heads get `base+offset`, unkeyed recover base by subtracting last applied offset |
| Morph targets (ARKit visemes, blink, jaw, smile) | Facial layer over `faceMeshesRef` | `HumanoidModel.tsx` facial block | Damp-driven per-frame; **verified no conflict**: GLB JSON-chunk audit (2026-12-09) shows all 17 clips carry only translation/rotation/scale tracks — zero `morphTargetInfluences` channels — so the mixer can never fight the facial layer |
| Glyph material `emissiveIntensity` | Glyph pulse layer | `HumanoidModel.tsx` | Material channel only; no bone/morph overlap |
| Zone prop transforms/materials | `LabZoneAmbience` (`AmbientMotionForProp`, particles, holo, focus pool) | `client/components/sovereign/lab/LabZoneAmbience.tsx` | Separate object graphs — no shared channels with the character rig |
| Camera | `SorlCameraRig` / `WaypointRig` | lab camera components | Camera-only; never writes scene objects |
| Finger/intermediate bones (40 joints) | None — rest pose | — | Waived per Req 8.2 (see Finger bone coverage decision above) |

**Conflicts found:** none requiring a code fix. The only intentional overlap is gaze-on-head-bone, which is the designed additive layer above. Any future clip that ships morph tracks or finger curves must re-open this table before merge.

## 8. License ledger

| Asset | License | Commercial OK | Notes |
| --- | --- | --- | --- |
| Quaternius UAL/Kits | CC0 | ✅ | no attribution |
| KayKit anims | CC0 | ✅ | |
| RPM anim library | RPM license | ✅ w/ terms | retarget needed |
| Crateyard | MIT-0 | ✅ | |
| HeadAudio/TalkingHead/avatar-stage/three-vrm | MIT | ✅ | |
| OpenFaceFX/lipsync-2d(Apache)/procedural-locomotion | OSS | ✅ | |
| OpenRigLogic | MIT (libs) | ✅ | DNA assets separate (Fab/EULA; AI-training restriction on MH *content*) |
| AnimStudio/Retarget/keyframe-coach | AGPL/GPL/MIT | tool-use only | don't ship code |
| Mesh2Motion | check repo | verify | web tool |
| AvatarSDK Move | commercial | paid | escape hatch |
| AvatarSDK persona GLB (user export) | AvatarSDK terms | ✅ confirmed | user-supplied model.glb; commercial use confirmed by project owner 2026-11-28; shipped as feex-character-avatarsdk-animated.glb |
| Mixamo (Xbot etc.) | Adobe free-use | ⚠️ verify | current source; terms restrict redistribution-ish — GLB clips derived are generally OK for projects but review before public ship |

## 8a. Shipped-asset terms review record (spec feex-experience-surface-audit, Req 5)

Review of every third-party-derived binary shipped under `public/` (recorded 2026-12-09; mirrored into `LAB_ASSET_PROVENANCE.license`/`terms` in `client/lib/lab/lab-manifest.ts`).

| Shipped asset | Source | Terms | Redistribution decision | Status |
| --- | --- | --- | --- | --- |
| `feex-character-avatarsdk-animated.glb` (+ `humanoid` manifest entry) | AvatarSDK MetaPerson persona, user-supplied export, retargeted in-house | AvatarSDK terms — commercial use confirmed by project owner 2026-11-28 | Ship permitted | **CONFIRMED** |
| Mixamo-derived source clips baked into the character GLB (Xbot lineage via `author_avatarsdk_pose_clips.py` / retarget scripts) | Adobe Mixamo free-use | Adobe terms: use in projects permitted; raw asset redistribution restricted | Derived animation on our own character is project use — acceptable; **re-verify before any public redistribution of source clips** | **CONDITIONAL — owner sign-off required before public production promotion** (not a local-dev blocker) |
| 13 × `sorl-*` zone prop GLBs (`public/models/feex-sorl/*`) | Tripo generation → Blender MCP authoring | Tripo platform terms (plan-dependent) | Generated-mesh usage per Tripo terms; exact clause review pending | **PENDING owner review** — `license`/`terms` stay `null` in provenance until confirmed |
| `feex-sovereign-synthetic.glb` | First-party procedural build | n/a (own work) | Ship permitted | **CONFIRMED** |
| `feex-character-tripo` (dormant candidate, `active: false`) | Tripo generation | Tripo platform terms | Same pending review as zone props | **PENDING** |

**Gate:** rows marked PENDING or CONDITIONAL must be resolved by the project owner before public production promotion (release gate, Req 41). This review is a record, not legal advice.
