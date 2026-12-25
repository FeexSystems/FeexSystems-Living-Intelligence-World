# piper1-gpl — research dossier

Repo: https://github.com/OHF-Voice/piper1-gpl (shallow clone at `.agent-mining/piper1-gpl`; Python package `piper_tts` version `1.9.2` per `setup.py:64`).

## License

- **Engine code: GPL-3.0-or-later** — `COPYING` is the full GPLv3 text. This is the "gpl" fork of the original MIT-licensed Piper; linking/embedding `libpiper` or shipping `piper_tts` code in a proprietary product triggers copyleft obligations.
- **Voice models are NOT covered by the repo license.** `docs/LICENSING.md` is explicit: "The Piper project makes no license grant of its own over voice models." Each voice ships a `MODEL_CARD` naming its training corpus license; the most common base (`en_US-lessac-medium`) derives from the Blizzard 2013 Lessac corpus which **excludes commercial use**. Newer base voices `nl_BE-rdh-medium` (CC0) and `en_US-hifi_tts_92-medium` (CC BY 4.0, attribution required) are permissive — see `docs/LICENSING.md` and `docs/COMMERCIAL_USE.md` for which voices are commercially clean. If redistributing voices, carry the `MODEL_CARD` — `.onnx.json`/`voices.json` contain no licensing info.

## What it is / role in a voice pipeline

Piper is a **neural TTS engine**: text in → 16-bit PCM WAV (or raw audio) out. It is the synthesis half of a voice pipeline — typically fed by an LLM or a Wyoming TTS satellite (see `wyoming-piper.md`). It phonemizes text via espeak-ng (`espeakbridge`, with language-specific phonemizers: pinyin/g2pw for Chinese, pyopenjtalk for Japanese, OpenJTalk/TLKT for Thai, Hebrew, Lithuanian, Russian rules under `src/piper_tts/`), then runs an ONNX acoustic model (`onnxruntime`).

## Architecture

- `src/piper_tts/` — Python package (`import piper_tts`; `import piper` still works but deprecated, removed in 2.0).
  - `__main__.py:32` — CLI entry `python3 -m piper_tts` (argparse; see Configuration).
  - `voice.py` — `PiperVoice` class: `PiperVoice.load(model_path, config_path=None, use_cuda=False)` (line 210), `phonemize` (290), `phonemes_to_ids` (438), `synthesize` (453) — generator yielding `AudioChunk` per sentence, `synthesize_wav` (584) — writes to a `wave.Wave_write`, `phoneme_ids_to_audio` (630).
  - `config.py` — `PiperConfig` (line 26, mirrors the `.onnx.json` inference config: `num_speakers`, `speaker_id_map`, `default_speaker_id`, phoneme settings) and `SynthesisConfig` (line 147: `speaker_id`, `length_scale`, `noise_scale`, `noise_w_scale`, `normalize_audio`, `volume`, `sentence_silence`).
  - `download_voices.py` — voice catalog: downloads `voices.json` + `.onnx`/`.onnx.json` from HuggingFace `rhasspy/piper-voices` (`URL_FORMAT` line 14).
  - `http_server.py` — built-in HTTP TTS API (`docs/API_HTTP.md`).
  - Language phonemizers: `phonemize_espeak.py`, `phonemize_chinese.py`, `phonemize_japanese.py`, `phonemize_thai.py`, `phonemize_hebrew.py`, `phonemize_lithuanian.py`, `g2pw_onnx.py`, `espeakbridge.c/.pyi`.
  - `split_voice_for_streaming.py` — splits a voice into `model.encoder.onnx`/`model.decoder.onnx` for chunked streaming (`docs/STREAMING.md`).
  - `train/` — training pipeline (`docs/TRAINING.md`).
- `libpiper/` — C library (`include/`, `src/`) wrapping the same ONNX inference; this is what wyoming-piper-class integrations and Home Assistant use natively. `piper_create`/`piper_synthesize` API; auto-uses split encoder/decoder models when present.
- `etc/`, `docker/`, `script/` — packaging, Dockerfile, dev scripts (`script/download_voices`, `script/run`, `script/run_http_server`, `script/train`).

Data flow: text → sentence splitter → phonemize (espeak-ng bridge or language phonemizer) → phoneme IDs → ONNX acoustic model (VITS-style) → int16 PCM chunks.

## Integration contract

Three surfaces:

1. **Python API** (`docs/API_POSSIBLE.md` → actually `docs/API_PYTHON.md`): `PiperVoice.load()` + `synthesize_wav(text, wav_writer, syn_config)` or `synthesize(...)` generator of `AudioChunk` (attrs: `sample_rate`, `sample_width`=2, `sample_channels`=1, `audio_int16_bytes`, `audio_float_array`, `phonemes`, `phoneme_ids`).
2. **CLI**: `python3 -m piper_tts -m <model.onnx> [-c config] -f out.wav -- "text"`; `--output-raw` streams raw PCM to stdout; `-` for `-f` writes WAV to stdout; `-d/--output-dir` writes one WAV per input line.
3. **HTTP server** (`docs/API_HTTP.md`, `src/piper_tts/http_server.py`): POST endpoints for TTS — used by Home Assistant's `tts.piper` and wyoming integrations.

