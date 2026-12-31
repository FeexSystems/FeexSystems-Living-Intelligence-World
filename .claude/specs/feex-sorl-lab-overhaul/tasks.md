# FEEX-SORL Lab Visual Overhaul & Interactive Operation — Tasks

**Status:** done
**Updated:** 2026-12-31

## Phase L1 — Lab Materials/Colors, Architectural Lighting & Floor Rebuild

- [x] L1.1 Hide studio floor ring/disc meshes when `inLab === true` in `client/landing/components/humanoid/HumanoidLighting.tsx`
- [x] L1.2 Upgrade `client/lib/lab/floor-textures.ts` to deterministic seeded 512px 5-map PBR + `createLedMatrixTexture()`
- [x] L1.3 Rebuild `client/components/sovereign/lab/FloorTileSystem.tsx` (flush `y = 0`, zone demarcation, instanced `aDissolve`, hexagonal SDF dissolve `onBeforeCompile` shader, LED dot-matrix under-bed, proper disposal)
- [x] L1.4 Create `client/lib/lab/lab-material-remediation.ts` and wire into `client/components/sovereign/lab/LabEnvAssets.tsx` with unmount disposal
- [x] L1.5 Raise IBL `environmentIntensity` and tune Bloom in `client/components/sovereign/lab/LabAtmosphere.tsx`
- [x] L1.6 Create `client/components/sovereign/lab/LabZoneLighting.tsx` and mount inside `client/components/sovereign/lab/LabSceneHost.tsx`
- [x] L1.7 Add unit tests (`floor-textures.test.ts`, `lab-material-remediation.test.ts`, update `LabSceneHost.test.tsx`)
- [x] L1.8 Verify local gates (`eslint`, `typecheck`, targeted Vitest, `verify:feex-sorl:invariants`, `build`), live Chrome check (`0` console/WebGL/shader/network errors, all shells/corridors + 6 props + zero `Bandy_TeleRead` leak + no studio disc + flush `y = 0` floor verified; `lamp-cluster` emissive scoped to bulbs via unit test + build — post-fix Chrome re-check timed out on remote-debugging dialog), update `CHANGELOG.md`, open PR #201

## Phase L2 — Avatar-to-Equipment Interactive Operation

- [x] L2.1 Map `Operate` clip (`helping_out`) in `avatarsdk-v2-clips.ts` and fix clip-clobbering between `SorlConversationDock` and `HumanoidModel`
- [x] L2.2 Replace retired Tripo anchors with live `LAB_ENV_ASSETS` prop interaction anchors (`client/lib/lab/lab-equipment.ts`, `lab-interactions.ts`, `ai-operate-holo`, `bay-operate-lamp`)
- [x] L2.3 Implement post-mixer 2-bone arm IK solver (`client/lib/lab/arm-ik.ts`) on the 80-joint AvatarSDK v2 skeleton
- [x] L2.4 Implement stateful `LabEquipmentController` (`client/components/sovereign/lab/LabEquipmentController.tsx`) animating hologram/rack/door/lamp/cabinet props
- [x] L2.5 Polish follow-ups spotted in L1 live Chrome audit: tone down `LabZoneSet.tsx` `OctahedronGeometry` hotspot beacons to translucent cyan elevated to `y = 2.05`, and add `polygonOffset` on non-trim shell/corridor walls in `lab-material-remediation.ts`
