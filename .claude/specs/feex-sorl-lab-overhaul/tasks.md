# FEEX-SORL Lab Visual Overhaul & Interactive Operation — Tasks

**Status:** in-progress
**Updated:** 2026-12-31

## Phase L1 — Lab Materials/Colors, Architectural Lighting & Floor Rebuild

- [x] L1.1 Hide studio floor ring/disc meshes when `inLab === true` in `client/landing/components/humanoid/HumanoidLighting.tsx`
- [x] L1.2 Upgrade `client/lib/lab/floor-textures.ts` to deterministic seeded 512px 5-map PBR + `createLedMatrixTexture()`
- [x] L1.3 Rebuild `client/components/sovereign/lab/FloorTileSystem.tsx` (flush `y = 0`, zone demarcation, instanced `aDissolve`, hexagonal SDF dissolve `onBeforeCompile` shader, LED dot-matrix under-bed, proper disposal)
- [x] L1.4 Create `client/lib/lab/lab-material-remediation.ts` and wire into `client/components/sovereign/lab/LabEnvAssets.tsx` with unmount disposal
- [x] L1.5 Raise IBL `environmentIntensity` and tune Bloom in `client/components/sovereign/lab/LabAtmosphere.tsx`
- [x] L1.6 Create `client/components/sovereign/lab/LabZoneLighting.tsx` and mount inside `client/components/sovereign/lab/LabSceneHost.tsx`
- [x] L1.7 Add unit tests (`floor-textures.test.ts`, `lab-material-remediation.test.ts`, update `LabSceneHost.test.tsx`)
- [ ] L1.8 Verify local gates (`eslint`, `typecheck`, targeted Vitest, `verify:feex-sorl:invariants`, `build` — DONE), live Chrome check (blocked on Chrome remote-debugging Allow dialog), update `CHANGELOG.md`, open PR

## Phase L2 — Avatar-to-Equipment Interactive Operation (Follow-Up PR)

- [ ] L2.1 Map `Operate` clip in `avatarsdk-v2-clips.ts` and fix clip-clobbering between `SorlConversationDock` and `HumanoidModel`
- [ ] L2.2 Replace retired Tripo anchors with live `LAB_ENV_ASSETS` prop interaction anchors
- [ ] L2.3 Implement post-mixer 2-bone arm IK solver on the 80-joint AvatarSDK v2 skeleton
- [ ] L2.4 Implement stateful `LabEquipmentController` animating hologram/rack/door/lamp props
