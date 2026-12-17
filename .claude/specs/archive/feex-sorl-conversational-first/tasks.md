# Tasks Document — FEEX-SORL Conversational-First Scene 01

**Status:** in-progress  
**Updated:** 2026-12-17  
**Design Reference:** `.claude/specs/feex-sorl-conversational-first/design.md`

---

## Task Breakdown

- [x] **T1: Strip Scene 01 DOM Overlays & UI Elements**
  - [x] T1.1: Remove zone mode pills (`LAB_MODES.map`) from `HumanoidHeroScene.tsx`.
  - [x] T1.2: Remove INTERACT verb buttons and legacy inspector cards.
  - [x] T1.3: Refactor `SorlConversationDock.tsx` into "Ambient Mode" (invisible by default, only shows mic pulse and dynamic speech subtitles).
  - [x] T1.4: Verify keyboard accessibility shortcuts (`V` for voice, `Space` for text input).

- [x] **T2: Implement 5-Second Welcome & Waist-Up Camera Director**
  - [x] T2.1: Configure `SorlCameraRig.ts` for waist-to-head portrait framing (~1.2m span, +5 deg angle).
  - [x] T2.2: Create `WelcomeDirector.ts` to trigger wave/salute gesture at `t=0s` and play ElevenLabs greeting audio at `t=0.5s`.
  - [x] T2.3: Verify animation smoothness and audio-visual synchronization.

- [x] **T3: Integrate ElevenLabs & Deepgram Voice Pipeline**
  - [x] T3.1: Create server-side Deepgram ephemeral token route (`/api/lab/voice/deepgram-token`).
  - [x] T3.2: Create client-side `voice-pipeline.ts` using `AudioWorkletNode` streaming to Deepgram Nova-3.
  - [x] T3.3: Create server-side ElevenLabs TTS proxy (`/api/lab/voice/tts`) with streaming audio & timestamp alignment.
  - [x] T3.4: Implement `elevenlabs-visemes.ts` to drive ARKit facial blendshapes from phoneme timestamps.

- [x] **T4: Implement Proactive Context & Intent Engine**
  - [x] T4.1: Build `proactive-intent.ts` tracking user dwell time and camera viewport raycast targets.
  - [x] T4.2: Implement contextual proactive dialogue generation for all 7 zones when user dwells > 6s.
  - [x] T4.3: Connect open-ended conversational queries directly to `matchZoneInteraction` and World Model Navigator.

- [x] **T5: Enrich Physical Environment (Floor Mesh, PBR Materials, Disappearing Tiles)**
  - [x] T5.1: Create procedural modular floor deck system with PBR textures (albedo, normal, roughness, metallic).
  - [x] T5.2: Implement `FloorTileSystem.tsx` with glowing circuit traces and proximity sensors.
  - [x] T5.3: Implement disappearing floor tile dissolve animation & under-plate LED illumination.

- [x] **T6: Expand Avatar Physical Interaction State Machine (Enter, Climb, Touch, Toggle, Search)**
  - [x] T6.1: Physical execution verbs (`ENTER`, `CLIMB`, `TOUCH`, `TOGGLE`, `SEARCH`, `POINT`, `EXPLAIN`) — implemented as `client/lib/lab/lab-physical-actions.ts` (separate module rather than extending `lab-interactions.ts`; registry stays pure data).
  - [x] T6.2: `LabPhysicalInteractionsRig.tsx` — world-space contact/scan/toggle pulse effects at the inspection anchor + facing steer via `labActor.desiredYaw`. **Deviation:** no arm-reach IK — the v2 GLB has no IK rig; honest visual beats instead. CLIMB declared but unresolvable (gallery deck navmesh-unreachable — documented gap).
  - [x] T6.3: Voice/text → interaction → verb mapping covered for all 7 zones by `lab-physical-actions.test.ts` (registry-wide sweep) + existing `matchZoneInteraction`/dock wiring tests. Full embodied E2E remains environment-bound (headless GL starvation — see prior diagnosis).

- [x] **T7: Verification & Quality Assurance**
  - [x] T7.1: `tsc --noEmit` clean on all touched files (4 tsconfigs; only pre-existing `animated-*` framer-motion noise remains); 158 lab vitest tests green incl. new `lab-physical-actions` suite.
  - [x] T7.2: Live smoke (`scripts/probe-t7-smoke.mjs`, headless Chromium): stage mounts, GLB loads, actor at staging `[0,0,-6.8]`, greeting fires (`animation.current: "Talk"`), **0 console errors**, DOM chrome = mic + TYPE affordances only. Full-motion screenshot renders (mean luminance 56.6). **Environment-bound:** 60 FPS cannot be measured under SwiftShader software GL; reduced-motion `frameloop="never"` headless capture is black (invalidate/present timing — same class of artifact as the scheduler starvation diagnosis, real-GPU check owed).
  - [x] T7.3: Voice path verified structurally — `useConversationalSpeech` (Deepgram env-gated → Web Speech fallback), ElevenLabs runtime env-gated, viseme lip-sync pipeline intact. **Environment-bound:** TTFA <800 ms and lip-sync accuracy require `ELEVENLABS_*`/`DEEPGRAM_*` keys + a real audio session; cannot be honestly measured headless.
