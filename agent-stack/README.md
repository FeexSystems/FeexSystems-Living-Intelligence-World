# agent-stack — Local Voice + Vision Agent Pipeline

A self-contained, local-first pipeline distilled from nine open-source
repositories. Designed to be executed stage-by-stage by an LLM agent:
each stage has an explicit contract, runnable scripts, and copy-paste
snippets verified against the upstream source.

## Pipeline overview

```
┌─────────────────────────────────────────────────────────────────┐
│ AUDIO IN                     BRAIN                    AUDIO OUT │
│                                                                 │
│  mic / wav ──► [1] VAD ──► [2] STT ──► [3] LLM/Intent ──► [4] TTS│
│  silero-vad    wyoming      (whisper   Home Assistant    piper   │
│                satellite    slot)    assist pipeline   1-GPL     │
│                                     or custom agent            │
│                                                                 │
│  camera ──► [5] Detect ──► [6] OCR ──► [7] Classify ──► [8] Ops  │
│            ultralytics   PaddleOCR  PaddleClas    HALOps        │
└─────────────────────────────────────────────────────────────────┘
```

All stages communicate over localhost. Wyoming-protocol services speak
the same TCP event protocol Home Assistant uses, so the stack can run
standalone OR be adopted by a real Home Assistant instance unchanged.

## Repository → stage map

| Repo | Stage | Role | License |
| ------ | ------- | ------ | --------- |
| snakers4/silero-vad | 1 | Voice activity detection | MIT |
| OHF-Voice/piper1-gpl | 4 | Neural TTS voices | GPL-3.0 ⚠ |
| OHF-Voice/wyoming-piper | 4 | Wyoming wrapper for piper | MIT |
| home-assistant/core | 3 | Assist pipeline, intent, conversation | Apache-2.0 |
| home-assistant/frontend | 3 | Voice UI client (optional) | Apache-2.0 |
| ultralytics/ultralytics | 5 | YOLO object detection | AGPL-3.0 ⚠ |
| PaddlePaddle/PaddleOCR | 6 | Text detection + recognition | Apache-2.0 |
| PaddlePaddle/PaddleClas | 7 | Image classification | Apache-2.0 |
| PaddlePaddle/HALOps | 8 | SM100-only LLM CUDA kernels (not vision) | Apache-2.0 |

⚠ = license has copyleft obligations; see `research/` notes before
redistributing derived work.

## Directory layout

```
agent-stack/
├── README.md            ← this file
├── STAGES.md            ← per-stage contracts, order, failure modes
├── INSTRUCTIONS.md      ← step-by-step build/run order for an LLM agent
├── research/            ← mined dossiers per upstream repo (9 files)
├── scripts/             ← runnable stage scripts (python/bash)
├── snippets/            ← canonical copy-paste code per stage
├── configs/             ← yaml/env/docker service definitions
├── docker/              ← compose files per stage and full stack
└── tests/               ← smoke checks per stage
```

## Quick start (target)

```bash
cd agent-stack
cp configs/env.example .env          # fill model paths / ports
# Stage 1 — VAD
python scripts/01_vad.py --wav tests/sample.wav
# Stage 4 — TTS via wyoming-piper (needs piper binary + voice model)
python scripts/04_tts.py --text "hello" --voice en_US-hifi_tts_92-medium --out out.wav
# Full stack
docker compose -f docker/compose.full.yml up
```

## What this is NOT

- Not a fork of any upstream repo — distilled patterns + glue only.
- STT is a deliberate slot: no STT repo was provided; Home Assistant's
  pipeline accepts any Wyoming STT satellite (faster-whisper,
  openai-whisper, deepgram). See `STAGES.md` stage 2.
- Not affiliated with Home Assistant, PaddlePaddle, Ultralytics, or OHF-Voice.
