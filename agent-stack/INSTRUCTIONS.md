# INSTRUCTIONS — build order for an LLM agent

Execute top-to-bottom. Each phase ends with a **verification gate**;
do not proceed past a failing gate — fix or document the blocker first.

Prereqs: Python 3.10+, pip, ~10 GB disk (models), optional NVIDIA GPU.
All clones for reference live in `.agent-mining/` (gitignored); the
dossiers in `research/` are the authoritative distilled contract.

---

## Phase 0 — Workspace

```bash
cd agent-stack
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install --upgrade pip
```

Gate: `python --version` ≥ 3.10.

## Phase 1 — VAD (stage 1)

```bash
pip install "silero-vad[audio]"
python scripts/01_vad.py --wav tests/sample.wav
```

Gate: prints ≥1 speech segment with sane timestamps.
If no sample WAV exists, generate one: `espeak-ng "test" --stdout | ...`
or record 3 s of speech. Models are bundled — no download.

## Phase 2 — STT slot (stage 2)

Pick ONE Wyoming STT satellite (recommended: `wyoming-faster-whisper`):

```bash
pip install wyoming-faster-whisper
# fetch a whisper model once (e.g. tiny/base)
wyoming-faster-whisper --uri tcp://0.0.0.0:10300 --model tiny
```

Gate: send a Wyoming `transcribe` event (see
`snippets/04_wyoming_client.py` pattern) → non-empty transcript.
Document chosen satellite + model in `configs/env`.

## Phase 3 — Brain (stage 3)

Two options — choose explicitly:

- **A. Full HA** (heavy): `pip install homeassistant` (needs Python 3.14),
  enable `assist_pipeline`, add Wyoming config entries for STT/TTS
  (host+port only — Describe/Info handshake is automatic). Contract
  details in `research/home-assistant-core.md`.
- **B. REST shortcut** (recommended): any running HA instance accepts
  `POST /api/conversation/process {"text": ...}` with a bearer token —
  see `snippets/03_conversation_process.py`. Exercises triggers, local
  intents and LLM agents with zero audio deps.
- **C. Custom agent**: small service that calls an LLM API directly;
  Wyoming satellites only care about text in/out.

Gate: text in → text out, latency recorded.

## Phase 4 — TTS (stage 4)

```bash
pip install piper-tts wyoming-piper
python3 -m piper_tts.download_voices nl_BE-rdh-medium --data-dir voices   # CC0 voice
python3 -m wyoming_piper --voice nl_BE-rdh-medium \
    --uri tcp://0.0.0.0:10200 --data-dir voices --download-dir voices
```

Direct (non-Wyoming) check:

```bash
python scripts/04_tts.py --text "pipeline online" \
    --voice voices/nl_BE-rdh-medium.onnx --out out.wav
```

Gate: `out.wav` plays; Wyoming `describe` returns `info` with the voice.

## Phase 5 — End-to-end audio loop

Compose: mic → VAD segments → STT satellite → brain → TTS satellite → speaker.
`scripts/05_pipeline.py` (to be authored from `snippets/`) wires the
Wyoming clients. Gate: speak a phrase, get spoken reply.

## Phase 6 — Vision stages (5–7)

```bash
pip install ultralytics opencv-python        # stage 5 (AGPL — offline only)
pip install paddlepaddle paddleocr paddleclas # stages 6-7
python scripts/05_detect.py --source tests/sample.jpg
python scripts/06_ocr.py --image tests/scan.png
python scripts/07_classify.py --image tests/sample.jpg
```

Gates: JSON outputs with ≥1 plausible result each. For production,
export YOLO to ONNX and serve via onnxruntime (AGPL boundary — see
`research/ultralytics.md`).

## Phase 7 — Stage 8 verdict

HALOps is SM100-only LLM kernels — **skip** unless Blackwell GPU + LLM
decode is in scope. Documented in `STAGES.md` §8.

## Phase 8 — Packaging

- `docker/compose.full.yml` brings up wyoming-piper + STT satellite.
- Record all pins in `configs/requirements.lock`.
- Final report: per-stage status, evidence outputs, license audit.

---

## Rules

- Verify against `research/` dossiers before using any API — versions
  drift (paddleocr 2.x vs 3.x, paddleclas kwargs).
- Wyoming default ports: piper `:10200`, whisper `:10300` — do not collide.
- Keep GPL/AGPL components out of any network-exposed production path.
