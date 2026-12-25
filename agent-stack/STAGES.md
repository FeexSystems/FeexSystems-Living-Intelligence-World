# STAGES — per-stage contracts

Each stage is independently runnable and produces a documented artifact.
An LLM agent should execute them **in order**, verifying each stage's
smoke test before moving on. Contracts below are mined from upstream
source — see `research/<repo>.md` for file:line evidence.

---

## Stage 1 — Voice Activity Detection (silero-vad, MIT)

**In:** PCM audio (8/16 kHz; 48 kHz is decimated with warning).
**Out:** speech segment list `[{start, end}]` in seconds.

- Model: bundled `silero_vad.jit` / `.onnx` — no download.
- Streaming: stateful — 512 samples @16 kHz (32 ms) per call;
  `reset_states()` between utterances.
- Endpointing knobs: `threshold=0.5`, `neg_threshold=threshold-0.15`,
  `min_speech_duration_ms=250`, `min_silence_duration_ms=100`,
  `speech_pad_ms=30`.
- For multi-stream servers prefer `load_silero_vad(onnx=True, sequence=True)`
  (batched ONNX, GIL-friendly).

**Script:** `scripts/01_vad.py` · **Snippet:** `snippets/01_vad_stream.py`

---

## Stage 2 — Speech-to-Text (STT) — SLOT, not provided

No STT repo was in the mining set. Home Assistant's pipeline expects a
**Wyoming STT satellite**; drop-in options:

| Satellite | Notes |
| --- | --- |
| `wyoming-faster-whisper` | local, CPU-friendly, recommended default |
| `wyoming-whisper` / `wyoming-whisper-cpp` | whisper.cpp backend |
| `wyoming-deepgram` / `wyoming-openai` | cloud STT |

Contract: Wyoming TCP (`tcp://host:port`, conventionally `:10300`),
events `describe`/`transcribe` → `transcript`. Same protocol as stage 4,
so one client library serves both directions.

**Action for agent:** pick one satellite, install, point HA or custom
pipeline at it. See `research/home-assistant-core.md` for how core wires
STT→intent→TTS.

---

## Stage 3 — Brain / Intent (home-assistant/core, Apache-2.0)

**In:** text (from STT or typed). **Out:** reply text (+ optional actions).

Verified contracts (see `research/home-assistant-core.md`):

- **REST shortcut:** `POST /api/conversation/process {"text": ...}` →
  `ConversationResult` with `response.speech.plain`. Zero audio deps —
  best entry point for an agent. (`conversation/http.py:240-273`)
- **Full voice turn:** WS `assist_pipeline/run` subscription with
  stages `wake_word → stt → intent → tts`; binary PCM frames =
  s16le/16 kHz/mono prefixed by `stt_binary_handler_id` from
  `run-start.runner_data`. Events are kebab-case (`stt-end`,
  `intent-progress`, `tts-end`, `run-end`).
- **Intent order:** sentence triggers → local hassil intents
  (if `prefer_local_intents`) → conversation agent (built-in,
  `openai_conversation`, or a `conversation.*` pseudo-pipeline).
- **No STT/TTS failover** — one engine pinned per stage per pipeline.
- Pipelines are storage entities (UI/CRUD via `assist_pipeline/pipeline/*`),
  not YAML.

**Frontend (optional):** `home-assistant/frontend` Assist dialog is a
pure WS client — skip unless building a HA-style UI.

**Script:** `scripts/03_pipeline.sh` ·
**Snippet:** `snippets/03_conversation_process.py`

---

## Stage 4 — Text-to-Speech (piper1-gpl + wyoming-piper)

**In:** text. **Out:** 16-bit PCM WAV (mono; rate from voice config).

- Engine `piper-tts` (GPL-3.0 ⚠): `PiperVoice.load()` +
  `synthesize_wav()`; CLI `python3 -m piper_tts`.
- Serving: `wyoming-piper` (MIT wrapper) exposes Wyoming `synthesize`
  events on `tcp://0.0.0.0:10200` — HA add-on compatible.
