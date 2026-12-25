# silero-vad — research dossier

Repo: https://github.com/snakers4/silero-vad (shallow clone at `.agent-mining/silero-vad`, package version `6.3` per `pyproject.toml`).

## License

**MIT** (`LICENSE`, "Copyright (c) 2020-present Silero Team"). Fully permissive — safe to embed in any pipeline, including commercial. Model weights (`silero_vad.jit`, `silero_vad.onnx`, `silero_vad_16k*.onnx`) ship inside the package under `src/silero_vad/data/` under the same repo license.

## What it is / role in a voice pipeline

Silero VAD is a **voice activity detector**: given an audio stream it outputs a per-frame speech probability (one probability per ~32 ms window), plus post-processing state machines that turn probabilities into speech/non-speech segment timestamps. It is the standard "is anyone talking?" gate in a voice pipeline — it decides when to feed audio to ASR (e.g. whisper.cpp, faster-whisper, wyoming-whisper) and when to trigger barge-in / endpointing. It does NOT transcribe; it only segments speech.

## Architecture

- Package `silero_vad` under `src/silero_vad/`:
  - `model.py:6` — `load_silero_vad(onnx=False, opset_version=16, sequence=False, sampling_rate=16000, max_frames=512)` selects a bundled model file from `silero_vad.data` and returns either a torch JIT model, an `OnnxWrapper`, or a `SileroVADSequence`.
  - `utils_vad.py:62` — `OnnxWrapper`: onnxruntime session wrapper. Holds recurrent state `_state` (shape `(2, batch, 128)`) and 64-sample context (`reset_states` at line 103). `__call__` (line 109) requires **exactly 512 samples @ 16 kHz or 256 @ 8 kHz** per call and maintains state across calls.
  - `utils_vad.py:280` — `get_speech_timestamps(...)`: chunks a full audio tensor into windows, calls the model per window, then delegates to `get_speech_timestamps_from_probs` (line 421) which is a pure-Python state machine over the probability list implementing threshold/neg_threshold hysteresis, min speech/silence durations, max-speech splitting at silence, and padding.
  - `sequence_vad.py` — `SileroVADSequence`: batched ONNX front-end (from PR #784). Runs up to `max_frames` frames (default 512 ≈ 16.4 s) in ONE onnxruntime call per block instead of one call per 32 ms frame — "bit-exact" probabilities but ~all time spent in GIL-releasing ONNX kernels. Torch-free (numpy + onnxruntime only). This is the right choice for multi-threaded servers.
  - `tinygrad_model.py` — experimental tinygrad port (ignore unless needed).
- Model files bundled in `src/silero_vad/data/`: `silero_vad.jit` (default), `silero_vad.onnx` (opset 16), `silero_vad_16k_op15.onnx`, `silero_vad_16k_sequence.onnx` (sequence variant). The 16k models support **only** 16000 Hz; the default model supports 8000 and 16000 Hz.

Data flow (streaming): audio frames → `model(chunk, sr)` → float prob → caller accumulates probs → `get_speech_timestamps_from_probs` → `[{'start': int, 'end': int}]` in samples (or seconds with `return_seconds=True`).

## Integration contract

Python API (`from silero_vad import load_silero_vad, get_speech_timestamps, read_audio`).

Streaming (real-time VAD) pattern — the model is **stateful**: call it once per fixed window and reuse the same model object; `reset_states()` between utterances/streams. Example from `examples/microphone_and_webRTC_integration/microphone_and_webRTC_integration.py` uses the older `utils_vad` tuple API via `torch.hub`; the modern equivalent:

```python
import torch
from silero_vad import load_silero_vad

model = load_silero_vad()          # or load_silero_vad(onnx=True) / sequence=True
# per 512-sample (32 ms @16k) chunk of a 1-D float32 torch.Tensor:
prob = model(chunk, 16000).item()  # state carried automatically
```

Offline whole-file segmentation: `get_speech_timestamps(wav_tensor, model, return_seconds=True, ...)`.

## Configuration

`load_silero_vad`: `onnx` (use .onnx vs .jit), `opset_version` ∈ {15,16}, `sequence` (use `silero_vad_16k_sequence.onnx`), `sampling_rate`, `max_frames`.

`get_speech_timestamps` knobs (defaults from `utils_vad.py:280-296`):
- `threshold=0.5` — prob above which = speech.
- `neg_threshold=None` → `threshold - 0.15` — prob below which ends speech when triggered (hysteresis).
- `min_speech_duration_ms=250`, `min_silence_duration_ms=100`, `speech_pad_ms=30`, `max_speech_duration_s=inf`, `min_silence_at_max_speech=98`, `use_max_poss_sil_at_max_speech=True`, `return_seconds=False`, `time_resolution=1`, `progress_tracking_callback`, `visualize_probs`.
- `window_size_samples` is **deprecated / does nothing** — window is hard-coded 512 @16k, 256 @8k (`utils_vad.py:381`).

## Code snippets

1. Canonical offline usage (`README.md:80-87`):
```python
from silero_vad import load_silero_vad, read_audio, get_speech_timestamps
model = load_silero_vad()
wav = read_audio('path_to_audio_file')
speech_timestamps = get_speech_timestamps(wav, model, return_seconds=True)
```

2. torch.hub alternative (`README.md:89-101`):
```python
import torch
torch.set_num_threads(1)
model, utils = torch.hub.load(repo_or_dir='snakers4/silero-vad', model='silero_vad')
(get_speech_timestamps, _, read_audio, _, _) = utils
```

3. Streaming ring-buffer VAD (`examples/microphone_and_webRTC_integration/microphone_and_webRTC_integration.py`, ~lines 88-110): per 512-sample frame `is_speech = self.vad.is_speech(frame, self.sample_rate)` and counts voiced/unvoiced frames in a ring buffer to decide utterance boundaries.

4. ONNX batch/sequence usage (`examples/onnx_sequence/run.py` + `src/silero_vad/sequence_vad.py:6-16` docstring): `load_silero_vad(onnx=True, sequence=True)` then feed the whole file once — probabilities are bit-exact vs streaming but in a few ONNX calls.

5. Custom probability post-processing (`utils_vad.py:421`): feed your own per-frame `speech_probs` list into `get_speech_timestamps_from_probs` to implement custom streaming endpointing without re-running the model.

## Gotchas

- **Chunk size is rigid**: 512 samples @16kHz, 256 @8kHz per call; anything else raises `ValueError` (`utils_vad.py:114-115`). Too-short chunks also rejected (`sr/x.shape[1] > 31.25`, line 98). For whole files, use `get_speech_timestamps` — it pads the tail.
- **Statefulness**: `OnnxWrapper`/JIT model carry LSTM state + context; call `model.reset_states()` between independent utterances/streams or probabilities bleed across boundaries. `OnnxWrapper` auto-resets if sr or batch size changes (`utils_vad.py:120-125`).
- Sample rates: only 8000/16000 natively; multiples of 16000 (e.g. 48000) are decimated by integer step with a warning (`utils_vad.py:370-374`). The 16k sequence model is 16k-only.
- Audio I/O helpers (`read_audio`/`save_audio`) need `torchaudio` or `torchcodec` — install `silero-vad[audio]`/`[codec]`/`[all]`; the model itself needs only `torch`. torchaudio ≥2.9 delegates decoding to torchcodec (`utils_vad.py:190-216`).
- `torch.set_num_threads(1)` is set at import in `model.py:3` — intentional for server latency.
- ONNX wrapper forces `inter_op/intra_op_num_threads=1` (`utils_vad.py:69-76`).
- `get_speech_timestamps` returns sample indices by default; use `return_seconds=True`.
- torch.hub path still works but the pip package is the maintained surface.

## Minimal runnable recipe

```bash
pip install "silero-vad[audio]"          # torch + torchaudio
python -c "
from silero_vad import load_silero_vad, read_audio, get_speech_timestamps
model = load_silero_vad()
wav = read_audio('path/to/audio.wav')
print(get_speech_timestamps(wav, model, return_seconds=True))
"
```
No downloads needed — models are bundled in the wheel. Streaming: feed 512-sample int→float32 tensors per 32 ms and call `model(chunk, 16000)`.
