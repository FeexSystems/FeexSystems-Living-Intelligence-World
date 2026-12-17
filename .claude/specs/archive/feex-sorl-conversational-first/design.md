# Design Document — FEEX-SORL Conversational-First Scene 01

**Status:** done  
**Updated:** 2026-12-17  
**Requirements Reference:** `.claude/specs/feex-sorl-conversational-first/requirements.md`

---

## 1. Architecture Overview

The Conversational-First Scene 01 architecture decouples the visual presentation layer from the interaction layer:

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│                        React DOM (Minimal / No Buttons)                     │
│  - Invisible Floating Chat / Voice Console Overlay (Auto-dismissing toasts) │
│  - Microphone Pulse Indicator (only when actively listening)                │
└───────────────────────────────────┬─────────────────────────────────────────┘
                                    │
┌───────────────────────────────────▼─────────────────────────────────────────┐
│                     Conversational Intent & Proactive Engine                │
│  - IntentClassifier (Zone, ActionVerb, TargetObject)                        │
│  - ProactiveContextEngine (Scene dwell timer, camera viewport entity focus) │
│  - WelcomeDirector (0s - 5s greeting gesture & intro audio sequence)        │
└───────────────────┬─────────────────────────────────┬───────────────────────┘
                    │                                 │
┌───────────────────▼─────────────────┐   ┌───────────▼───────────────────────┐
│   Voice Services Gateway (Server)   │   │       Avatar & World Runtime      │
│  - Deepgram Nova-3 WebSocket (ASR)  │   │  - SovereignCharacter (Rigged GLB)│
│  - ElevenLabs Streaming TTS (STT)   │   │  - ActorNavigationRig (Navmesh)   │
│  - World Model Navigator Grounding  │   │  - LabPhysicalInteractionsRig     │
└─────────────────────────────────────┘   │  - FloorTileSystem (Hologrid)     │
                                          └───────────────────────────────────┘
```

---

## 2. Component Specifications

### 2.1. Minimalist DOM Presentation Layer (`HumanoidHeroScene.tsx`)

- **Strip all static overlays**: Remove zone mode pills (`LAB_MODES.map`), INTERACT item buttons, inspector cards (`World Inspector`), status readouts (`STATE_LABELS`), and decorative scrims.
- **Retain `SorlConversationDock` in "Ambient Mode"**: Refactor `SorlConversationDock` so it defaults to an invisible state. It renders only:
  - A minimal glowing microphone / waveform pulse when Deepgram is actively listening.
  - A subtle text caption bubble at the bottom-center ONLY when the avatar is speaking or when the user has explicitly focused the text input (via keyboard shortcut or click on the avatar).
  - No buttons, no headers, no borders.

### 2.2. Proactive Context & Intent Engine (`client/lib/lab/proactive-intent.ts`)

- **Dwell Timer**: Tracks time since last user voice/chat input or pointer movement.
- **Viewport Entity Raycast**: Uses Three.js raycasting from camera center to detect which lab zone or equipment the camera is currently framing.
- **Proactive Prompts**:
  - If user dwells for > 6s looking at `command-centre`: SORL proactively speaks: *"I see you are observing the Sovereign Command Centre. Would you like me to power up the telemetry feeds or run a system diagnostic?"*
  - If user dwells for > 6s looking at `robotics-sim`: SORL proactively speaks: *"The robotics arm is idle. I can run a kinematics calibration or simulate a payload pick-and-place if you wish."*
- **Clarification Handling**: If voice input is ambiguous, SORL asks a short conversational clarifying question.

### 2.3. Voice Integration Stack (ElevenLabs + Deepgram)

- **Client Audio Pipeline (`client/lib/lab/voice-pipeline.ts`)**:
  - Captures microphone audio via `AudioWorkletNode` (16kHz PCM mono).
  - Streams PCM chunks to `/api/lab/voice/deepgram-token` to obtain temporary ephemeral tokens.
  - Opens WebSocket to Deepgram (`wss://api.deepgram.com/v1/listen`) for real-time streaming transcription with endpointing.