## Configuration

CLI flags (`src/piper_tts/__main__.py:34-118`): `-m/--model` (required), `-c/--config`, `-i/--input-file` (repeatable), `-f/--output-file` (`-`=stdout WAV), `-d/--output-dir` + `--output-dir-naming {timestamp,text}`, `--output-raw`, `-s/--speaker` (int id), `--length-scale`, `--noise-scale`, `--noise-w-scale/--noise-w`, `--cuda`, `--sentence-silence` (seconds, default 0), `--volume` (default 1.0), `--no-normalize`, `--data-dir` (repeatable, default cwd), `--extra-models-dir` (e.g. g2pw model for Chinese voices), `--debug`.

`SynthesisConfig` fields and sane ranges (`docs/API_PYTHON.md`): `speaker_id` (default = voice's `default_speaker_id`), `length_scale` (0.5–2.0, >1 slower), `noise_scale` (0–1, default ~0.667), `noise_w_scale` (0–1, default ~0.8), `normalize_audio` (True), `volume` (0–1, >1 clips), `sentence_silence` (seconds). **None of these are range-checked** — out-of-range values produce garbage audio, not errors.

Voices: `python3 -m piper_tts.download_voices` lists catalog; `python3 -m piper_tts.download_voices en_US-lessac-medium` downloads `.onnx` + `.onnx.json` into cwd or `--data-dir`.

## Code snippets

1. Python TTS to WAV (`docs/API_PYTHON.md`):
```python
import wave
from piper_tts import PiperVoice
voice = PiperVoice.load("/path/to/en_US-lessac-medium.onnx")
with wave.open("test.wav", "wb") as wav_file:
    voice.synthesize_wav("Welcome to the world of speech synthesis!", wav_file)
```

2. Tuned synthesis (`docs/API_PYTHON.md`):
```python
from piper_tts import SynthesisConfig
syn_config = SynthesisConfig(volume=0.5, length_scale=2.0,
                             noise_scale=1.0, noise_w_scale=1.0,
                             normalize_audio=False, sentence_silence=0.5)
voice.synthesize_wav("...", wav_file, syn_config=syn_config)
```

3. Streaming per-sentence chunks (`docs/API_PYTHON.md`):
```python
for i, chunk in enumerate(voice.synthesize("First sentence. Second sentence.")):
    if i == 0:
        wav_file.setframerate(chunk.sample_rate)
        wav_file.setsampwidth(chunk.sample_width)
        wav_file.setnchannels(chunk.sample_channels)
    wav_file.writeframes(chunk.audio_int16_bytes)
```
   Note: `synthesize` yields per-sentence chunks **without** inter-sentence silence — add `sentence_silence` yourself when streaming.

4. CLI canonical (`docs/CLI.md`):
```sh
python3 -m piper_tts.download_voices en_US-lessac-medium
python3 -m piper_tts -m en_US-lessac-medium -f test.wav -- 'This is a test.'
```

5. Raw phoneme injection (`docs/CLI.md`): text may contain `[[ bˈætmæn ]]` espeak-ng phoneme blocks to force pronunciation.

## Gotchas

- **GPL-3.0 engine + per-voice data licenses** — check each voice's `MODEL_CARD` before commercial use; `en_US-lessac-medium` is research-only upstream. Prefer voices fine-tuned from `nl_BE-rdh-medium`/`en_US-hifi_tts_92-medium` bases for permissive chains (`docs/LICENSING.md`, `docs/COMMERCIAL_USE.md`).
- Voice download URLs point at `huggingface.co/rhasspy/piper-voices` (`download_voices.py:14`); `voices.json` is fetched once per process and cached.
- `PiperVoice.load(model_path)` auto-finds `<model>.onnx.json` config next to the `.onnx`; pass `config_path` explicitly if elsewhere.
- Multi-speaker voices: `speaker_id` indexes `config.speaker_id_map`/`num_speakers`; invalid ids aren't validated.
- Chinese voices need the g2pW ONNX model (auto-downloaded to `--extra-models-dir`/cwd); Japanese needs `pyopenjtalk`, Thai `tltk` — missing phonemizers yield silence or errors depending on path.
- `--cuda` requires `onnxruntime-gpu`; CPU is the default provider.
- Streaming latency: whole-sentence synthesis is default; `split_voice_for_streaming` + libpiper split models enable sub-second first audio (`docs/STREAMING.md`).
- Output is 16 kHz-class mono int16 PCM (sample rate comes from the voice config — read it from `AudioChunk.sample_rate`, don't hardcode).
- CLI reloads the model every invocation — slow for repeated use; use HTTP server or keep `PiperVoice` in-process.

## Minimal runnable recipe

```bash
pip install piper-tts
python3 -m piper_tts.download_voices en_US-lessac-medium   # downloads .onnx+.onnx.json to cwd
python3 -m piper_tts -m en_US-lessac-medium -f test.wav -- "Hello from Piper"
```
Python: `PiperVoice.load("en_US-lessac-medium.onnx")` then `synthesize_wav`. GPU: `pip install onnxruntime-gpu` + `--cuda`/`use_cuda=True`.