- Voices: HF `rhasspy/piper-voices`; **check each voice's MODEL_CARD** —
  `en_US-lessac-medium` is research-only; permissive bases:
  `nl_BE-rdh-medium` (CC0), `en_US-hifi_tts_92-medium` (CC BY 4.0).
- Synthesis knobs: `length_scale`, `noise_scale`, `noise_w_scale`,
  `sentence_silence`, `volume` — none range-validated.

**Script:** `scripts/04_tts.py` · **Snippet:** `snippets/04_wyoming_client.py`

---

## Stage 5 — Object Detection (ultralytics, AGPL-3.0 ⚠)

**In:** image/video/stream. **Out:** `[x1,y1,x2,y2,conf,cls]` per frame.

- `YOLO("yolo26n.pt").predict(...)` auto-downloads weights from GitHub
  assets; `stream=True` for video (generator — don't index).
- Export path for AGPL-safe serving: `model.export(format="onnx")` →
  serve via `onnxruntime` (no `ultralytics` import in prod path).
- Also covers YOLO-OCR / YOLOE open-vocab if needed.

**Script:** `scripts/05_detect.py` · **Snippet:** `snippets/05_onnx_infer.py`

---

## Stage 6 — OCR (PaddleOCR 3.x, Apache-2.0)

**In:** image/PDF(single file)/URL/dir. **Out:** parallel arrays
`rec_texts`/`rec_scores`/`rec_polys` — NOT 2.x triples.

- 3.x is PaddleX-backed: `PaddleOCR(use_doc_orientation_classify=False,
  use_doc_unwarping=False, use_textline_orientation=False, device=,
  engine=)`; default PP-OCRv6 medium det+rec (use `ocr_version=` or
  `lang=` to pick pairs; v6 langs are a subset).
- Device flag is `device="gpu"` — `use_gpu` is NOT a valid kwarg.
- Engines: `paddle_static` (default), `onnxruntime`, `transformers`.
- First run auto-downloads inference packages from Baidu BOS.

**Script:** `scripts/06_ocr.py` · **Snippet:** `snippets/08_document_pipeline.py`

---

## Stage 7 — Image Classification (PaddleClas 2.6, Apache-2.0)

**In:** image path/dir/URL or RGB ndarray. **Out:** generator of
per-batch dicts `{class_ids, scores, label_names, filename}`.

- `PaddleClas(model_name=...)` — EXACT registry names:
  `PPLCNet_x1_0` (PP-LCNet), `ResNet50`, or PULC gates
  (`language_classification`, `text_image_orientation`,
  `person_exists`, ...). Auto-downloads `*_infer.tar` to `~/.paddleclas/`.
- `predict()` is a generator — must iterate/`next()`.
- `use_gpu` defaults True (falls back to CPU with warning); MKLDNN is
  the CPU lever for PPLCNet.
- np.ndarray input must be RGB; ViT/384 models need
  `resize_short=384, crop_size=384`.

**Script:** `scripts/07_classify.py`

---

## Stage 8 — Heterogeneous Ops (HALOps, Apache-2.0)

**Reality check:** HALOps is NOT a vision/serving framework — it is a
PyTorch CUDA kernel library for **LLM inference on NVIDIA SM100
(Blackwell) only** (GQA paged attention, FP8/FP4 GEMM, MoE kernels).
It has no model loading, serving, or deployment configs.

**Verdict:** unusable on ≤H100 hardware and irrelevant to the vision
stages. Keep as a documented finding; the correct "ops" layer for this
stack is plain ONNX Runtime / TensorRT serving of exported artifacts.
If a Blackwell GPU + LLM decode stage ever appears, revisit
`research/halops.md`.

---

## Cross-cutting rules for the executing agent

1. Verify each stage's smoke test before composing.
2. Licenses: MIT/Apache stages are free; piper engine GPL-3.0 and
   ultralytics AGPL-3.0 constrain redistribution — see README warnings.
3. Wyoming is the interop glue: STT (stage 2), LLM bridge (stage 3),
   TTS (stage 4) all speak it. One client lib covers all.
4. Never expose provider/cloud credentials to browser clients — same
   rule as the host repo's lab-voice proxy.
5. Record per-stage evidence (command + output) in `tests/` results.
