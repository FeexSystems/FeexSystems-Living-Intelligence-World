# wyoming-piper — research dossier

Repo: https://github.com/OHF-Voice/wyoming-piper (shallow clone at `.agent-mining/wyoming-piper`; package `wyoming_piper` version `2.5.7` per `pyproject.toml:3`).

## License

**MIT** (`LICENSE.md`, "Copyright (c) 2023 Michael Hansen"). Note the license covers this satellite only — it wraps `piper-tts` (GPL-3.0-or-later engine, see `piper1-gpl.md`) and `wyoming` (MIT). Distributing a wyoming-piper service inherits the piper engine's GPL obligations plus per-voice model licenses.

## What it is / role in a voice pipeline

A **Wyoming-protocol TTS satellite**: it exposes Piper (and optionally an "omnivoice" ONNX backend) as a network TTS service that Home Assistant (or any Wyoming client — e.g. `wyoming-faster-whisper` pipelines, `wyoming-satellite`) discovers and calls over TCP/unix socket. In a full voice pipeline it sits at the end: ASR → LLM → **wyoming-piper (TTS)** → speaker. This is the component Home Assistant's official `core_piper` add-on runs (`README.md`).

## Architecture

- `wyoming_piper/__main__.py` — CLI entry (`wyoming-piper` console script → `__main__:run`; invoked as `python -m wyoming_piper.__main__`). Parses args, optionally starts a Flask web UI (`--web-server`, requires `wyoming-piper[web]` deps), resolves the voice catalog (`_setup_piper` line ~338 / `_setup_omnivoice`), builds a `wyoming.server.AsyncServer` from `--uri` (default `stdio://`), optionally registers zeroconf (`--zeroconf`, requires `tcp://`), then runs `PiperEventHandler` per connection. `WYOMING_PIPER_ARGS` env var appends shlex-split args (`__main__.py:~205`).
- `wyoming_piper/handler.py` — `PiperEventHandler(AsyncEventHandler)`: per-connection event loop.
  - `handle_event` (line ~145): `Describe` → replies with `Info` built by `info_factory()` (rebuilt per Describe so newly added voices are advertised, `__main__.py:~355`).
  - `Synthesize` (non-streaming, one-shot text) → `_handle_synthesize` (line ~234): joins lines, auto-appends punctuation (`--auto-punctuation`, default `.?!。？！．؟`), resolves voice+speaker (request voice → `--voice` default → `--speaker` default; alias resolution via `voices_info`), synthesizes to a temp WAV via `_VOICE_LOCK` (single global `_VOICE`, one voice loaded at a time, `handler.py:33-37`), then streams it back as `AudioStart` → `AudioChunk`* → `AudioStop`.
  - Streaming path: `SynthesizeStart`/`SynthesizeChunk`/`SynthesizeStop` events accumulate text; on `SynthesizeStop` the buffered text is synthesized sentence-by-sentence via `sentence_stream.SentenceBoundaryDetector` (`--no-streaming` disables), emitting `SynthesizeStopped` when done.
  - `_synthesize_piper` (line ~359): lazy-loads `PiperVoice.load(model_path, config_path, use_cuda)` on voice change, maps `voice.speaker` (name or numeric id) through `config.speaker_id_map`, applies `--length-scale`/`--noise-scale`/`--noise-w-scale` into `SynthesisConfig`, calls `_VOICE.synthesize_wav`.
  - `_synthesize_omnivoice` (line ~427): alternative ONNX backend (`--backend omnivoice`), voices = reference clips under `--omnivoice-ref-dir` (`<lang>/<voice>/ref.{wav,txt}`).