- **Server TTS Proxy (`server/routes/lab-voice.ts`)**:
  - Receives text responses from SORL Navigator.
  - Calls ElevenLabs streaming TTS API (`/v1/text-to-speech/{voice_id}/stream`) using `eleven_multilingual_v2` model.
  - Returns audio stream + word/phoneme alignment timestamps.
- **Viseme Synchronization (`client/lib/lab/elevenlabs-visemes.ts`)**:
  - Maps ElevenLabs character timestamps directly to ARKit / MetaHuman blendshape coefficients (`viseme_aa`, `viseme_E`, `viseme_O`, `jawOpen`, `mouthSmile`).

### 2.4. 5-Second Welcome & Waist-Up Camera Director (`SorlCameraRig.ts` & `WelcomeDirector.ts`)

- **Camera Framing**:
  - Default camera distance and FOV tuned so the frame captures from the avatar's waist to the top of the head (~1.2m vertical span).
  - Slight low-angle (+5 degrees) to convey authority and presence.
- **Welcome Sequence (0s to 5s)**:
  - `t=0.0s`: Avatar transitions to `welcome` state, raises right arm in a wave/salute.
  - `t=0.5s`: ElevenLabs speaks: *"Greetings. I am SORL, your synthetic engineering intelligence. Welcome to the FEEXSYSTEMS Living World."*
  - `t=4.5s`: Arm lowers smoothly back to idle rest pose.

### 2.5. Enriched Physical Environment & Disappearing Floor Tiles (`FloorTileSystem.tsx`)

- **Modular Deck Geometry**:
  - Procedural grid of 2m x 2m industrial floor plates with PBR materials:
    - Brushed dark gunmetal base with subtle anti-slip tread normal map.
    - Glowing cyan emissive circuit traces along plate seams.
- **Disappearing Tile Mechanics**:
  - Each floor plate has a proximity sensor bounding box.
  - When the avatar's feet enter a plate boundary:
    1. Plate emits an audio click / hum.
    2. Plate surface holographically dissolves (opacity fades from 1.0 to 0.0 over 400ms with hexagonal shader dissolve).
    3. Under-plate LED matrix illuminates brightly.
    4. Plate materializes back to solid with a soft rising glow over 600ms once the avatar steps off.

### 2.6. Full Zone Physical Interaction State Machine (`LabPhysicalInteractionsRig.tsx`)

- Extends `LabInteraction` contracts with physical execution verbs:
  - `ENTER`: Avatar walks through zone door/airlock and steps onto zone platform.
  - `CLIMB`: Avatar IK adjusts legs and moves up stairs/ladders (e.g., Observation Gallery deck).
  - `TOUCH / INSPECT`: Avatar extends dominant arm towards target equipment, head tracks target, and triggers holographic UI overlay on equipment.
  - `TOGGLE / ACTIVATE`: Avatar reaches out and presses physical buttons, switches, or levers on consoles.
  - `SEARCH / SCAN`: Avatar pulls out handheld scanner tool and sweeps it across surfaces/samples.

---

## 3. Data Contracts & Interfaces

### 3.1. Voice Session Event Schema

```typescript
export interface VoiceSessionEvent {
  type: "transcript.partial" | "transcript.final" | "tts.start" | "tts.chunk" | "tts.end";
  sessionId: string;
  timestamp: number;
  text?: string;
  audioChunk?: ArrayBuffer;
  visemes?: Array<{ time: number; viseme: string; weight: number }>;
}
```

### 3.2. Physical Interaction Action Contract

```typescript
export interface PhysicalInteractionAction {
  actionId: string;
  zoneId: LabZoneId;
  targetAssetId: string;
  verb: "ENTER" | "CLIMB" | "TOUCH" | "TOGGLE" | "SEARCH" | "EXPLAIN";
  approachOffset: [number, number, number];
  animationClip: string;
  durationMs: number;
  soundEffect?: string;
}
```
