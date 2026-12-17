# Requirements Document — FEEX-SORL Conversational-First Scene 01

**Status:** done  
**Updated:** 2026-12-17

---

## 1. Overview

Transform Scene 01 (Humanoid Hero / FEEX-SORL Laboratory) into a minimalist, immersive, conversational-first 3D environment. Remove all HUD pills, buttons, and overlay texts. The scene shall consist exclusively of the 3D humanoid avatar and the interactive seven-zone laboratory environment, interacted with purely via voice and natural language chat, featuring proactive agent greetings, environment enrichment (floor mesh, PBR materials, disappearing tiles), and high-fidelity lip-sync / facial expressions.

---

## 2. User Requirements (Directives)

1. **REMOVE ALL PILLS, BUTTONS, TEXTS. THE SCENE SHOULD JUST BE THE HUMANOID AND LAB ZONES VISIBLE.**
2. **REMAINS SCENE 1** (retains position as Scene 01 in the cinematic scroll sequence).
3. **Proactively speak unprompted** — the avatar must anticipate user needs and speak contextually without waiting for explicit commands.
4. **ADD FLOOR MESH, PROPS, MATERIALS, TEXTURES (DISAPPEARING FLOOR TILE)** — enriched physical environment with walkable disappearing floor tile mechanics.
5. **THE AVATAR NEEDS TO BE ABLE TO INTERACT WITH ALL THE LAB ZONES (ENTER, CLIMB, TOUCH, TURN ON/OFF, SEARCH, ETC.)**.
6. **VOICE INTEGRATION STACK (ELEVENLABS, DEEPGRAM)** — server-side streaming ASR (Deepgram Nova-3) and expressive TTS (ElevenLabs).
7. **CLOSE UP AT FIRST GLANCE FROM WAIST TO HEAD** — camera framing ensures the avatar's face and mouth movements are clearly visible during interactions.
8. **FIRST 5 SEC OF USER ACCESS: AUTOMATIC GREETING (WAVING OR SALUTE) AND INTRODUCTION TO FEEXSYSTEMS**.

---

## 3. EARS Functional Requirements

### REQ-001: Pure Visual Minimalism

- **WHEN** Scene 01 is rendered, the system **SHALL** display only the 3D stage (`HumanoidStage`), the 3D laboratory environment (`LabSceneHost`), props, and the avatar.
- **WHEN** Scene 01 is rendered, the system **SHALL NOT** display any DOM buttons, zone selection pills, INTERACT verb buttons, static text overlays, card scrims, or HUD indicators.

### REQ-002: Proactive Conversational Engine

- **WHEN** the user enters Scene 01 or pauses for more than 4 seconds without speaking, the avatar **SHALL** proactively generate contextual conversation prompts or observations based on the active zone or camera view.
- **WHEN** the avatar is idle, the system **SHALL** transition the avatar state to `listening` or `observing` with subtle idle gestures.

### REQ-003: Automatic 5-Second Welcome Sequence

- **WHEN** the user first lands on Scene 01 within the first 5 seconds, the avatar **SHALL** automatically execute a greeting gesture (waving or salute via dedicated GLB animation clip) and speak a welcoming introduction to FEEXSYSTEMS.

### REQ-004: Waist-to-Head Camera Framing

- **WHEN** Scene 01 initializes or the user focuses on the avatar, the camera rig (`SorlCameraRig`) **SHALL** frame the avatar from the waist up to the head, ensuring facial geometry, eyes, and mouth morph targets are prominent.

### REQ-005: Physical Floor & Disappearing Tile System

- **WHEN** the avatar navigates across the laboratory floor, the floor **SHALL** consist of modular industrial deck plates with PBR textures (albedo, normal, roughness, metallic).
- **WHEN** the avatar steps onto a designated floor tile, the tile **SHALL** trigger a disappearing floor tile animation (e.g. holographic dissolve or mechanical drop) before seamlessly refilling or resetting.

### REQ-006: Full Zone Physical Interaction

- **WHEN** the user issues a voice or chat command targeting a lab zone (e.g. "turn on the command console", "search the bio-research samples", "climb the gallery ladder"), the avatar **SHALL** navigate to the zone, approach the target object, and execute physical animations (reach, touch, toggle switch, inspect scanner).

### REQ-007: ElevenLabs & Deepgram Voice Pipeline

- **WHEN** voice input is captured, the system **SHALL** stream audio to Deepgram Nova-3 for low-latency streaming transcription.
- **WHEN** the avatar generates a response, the system **SHALL** stream text to ElevenLabs for natural neural speech synthesis with phoneme/viseme timestamps to drive ARKit blendshape lip-sync.

---

## 4. Non-Functional Requirements

- **NFR-001 (Performance)**: The scene must sustain 60 FPS on mid-range hardware (draw calls ≤ 180, polygon count optimized).
- **NFR-002 (Accessibility)**: Even without visual buttons, keyboard shortcut `V` toggles voice listening, `Space` focuses chat input, and `Escape` silences speech.
- **NFR-003 (Reliability)**: Graceful fallback to Web Speech API if ElevenLabs/Deepgram credentials are unavailable or network fails.
- **NFR-004 (Latency)**: Time-to-first-audio (TTFA) for voice responses must be < 800ms.