- `wyoming_piper/download.py` — `get_voices(download_dir, update_voices)` fetches/caches `voices.json` catalog; `ensure_voice_exists` downloads missing `.onnx`+`.onnx.json` (delegates to piper's HF URLs); `find_voice` resolves voice name → `(model_path, config_path)` searching `--upload-dir` first then every `--data-dir`.
- `wyoming_piper/voices.json` — bundled fallback voice catalog.
- `wyoming_piper/web_server.py` — optional management UI (`--web-server`, default `127.0.0.1:5000`, no auth — restrict with `--web-server-allow` CIDR when exposed).
- `wyoming_piper/health_check.py`, `file_hash.py`, `omnivoice.py`, `const.py` (whisper language list).

## Integration contract (Wyoming protocol over TCP)

Transport: `--uri` — `tcp://host:port` (typical `tcp://0.0.0.0:10200` for Home Assistant), `unix://`, or `stdio://` (default). Wyoming frames are length-prefixed JSON events (handled by the `wyoming` package). Message types seen in `handler.py`:

- Client→server: `describe` (`Describe`), `synthesize` (`Synthesize` with `text`, optional `voice{name,language,speaker}`), streaming `synthesize-start`/`synthesize-chunk`/`synthesize-stop` (`SynthesizeStart/Chunk/Stop`).
- Server→client: `info` (`Info` with `TtsProgram`/`TtsVoice`/`TtsVoiceSpeaker` entries), `audio-start` (`AudioStart{rate,width,channels}`), `audio-chunk` (`AudioChunk{audio,rate,width,channels}` — PCM split into `--samples-per-chunk` frames, default 1024 samples), `audio-stop` (`AudioStop`), `synthesize-stopped` (`SynthesizeStopped`), `error` (`wyoming.error.Error`).
- Discovery: `--zeroconf [name]` registers a Home Assistant zeroconf service (TCP only).

## Configuration

CLI args (`__main__.py:53-200`):
- Core: `--backend {piper,omnivoice}` (default piper), `--voice` (required for piper), `--uri` (default `stdio://`), `--zeroconf [name]`.
- Voices: `--data-dir` (**required, repeatable**), `--download-dir` (default first data-dir), `--upload-dir` (searched first; auto-prepended to `data_dir` if missing, `_add_upload_dir` ~line 310), `--update-voices`.
- Voice/synthesis: `--speaker` (name or id), `--noise-scale`, `--length-scale`, `--noise-w-scale/--noise-w`, `--sentence-silence` (seconds between sentences), `--auto-punctuation` (chars; set empty to disable), `--samples-per-chunk` (default 1024), `--no-streaming`, `--use-cuda` (needs `onnxruntime-gpu`).
- Web UI: `--web-server`, `--web-server-host` (127.0.0.1), `--web-server-port` (5000), `--web-server-allow ADDRESS` (repeatable CIDR).
- OmniVoice: `--omnivoice-steps` (32), `--omnivoice-ref-dir`, `--omnivoice-language`, `--omnivoice-onnx-repo`, `--local-files-only`.
- Misc: `--debug`, `--log-format`, `--version`. Deps extras: `wyoming-piper[web]`, `[ja]` (pyopenjtalk), `[th]` (tltk), `[zh]` (g2pw), `[omnivoice-deps]`.

## Code snippets

1. Run a server (`README.md`):
```sh
script/setup    # or: pip install wyoming-piper
script/run --voice en_US-lessac-medium --uri 'tcp://0.0.0.0:10200' --data-dir /data --download-dir /data
```

2. Event dispatch (`handler.py:~146-160`):
```python
if Describe.is_type(event.type):
    await self.write_event(self.info_factory().event())
if Synthesize.is_type(event.type):
    synthesize = Synthesize.from_event(event)
```

3. Auto-punctuation + voice resolution (`handler.py:~250-275`): joins multiline text, appends first `--auto-punctuation` char if text doesn't end with punctuation, resolves `synthesize.voice.name`/`speaker` with fallbacks to `--voice`/`--speaker` and alias table.

4. Speaker mapping (`handler.py:~401-413`):
```python
syn_config = SynthesisConfig()
if voice_speaker is not None:
    syn_config.speaker_id = _VOICE.config.speaker_id_map.get(voice_speaker)
    if syn_config.speaker_id is None:
        syn_config.speaker_id = int(voice_speaker)   # numeric fallback
```

5. Audio reply chunking (`handler.py:~318-340`): reads temp WAV, emits `AudioStart`, then `AudioChunk` per `samples_per_chunk * width * channels` bytes, then `AudioStop`.

## Gotchas

- **`--data-dir` is required** (argparse `required=True, action="append"`) — easy to miss; server won't start without it.
- **One voice loaded at a time**: global `_VOICE`/`_VOICE_LOCK`; switching voices reloads the ONNX model (~hundreds of ms). Multi-voice HA setups pay reload per voice change.
- Synthesis writes a **temp WAV file** then re-reads it — disk I/O per request; fine for HA, not for high-throughput.
- Voices whose phonemizer is an optional dep (ja/th/zh-pinyin) are **deliberately omitted from `info`** when the extra isn't installed (`__main__.py:36-58`), else they'd advertise and return silence.
- `--voice` is mandatory for the piper backend; `--backend omnivoice` requires separately installed `omnivoice` package (`pip install --no-deps omnivoice`).
- Streaming mode buffers text until `SynthesizeStop`, then synthesizes per detected sentence boundary — first audio latency ≈ first sentence synthesis, not token-by-token.
- Web UI has **no authentication** — bind 127.0.0.1 or use `--web-server-allow`.
- Port convention: Home Assistant piper add-on uses `tcp://0.0.0.0:10200`; zeroconf only works with `tcp://` uri.
- `WYOMING_PIPER_ARGS` env var is appended to CLI args — watch for surprising config in containers.

## Minimal runnable recipe

```bash
pip install wyoming-piper
mkdir -p voices && python3 -m piper_tts.download_voices en_US-lessac-medium --data-dir voices   # needs piper-tts too (it's a dep)
python3 -m wyoming_piper --voice en_US-lessac-medium --uri tcp://0.0.0.0:10200 --data-dir voices --download-dir voices
```
(Or `git clone` + `script/setup && script/run --voice en_US-lessac-medium --uri 'tcp://0.0.0.0:10200' --data-dir /data --download-dir /data` per README.) Verify with `curl`/any Wyoming client sending a `synthesize` event, or point Home Assistant's Wyoming integration at `host:10200`.
